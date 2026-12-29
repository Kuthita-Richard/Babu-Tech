import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  GENESIS,
  CanonicalError,
  canonical,
  generateSigningKeys,
  hashCanonical,
  localSigner,
  verifyCheckpoint,
  type ChainHead,
} from '@co/chain';
import { createPool } from '@co/sql';
import { PG, attempt, makeTestDatabase, outcome, tryStatement } from '@co/sql/testing';
import { appendAudit, verifyAuditLog, writeCheckpoint, type AuditEvent } from '../src/index.ts';

const root = join(import.meta.dirname, '..', '..', '..', 'db');
let db: Awaited<ReturnType<typeof makeTestDatabase>>;
let writer: pg.Pool;
let verifier: pg.Pool;
let reader: pg.Pool;

beforeAll(async () => {
  db = await makeTestDatabase({
    migrationsDir: join(root, 'audit', 'migrations'),
    rolesFile: join(root, 'roles.sql'),
  });
  writer = createPool({
    connectionString: await db.login('co_audit_writer'),
    applicationName: 'writer',
    max: 12,
  });
  verifier = createPool({
    connectionString: await db.login('co_audit_verifier'),
    applicationName: 'verifier',
  });
  reader = createPool({ connectionString: await db.login('co_audit_reader'), applicationName: 'reader' });
});
afterAll(async () => {
  await Promise.all([writer.end(), verifier.end(), reader.end()]);
  await db.drop();
});

const event = (n: number, extra: Partial<AuditEvent> = {}): AuditEvent => ({
  actor: `staff:${n % 3}`,
  action: n % 2 ? 'loan.approved' : 'session.opened',
  subject: { type: 'loan', id: `L${n}` },
  requestId: `req-${n}`,
  at: '2030-01-01T00:00:00.000Z',
  detail: { amount: n, note: `n${n}` },
  ...extra,
});

