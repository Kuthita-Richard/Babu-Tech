import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '@co/sql';
import { PG, makeTestDatabase, outcome } from '@co/sql/testing';
import {
  accountForSession,
  advance,
  commit,
  createDraft,
  endSession,
  getSubmission,
  issueCode,
  listSubmissions,
  markImported,
  myAccount,
  myView,
  placeHold,
  project,
  pullCommitted,
  signIn,
  timeline,
  updateDraft,
  withAccount,
} from '../src/index.ts';

const root = join(import.meta.dirname, '..', '..', '..', 'db');
let db: Awaited<ReturnType<typeof makeTestDatabase>>;
let customer: pg.Pool;
let worker: pg.Pool;

const h = (label: string) => createHash('sha256').update(label).digest();
const token = () => randomBytes(32);
const code = (c: string) => h(`code:${c}`);
let n = 0;
const emailTarget = () => {
  const email = `c${++n}-${randomBytes(3).toString('hex')}@example.test`;
  return { email, target: h(`t:${email}`) };
};

/** A signed-in customer with one issued-then-used code. */
async function newCustomer() {
  const { email, target } = emailTarget();
  await issueCode(customer, { targetHash: target, codeHash: code('111111'), purpose: 'signin' });
  const tok = token();
  const id = await signIn(customer, { targetHash: target, codeHash: code('111111'), email, tokenHash: tok });
  if (!id) throw new Error('sign-in failed in setup');
  return { id, email, target, tok };
}
const ownerQ = (sql: string, params: unknown[] = []) => db.owner.query(sql, params);

async function as(
  pool: pg.Pool,
  role: 'customer' | 'worker',
  sql: string,
  params: unknown[] = [],
  account?: string,
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (account) await client.query("SELECT set_config('app.account_id', $1, true)", [account]);
    await client.query('SAVEPOINT s');
    try {
      const r = await client.query(sql, params);
      await client.query('RELEASE SAVEPOINT s');
      await client.query('COMMIT');
      return { ok: true as const, rows: r.rows, rowCount: r.rowCount };
    } catch (e) {
      await client.query('ROLLBACK');
      return {
        ok: false as const,
        code: (e as { code?: string }).code ?? 'unknown',
        message: (e as Error).message,
      };
    }
  } finally {
    client.release();
  }
}
const code_ = (r: string | { ok: boolean; code?: string }) =>
  typeof r === 'string' ? r : r.ok ? 'ok' : r.code;

beforeAll(async () => {
  db = await makeTestDatabase({
    migrationsDir: join(root, 'front', 'migrations'),
    rolesFile: join(root, 'roles.sql'),
  });
  customer = createPool({
    connectionString: await db.login('co_front_customer'),
    applicationName: 'customer',
    max: 25,
  });
  worker = createPool({
    connectionString: await db.login('co_front_worker'),
    applicationName: 'worker',
    max: 10,
  });
});
afterAll(async () => {
  await Promise.all([customer.end(), worker.end()]);
  await db.drop();
});

