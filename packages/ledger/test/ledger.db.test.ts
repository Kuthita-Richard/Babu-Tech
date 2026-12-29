import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GENESIS, canonical, hashCanonical, type ChainHead } from '@co/chain';
import { allocate, money, sum } from '@co/kernel';
import { createPool } from '@co/sql';
import { PG, makeTestDatabase, outcome, tryStatement } from '@co/sql/testing';
import {
  IdempotencyConflict,
  LedgerError,
  balances,
  journalPayload,
  mirrorOf,
  postJournal,
  validateJournal,
  verifyLedger,
  type JournalInput,
} from '../src/index.ts';

const root = join(import.meta.dirname, '..', '..', '..', 'db');
let db: Awaited<ReturnType<typeof makeTestDatabase>>;
let office: pg.Pool;
let worker: pg.Pool;
let reporter: pg.Pool;

const kes = (n: bigint | number) => money(n, 'KES');
const AT = new Date('2030-03-01T10:00:00Z');
let counter = 0;
const key = (label = 'j') => `${label}-${String(++counter).padStart(6, '0')}`;
const journal = (over: Partial<JournalInput> & { amount?: bigint } = {}): JournalInput => ({
  key: key(),
  memo: 'test',
  postedAt: AT,
  lines: [
    { account: '1100', side: 'debit', amount: kes(over.amount ?? 5000n) },
    { account: '4100', side: 'credit', amount: kes(over.amount ?? 5000n) },
  ],
  ...over,
});

beforeAll(async () => {
  db = await makeTestDatabase({
    migrationsDir: join(root, 'main', 'migrations'),
    rolesFile: join(root, 'roles.sql'),
  });
  office = createPool({
    connectionString: await db.login('co_main_office'),
    applicationName: 'office',
    max: 20,
  });
  worker = createPool({
    connectionString: await db.login('co_main_worker'),
    applicationName: 'worker',
    max: 20,
  });
  reporter = createPool({
    connectionString: await db.login('co_main_reporter'),
    applicationName: 'reporter',
  });
  for (const [code, name, type, cur] of [
    ['1100', 'Cash', 'asset', 'KES'],
    ['1200', 'M-Pesa clearing', 'asset', 'KES'],
    ['2100', 'Customer deposits', 'liability', 'KES'],
    ['4100', 'Rental income', 'income', 'KES'],
    ['5100', 'Fuel', 'expense', 'KES'],
    ['1110', 'Cash USD', 'asset', 'USD'],
    ['2110', 'Deposits USD', 'liability', 'USD'],
  ])
    await db.owner.query('INSERT INTO ledger_accounts (code, name, type, currency) VALUES ($1,$2,$3,$4)', [
      code,
      name,
      type,
      cur,
    ]);
  await db.owner.query(
    "INSERT INTO ledger_accounts (code, name, type, currency, active) VALUES ('9999', 'Closed', 'expense', 'KES', false)",
  );
});
afterAll(async () => {
  await Promise.all([office.end(), worker.end(), reporter.end()]);
  await db.drop();
});

const head = async () =>
  (await office.query('SELECT seq, hash FROM ledger_head()')).rows[0] as
    { seq: string; hash: string } | undefined;
/** Calls the database function directly with a correct link and hash, to test the database's own refusals. */
async function raw(payload: unknown, tweak: { seq?: bigint; hash?: string } = {}) {
  const h = await head();
  const seq = tweak.seq ?? (h ? BigInt(h.seq) + 1n : 1n);
  const prev = h ? h.hash : GENESIS;
  const text = typeof payload === 'string' ? payload : canonical(payload);
  const hash = tweak.hash ?? hashCanonical(prev, seq, text);
  return tryStatement(db.owner, 'SELECT post_journal($1,$2,$3,$4)', [seq.toString(), prev, hash, text]);
}
const doc = (lines: unknown[], over: object = {}) => ({
  key: key('raw'),
  memo: 'raw',
  postedAt: AT.toISOString(),
  reversalOfKey: null,
  lines,
  ...over,
});
const L = (account: string, side: string, amount: bigint, currency = 'KES') => ({
  account,
  side,
  amount,
  currency,
});