describe('writing and verifying', () => {
  it('records events in order and the whole log verifies', async () => {
    let head: ChainHead | undefined;
    for (let i = 1; i <= 30; i++) head = await appendAudit(writer, event(i));
    expect(head?.seq).toBe(30n);
    const result = await verifyAuditLog(verifier, { pageSize: 7 }); // several pages
    expect(result).toMatchObject({ ok: true, head: { seq: 30n } });
  });

  it('many writers at once still produce one gapless chain', async () => {
    await Promise.all(
      Array.from({ length: 10 }, (_, w) =>
        (async () => {
          for (let i = 0; i < 5; i++) await appendAudit(writer, event(1000 + w * 10 + i));
        })(),
      ),
    );
    const { rows } = await reader.query(
      'SELECT count(*)::int AS n, max(seq)::int AS top, min(seq)::int AS bottom FROM audit_log',
    );
    expect(rows[0]).toEqual({ n: 80, top: 80, bottom: 1 });
    expect((await verifyAuditLog(verifier)).ok).toBe(true);
  });

  it('refuses a value that has no single canonical form, before touching the database', async () => {
    const count = async () =>
      (await reader.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n as number;
    const before = await count();
    await expect(appendAudit(writer, { ...event(1), detail: { bad: undefined as never } })).rejects.toThrow(
      CanonicalError,
    );
    expect(await count()).toBe(before);
  });

  it('searchable columns come from the hashed text and cannot be set separately', async () => {
    const { rows } = await reader.query(
      "SELECT actor, action, subject_type, subject_id, request_id FROM audit_log WHERE subject_id = 'L7'",
    );
    expect(rows[0]).toEqual({
      actor: 'staff:1',
      action: 'loan.approved',
      subject_type: 'loan',
      subject_id: 'L7',
      request_id: 'req-7',
    });
    const r = await tryStatement(
      db.owner,
      "INSERT INTO audit_log (seq, prev_hash, hash, payload_canonical, actor) VALUES (999, 'x', 'y', '{}', 'forged')",
    );
    expect(outcome(r)).not.toBe('ok');
  });
});

describe('the database refuses what is not the next link', () => {
  const head = async () =>
    (await verifier.query('SELECT seq, hash FROM audit_head()')).rows[0] as { seq: string; hash: string };
  const insert = (seq: bigint, prev: string, text: string, hash?: string) =>
    tryStatement(
      db.owner,
      'INSERT INTO audit_log (seq, prev_hash, hash, payload_canonical) VALUES ($1,$2,$3,$4)',
      [seq.toString(), prev, hash ?? hashCanonical(prev, seq, text), text],
    );
  const good = canonical(event(1));

  it('wrong number, wrong predecessor, repeated number, and a restart from genesis', async () => {
    const h = await head();
    const next = BigInt(h.seq) + 1n;
    expect(outcome(await insert(next + 1n, h.hash, good))).toBe(PG.INTEGRITY);
    expect(outcome(await insert(next, 'a'.repeat(64), good))).toBe(PG.INTEGRITY);
    // The chain guard answers before the primary key does: a repeated number is refused as "not the next link".
    expect(outcome(await insert(BigInt(h.seq), h.hash, good))).toBe(PG.INTEGRITY);
    expect(outcome(await insert(1n, GENESIS, good))).toBe(PG.INTEGRITY);
    expect(outcome(await insert(next, h.hash, good))).toBe('ok'); // and the right one is accepted
  });

  it('refuses malformed rows: bad hash text, non-JSON, missing required keys, oversize', async () => {
    const h = await head();
    const next = BigInt(h.seq) + 1n;
    // The guard checks the hash against the content before the column's format check gets a turn; either way it is refused.
    expect(outcome(await insert(next, h.hash, good, 'not-a-hash'))).toBe(PG.INTEGRITY);
    expect(outcome(await insert(next, h.hash, 'not json'))).toBe('22P02');
    expect(outcome(await insert(next, h.hash, canonical({ actor: 'x' })))).toBe(PG.CHECK);
    expect(outcome(await insert(next, h.hash, canonical({ ...event(1), pad: 'x'.repeat(70_000) })))).toBe(
      PG.CHECK,
    );
    expect(outcome(await insert(next, h.hash, '[]'))).toBe(PG.CHECK);
  });
});

/** Runs one statement as a group role inside a transaction that is always rolled back. */
async function asRole(role: string, sql: string, params: unknown[] = []) {
  await db.owner.query('BEGIN');
  try {
    await db.owner.query(`SET LOCAL ROLE ${pg.escapeIdentifier(role)}`);
    return await attempt(db.owner, sql, params);
  } finally {
    await db.owner.query('ROLLBACK');
  }
}

describe('the database recomputes the hash itself', () => {
  it('computes exactly what the TypeScript chain code computes', async () => {
    for (const [prev, seq, text] of [
      [GENESIS, 1n, '{"a":1}'],
      ['ab'.repeat(32), 99n, canonical({ n: 5n, s: 'é😀', d: new Date(0) })],
      ['0'.repeat(64), 123456789012n, '{}'],
    ] as const) {
      const { rows } = await db.owner.query('SELECT chain_hash($1, $2, $3) AS h', [
        prev,
        seq.toString(),
        text,
      ]);
      expect(rows[0].h).toBe(hashCanonical(prev, seq, text));
    }
  });

  it('refuses a well-formed but wrong hash, even from the owner', async () => {
    const { rows } = await db.owner.query('SELECT seq, hash FROM audit_head()');
    const next = BigInt(rows[0].seq) + 1n;
    const text = canonical(event(1));
    const wrong = hashCanonical(rows[0].hash, next, text + ' ');
    const r = await tryStatement(
      db.owner,
      'INSERT INTO audit_log (seq, prev_hash, hash, payload_canonical) VALUES ($1,$2,$3,$4)',
      [next.toString(), rows[0].hash, wrong, text],
    );
    expect(outcome(r)).toBe(PG.INTEGRITY);
  });
});

describe('privileges and immutability (two separate layers)', () => {
  it('the writer can add and see only the head: no reads, no changes', async () => {
    expect((await writer.query('SELECT seq FROM audit_head()')).rows).toHaveLength(1);
    for (const sql of [
      'SELECT * FROM audit_log',
      'UPDATE audit_log SET hash = hash',
      'DELETE FROM audit_log',
      'TRUNCATE audit_log',
      'SELECT * FROM audit_checkpoints',
    ])
      expect(outcome(await asRole('co_audit_writer', sql)), sql).toBe(PG.DENIED);
  });

  it('the reader and verifier cannot change anything', async () => {
    for (const role of ['co_audit_reader', 'co_audit_verifier'])
      for (const sql of [
        'UPDATE audit_log SET hash = hash',
        'DELETE FROM audit_log',
        'TRUNCATE audit_log',
        'DELETE FROM audit_checkpoints',
      ])
        expect(outcome(await asRole(role, sql)), `${role}: ${sql}`).toBe(PG.DENIED);
    const insertCp =
      "INSERT INTO audit_checkpoints (from_seq,to_seq,root,head_hash,key_id,signature,created_at) VALUES (1,1,repeat('a',64),repeat('a',64),'k',decode(repeat('00',64),'hex'),now())";
    expect(outcome(await asRole('co_audit_reader', insertCp))).toBe(PG.DENIED);
    expect(outcome(await asRole('co_audit_writer', insertCp))).toBe(PG.DENIED);
  });

  it('even the owner (a superuser) is stopped by the triggers: update, delete, truncate', async () => {
    for (const sql of [
      'UPDATE audit_log SET recorded_at = now()',
      'DELETE FROM audit_log WHERE seq = 1',
      'TRUNCATE audit_log',
    ])
      expect(outcome(await tryStatement(db.owner, sql)), sql).toBe(PG.INTEGRITY);
  });
});

describe('what an attacker with full database access can and cannot hide', () => {
  /** Disables the guard triggers as the owner would have to, does something, and puts them back. */
  async function asAttacker<T>(work: () => Promise<T>): Promise<T> {
    await db.owner.query('ALTER TABLE audit_log DISABLE TRIGGER USER');
    try {
      return await work();
    } finally {
      await db.owner.query('ALTER TABLE audit_log ENABLE TRIGGER USER');
    }
  }
  const snapshot = async () =>
    (await db.owner.query('SELECT seq, hash, prev_hash, payload_canonical FROM audit_log ORDER BY seq')).rows;

  it('an edited entry is found at exactly that entry; the same edit undone verifies again', async () => {
    const [orig] = (await db.owner.query('SELECT payload_canonical FROM audit_log WHERE seq = 10')).rows;
    await asAttacker(() =>
      db.owner.query(
        "UPDATE audit_log SET payload_canonical = replace(payload_canonical, 'L10', 'L99') WHERE seq = 10",
      ),
    );
    expect(await verifyAuditLog(verifier)).toEqual({ ok: false, reason: 'hash_mismatch', at: 10n });
    await asAttacker(() =>
      db.owner.query('UPDATE audit_log SET payload_canonical = $1 WHERE seq = 10', [orig.payload_canonical]),
    );
    expect((await verifyAuditLog(verifier)).ok).toBe(true);
  });

  it('a removed entry in the middle is a gap', async () => {
    const rows = await snapshot();
    const gone = rows.find((r) => r.seq === '20');
    await asAttacker(() => db.owner.query('DELETE FROM audit_log WHERE seq = 20'));
    expect(await verifyAuditLog(verifier)).toMatchObject({ ok: false, reason: 'sequence_gap', at: 21n });
    await asAttacker(() =>
      db.owner.query('INSERT INTO audit_log (seq, prev_hash, hash, payload_canonical) VALUES ($1,$2,$3,$4)', [
        gone.seq,
        gone.prev_hash,
        gone.hash,
        gone.payload_canonical,
      ]),
    );
    expect((await verifyAuditLog(verifier)).ok).toBe(true);
  });

  it('cutting off the newest entries, or rebuilding the whole chain, is invisible alone but caught by an earlier anchor', async () => {
    const rows = await snapshot();
    const last = rows.at(-1);
    const anchor: ChainHead = { seq: BigInt(last.seq), hash: last.hash };

    await asAttacker(() => db.owner.query('DELETE FROM audit_log WHERE seq > 70'));
    expect((await verifyAuditLog(verifier)).ok).toBe(true); // looks perfect on its own
    expect(await verifyAuditLog(verifier, { anchor })).toMatchObject({ ok: false, reason: 'truncated' });

    // Rebuild: rewrite entry 5 and recompute every hash after it, consistently.
    await asAttacker(async () => {
      await db.owner.query('DELETE FROM audit_log');
      let prev = GENESIS;
      for (const r of rows) {
        const text = r.seq === '5' ? r.payload_canonical.replace('L5', 'L-FORGED') : r.payload_canonical;
        const seq = BigInt(r.seq);
        const hash = hashCanonical(prev, seq, text);
        await db.owner.query(
          'INSERT INTO audit_log (seq, prev_hash, hash, payload_canonical) VALUES ($1,$2,$3,$4)',
          [seq.toString(), prev, hash, text],
        );
        prev = hash;
      }
    });
    expect((await verifyAuditLog(verifier)).ok).toBe(true);
    expect(await verifyAuditLog(verifier, { anchor })).toMatchObject({ ok: false, reason: 'rewritten' });

    // Put the original back so later tests see the true log.
    await asAttacker(async () => {
      await db.owner.query('DELETE FROM audit_log');
      for (const r of rows)
        await db.owner.query(
          'INSERT INTO audit_log (seq, prev_hash, hash, payload_canonical) VALUES ($1,$2,$3,$4)',
          [r.seq, r.prev_hash, r.hash, r.payload_canonical],
        );
    });
    expect(await verifyAuditLog(verifier, { anchor })).toMatchObject({ ok: true });
  });
});

describe('signed checkpoints', () => {
  const keys = generateSigningKeys();

  it('stores a signed checkpoint that verifies, and refuses a second one for the same position', async () => {
    const written = await writeCheckpoint(
      verifier,
      localSigner('key-1', keys.privateKeyPem),
      new Date('2030-01-02T00:00:00Z'),
    );
    expect(written?.toSeq).toBe(80n);
    const { rows } = await reader.query('SELECT * FROM audit_checkpoints');
    expect(rows).toHaveLength(1);
    const cp = {
      fromSeq: BigInt(rows[0].from_seq),
      toSeq: BigInt(rows[0].to_seq),
      root: rows[0].root,
      headHash: rows[0].head_hash,
      createdAt: rows[0].created_at as Date,
    };
    expect(verifyCheckpoint(keys.publicKeyPem, cp, rows[0].signature)).toBe(true);
    expect(verifyCheckpoint(keys.publicKeyPem, { ...cp, toSeq: 79n }, rows[0].signature)).toBe(false);
    await expect(
      writeCheckpoint(verifier, localSigner('key-1', keys.privateKeyPem), new Date()),
    ).rejects.toMatchObject({ code: PG.UNIQUE });
  });

  it('refuses a checkpoint that does not match the entry it names, and cannot be edited or removed', async () => {
    const sig = "decode(repeat('ab',64),'hex')";
    const forged = `INSERT INTO audit_checkpoints (from_seq,to_seq,root,head_hash,key_id,signature,created_at) VALUES (1,79,repeat('a',64),repeat('b',64),'k',${sig},now())`;
    expect(outcome(await tryStatement(db.owner, forged))).toBe(PG.INTEGRITY);
    for (const sql of [
      'UPDATE audit_checkpoints SET root = root',
      'DELETE FROM audit_checkpoints',
      'TRUNCATE audit_checkpoints',
    ])
      expect(outcome(await tryStatement(db.owner, sql)), sql).toBe(PG.INTEGRITY);
  });

  it('returns null when there is nothing to checkpoint', async () => {
    const fresh = await makeTestDatabase({
      migrationsDir: join(root, 'audit', 'migrations'),
      rolesFile: join(root, 'roles.sql'),
    });
    const p = createPool({ connectionString: await fresh.login('co_audit_verifier'), applicationName: 'v' });
    expect(await writeCheckpoint(p, localSigner('k', keys.privateKeyPem), new Date())).toBeNull();
    expect(await verifyAuditLog(p)).toEqual({ ok: true, head: null });
    await p.end();
    await fresh.drop();
  });
});