describe('one-time codes and sign-in', () => {
  it('issues a code, then holds off inside the cooldown, and stops at the hourly cap', async () => {
    const { target } = emailTarget();
    expect(await issueCode(customer, { targetHash: target, codeHash: code('1'), purpose: 'signin' })).toBe(
      true,
    );
    expect(await issueCode(customer, { targetHash: target, codeHash: code('2'), purpose: 'signin' })).toBe(
      false,
    ); // cooldown
    const results: boolean[] = [];
    for (let i = 0; i < 8; i++)
      results.push(
        await issueCode(customer, {
          targetHash: target,
          codeHash: code(`x${i}`),
          purpose: 'signin',
          cooldownSeconds: 0,
        }),
      );
    expect(results.filter(Boolean)).toHaveLength(4); // 1 earlier + 4 = 5 in the hour
  });

  it('signs in, creates the account on first use, and the session works until ended', async () => {
    const c = await newCustomer();
    expect(await accountForSession(customer, c.tok)).toBe(c.id);
    expect(await accountForSession(customer, token())).toBeNull();
    await endSession(customer, c.tok);
    expect(await accountForSession(customer, c.tok)).toBeNull();
    const row = (await ownerQ('SELECT email, status FROM accounts WHERE id = $1', [c.id])).rows[0];
    expect(row).toEqual({ email: c.email, status: 'active' });
  });

  it('a code works once; replay, wrong code, wrong target, and older codes all fail the same way', async () => {
    const { email, target } = emailTarget();
    await issueCode(customer, { targetHash: target, codeHash: code('A'), purpose: 'signin' });
    expect(
      await signIn(customer, { targetHash: target, codeHash: code('B'), email, tokenHash: token() }),
    ).toBeNull(); // wrong
    expect(
      await signIn(customer, { targetHash: h('other'), codeHash: code('A'), email, tokenHash: token() }),
    ).toBeNull(); // other target
    expect(
      await signIn(customer, { targetHash: target, codeHash: code('A'), email, tokenHash: token() }),
    ).not.toBeNull();
    expect(
      await signIn(customer, { targetHash: target, codeHash: code('A'), email, tokenHash: token() }),
    ).toBeNull(); // replay
    await issueCode(customer, {
      targetHash: target,
      codeHash: code('C'),
      purpose: 'signin',
      cooldownSeconds: 0,
    });
    await issueCode(customer, {
      targetHash: target,
      codeHash: code('D'),
      purpose: 'signin',
      cooldownSeconds: 0,
    });
    expect(
      await signIn(customer, { targetHash: target, codeHash: code('C'), email, tokenHash: token() }),
    ).toBeNull(); // not the newest
    expect(
      await signIn(customer, { targetHash: target, codeHash: code('D'), email, tokenHash: token() }),
    ).not.toBeNull();
  });

  it('five wrong guesses kill the code, even for the right answer afterwards', async () => {
    const { email, target } = emailTarget();
    await issueCode(customer, { targetHash: target, codeHash: code('RIGHT'), purpose: 'signin' });
    for (let i = 0; i < 5; i++)
      expect(
        await signIn(customer, { targetHash: target, codeHash: code(`bad${i}`), email, tokenHash: token() }),
      ).toBeNull();
    expect(
      await signIn(customer, { targetHash: target, codeHash: code('RIGHT'), email, tokenHash: token() }),
    ).toBeNull();
    expect(
      (await ownerQ('SELECT attempts FROM otp_codes WHERE target_hash = $1', [target])).rows[0].attempts,
    ).toBe(5);
  });

  it('an expired code fails', async () => {
    const { email, target } = emailTarget();
    await issueCode(customer, { targetHash: target, codeHash: code('E'), purpose: 'signin' });
    await ownerQ(
      "UPDATE otp_codes SET created_at = now() - interval '20 minutes', expires_at = now() - interval '10 minutes' WHERE target_hash = $1",
      [target],
    );
    expect(
      await signIn(customer, { targetHash: target, codeHash: code('E'), email, tokenHash: token() }),
    ).toBeNull();
  });

  it('refuses the wrong destination shape: both, or neither, of email and phone', async () => {
    const { email, target } = emailTarget();
    await issueCode(customer, { targetHash: target, codeHash: code('F'), purpose: 'signin' });
    expect(
      await signIn(customer, {
        targetHash: target,
        codeHash: code('F'),
        email,
        phone: '+254700000001',
        tokenHash: token(),
      }),
    ).toBeNull();
    expect(
      await signIn(customer, { targetHash: target, codeHash: code('F'), tokenHash: token() }),
    ).toBeNull();
    expect(
      await signIn(customer, { targetHash: target, codeHash: code('F'), email, tokenHash: token() }),
    ).not.toBeNull(); // the code was not spent by those
  });

  it('a locked account cannot sign in (and the code is spent); sessions of a locked account stop', async () => {
    const c = await newCustomer();
    await ownerQ("UPDATE accounts SET status = 'locked' WHERE id = $1", [c.id]);
    expect(await accountForSession(customer, c.tok)).toBeNull();
    await issueCode(customer, {
      targetHash: c.target,
      codeHash: code('L'),
      purpose: 'signin',
      cooldownSeconds: 0,
    });
    expect(
      await signIn(customer, {
        targetHash: c.target,
        codeHash: code('L'),
        email: c.email,
        tokenHash: token(),
      }),
    ).toBeNull();
  });

  it('sessions end by idle time and by absolute time, and a revoked one cannot be revived', async () => {
    const c = await newCustomer();
    await ownerQ("UPDATE sessions SET last_seen_at = now() - interval '2 days' WHERE account_id = $1", [
      c.id,
    ]);
    expect(await accountForSession(customer, c.tok)).toBeNull();
    const d = await newCustomer();
    await ownerQ(
      "UPDATE sessions SET created_at = now() - interval '8 days', expires_at = now() - interval '1 day' WHERE account_id = $1",
      [d.id],
    );
    expect(await accountForSession(customer, d.tok)).toBeNull();
    const e = await newCustomer();
    await endSession(customer, e.tok);
    const r = await ownerQ('UPDATE sessions SET revoked_at = NULL WHERE account_id = $1', [e.id]).then(
      () => 'ok',
      (x: { code: string }) => x.code,
    );
    expect(r).toBe(PG.INTEGRITY);
  });

  it('RACE: ten parallel attempts with the right code make exactly one session', async () => {
    const { email, target } = emailTarget();
    await issueCode(customer, { targetHash: target, codeHash: code('R'), purpose: 'signin' });
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        signIn(customer, { targetHash: target, codeHash: code('R'), email, tokenHash: token() }),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(
      (await ownerQ('SELECT count(*)::int AS n FROM accounts WHERE email = $1', [email])).rows[0].n,
    ).toBe(1);
  });

  it('RACE: thirty parallel wrong guesses count exactly five attempts', async () => {
    const { email, target } = emailTarget();
    await issueCode(customer, { targetHash: target, codeHash: code('S'), purpose: 'signin' });
    await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        signIn(customer, { targetHash: target, codeHash: code(`w${i}`), email, tokenHash: token() }),
      ),
    );
    expect(
      (await ownerQ('SELECT attempts FROM otp_codes WHERE target_hash = $1', [target])).rows[0].attempts,
    ).toBe(5);
    expect(
      await signIn(customer, { targetHash: target, codeHash: code('S'), email, tokenHash: token() }),
    ).toBeNull();
  });

  it('the customer role cannot read or write accounts, codes or sessions directly; the worker cannot sign anyone in', async () => {
    for (const sql of [
      'SELECT * FROM accounts',
      'SELECT * FROM otp_codes',
      'SELECT * FROM sessions',
      "UPDATE accounts SET status = 'active'",
      "INSERT INTO accounts (email) VALUES ('x@y.zz')",
      'DELETE FROM sessions',
    ])
      expect(code_(await as(customer, 'customer', sql)), sql).toBe(PG.DENIED);
    expect(
      code_(
        await as(worker, 'worker', 'SELECT sign_in($1,$2,$3,NULL,$4,NULL,5,100)', [
          h('a'),
          h('b'),
          'a@b.cc',
          token(),
        ]),
      ),
    ).toBe(PG.DENIED);
    expect(code_(await as(worker, 'worker', 'SELECT * FROM accounts'))).toBe(PG.DENIED);
  });

  it('a customer sees only their own account details', async () => {
    const [a, b] = [await newCustomer(), await newCustomer()];
    const seenByA = await withAccount(customer, a.id, 'customer', (c) => myAccount(c));
    expect(seenByA).toMatchObject({ id: a.id, email: a.email });
    const nobody = await as(customer, 'customer', 'SELECT * FROM my_account');
    expect(nobody.ok && nobody.rows).toEqual([]);
    const malformed = await as(
      customer,
      'customer',
      'SELECT * FROM my_account',
      [],
      "not-a-uuid'; DROP TABLE accounts; --",
    );
    expect(malformed.ok && malformed.rows).toEqual([]);
    void b;
  });
});