describe('before the database: checks in code', () => {
  it('accepts a good journal and refuses each kind of bad one', () => {
    expect(() => validateJournal(journal())).not.toThrow();
    const bad: Partial<JournalInput>[] = [
      { lines: [{ account: '1100', side: 'debit', amount: kes(5) }] },
      {
        lines: [
          { account: '1100', side: 'debit', amount: kes(5) },
          { account: '4100', side: 'credit', amount: kes(6) },
        ],
      },
      {
        lines: [
          { account: '1100', side: 'debit', amount: kes(5) },
          { account: '4100', side: 'debit', amount: kes(5) },
        ],
      },
      {
        lines: [
          { account: '1100', side: 'debit', amount: kes(0) },
          { account: '4100', side: 'credit', amount: kes(0) },
        ],
      },
      {
        lines: [
          { account: '1100', side: 'debit', amount: kes(-5) },
          { account: '4100', side: 'credit', amount: kes(-5) },
        ],
      },
      {
        lines: [
          { account: '1100', side: 'debit', amount: kes(100) },
          { account: '2110', side: 'credit', amount: money(100, 'USD') },
        ],
      }, // 100 KES vs 100 USD is not balanced
      { key: 'short' },
      { memo: '' },
      { postedAt: new Date('nope') },
    ];
    for (const b of bad)
      expect(() => validateJournal(journal(b)), JSON.stringify(Object.keys(b))).toThrow(LedgerError);
  });

  it('a journal balanced separately in two currencies is accepted', () => {
    expect(() =>
      validateJournal(
        journal({
          lines: [
            { account: '1100', side: 'debit', amount: kes(100) },
            { account: '4100', side: 'credit', amount: kes(100) },
            { account: '1110', side: 'debit', amount: money(7, 'USD') },
            { account: '2110', side: 'credit', amount: money(7, 'USD') },
          ],
        }),
      ),
    ).not.toThrow();
  });

  it('the hashed payload is the same however the lines were built', () => {
    expect(canonical(journalPayload(journal({ key: 'same-key-1' })))).toBe(
      canonical(journalPayload(journal({ key: 'same-key-1' }))),
    );
  });
});

