import type pg from 'pg';
import {
  GENESIS,
  canonical,
  hashCanonical,
  verifyStoredChain,
  type ChainHead,
  type ChainResult,
} from '@co/chain';
import { type Money, type CurrencyCode, money, isCurrency } from '@co/kernel';
import { inTransaction } from '@co/sql';

export type Side = 'debit' | 'credit';

export interface JournalLine {
  /** The account's code, for example "1100". */
  account: string;
  side: Side;
  amount: Money;
}

export interface JournalInput {
  /** Posting the same key twice never posts twice: the second call returns the first result. Use a business id (booking-123-deposit). */
  key: string;
  memo: string;
  /** When it happened in the business, as the caller states it. The ledger never reads the clock. */
  postedAt: Date;
  lines: readonly JournalLine[];
  /** The key of an earlier journal this one exactly reverses. */
  reversalOfKey?: string;
}

/** Must equal the key inside post_journal() in the database migration. */
const POSTING_LOCK = 7_342_004;

export class LedgerError extends Error {}
export class IdempotencyConflict extends LedgerError {}

/** The checks that can be done before a connection is used: shape, positive amounts, and balance per currency. */
export function validateJournal(input: JournalInput): void {
  if (input.key.length < 8 || input.key.length > 200)
    throw new LedgerError('key must be 8 to 200 characters');
  if (input.memo.length < 1 || input.memo.length > 500)
    throw new LedgerError('memo must be 1 to 500 characters');
  if (Number.isNaN(input.postedAt.getTime())) throw new LedgerError('postedAt is not a valid date');
  if (input.lines.length < 2) throw new LedgerError('a journal needs at least two lines');
  const net = new Map<CurrencyCode, bigint>();
  let debits = 0;
  let credits = 0;
  for (const line of input.lines) {
    if (line.amount.minor <= 0n)
      throw new LedgerError('line amounts must be positive; the side says which way it goes');
    if (!isCurrency(line.amount.currency))
      throw new LedgerError(`unsupported currency ${line.amount.currency}`);
    if (line.side === 'debit') debits++;
    else credits++;
    const signed = line.side === 'debit' ? line.amount.minor : -line.amount.minor;
    net.set(line.amount.currency, (net.get(line.amount.currency) ?? 0n) + signed);
  }
  if (debits === 0 || credits === 0)
    throw new LedgerError('a journal needs at least one debit and one credit');
  for (const [currency, total] of net)
    if (total !== 0n) throw new LedgerError(`debits and credits differ by ${total} in ${currency}`);
}

/** The exact record that is hashed. Amounts are bigint, time is an ISO string, so the text is the same everywhere. */
export function journalPayload(input: JournalInput) {
  return {
    key: input.key,
    memo: input.memo,
    postedAt: input.postedAt.toISOString(),
    reversalOfKey: input.reversalOfKey ?? null,
    lines: input.lines.map((l) => ({
      account: l.account,
      side: l.side,
      amount: l.amount.minor,
      currency: l.amount.currency,
    })),
  };
}

export interface Posted {
  seq: bigint;
  hash: string;
  /** True when this key had already been posted with identical content, so nothing new was written. */
  replayed: boolean;
}

/**
 * Posts a journal exactly once. Safe to call again with the same key after a timeout or a crash: you get the original back.
 * The same key with different content is an error, never a silent replacement.
 */
export async function postJournal(pool: pg.Pool, input: JournalInput): Promise<Posted> {
  validateJournal(input);
  const text = canonical(journalPayload(input));
  const existing = await findByKey(pool, input.key);
  if (existing) return replay(existing, text);
  try {
    return await inTransaction(
      pool,
      async (client) => {
        // The same lock post_journal() takes, taken first: nobody can slip a journal in between reading the head and posting.
        await client.query('SELECT pg_advisory_xact_lock($1)', [POSTING_LOCK]);
        const { rows } = await client.query<{ seq: string; hash: string }>(
          'SELECT seq, hash FROM ledger_head()',
        );
        const head = rows[0];
        const seq = head ? BigInt(head.seq) + 1n : 1n;
        const prev = head ? head.hash : GENESIS;
        const hash = hashCanonical(prev, seq, text);
        await client.query('SELECT post_journal($1, $2, $3, $4)', [seq.toString(), prev, hash, text]);
        return { seq, hash, replayed: false };
      },
      { retries: 3 },
    );
  } catch (error) {
    // Two callers posted the same key at the same moment: the loser reads the winner's result.
    if ((error as { code?: string }).code === '23505') {
      const won = await findByKey(pool, input.key);
      if (won) return replay(won, text);
    }
    throw error;
  }
}

async function findByKey(pool: pg.Pool, key: string) {
  const { rows } = await pool.query<{ seq: string; hash: string; payload_canonical: string }>(
    'SELECT seq, hash, payload_canonical FROM journals WHERE idempotency_key = $1',
    [key],
  );
  return rows[0];
}