describe('row-level security: customers cannot see or touch each other', () => {
  it('lists only own drafts, cannot read, edit or attach to another customer, and sees nothing without an identity', async () => {
    const [a, b] = [await newCustomer(), await newCustomer()];
    const draftA = await withAccount(customer, a.id, 'customer', (c) =>
      createDraft(c, a.id, 'rental', 1, { vehicle: 'v1' }),
    );
    await withAccount(customer, b.id, 'customer', (c) => createDraft(c, b.id, 'loan', 1, { amount: '5000' }));

    expect(
      (await withAccount(customer, a.id, 'customer', (c) => listSubmissions(c))).map((s) => s.line),
    ).toEqual(['rental']);
    expect(await withAccount(customer, b.id, 'customer', (c) => getSubmission(c, draftA.id))).toBeNull();
    expect(
      await withAccount(customer, b.id, 'customer', (c) =>
        updateDraft(c, draftA.id, { vehicle: 'hijacked' }),
      ),
    ).toBe(false);
    expect((await getOwner(draftA.id)).payload).toEqual({ vehicle: 'v1' });

    // Forging someone else's account id on insert is refused by the policy.
    expect(
      code_(
        await as(
          customer,
          'customer',
          "INSERT INTO submissions (account_id, line, schema_version) VALUES ($1, 'loan', 1)",
          [a.id],
          b.id,
        ),
      ),
    ).toBe(PG.DENIED);
    // No identity at all: nothing visible, no error.
    const none = await as(customer, 'customer', 'SELECT * FROM submissions');
    expect(none.ok && none.rows).toEqual([]);
    // Asking by id as the wrong customer finds nothing.
    const wrong = await as(
      customer,
      'customer',
      'SELECT * FROM submissions WHERE account_id = $1',
      [a.id],
      b.id,
    );
    expect(wrong.ok && wrong.rows).toEqual([]);
  });
  const getOwner = async (id: string) => {
    const r = (await ownerQ('SELECT draft_payload FROM submissions WHERE id = $1', [id])).rows[0];
    return { payload: r.draft_payload };
  };
});

