import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GatewayIdentity } from '@co/gateway';
import { createPool } from '@co/sql';
import { PG, makeTestDatabase, outcome, tryStatement } from '@co/sql/testing';
import { StaffSessions } from '../src/index.ts';

const root = join(import.meta.dirname, '..', '..', '..', 'db');
let db: Awaited<ReturnType<typeof makeTestDatabase>>;
let office: pg.Pool;
let worker: pg.Pool;
let reporter: pg.Pool;
let sessions: StaffSessions;
const sha = (t: string) => createHash('sha256').update(t).digest();
const q = (sql: string, params: unknown[] = []) => db.owner.query(sql, params);
let n = 0;

async function person(active = true) {
  const email = `s${++n}-${randomBytes(3).toString('hex')}@example.test`;
  const id = (
    await q(
      'INSERT INTO staff (email, display_name, active, deactivated_at) VALUES ($1, $1, $2, $3) RETURNING id',
      [email, active, active ? null : new Date()],
    )
  ).rows[0].id as string;
  return { id, email };
}
const identity = (email: string, over: Partial<GatewayIdentity> = {}): GatewayIdentity => ({
  email,
  subject: `sub-${email}`,
  issuedAt: new Date(Date.now() - 1000),
  expiresAt: new Date(Date.now() + 3600_000),
  ...over,
});
async function signedIn(over: Partial<GatewayIdentity> = {}) {
  const p = await person();
  const id = identity(p.email, over);
  const opened = (await sessions.open(id))!;
  return { ...p, id, token: opened.token };
}

beforeAll(async () => {
  db = await makeTestDatabase({
    migrationsDir: join(root, 'main', 'migrations'),
    rolesFile: join(root, 'roles.sql'),
  });
  office = createPool({
    connectionString: await db.login('co_main_office'),
    applicationName: 'office',
    max: 10,
  });
  worker = createPool({
    connectionString: await db.login('co_main_worker'),
    applicationName: 'worker',
    max: 2,
  });
  reporter = createPool({
    connectionString: await db.login('co_main_reporter'),
    applicationName: 'reporter',
    max: 2,
  });
  sessions = new StaffSessions(office);
});
afterAll(async () => {
  await Promise.all([office.end(), worker.end(), reporter.end()]);
  await db.drop();
});