describe('posting', () => {
  it('posts, keeps balances, and the whole ledger verifies', async () => {
    const a = await postJournal(
      office,
      journal({
        key: 'deposit-0001',
        lines: [
          { account: '1200', side: 'debit', amount: kes(10_000n) },
          { account: '2100', side: 'credit', amount: kes(10_000n) },
        ],
      }),
    );
    expect(a).toMatchObject({ seq: 1n, replayed: false });
    await postJournal(
      worker,
      journal({
        key: 'rental-0001',
        lines: [
          { account: '2100', side: 'debit', amount: kes(4_000n) },
          { account: '4100', side: 'credit', amount: kes(4_000n) },
        ],
      }),
    );
    const b = Object.fromEntries((await balances(reporter)).map((x) => [x.code, x.balance]));
    expect(b['1200']).toBe(10_000n); // asset: debits minus credits
    expect(b['2100']).toBe(6_000n); // liability: credits minus debits
    expect(b['4100']).toBe(4_000n);
    expect(await verifyLedger(reporter)).toMatchObject({ ok: true, journals: 2 });
  });

  it('the same key posts once: sequential, concurrent, and from different services', async () => {
    const j = journal({ key: 'booking-77-deposit' });
    const first = await postJournal(office, j);
    const again = await postJournal(worker, j);
    expect(again).toMatchObject({ seq: first.seq, hash: first.hash, replayed: true });
    const k = journal({ key: 'booking-78-deposit' });
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => postJournal(i % 2 ? office : worker, k)),
    );
    expect(new Set(results.map((r) => r.seq)).size).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    const { rows } = await db.owner.query(
      "SELECT count(*)::int AS n FROM journals WHERE idempotency_key IN ('booking-77-deposit','booking-78-deposit')",
    );
    expect(rows[0].n).toBe(2);
  });

  it('the same key with different content is an error, not a silent replacement', async () => {
    await postJournal(office, journal({ key: 'conflict-key-1', amount: 100n }));
    await expect(postJournal(office, journal({ key: 'conflict-key-1', amount: 101n }))).rejects.toThrow(
      IdempotencyConflict,
    );
    await expect(
      postJournal(office, journal({ key: 'conflict-key-1', amount: 100n, memo: 'other memo' })),
    ).rejects.toThrow(IdempotencyConflict);
  });

  it('forty simultaneous different journals give one gapless chain and a zero trial balance', async () => {
    const before = Number((await head())!.seq);
    await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        postJournal(i % 2 ? office : worker, journal({ amount: BigInt(100 + i) })),
      ),
    );
    const { rows } = await db.owner.query('SELECT count(*)::int AS n, max(seq)::int AS top FROM journals');
    expect(rows[0].top - rows[0].n).toBe(0); // no gaps
    expect(rows[0].top).toBe(before + 40);
    expect(await verifyLedger(reporter)).toMatchObject({ ok: true });
  });

  it('matches an independent calculation across many random balanced journals', async () => {
    const expected = new Map<string, bigint>();
    const sums = await balances(reporter);
    for (const s of sums) expected.set(s.code, s.balance);
    const natural = (code: string, side: 'debit' | 'credit', amount: bigint) => {
      const debitNormal = ['1100', '1200', '5100', '1110'].includes(code);
      return (side === 'debit') === debitNormal ? amount : -amount;
    };
    for (let i = 0; i < 40; i++) {
      const total = BigInt(1000 + Math.floor(Math.random() * 1_000_000));
      const parts = allocate(kes(total), [1n, BigInt(1 + (i % 5)), 2n]);
      const lines: JournalInput['lines'] = [
        { account: '1100', side: 'debit', amount: kes(total) },
        { account: '4100', side: 'credit', amount: parts[0]! },
        { account: '2100', side: 'credit', amount: parts[1]! },
        { account: '5100', side: 'credit', amount: parts[2]! },
      ].filter((l) => l.amount.minor > 0n) as JournalInput['lines'];
      expect(
        sum(
          lines.filter((l) => l.side === 'credit').map((l) => l.amount),
          'KES',
        ).minor,
      ).toBe(total);
      await postJournal(office, journal({ lines }));
      for (const l of lines)
        expected.set(l.account, (expected.get(l.account) ?? 0n) + natural(l.account, l.side, l.amount.minor));
    }
    for (const s of await balances(reporter)) expect(s.balance, s.code).toBe(expected.get(s.code) ?? 0n);
  });

  it('handles the largest amount a bigint column can hold, and refuses one more', async () => {
    const max = 9_223_372_036_854_775_807n;
    // Its own accounts (USD), so the huge balance does not distort the other tests.
    await postJournal(
      office,
      journal({
        lines: [
          { account: '1110', side: 'debit', amount: money(max, 'USD') },
          { account: '2110', side: 'credit', amount: money(max, 'USD') },
        ],
      }),
    );
    expect(await verifyLedger(reporter)).toMatchObject({ ok: true });
    expect(outcome(await raw(doc([L('1100', 'debit', max + 1n), L('4100', 'credit', max + 1n)])))).not.toBe(
      'ok',
    );
  });
});