describe('the submission life cycle', () => {
  it('goes draft, submitted, verified, committed; the database recomputes the hash; the timeline records each step', async () => {
    const c = await newCustomer();
    const sub = await withAccount(customer, c.id, 'customer:web', async (cl) => {
      const d = await createDraft(cl, c.id, 'rental', 1, { vehicle: 'v1', days: 3, deposit: '5000.00' });
      await updateDraft(cl, d.id, { vehicle: 'v1', days: 4, deposit: '5000.00' });
      await advance(cl, d.id, 'submitted');
      await advance(cl, d.id, 'verified');
      return commit(cl, d.id);
    });
    expect(sub).toMatchObject({ state: 'committed', payload: { days: 4 } });
    const text = (
      await ownerQ('SELECT payload_canonical, payload_hash FROM submissions WHERE id = $1', [sub!.id])
    ).rows[0];
    expect(createHash('sha256').update(text.payload_canonical).digest('hex')).toBe(text.payload_hash);
    const events = await withAccount(customer, c.id, 'x', (cl) => timeline(cl, sub!.id));
    expect(events.map((e) => e.event)).toEqual([
      'created',
      'state:submitted',
      'state:verified',
      'state:committed',
    ]);
    expect(new Set(events.map((e) => e.actor))).toEqual(new Set(['customer:web']));
  });

  it('refuses every illegal jump and every move the role may not make', async () => {
    const c = await newCustomer();
    const d = await withAccount(customer, c.id, 'c', (cl) => createDraft(cl, c.id, 'loan', 1, { a: 1 }));
    const move = (to: string, pool: pg.Pool = customer, role: 'customer' | 'worker' = 'customer') =>
      as(
        pool,
        role,
        'UPDATE submissions SET state = $2 WHERE id = $1',
        [d.id, to],
        role === 'customer' ? c.id : undefined,
      );
    expect(code_(await move('imported'))).toBe(PG.INTEGRITY); // draft -> imported
    expect(code_(await move('verified'))).toBe(PG.INTEGRITY); // skipping submitted
    expect(code_(await move('draft'))).toBe('ok'); // same state is a no-op
    expect(code_(await move('submitted'))).toBe('ok');
    expect(code_(await move('draft'))).toBe(PG.INTEGRITY); // backwards
    await withAccount(customer, c.id, 'c', (cl) => advance(cl, d.id, 'withdrawn'));
    for (const to of ['draft', 'submitted', 'committed', 'imported', 'expired'])
      expect(code_(await move(to)), `withdrawn -> ${to}`).toBe(PG.INTEGRITY);
    expect(
      await withAccount(customer, c.id, 'c', (cl) => updateDraft(cl, d.id, { a: 2 }).catch(() => 'blocked')),
    ).toBe('blocked'); // no edits after withdrawing
  });

  it('commit needs a matching hash and a canonical text that is the draft', async () => {
    const c = await newCustomer();
    const d = await withAccount(customer, c.id, 'c', (cl) =>
      createDraft(cl, c.id, 'service', 1, { scope: 'website' }),
    );
    const text = '{"scope":"website"}';
    const good = createHash('sha256').update(text).digest('hex');
    const attempt = (canonicalText: string | null, hash: string | null) =>
      as(
        customer,
        'customer',
        "UPDATE submissions SET state = 'committed', payload_canonical = $2, payload_hash = $3 WHERE id = $1",
        [d.id, canonicalText, hash],
        c.id,
      );
    expect(code_(await attempt(text, 'a'.repeat(64)))).toBe(PG.INTEGRITY); // wrong hash
    expect(code_(await attempt(null, null))).toBe(PG.INTEGRITY); // nothing to commit
    const other = '{"scope":"app"}';
    expect(code_(await attempt(other, createHash('sha256').update(other).digest('hex')))).toBe(PG.INTEGRITY); // hash right, but not the draft
    expect(code_(await attempt(text, good))).toBe('ok');
  });

  it('a committed submission is locked: no edits, no change of owner, line or version, no delete', async () => {
    const c = await newCustomer();
    const sub = await withAccount(customer, c.id, 'c', async (cl) => {
      const d = await createDraft(cl, c.id, 'loan', 1, { amount: '100' });
      return commit(cl, d.id);
    });
    for (const sql of [
      'UPDATE submissions SET draft_payload = \'{"amount":"999"}\'::jsonb',
      "UPDATE submissions SET payload_hash = repeat('a',64)",
      "UPDATE submissions SET payload_canonical = '{}'",
      "UPDATE submissions SET line = 'rental'",
      'UPDATE submissions SET schema_version = 2',
      'UPDATE submissions SET committed_at = now()',
    ]) {
      const r = await as(customer, 'customer', `${sql} WHERE id = $1`, [sub!.id], c.id);
      expect(['42501', PG.INTEGRITY], sql).toContain(code_(r));
      expect(code_(r), sql).not.toBe('ok');
    }
    expect(
      code_(await as(customer, 'customer', 'DELETE FROM submissions WHERE id = $1', [sub!.id], c.id)),
    ).toBe(PG.DENIED);
    expect(
      code_(
        await ownerQ('DELETE FROM submissions WHERE id = $1', [sub!.id]).then(
          () => 'ok',
          (e: { code: string }) => e.code,
        ),
      ),
    ).toBe(PG.INTEGRITY);
    expect(
      code_(
        await ownerQ("UPDATE submissions SET draft_payload = '{}' WHERE id = $1", [sub!.id]).then(
          () => 'ok',
          (e: { code: string }) => e.code,
        ),
      ),
    ).toBe(PG.INTEGRITY);
  });

  it("the importer sees only committed work, marks it imported, and cannot do the customer's steps", async () => {
    const c = await newCustomer();
    const [draft, done] = await withAccount(customer, c.id, 'c', async (cl) => {
      const a = await createDraft(cl, c.id, 'rental', 1, { x: 1 });
      const b = await createDraft(cl, c.id, 'rental', 1, { x: 2 });
      await commit(cl, b.id);
      return [a, b];
    });
    const pulled = (await pullCommitted(worker, 1000)).filter((p) => [draft!.id, done!.id].includes(p.id));
    expect(pulled.map((p) => p.id)).toEqual([done!.id]); // the draft is invisible to the worker
    expect(createHash('sha256').update(pulled[0]!.payloadCanonical).digest('hex')).toBe(
      pulled[0]!.payloadHash,
    ); // the importer's own recheck
    // The worker cannot even see a draft, so an attempt on one changes nothing; a wrong move on committed work is refused.
    const stateOf = async (id: string) =>
      (await ownerQ('SELECT state FROM submissions WHERE id = $1', [id])).rows[0].state as string;
    await as(worker, 'worker', "UPDATE submissions SET state = 'submitted' WHERE id = $1", [draft!.id]);
    expect(await stateOf(draft!.id)).toBe('draft');
    expect(
      code_(
        await as(worker, 'worker', "UPDATE submissions SET state = 'verified' WHERE id = $1", [done!.id]),
      ),
    ).not.toBe('ok');
    expect(
      code_(
        await as(worker, 'worker', "UPDATE submissions SET draft_payload = '{}' WHERE id = $1", [done!.id]),
      ),
    ).toBe(PG.DENIED);
    expect(
      code_(
        await as(
          customer,
          'customer',
          "UPDATE submissions SET state = 'imported' WHERE id = $1",
          [done!.id],
          c.id,
        ),
      ),
    ).not.toBe('ok');
    expect(await markImported(worker, done!.id)).toBe(true);
    expect(await markImported(worker, done!.id)).toBe(false); // already imported
    const events = await withAccount(customer, c.id, 'x', (cl) => timeline(cl, done!.id));
    expect(events.at(-1)?.event).toBe('state:imported');
  });

  it('the timeline cannot be forged, edited or removed by anyone', async () => {
    const c = await newCustomer();
    const d = await withAccount(customer, c.id, 'c', (cl) => createDraft(cl, c.id, 'loan', 1));
    expect(
      code_(
        await as(
          customer,
          'customer',
          "INSERT INTO submission_events (submission_id, account_id, event, actor) VALUES ($1,$2,'forged','x')",
          [d.id, c.id],
          c.id,
        ),
      ),
    ).toBe(PG.DENIED);
    expect(
      code_(
        await as(customer, 'customer', "SELECT log_submission_event($1,$2,'forged')", [d.id, c.id], c.id),
      ),
    ).toBe(PG.DENIED);
    expect(
      code_(
        await ownerQ("SELECT log_submission_event($1,$2,'forged')", [d.id, c.id]).then(
          () => 'ok',
          (e: { code: string }) => e.code,
        ),
      ),
    ).toBe(PG.DENIED);
    for (const sql of ['UPDATE submission_events SET event = event', 'DELETE FROM submission_events'])
      expect(
        code_(
          await ownerQ(sql).then(
            () => 'ok',
            (e: { code: string }) => e.code,
          ),
        ),
        sql,
      ).toBe(PG.INTEGRITY);
  });

  it('old unfinished drafts expire through a function; the worker never reads drafts; a customer cannot expire anything', async () => {
    const c = await newCustomer();
    const [old, fresh] = await withAccount(customer, c.id, 'c', async (cl) => [
      await createDraft(cl, c.id, 'loan', 1),
      await createDraft(cl, c.id, 'loan', 1),
    ]);
    // Our own trigger refreshes updated_at on every update, so only someone able to switch triggers off (a superuser) can backdate it.
    await ownerQ('BEGIN');
    await ownerQ('SET LOCAL session_replication_role = replica');
    await ownerQ("UPDATE submissions SET updated_at = now() - interval '40 days' WHERE id = $1", [old!.id]);
    await ownerQ('COMMIT');
    const stateOf = async (id: string) =>
      (await ownerQ('SELECT state FROM submissions WHERE id = $1', [id])).rows[0].state as string;
    expect(code_(await as(customer, 'customer', "SELECT expire_stale(interval '30 days')", [], c.id))).toBe(
      PG.DENIED,
    );
    expect(
      code_(
        await as(
          customer,
          'customer',
          "UPDATE submissions SET state = 'expired' WHERE id = $1",
          [old!.id],
          c.id,
        ),
      ),
    ).toBe(PG.INTEGRITY);
    expect(code_(await as(worker, 'worker', "SELECT expire_stale(interval '1 hour')"))).toBe(PG.CHECK); // too short to be safe
    const done = await as(worker, 'worker', "SELECT expire_stale(interval '30 days') AS n");
    expect(done.ok && Number(done.rows[0].n)).toBeGreaterThanOrEqual(1);
    expect(await stateOf(old!.id)).toBe('expired');
    expect(await stateOf(fresh!.id)).toBe('draft');
    const peek = await as(worker, 'worker', 'SELECT * FROM submissions WHERE id = $1', [fresh!.id]);
    expect(peek.ok && peek.rows).toEqual([]); // the worker cannot read a draft
  });
});