describe('opening a session', () => {
  it('opens for an active staff member and stores only a hash of the cookie value', async () => {
    const p = await person();
    const opened = await sessions.open(identity(p.email));
    expect(opened).toMatchObject({ staffId: p.id, maxAgeSeconds: 8 * 3600 });
    expect(opened!.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stored = JSON.stringify(
      (await q('SELECT * FROM staff_sessions WHERE staff_id = $1', [p.id])).rows.map((r) => ({
        ...r,
        token_hash: r.token_hash.toString('hex'),
      })),
    );
    expect(stored).not.toContain(opened!.token);
    expect(stored).toContain(sha(opened!.token).toString('hex'));
  });

  it('gives an unknown person, a deactivated person and a customer-looking address the same answer: nothing', async () => {
    const gone = await person(false);
    for (const email of ['nobody@example.test', gone.email, 'CUSTOMER@example.test'])
      expect(await sessions.open(identity(email)), email).toBeNull();
    expect(
      (await q('SELECT count(*)::int AS n FROM staff_sessions WHERE staff_id = $1', [gone.id])).rows[0].n,
    ).toBe(0);
  });

  it('matches the email case-insensitively (the gateway lower-cases it, the database does too)', async () => {
    const p = await person();
    expect(await sessions.open(identity(p.email.toUpperCase()))).not.toBeNull();
  });

  it('cannot claim a proof of identity from the future', async () => {
    const p = await person();
    await sessions.open(identity(p.email, { issuedAt: new Date(Date.now() + 3600_000) }));
    const r = (await q('SELECT reauth_at <= now() AS ok FROM staff_sessions WHERE staff_id = $1', [p.id]))
      .rows[0];
    expect(r.ok).toBe(true);
  });
});

describe('authenticating a request needs both the cookie and the gateway token, for the same person', () => {
  it('accepts the pair and rejects each missing half', async () => {
    const s = await signedIn();
    expect(await sessions.authenticate(s.token, s.id)).toMatchObject({
      kind: 'ok',
      session: { staffId: s.id.email === s.email ? expect.any(String) : '', email: s.email },
    });
    expect(await sessions.authenticate(s.token, null)).toEqual({ kind: 'none' }); // cookie alone
    expect(await sessions.authenticate(undefined, s.id)).toEqual({ kind: 'none' }); // gateway alone
    for (const bad of ['', 'short', `${s.token}x`, s.token.slice(1), `${s.token.slice(0, -1)}!`])
      expect(await sessions.authenticate(bad, s.id), bad).toEqual({ kind: 'none' });
  });

  it("a stolen cookie used with someone else's gateway login is refused and ends the session", async () => {
    const [victim, attacker] = [await signedIn(), await signedIn()];
    const result = await sessions.authenticate(victim.token, attacker.id);
    expect(result).toMatchObject({ kind: 'mismatch' });
    expect(await sessions.authenticate(victim.token, victim.id)).toEqual({ kind: 'none' }); // the victim must sign in again
    expect(await sessions.authenticate(attacker.token, attacker.id)).toMatchObject({ kind: 'ok' }); // the attacker's own session is untouched
  });

  it('a different subject for the same email (another account at the identity provider) is also refused', async () => {
    const s = await signedIn();
    expect(await sessions.authenticate(s.token, { ...s.id, subject: 'someone-else' })).toMatchObject({
      kind: 'mismatch',
    });
  });

  it('a session ends by idle time, by absolute time, by sign-out, and when the person is deactivated', async () => {
    const idle = await signedIn();
    await q("UPDATE staff_sessions SET last_seen_at = now() - interval '20 minutes' WHERE token_hash = $1", [
      sha(idle.token),
    ]);
    expect(await sessions.authenticate(idle.token, idle.id)).toEqual({ kind: 'none' });

    const old = await signedIn();
    // Our own trigger forbids changing when a session ends; only a superuser who switches triggers off could backdate it.
    await q('BEGIN');
    await q('SET LOCAL session_replication_role = replica');
    await q(
      "UPDATE staff_sessions SET created_at = now() - interval '9 hours', expires_at = now() - interval '1 hour', last_seen_at = now() WHERE token_hash = $1",
      [sha(old.token)],
    );
    await q('COMMIT');
    expect(await sessions.authenticate(old.token, old.id)).toEqual({ kind: 'none' });

    const out = await signedIn();
    const auth = await sessions.authenticate(out.token, out.id);
    if (auth.kind === 'ok') await sessions.end(auth.session);
    expect(await sessions.authenticate(out.token, out.id)).toEqual({ kind: 'none' });

    const fired = await signedIn();
    await q('UPDATE staff SET active = false WHERE email = $1', [fired.email]);
    expect(await sessions.authenticate(fired.token, fired.id)).toEqual({ kind: 'none' });
  });

  it('activity keeps a session alive, and endAllFor ends every session of a person at once', async () => {
    const p = await person();
    const id = identity(p.email);
    const [a, b] = [(await sessions.open(id))!, (await sessions.open(id))!];
    await q("UPDATE staff_sessions SET last_seen_at = now() - interval '14 minutes' WHERE staff_id = $1", [
      p.id,
    ]);
    expect(await sessions.authenticate(a.token, id)).toMatchObject({ kind: 'ok' }); // still inside the idle limit, and now refreshed
    expect(await sessions.endAllFor(p.id)).toBe(2);
    expect(await sessions.authenticate(a.token, id)).toEqual({ kind: 'none' });
    expect(await sessions.authenticate(b.token, id)).toEqual({ kind: 'none' });
    expect(await sessions.endAllFor(p.id)).toBe(0);
  });

  it('RACE: many simultaneous opens and checks give independent sessions and no errors', async () => {
    const p = await person();
    const id = identity(p.email);
    const opened = await Promise.all(Array.from({ length: 20 }, () => sessions.open(id)));
    expect(new Set(opened.map((o) => o!.token)).size).toBe(20);
    const checks = await Promise.all(opened.map((o) => sessions.authenticate(o!.token, id)));
    expect(checks.every((c) => c.kind === 'ok')).toBe(true);
  });
});

describe('proving identity again for sensitive actions', () => {
  it('moves forward only with a newer, recent gateway token; never backwards, never from a stale one', async () => {
    const s = await signedIn({ issuedAt: new Date(Date.now() - 600_000) }); // signed in at the gateway ten minutes ago
    let auth = await sessions.authenticate(s.token, s.id);
    if (auth.kind !== 'ok') throw new Error('expected a session');
    expect(sessions.isRecentlyAuthenticated(auth.session)).toBe(false);
    expect(
      await sessions.reauthenticate(auth.session, { ...s.id, issuedAt: new Date(Date.now() - 900_000) }),
    ).toBe(false); // older than on record
    expect(
      await sessions.reauthenticate(auth.session, { ...s.id, issuedAt: new Date(Date.now() - 400_000) }),
    ).toBe(false); // newer, but past the 5-minute window
    expect(
      await sessions.reauthenticate(auth.session, { ...s.id, issuedAt: new Date(Date.now() - 20_000) }),
    ).toBe(true);
    auth = await sessions.authenticate(s.token, s.id);
    if (auth.kind !== 'ok') throw new Error('expected a session');
    expect(sessions.isRecentlyAuthenticated(auth.session)).toBe(true);
    expect(
      await sessions.reauthenticate(auth.session, { ...s.id, issuedAt: new Date(Date.now() - 30_000) }),
    ).toBe(false); // would move backwards
  });

  it('cannot be set into the future through the database function either', async () => {
    const s = await signedIn({ issuedAt: new Date(Date.now() - 600_000) });
    const sid = (await q('SELECT id FROM staff_sessions WHERE token_hash = $1', [sha(s.token)])).rows[0].id;
    await office.query('SELECT staff_mark_reauth($1, $2)', [sid, new Date(Date.now() + 86_400_000)]);
    expect(
      (await q('SELECT reauth_at <= now() AS ok FROM staff_sessions WHERE id = $1', [sid])).rows[0].ok,
    ).toBe(true);
  });
});

describe('the database refuses what the code would never do', () => {
  it('a revoked session stays revoked; sessions are never deleted; who they belong to and when they end never change; proof never moves back', async () => {
    const s = await signedIn();
    const row = (await q('SELECT id, staff_id FROM staff_sessions WHERE token_hash = $1', [sha(s.token)]))
      .rows[0];
    const other = await person();
    for (const [sql, params] of [
      ['UPDATE staff_sessions SET staff_id = $2 WHERE id = $1', [row.id, other.id]],
      ["UPDATE staff_sessions SET expires_at = now() + interval '10 years' WHERE id = $1", [row.id]],
      ["UPDATE staff_sessions SET gateway_subject = 'x' WHERE id = $1", [row.id]],
      ["UPDATE staff_sessions SET reauth_at = now() - interval '1 day' WHERE id = $1", [row.id]],
      ['DELETE FROM staff_sessions WHERE id = $1', [row.id]],
    ] as const)
      expect(outcome(await tryStatement(db.owner, sql, [...params])), sql).toBe(PG.INTEGRITY);
    await q('SELECT staff_end($1)', [row.id]);
    expect(
      outcome(
        await tryStatement(db.owner, 'UPDATE staff_sessions SET revoked_at = NULL WHERE id = $1', [row.id]),
      ),
    ).toBe(PG.INTEGRITY);
  });

  it('only the office can use these functions, and nobody can read or write the table directly', async () => {
    const p = await person();
    const fn = (pool: pg.Pool) =>
      pool.query('SELECT staff_open($1, $2, $3, now(), 100)', [p.email, 's', randomBytes(32)]).then(
        () => 'ok',
        (e: { code: string }) => e.code,
      );
    expect(await fn(worker)).toBe(PG.DENIED);
    expect(await fn(reporter)).toBe(PG.DENIED);
    for (const pool of [office, worker, reporter])
      for (const sql of [
        'SELECT * FROM staff_sessions',
        'UPDATE staff_sessions SET revoked_at = now()',
        'DELETE FROM staff_sessions',
        "INSERT INTO staff_sessions (staff_id, token_hash, gateway_subject, expires_at, reauth_at) VALUES (gen_random_uuid(), '\\x00', 'x', now(), now())",
      ])
        expect(
          await pool.query(sql).then(
            () => 'ok',
            (e: { code: string }) => e.code,
          ),
          sql,
        ).toBe(PG.DENIED);
  });
});