describe('the database refuses bad journals by itself (bypassing the code checks)', () => {
  it('unbalanced, one-sided, too few lines, unknown account, wrong currency, closed account, bad amount', async () => {
    const cases: [string, unknown, string][] = [
      ['unbalanced', doc([L('1100', 'debit', 100n), L('4100', 'credit', 99n)]), PG.INTEGRITY],
      ['only debits', doc([L('1100', 'debit', 100n), L('4100', 'debit', 100n)]), PG.INTEGRITY],
      ['one line', doc([L('1100', 'debit', 100n)]), PG.INTEGRITY],
      ['unknown account', doc([L('1100', 'debit', 100n), L('0000', 'credit', 100n)]), PG.INTEGRITY],
      [
        'wrong currency for account',
        doc([L('1100', 'debit', 100n, 'USD'), L('4100', 'credit', 100n, 'USD')]),
        PG.INTEGRITY,
      ],
      ['closed account', doc([L('9999', 'debit', 100n), L('4100', 'credit', 100n)]), PG.INTEGRITY],
      ['zero amount', doc([L('1100', 'debit', 0n), L('4100', 'credit', 0n)]), PG.CHECK],
      ['bad side', doc([L('1100', 'sideways', 100n), L('4100', 'credit', 100n)]), PG.CHECK],
      [
        'amount as a plain number (no type tag)',
        doc([{ account: '1100', side: 'debit', amount: 100, currency: 'KES' }, L('4100', 'credit', 100n)]),
        PG.INTEGRITY,
      ],
      ['missing fields', { key: 'raw-missing-1' }, PG.INTEGRITY],
      ['not json', 'not json at all', '22P02'],
    ];
    for (const [name, payload, code] of cases) expect(outcome(await raw(payload)), name).toBe(code);
    expect(await verifyLedger(reporter)).toMatchObject({ ok: true }); // none of that left a trace
  });

  it('wrong position, wrong predecessor, wrong hash', async () => {
    const good = doc([L('1100', 'debit', 100n), L('4100', 'credit', 100n)]);
    const h = (await head())!;
    expect(outcome(await raw(good, { seq: BigInt(h.seq) + 2n }))).toBe(PG.INTEGRITY);
    expect(outcome(await raw(good, { hash: 'f'.repeat(64) }))).toBe(PG.INTEGRITY);
    const text = canonical(good);
    expect(
      outcome(
        await tryStatement(db.owner, 'SELECT post_journal($1,$2,$3,$4)', [
          (BigInt(h.seq) + 1n).toString(),
          'a'.repeat(64),
          hashCanonical('a'.repeat(64), BigInt(h.seq) + 1n, text),
          text,
        ]),
      ),
    ).toBe(PG.INTEGRITY);
  });

  it('even direct inserts by the owner cannot leave an unbalanced journal (checked at commit)', async () => {
    const c = db.owner;
    await c.query('BEGIN');
    try {
      const h = (await head())!;
      const seq = BigInt(h.seq) + 1n;
      const text = canonical({
        key: 'sneaky-direct',
        memo: 'm',
        postedAt: AT.toISOString(),
        reversalOfKey: null,
        lines: [],
      });
      await c.query(
        "INSERT INTO journals (seq, idempotency_key, prev_hash, hash, payload_canonical, posted_at, memo) VALUES ($1,'sneaky-direct',$2,$3,$4,now(),'m')",
        [seq.toString(), h.hash, hashCanonical(h.hash, seq, text), text],
      );
      await c.query(
        "INSERT INTO ledger_entries VALUES ($1, 1, (SELECT id FROM ledger_accounts WHERE code='1100'), 'debit', 100, 'KES')",
        [seq.toString()],
      );
      await expect(c.query('COMMIT')).rejects.toMatchObject({ code: PG.INTEGRITY });
    } finally {
      await c.query('ROLLBACK').catch(() => undefined);
    }
  });
});

describe('nothing is ever edited', () => {
  it('journals and entries refuse update, delete and truncate, even for the owner', async () => {
    for (const sql of [
      'UPDATE journals SET memo = memo',
      'DELETE FROM journals',
      'TRUNCATE journals CASCADE',
      'UPDATE ledger_entries SET amount_minor = 1',
      'DELETE FROM ledger_entries',
      'TRUNCATE ledger_entries',
    ])
      expect(outcome(await tryStatement(db.owner, sql)), sql).toBe(PG.INTEGRITY);
  });

  it('an account keeps its code, type and currency, cannot be deleted, and can be closed', async () => {
    for (const sql of [
      "UPDATE ledger_accounts SET currency = 'USD' WHERE code = '1100'",
      "UPDATE ledger_accounts SET type = 'income' WHERE code = '1100'",
      "UPDATE ledger_accounts SET code = '1101' WHERE code = '1100'",
      "DELETE FROM ledger_accounts WHERE code = '5100'",
    ])
      expect(outcome(await tryStatement(db.owner, sql)), sql).toBe(PG.INTEGRITY);
    await db.owner.query(
      "INSERT INTO ledger_accounts (code, name, type, currency) VALUES ('7777', 'Temp', 'expense', 'KES')",
    );
    await db.owner.query(
      "UPDATE ledger_accounts SET active = false, name = 'Temp (closed)' WHERE code = '7777'",
    );
    await expect(
      postJournal(
        office,
        journal({
          lines: [
            { account: '7777', side: 'debit', amount: kes(5) },
            { account: '1100', side: 'credit', amount: kes(5) },
          ],
        }),
      ),
    ).rejects.toMatchObject({ code: PG.INTEGRITY });
  });
});