describe('documents, consent, payments, and the portal view', () => {
  async function withSubmission() {
    const c = await newCustomer();
    const sub = await withAccount(customer, c.id, 'c', (cl) => createDraft(cl, c.id, 'loan', 1));
    return { c, sub };
  }
  const insertDoc = (
    c: { id: string },
    subId: string,
    extra = '',
    path = 'quarantine/a/b.pdf',
    mime = 'application/pdf',
    size = 1000,
  ) =>
    as(
      customer,
      'customer',
      `INSERT INTO documents (submission_id, account_id, storage_path, sha256, mime, size_bytes${extra ? ', ' + extra.split('=')[0] : ''}) VALUES ($1,$2,$3,repeat('a',64),$4,$5${extra ? ", '" + extra.split('=')[1] + "'" : ''})`,
      [subId, c.id, path, mime, size],
      c.id,
    );

  it('a customer attaches uploads only to their own submission, cannot choose the scan result, and bad files are refused', async () => {
    const { c, sub } = await withSubmission();
    const other = await newCustomer();
    expect(code_(await insertDoc(c, sub.id))).toBe('ok');
    expect(code_(await insertDoc(other, sub.id))).toBe(PG.FOREIGN_KEY); // not their submission
    expect(code_(await insertDoc(c, sub.id, 'scan_status=clean'))).toBe(PG.DENIED);
    expect(code_(await insertDoc(c, sub.id, '', '../../etc/passwd'))).toBe(PG.CHECK);
    expect(code_(await insertDoc(c, sub.id, '', 'a/b.exe', 'application/x-msdownload'))).toBe(PG.CHECK);
    expect(code_(await insertDoc(c, sub.id, '', 'a/big.pdf', 'application/pdf', 20_000_000))).toBe(PG.CHECK);
    expect(code_(await insertDoc(c, sub.id, '', 'a/zero.pdf', 'application/pdf', 0))).toBe(PG.CHECK);
  });

  it('only the scanner sets the result, once; nothing else about a document changes; nobody deletes', async () => {
    const { c, sub } = await withSubmission();
    await insertDoc(c, sub.id);
    const id = (await ownerQ('SELECT id FROM documents WHERE submission_id = $1', [sub.id])).rows[0].id;
    expect(
      code_(
        await as(
          customer,
          'customer',
          "UPDATE documents SET scan_status = 'clean' WHERE id = $1",
          [id],
          c.id,
        ),
      ),
    ).toBe(PG.DENIED);
    expect(
      code_(await as(worker, 'worker', "UPDATE documents SET storage_path = 'x/y.pdf' WHERE id = $1", [id])),
    ).toBe(PG.DENIED);
    expect(
      code_(await as(worker, 'worker', "UPDATE documents SET scan_status = 'clean' WHERE id = $1", [id])),
    ).toBe('ok');
    expect(
      code_(await as(worker, 'worker', "UPDATE documents SET scan_status = 'infected' WHERE id = $1", [id])),
    ).toBe(PG.INTEGRITY); // final
    expect(code_(await as(customer, 'customer', 'DELETE FROM documents WHERE id = $1', [id], c.id))).toBe(
      PG.DENIED,
    );
  });

  it('consent can be granted and withdrawn once, never edited or deleted, and is private', async () => {
    const [a, b] = [await newCustomer(), await newCustomer()];
    await withAccount(customer, a.id, 'c', (cl) =>
      cl.query(
        "INSERT INTO consents (account_id, purpose, notice_version, channel) VALUES ($1, 'marketing', 'v3', 'web')",
        [a.id],
      ),
    );
    const id = (await ownerQ('SELECT id FROM consents WHERE account_id = $1', [a.id])).rows[0].id;
    expect(
      code_(await as(customer, 'customer', 'SELECT * FROM consents', [], b.id)) === 'ok' &&
        ((await as(customer, 'customer', 'SELECT * FROM consents', [], b.id)) as { rows: unknown[] }).rows,
    ).toEqual([]);
    expect(
      code_(
        await as(customer, 'customer', "UPDATE consents SET notice_version = 'v1' WHERE id = $1", [id], a.id),
      ),
    ).toBe(PG.DENIED);
    expect(
      code_(
        await as(customer, 'customer', 'UPDATE consents SET withdrawn_at = now() WHERE id = $1', [id], a.id),
      ),
    ).toBe('ok');
    expect(
      code_(
        await as(
          customer,
          'customer',
          "UPDATE consents SET withdrawn_at = now() + interval '1 day' WHERE id = $1",
          [id],
          a.id,
        ),
      ),
    ).toBe(PG.INTEGRITY);
    expect(code_(await as(customer, 'customer', 'DELETE FROM consents WHERE id = $1', [id], a.id))).toBe(
      PG.DENIED,
    );
    expect(
      code_(
        await ownerQ('DELETE FROM consents WHERE id = $1', [id]).then(
          () => 'ok',
          (e: { code: string }) => e.code,
        ),
      ),
    ).toBe(PG.INTEGRITY);
  });

  it('payment callbacks are stored once, never edited, and the customer role can add but not read them', async () => {
    const ins = (id: string, raw = '{"amount":100}') =>
      as(
        customer,
        'customer',
        "INSERT INTO payment_inbox (provider, external_id, raw_payload) VALUES ('mpesa', $1, $2)",
        [id, raw],
      );
    expect(code_(await ins('ABC123'))).toBe('ok');
    expect(code_(await ins('ABC123'))).toBe(PG.UNIQUE); // the same callback twice
    expect(code_(await as(customer, 'customer', 'SELECT * FROM payment_inbox'))).toBe(PG.DENIED);
    expect(code_(await as(customer, 'customer', "UPDATE payment_inbox SET status = 'verified'"))).toBe(
      PG.DENIED,
    );
    const id = (await ownerQ("SELECT id FROM payment_inbox WHERE external_id = 'ABC123'")).rows[0].id;
    expect(
      code_(
        await as(
          worker,
          'worker',
          'UPDATE payment_inbox SET raw_payload = \'{"amount":999999}\' WHERE id = $1',
          [id],
        ),
      ),
    ).toBe(PG.DENIED);
    expect(
      code_(
        await ownerQ("UPDATE payment_inbox SET raw_payload = 'tampered' WHERE id = $1", [id]).then(
          () => 'ok',
          (e: { code: string }) => e.code,
        ),
      ),
    ).toBe(PG.INTEGRITY);
    expect(
      code_(
        await as(
          worker,
          'worker',
          "UPDATE payment_inbox SET status = 'verified', verified_at = now() WHERE id = $1",
          [id],
        ),
      ),
    ).toBe('ok');
    expect(
      code_(await as(worker, 'worker', "UPDATE payment_inbox SET status = 'rejected' WHERE id = $1", [id])),
    ).toBe('ok');
    expect(
      code_(await as(worker, 'worker', "UPDATE payment_inbox SET status = 'verified' WHERE id = $1", [id])),
    ).toBe(PG.INTEGRITY); // finished stays finished
  });

  it('the portal view is written only by the projector, read only by its owner, and an older update never beats a newer one', async () => {
    const [a, b] = [await newCustomer(), await newCustomer()];
    const t = (iso: string) => new Date(iso);
    await project(worker, {
      accountId: a.id,
      objectType: 'rental',
      objectId: 'R1',
      status: 'confirmed',
      summary: { vehicle: 'KDA 123A' },
      asOf: t('2030-01-02T00:00:00Z'),
    });
    await project(worker, {
      accountId: a.id,
      objectType: 'rental',
      objectId: 'R1',
      status: 'OLD UPDATE',
      summary: {},
      asOf: t('2030-01-01T00:00:00Z'),
    }); // arrives late
    expect(await withAccount(customer, a.id, 'c', (cl) => myView(cl))).toEqual([
      { objectType: 'rental', objectId: 'R1', status: 'confirmed', summary: { vehicle: 'KDA 123A' } },
    ]);
    await project(worker, {
      accountId: a.id,
      objectType: 'rental',
      objectId: 'R1',
      status: 'returned',
      summary: {},
      asOf: t('2030-01-03T00:00:00Z'),
    });
    expect((await withAccount(customer, a.id, 'c', (cl) => myView(cl)))[0]?.status).toBe('returned');
    expect(await withAccount(customer, b.id, 'c', (cl) => myView(cl))).toEqual([]);
    for (const sql of [
      "INSERT INTO portal_view VALUES ($1,'x','y','z','{}',now())",
      "UPDATE portal_view SET status = 'paid'",
      'DELETE FROM portal_view',
    ])
      expect(
        code_(await as(customer, 'customer', sql, sql.startsWith('INSERT') ? [a.id] : [], a.id)),
        sql,
      ).toBe(PG.DENIED);
  });
});

