import type pg from 'pg';
import { inTransaction } from '@co/sql';
import {
  GENESIS,
  type ChainHead,
  type ChainResult,
  type StoredEntry,
  canonical,
  hashCanonical,
  merkleRoot,
  signCheckpoint,
  verifyStoredChain,
  type Signer,
} from '@co/chain';

/** What gets recorded. Every field is plain text or numbers so the record reads the same years later. */
export interface AuditEvent {
  /** Who did it: a staff id, "customer:<id>", or "system:<service>". */
  actor: string;
  /** A dotted name from the catalog of events, such as "session.opened" or "loan.approved". */
  action: string;
  subject: { type: string; id: string };
  requestId: string;
  /** ISO time the thing happened, as the service saw it. */
  at: string;
  /** Extra facts. No secrets, and no personal data beyond ids. */
  detail?: Record<string, string | number | boolean | null>;
}

const APPEND_LOCK = 7_342_003;

/**
 * Adds one event. Appends take a lock for the length of "read the head, insert the next link", so writers queue instead of
 * colliding: the chain has no gaps and no forks however many services write at once. The database still checks the link,
 * so a writer that bypassed this function would be refused rather than corrupt the chain.
 */
export async function appendAudit(pool: pg.Pool, event: AuditEvent): Promise<ChainHead> {
  const text = canonical(event); // refuses anything without one exact form, before a connection is used
  return inTransaction(
    pool,
    async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [APPEND_LOCK]);
      const { rows } = await client.query<{ seq: string; hash: string }>(
        'SELECT seq, hash FROM audit_head()',
      );
      const head = rows[0];
      const seq = head ? BigInt(head.seq) + 1n : 1n;
      const prev = head ? head.hash : GENESIS;
      const hash = hashCanonical(prev, seq, text);
      await client.query(
        'INSERT INTO audit_log (seq, prev_hash, hash, payload_canonical) VALUES ($1, $2, $3, $4)',
        [seq.toString(), prev, hash, text],
      );
      return { seq, hash };
    },
    { retries: 2 },
  );
}

async function readEntries(pool: pg.Pool, afterSeq: bigint, limit: number): Promise<StoredEntry[]> {
  const { rows } = await pool.query<{
    seq: string;
    prev_hash: string;
    hash: string;
    payload_canonical: string;
  }>('SELECT seq, prev_hash, hash, payload_canonical FROM audit_log WHERE seq > $1 ORDER BY seq LIMIT $2', [
    afterSeq.toString(),
    limit,
  ]);
  return rows.map((r) => ({
    seq: BigInt(r.seq),
    prevHash: r.prev_hash,
    hash: r.hash,
    canonical: r.payload_canonical,
  }));
}

/** Reads the whole log in pages and checks every link, against an anchor from outside the database if one is given. */
export async function verifyAuditLog(
  pool: pg.Pool,
  options: { anchor?: ChainHead; pageSize?: number } = {},
): Promise<ChainResult> {
  const page = options.pageSize ?? 1000;
  let after = 0n;
  let startAfter: ChainHead | null = null;
  let head: ChainHead | null = null;
  for (;;) {
    const entries = await readEntries(pool, after, page);
    if (entries.length === 0) break;
    const result = verifyStoredChain(entries, { startAfter });
    if (!result.ok) return result;
    head = result.head;
    startAfter = head;
    after = (head as ChainHead).seq;
    if (entries.length < page) break;
  }
  if (options.anchor) {
    if (!head || head.seq < options.anchor.seq)
      return { ok: false, reason: 'truncated', at: head?.seq ?? 0n };
    const { rows } = await pool.query<{ hash: string }>('SELECT hash FROM audit_log WHERE seq = $1', [
      options.anchor.seq.toString(),
    ]);
    if (rows[0]?.hash !== options.anchor.hash)
      return { ok: false, reason: 'rewritten', at: options.anchor.seq };
  }
  return { ok: true, head };
}

/** Signs a Merkle root over a range of the log and stores it, so the head can later be proven even if the database is rewritten. */
export async function writeCheckpoint(
  pool: pg.Pool,
  signer: Signer,
  now: Date,
  fromSeq = 1n,
): Promise<{ toSeq: bigint; root: string } | null> {
  const { rows } = await pool.query<{ seq: string; hash: string }>(
    'SELECT seq, hash FROM audit_log WHERE seq >= $1 ORDER BY seq',
    [fromSeq.toString()],
  );
  const last = rows.at(-1);
  if (!last) return null;
  const root = merkleRoot(rows.map((r) => r.hash));
  const cp = { fromSeq, toSeq: BigInt(last.seq), root, headHash: last.hash, createdAt: now };
  const signed = await signCheckpoint(signer, cp);
  await pool.query(
    'INSERT INTO audit_checkpoints (from_seq, to_seq, root, head_hash, key_id, signature, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [cp.fromSeq.toString(), cp.toSeq.toString(), cp.root, cp.headHash, signed.keyId, signed.signature, now],
  );
  return { toSeq: cp.toSeq, root };
}