describe('corrections by reversal', () => {
  it('an exact mirror cancels the original, a second reversal is refused, a non-mirror is refused', async () => {
    const orig = journal({
      key: 'wrong-booking-1',
      lines: [
        { account: '1100', side: 'debit', amount: kes(2500n) },
        { account: '5100', side: 'credit', amount: kes(1000n) },
        { account: '4100', side: 'credit', amount: kes(1500n) },
      ],
    });
    await postJournal(office, orig);
    const before = Object.fromEntries((await balances(reporter)).map((b) => [b.code, b.balance]));
    const rev = await mirrorOf(office, 'wrong-booking-1', {
      key: 'wrong-booking-1-reversal',
      memo: 'reverse wrong booking',
      postedAt: AT,
    });
    await postJournal(office, rev);
    const after = Object.fromEntries((await balances(reporter)).map((b) => [b.code, b.balance]));
    expect(after['1100']).toBe(before['1100']! - 2500n);
    expect(after['5100']).toBe(before['5100']! + 1000n);
    expect(after['4100']).toBe(before['4100']! - 1500n);
    await expect(postJournal(office, { ...rev, key: 'wrong-booking-1-reversal-2' })).rejects.toMatchObject({
      code: PG.UNIQUE,
    });
    await postJournal(office, journal({ key: 'orig-for-partial-1' }));
    const partial = await mirrorOf(office, 'orig-for-partial-1', {
      key: 'partial-reversal-1',
      memo: 'x',
      postedAt: AT,
    });
    await expect(
      postJournal(office, {
        ...partial,
        lines: [
          { ...partial.lines[0]!, amount: kes(4999n) },
          { ...partial.lines[1]!, amount: kes(4999n) },
        ],
      }),
    ).rejects.toMatchObject({ code: PG.INTEGRITY });
    await expect(
      postJournal(office, { ...partial, key: 'rev-of-nothing-1', reversalOfKey: 'no-such-journal' }),
    ).rejects.toMatchObject({ code: PG.INTEGRITY });
    await expect(
      mirrorOf(office, 'no-such-journal', { key: 'x'.repeat(10), memo: 'x', postedAt: AT }),
    ).rejects.toThrow(LedgerError);
  });
});

describe('privileges', () => {
  it('the reporter reads but cannot post or write; nobody can write the tables directly', async () => {
    await expect(postJournal(reporter, journal())).rejects.toMatchObject({ code: PG.DENIED });
    for (const pool of [office, worker, reporter]) {
      await expect(
        pool.query(
          "INSERT INTO journals (seq, idempotency_key, prev_hash, hash, payload_canonical, posted_at, memo) VALUES (1,'xxxxxxxx','a','b','{}',now(),'m')",
        ),
      ).rejects.toMatchObject({ code: PG.DENIED });
      await expect(
        pool.query("INSERT INTO ledger_entries VALUES (1,1,gen_random_uuid(),'debit',1,'KES')"),
      ).rejects.toMatchObject({ code: PG.DENIED });
    }
    await expect(
      worker.query(
        "INSERT INTO ledger_accounts (code, name, type, currency) VALUES ('8888','x','asset','KES')",
      ),
    ).rejects.toMatchObject({ code: PG.DENIED });
    await expect(office.query("UPDATE ledger_accounts SET currency = 'USD'")).rejects.toMatchObject({
      code: PG.DENIED,
    });
    expect((await reporter.query('SELECT count(*)::int AS n FROM journals')).rows[0].n).toBeGreaterThan(0);
  });
});