describe('holds and availability', () => {
  const V = '11111111-1111-4111-8111-111111111111';
  const range = (a: string, b: string) => [new Date(a), new Date(b)] as const;

  it('places a hold, refuses an overlap, allows an adjacent period, and clears expired holds', async () => {
    const [a, b] = [await newCustomer(), await newCustomer()];
    const [f, t] = range('2031-01-10T09:00:00Z', '2031-01-12T09:00:00Z');
    const hold = await withAccount(customer, a.id, 'c', (cl) => placeHold(cl, a.id, V, f, t));
    expect(hold).toMatch(/^[0-9a-f-]{36}$/);
    await expect(
      withAccount(customer, b.id, 'c', (cl) =>
        placeHold(cl, b.id, V, ...range('2031-01-11T00:00:00Z', '2031-01-13T00:00:00Z')),
      ),
    ).rejects.toMatchObject({ code: '23P01' });
    await expect(
      withAccount(customer, b.id, 'c', (cl) =>
        placeHold(cl, b.id, V, ...range('2031-01-12T09:00:00Z', '2031-01-14T09:00:00Z')),
      ),
    ).resolves.toBeDefined(); // starts when the first ends
    await ownerQ("UPDATE holds SET expires_at = now() - interval '1 minute' WHERE id = $1", [hold]);
    await expect(
      withAccount(customer, b.id, 'c', (cl) =>
        placeHold(cl, b.id, V, ...range('2031-01-10T10:00:00Z', '2031-01-11T10:00:00Z')),
      ),
    ).resolves.toBeDefined(); // the expired hold no longer blocks
  });

  it("refuses blocked periods, bad ranges and times, and another customer's identity", async () => {
    const [a, b] = [await newCustomer(), await newCustomer()];
    const W = '22222222-2222-4222-8222-222222222222';
    await project; // (keeps imports used)
    await worker.query(
      "INSERT INTO vehicle_blocks (vehicle_id, during, reason, source_ref) VALUES ($1, tstzrange('2031-02-01', '2031-02-05'), 'maintenance', 'm-1')",
      [W],
    );
    await expect(
      withAccount(customer, a.id, 'c', (cl) =>
        placeHold(cl, a.id, W, ...range('2031-02-03T00:00:00Z', '2031-02-04T00:00:00Z')),
      ),
    ).rejects.toMatchObject({ code: '23P01' });
    await expect(
      withAccount(customer, a.id, 'c', (cl) =>
        placeHold(cl, a.id, W, ...range('2031-02-05T00:00:00Z', '2031-02-06T00:00:00Z')),
      ),
    ).resolves.toBeDefined();
    await expect(
      withAccount(customer, a.id, 'c', (cl) =>
        placeHold(cl, a.id, W, ...range('2031-03-02T00:00:00Z', '2031-03-01T00:00:00Z')),
      ),
    ).rejects.toMatchObject({ code: PG.CHECK });
    await expect(
      withAccount(customer, a.id, 'c', (cl) =>
        placeHold(cl, a.id, W, ...range('2031-03-01T00:00:00Z', '2031-03-02T00:00:00Z'), 5),
      ),
    ).rejects.toMatchObject({ code: PG.CHECK });
    await expect(
      withAccount(customer, a.id, 'c', (cl) =>
        placeHold(cl, b.id, W, ...range('2031-03-01T00:00:00Z', '2031-03-02T00:00:00Z')),
      ),
    ).rejects.toMatchObject({ code: PG.DENIED });
  });

  it('direct writes to holds are refused for the customer, and refused by the exclusion constraint even for the owner', async () => {
    const a = await newCustomer();
    const X = '33333333-3333-4333-8333-333333333333';
    expect(
      code_(
        await as(
          customer,
          'customer',
          "INSERT INTO holds (vehicle_id, account_id, during, expires_at) VALUES ($1,$2,tstzrange('2031-04-01','2031-04-02'), now() + interval '1 hour')",
          [X, a.id],
          a.id,
        ),
      ),
    ).toBe(PG.DENIED);
    await withAccount(customer, a.id, 'c', (cl) =>
      placeHold(cl, a.id, X, ...range('2031-04-01T00:00:00Z', '2031-04-02T00:00:00Z')),
    );
    const dup = await ownerQ(
      "INSERT INTO holds (vehicle_id, account_id, during, expires_at) VALUES ($1,$2,tstzrange('2031-04-01 12:00+00','2031-04-03'), now() + interval '1 hour')",
      [X, a.id],
    ).then(
      () => 'ok',
      (e: { code: string }) => e.code,
    );
    expect(dup).toBe('23P01');
  });

  it('RACE: twenty customers grab the same slot at once, and exactly one gets it', async () => {
    const people = await Promise.all(Array.from({ length: 20 }, () => newCustomer()));
    const Y = '44444444-4444-4444-8444-444444444444';
    const results = await Promise.allSettled(
      people.map((p) =>
        withAccount(customer, p.id, 'c', (cl) =>
          placeHold(cl, p.id, Y, ...range('2031-05-01T00:00:00Z', '2031-05-03T00:00:00Z')),
        ),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await ownerQ('SELECT count(*)::int AS n FROM holds WHERE vehicle_id = $1', [Y])).rows[0].n).toBe(
      1,
    );
  });

  it('the worker can clear expired holds and publish blocks; the customer cannot', async () => {
    const a = await newCustomer();
    const Z = '55555555-5555-4555-8555-555555555555';
    const hold = await withAccount(customer, a.id, 'c', (cl) =>
      placeHold(cl, a.id, Z, ...range('2031-06-01T00:00:00Z', '2031-06-02T00:00:00Z')),
    );
    await ownerQ("UPDATE holds SET expires_at = now() - interval '1 minute' WHERE id = $1", [hold]);
    expect(code_(await as(worker, 'worker', 'DELETE FROM holds WHERE expires_at <= now()'))).toBe('ok');
    expect((await ownerQ('SELECT count(*)::int AS n FROM holds WHERE vehicle_id = $1', [Z])).rows[0].n).toBe(
      0,
    );
    expect(
      code_(
        await as(
          customer,
          'customer',
          "INSERT INTO vehicle_blocks (vehicle_id, during, source_ref) VALUES ($1, tstzrange('2031-07-01','2031-07-02'), 'x')",
          [Z],
          a.id,
        ),
      ),
    ).toBe(PG.DENIED);
    expect(code_(await as(customer, 'customer', 'DELETE FROM holds', [], a.id))).toBe(PG.DENIED);
  });
});