function replay(existing: { seq: string; hash: string; payload_canonical: string }, text: string): Posted {
  if (existing.payload_canonical !== text)
    throw new IdempotencyConflict('this key was already used for a different journal');
  return { seq: BigInt(existing.seq), hash: existing.hash, replayed: true };
}

/** Builds the exact mirror of an existing journal, for correcting a mistake. Nothing is ever edited. */
export async function mirrorOf(
  pool: pg.Pool,
  originalKey: string,
  next: { key: string; memo: string; postedAt: Date },
): Promise<JournalInput> {
  const { rows } = await pool.query<{ code: string; side: Side; amount_minor: string; currency: string }>(
    `SELECT a.code, e.side, e.amount_minor, e.currency FROM journals j
       JOIN ledger_entries e ON e.journal_seq = j.seq JOIN ledger_accounts a ON a.id = e.account_id
      WHERE j.idempotency_key = $1 ORDER BY e.line`,
    [originalKey],
  );
  if (rows.length === 0) throw new LedgerError(`no journal with key ${originalKey}`);
  return {
    ...next,
    reversalOfKey: originalKey,
    lines: rows.map((r) => ({
      account: r.code,
      side: r.side === 'debit' ? 'credit' : 'debit',
      amount: money(BigInt(r.amount_minor), r.currency as CurrencyCode),
    })),
  };
}

export interface Balance {
  code: string;
  name: string;
  type: string;
  currency: string;
  debits: bigint;
  credits: bigint;
  /** In the account's natural direction: positive means what a normal account of this type holds. */
  balance: bigint;
}

export async function balances(pool: pg.Pool): Promise<Balance[]> {
  const { rows } = await pool.query<{
    code: string;
    name: string;
    type: string;
    currency: string;
    debits: string;
    credits: string;
    balance: string;
  }>('SELECT code, name, type, currency, debits, credits, balance FROM account_balances ORDER BY code');
  return rows.map((r) => ({
    ...r,
    debits: BigInt(r.debits),
    credits: BigInt(r.credits),
    balance: BigInt(r.balance),
  }));
}

export type LedgerCheck =
  { ok: true; head: ChainHead | null; journals: number } | { ok: false; problem: string };

/**
 * Everything that can be checked from the database alone: every hash and link, every stored line against the hashed text it came
 * from, and that total debits equal total credits in each currency. With an anchor from outside, truncation and rewrites show too.
 */
export async function verifyLedger(
  pool: pg.Pool,
  options: { anchor?: ChainHead } = {},
): Promise<LedgerCheck> {
  const { rows } = await pool.query<{
    seq: string;
    prev_hash: string;
    hash: string;
    payload_canonical: string;
  }>('SELECT seq, prev_hash, hash, payload_canonical FROM journals ORDER BY seq');
  const chain: ChainResult = verifyStoredChain(
    rows.map((r) => ({
      seq: BigInt(r.seq),
      prevHash: r.prev_hash,
      hash: r.hash,
      canonical: r.payload_canonical,
    })),
    options.anchor ? { anchor: options.anchor } : {},
  );
  if (!chain.ok) return { ok: false, problem: `chain: ${chain.reason} at ${chain.at}` };

  const stored = await pool.query<{
    journal_seq: string;
    line: number;
    code: string;
    side: string;
    amount_minor: string;
    currency: string;
  }>(
    'SELECT e.journal_seq, e.line, a.code, e.side, e.amount_minor, e.currency FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.account_id ORDER BY e.journal_seq, e.line',
  );
  const byJournal = new Map<string, typeof stored.rows>();
  for (const e of stored.rows) byJournal.set(e.journal_seq, [...(byJournal.get(e.journal_seq) ?? []), e]);
  for (const r of rows) {
    const doc = JSON.parse(r.payload_canonical) as {
      lines: { account: string; side: string; amount: { v: string }; currency: string }[];
    };
    const have = byJournal.get(r.seq) ?? [];
    const same =
      doc.lines.length === have.length &&
      doc.lines.every((l, i) => {
        const s = have[i];
        return (
          s &&
          s.code === l.account &&
          s.side === l.side &&
          s.amount_minor === l.amount.v &&
          s.currency === l.currency
        );
      });
    if (!same) return { ok: false, problem: `journal ${r.seq}: stored lines differ from the hashed content` };
  }

  const totals = await pool.query<{ currency: string; diff: string }>(
    `SELECT currency, sum(CASE side WHEN 'debit' THEN amount_minor ELSE -amount_minor END)::text AS diff FROM ledger_entries GROUP BY currency`,
  );
  for (const t of totals.rows)
    if (t.diff !== '0') return { ok: false, problem: `trial balance is out by ${t.diff} in ${t.currency}` };
  return { ok: true, head: chain.head, journals: rows.length };
}