describe('what a person with full database access can and cannot hide', () => {
  const off = () =>
    db.owner.query(
      'ALTER TABLE ledger_entries DISABLE TRIGGER USER; ALTER TABLE journals DISABLE TRIGGER USER',
    );
  const on = () =>
    db.owner.query(
      'ALTER TABLE ledger_entries ENABLE TRIGGER USER; ALTER TABLE journals ENABLE TRIGGER USER',
    );

  it('changing a stored amount, the hashed text, or removing the newest journals is found', async () => {
    const last = (await head())!;
    const anchor: ChainHead = { seq: BigInt(last.seq), hash: last.hash };
    expect(await verifyLedger(reporter, { anchor })).toMatchObject({ ok: true });

    await off();
    try {
      const { rows } = await db.owner.query(
        "SELECT journal_seq, line, amount_minor FROM ledger_entries WHERE journal_seq = 3 AND side = 'debit' LIMIT 1",
      );
      await db.owner.query(
        'UPDATE ledger_entries SET amount_minor = amount_minor + 1 WHERE journal_seq = $1 AND line = $2',
        [rows[0].journal_seq, rows[0].line],
      );
      expect(await verifyLedger(reporter)).toMatchObject({
        ok: false,
        problem: expect.stringMatching(/stored lines differ|out by/),
      });
      await db.owner.query(
        'UPDATE ledger_entries SET amount_minor = $3 WHERE journal_seq = $1 AND line = $2',
        [rows[0].journal_seq, rows[0].line, rows[0].amount_minor],
      );
      expect(await verifyLedger(reporter)).toMatchObject({ ok: true });

      const text = (await db.owner.query('SELECT payload_canonical FROM journals WHERE seq = 4')).rows[0]
        .payload_canonical as string;
      await db.owner.query(
        "UPDATE journals SET payload_canonical = replace(payload_canonical, 'test', 'forged') WHERE seq = 4",
      );
      expect(await verifyLedger(reporter)).toMatchObject({
        ok: false,
        problem: expect.stringContaining('hash_mismatch'),
      });
      await db.owner.query('UPDATE journals SET payload_canonical = $1 WHERE seq = 4', [text]);
      expect(await verifyLedger(reporter)).toMatchObject({ ok: true });

      // Change BOTH sides of a journal by the same amount: the books still balance, so only comparing the stored lines
      // with the text that was hashed can notice.
      const pair = (
        await db.owner.query(
          'SELECT journal_seq, line, amount_minor FROM ledger_entries WHERE journal_seq = 5 ORDER BY line',
        )
      ).rows;
      await db.owner.query('UPDATE ledger_entries SET amount_minor = amount_minor + 7 WHERE journal_seq = 5');
      expect(await verifyLedger(reporter)).toMatchObject({
        ok: false,
        problem: expect.stringContaining('stored lines differ'),
      });
      for (const e of pair)
        await db.owner.query(
          'UPDATE ledger_entries SET amount_minor = $3 WHERE journal_seq = $1 AND line = $2',
          [e.journal_seq, e.line, e.amount_minor],
        );
      expect(await verifyLedger(reporter)).toMatchObject({ ok: true });

      // A journal whose lines match its hashed text but do not balance (written by someone who switched the guards off).
      const h2 = (await head())!;
      const seq2 = BigInt(h2.seq) + 1n;
      const lopsided = canonical({
        key: 'lopsided-journal',
        memo: 'm',
        postedAt: AT.toISOString(),
        reversalOfKey: null,
        lines: [L('1100', 'debit', 900n), L('4100', 'credit', 800n)],
      });
      await db.owner.query(
        "INSERT INTO journals (seq, idempotency_key, prev_hash, hash, payload_canonical, posted_at, memo) VALUES ($1,'lopsided-journal',$2,$3,$4,now(),'m')",
        [seq2.toString(), h2.hash, hashCanonical(h2.hash, seq2, lopsided), lopsided],
      );
      await db.owner.query(
        "INSERT INTO ledger_entries VALUES ($1,1,(SELECT id FROM ledger_accounts WHERE code='1100'),'debit',900,'KES'), ($1,2,(SELECT id FROM ledger_accounts WHERE code='4100'),'credit',800,'KES')",
        [seq2.toString()],
      );
      expect(await verifyLedger(reporter)).toMatchObject({
        ok: false,
        problem: expect.stringContaining('trial balance is out by'),
      });
      await db.owner.query('DELETE FROM ledger_entries WHERE journal_seq = $1', [seq2.toString()]);
      await db.owner.query('DELETE FROM journals WHERE seq = $1', [seq2.toString()]);
      expect(await verifyLedger(reporter)).toMatchObject({ ok: true });

      // Removing the newest journal, fully and consistently (entries first), looks fine alone but not against the anchor.
      const saved = (await db.owner.query('SELECT * FROM journals WHERE seq = $1', [last.seq])).rows[0];
      const savedLines = (
        await db.owner.query('SELECT * FROM ledger_entries WHERE journal_seq = $1', [last.seq])
      ).rows;
      await db.owner.query('DELETE FROM ledger_entries WHERE journal_seq = $1', [last.seq]);
      await db.owner.query('DELETE FROM journals WHERE seq = $1', [last.seq]);
      expect(await verifyLedger(reporter)).toMatchObject({ ok: true });
      expect(await verifyLedger(reporter, { anchor })).toMatchObject({
        ok: false,
        problem: expect.stringContaining('truncated'),
      });
      await db.owner.query(
        'INSERT INTO journals SELECT * FROM jsonb_populate_record(NULL::journals, $1::jsonb)',
        [JSON.stringify(saved)],
      );
      for (const e of savedLines)
        await db.owner.query(
          'INSERT INTO ledger_entries SELECT * FROM jsonb_populate_record(NULL::ledger_entries, $1::jsonb)',
          [JSON.stringify(e)],
        );
    } finally {
      await on();
    }
    expect(await verifyLedger(reporter, { anchor })).toMatchObject({ ok: true });
  });
});
