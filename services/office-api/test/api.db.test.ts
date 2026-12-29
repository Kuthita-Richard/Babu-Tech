import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PolicyDirectory, saveRole } from '@co/access';
import { verifyAuditLog, type AuditEvent } from '@co/audit';
import { createGatewayVerifier } from '@co/gateway';
import { CATALOG } from '@co/policy';
import { createPool } from '@co/sql';
import { makeTestDatabase } from '@co/sql/testing';
import { StaffSessions } from '@co/staff';
import type { App } from '@co/web';
import { buildOfficeApi, type OfficeApiDeps } from '../src/app.ts';
import { databaseAudit, type AuditSink } from '../src/audit.ts';

const root = join(import.meta.dirname, '..', '..', '..', 'db');
const ISSUER = 'https://acme.cloudflareaccess.com';
const AUD = 'a'.repeat(64);
const ORIGIN = 'https://office.example.test';

type Db = Awaited<ReturnType<typeof makeTestDatabase>>;
let db: Db;
let auditDb: Db;
let main: pg.Pool;
let auditWriter: pg.Pool;
let auditVerifier: pg.Pool;
let app: App;
let deps: OfficeApiDeps;
let signKey: Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
let auditDown: 'no' | 'all' = 'no';
const logs: string[] = [];
let system: string;
const q = (sql: string, params: unknown[] = []) => db.owner.query(sql, params);
const auditRows = async (action: string) =>
  (await auditDb.owner.query('SELECT * FROM audit_log ORDER BY 1')).rows.filter((r) =>
    JSON.stringify(r).includes(`"${action}"`),
  );
const auditText = async () =>
  JSON.stringify((await auditDb.owner.query('SELECT * FROM audit_log ORDER BY 1')).rows);

let n = 0;
const ip = () => `10.2.${Math.floor(++n / 250)}.${(n % 250) + 1}`;
const secs = () => Math.floor(Date.now() / 1000);

const token = (email: string, o: { iat?: number; exp?: number; aud?: string; sub?: string } = {}) =>
  new SignJWT({ email })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setSubject(o.sub ?? `sub-${email}`)
    .setIssuer(ISSUER)
    .setAudience(o.aud ?? AUD)
    .setIssuedAt(o.iat ?? secs())
    .setExpirationTime(o.exp ?? secs() + 3600)
    .sign(signKey);

interface Person {
  id: string;
  email: string;
  jwt: string;
  cookie: string;
}

async function person(
  roles: { key: string; branch?: string; line?: string }[],
  o: { iat?: number; signIn?: boolean } = {},
): Promise<Person> {
  const email = `s${++n}-${randomBytes(3).toString('hex')}@example.test`;
  const { rows } = await q('INSERT INTO staff (email, display_name) VALUES ($1, $1) RETURNING id', [email]);
  const id = rows[0].id as string;
  for (const r of roles)
    await q(
      'INSERT INTO staff_roles (staff_id, role_id, branch_id, line, granted_by) SELECT $1, id, $3, $4, $5 FROM roles WHERE key = $2',
      [id, r.key, r.branch ?? null, r.line ?? null, system],
    );
  const jwt = await token(email, o.iat === undefined ? {} : { iat: o.iat });
  if (o.signIn === false) return { id, email, jwt, cookie: '' };
  const res = await signIn(jwt);
  expect(res.statusCode).toBe(204);
  return { id, email, jwt, cookie: String(res.headers['set-cookie']).split(';')[0] as string };
}
const signIn = (jwt?: string) =>
  app.inject({
    method: 'POST',
    url: '/v1/session',
    remoteAddress: ip(),
    headers: { origin: ORIGIN, ...(jwt ? { 'cf-access-jwt-assertion': jwt } : {}) },
  });

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
const call = (
  p: Person | null,
  method: Method,
  url: string,
  payload?: object,
  headers: Record<string, string> = {},
  on: App = app,
) =>
  on.inject({
    method,
    url,
    remoteAddress: ip(),
    headers: {
      origin: ORIGIN,
      ...(p ? { cookie: p.cookie, 'cf-access-jwt-assertion': p.jwt } : {}),
      ...headers,
    },
    ...(payload === undefined ? {} : { payload }),
  });

const plate = () => `K${randomBytes(3).toString('hex').toUpperCase()}`;
async function vehicle(branch = 'kisumu', status = 'available'): Promise<string> {
  const { rows } = await q(
    `INSERT INTO vehicles (registration, make, model, year, branch_id, daily_rate_minor, status)
     VALUES ($1, 'Toyota', 'Axio', 2019, $2, 450000, $3) RETURNING id`,
    [plate(), branch, status],
  );
  return rows[0].id;
}
let day = 0;
async function rental(vehicleId: string, o: { from?: string; to?: string } = {}): Promise<string> {
  day += 3;
  const start = Date.UTC(2031, 0, 1) + day * 86_400_000;
  const doc = JSON.stringify({
    driverLicence: 'DL-1',
    driverName: 'Ann Otieno',
    from: o.from ?? new Date(start).toISOString(),
    pickup: 'kisumu_office',
    to: o.to ?? new Date(start + 86_400_000).toISOString(),
    vehicleId,
  });
  const account = (await q('SELECT gen_random_uuid() AS id')).rows[0].id;
  const { rows } = await q('SELECT import_rental(gen_random_uuid(), $1, $2, $3, $4, NULL) AS id', [
    account,
    createHash('sha256').update(doc).digest('hex'),
    doc,
    `c${++n}@example.test`,
  ]);
  expect(rows[0].id).toBeTruthy();
  return rows[0].id;
}
const statusOf = async (id: string) =>
  (await q('SELECT status FROM rentals WHERE id = $1', [id])).rows[0].status;

beforeAll(async () => {
  db = await makeTestDatabase({
    migrationsDir: join(root, 'main', 'migrations'),
    rolesFile: join(root, 'roles.sql'),
  });
  auditDb = await makeTestDatabase({
    migrationsDir: join(root, 'audit', 'migrations'),
    rolesFile: join(root, 'roles.sql'),
  });
  main = createPool({
    connectionString: await db.login('co_main_office'),
    applicationName: 'office',
    max: 20,
  });
  auditWriter = createPool({
    connectionString: await auditDb.login('co_audit_writer'),
    applicationName: 'aw',
    max: 5,
  });
  auditVerifier = createPool({
    connectionString: await auditDb.login('co_audit_verifier'),
    applicationName: 'av',
  });

  system = (
    await q(`INSERT INTO staff (email, display_name) VALUES ('system@example.test', 'System') RETURNING id`)
  ).rows[0].id;

  const role = (id: string, levels: Record<string, string>) =>
    saveRole(db.owner, {
      id,
      name: id,
      levels: levels as never,
      grants: [],
      limits: {},
      fieldGroups: [],
      recordRules: {},
    });
  await role('viewer', { car_hire: 'viewer' });
  await role('clerk', { car_hire: 'officer_team' });
  await role('fleet_manager', { car_hire: 'manager' });
  await role('access_admin', { admin: 'admin' });
  await role('auditor', { audit: 'viewer' });

  const pair = await generateKeyPair('RS256');
  signKey = pair.privateKey;
  const keys = createLocalJWKSet({
    keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' }],
  });
  const real = databaseAudit(auditWriter);
  const audit: AuditSink = {
    async record(e: AuditEvent) {
      if (auditDown === 'all') throw new Error('audit down');
      await real.record(e);
    },
  };
  deps = {
    main,
    staff: new StaffSessions(main),
    verifyGateway: createGatewayVerifier({ issuer: ISSUER, audience: AUD, keys }),
    directory: new PolicyDirectory(main),
    audit,
    production: false,
    allowedOrigins: [ORIGIN],
    logger: { level: 'debug', stream: { write: (m: string) => void logs.push(m) } },
  };
  app = await buildOfficeApi(deps);
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await Promise.all([main.end(), auditWriter.end(), auditVerifier.end()]);
  await db.drop();
  await auditDb.drop();
});

describe('route table', () => {
  it('every route names a real action, or is on the short list that needs only a sign-in', () => {
    const open = [
      'GET /healthz',
      'POST /v1/session',
      'POST /v1/session/reauth',
      'DELETE /v1/session',
      'GET /v1/me',
    ];
    const routes = app.declaredRoutes.filter((r) => r.method !== 'HEAD');
    for (const r of routes) {
      if (open.includes(`${r.method} ${r.url}`)) expect(r.action).toBeUndefined();
      else expect(Object.keys(CATALOG.actions), `${r.method} ${r.url}`).toContain(r.action);
    }
    expect(routes.filter((r) => r.access === 'public').map((r) => r.url)).toEqual(['/healthz']);
  });
  it('refuses every protected route without a session, with a session but no token, and with a token but no session', async () => {
    const a = await person([{ key: 'fleet_manager' }]);
    for (const r of app.declaredRoutes) {
      if (r.method === 'HEAD' || r.url === '/healthz' || (r.method === 'POST' && r.url === '/v1/session'))
        continue;
      const url = r.url.replace(':id', '11111111-1111-4111-8111-111111111111');
      for (const who of [null, { ...a, jwt: '' }, { ...a, cookie: '' }])
        expect((await call(who, r.method as Method, url)).statusCode, `${r.method} ${url}`).toBe(401);
    }
  });
});

describe('sign-in', () => {
  it('sets a strict HttpOnly cookie, and in production a __Host- Secure one', async () => {
    const p = await person([], { signIn: false });
    const dev = String((await signIn(p.jwt)).headers['set-cookie']);
    expect(dev).toMatch(/^staff=[\w-]{43}; Max-Age=28800; Path=\/; HttpOnly; SameSite=Strict$/);
    const prod = await buildOfficeApi({ ...deps, production: true });
    const res = await call(
      null,
      'POST',
      '/v1/session',
      undefined,
      { 'cf-access-jwt-assertion': p.jwt },
      prod,
    );
    expect(String(res.headers['set-cookie'])).toMatch(/^__Host-staff=.*; Secure$/);
    await prod.close();
  });
  it('gives the same answer to every kind of failure', async () => {
    const gone = await person([], { signIn: false });
    await q('UPDATE staff SET active = false, deactivated_at = now() WHERE id = $1', [gone.id]);
    const ok = await person([], { signIn: false });
    const bad = [
      undefined,
      'garbage',
      gone.jwt,
      await token('nobody@example.test'),
      await token(ok.email, { exp: secs() - 60, iat: secs() - 3600 }),
      await token(ok.email, { aud: 'b'.repeat(64) }),
    ];
    const seen = new Set<string>();
    for (const jwt of bad) {
      const res = await signIn(jwt);
      expect(res.statusCode).toBe(401);
      expect(res.headers['set-cookie']).toBeUndefined();
      seen.add(res.json().error.message);
    }
    expect(seen.size).toBe(1);
  });
  it('a stolen cookie used with another login ends the session and is recorded', async () => {
    const victim = await person([{ key: 'viewer' }]);
    const thief = await person([{ key: 'viewer' }]);
    expect((await call({ ...victim, jwt: thief.jwt }, 'GET', '/v1/me')).statusCode).toBe(401);
    expect((await call(victim, 'GET', '/v1/me')).statusCode).toBe(401);
    expect(await auditRows('staff.session.stolen_cookie')).toHaveLength(1);
  });
  it('signing out ends the session', async () => {
    const p = await person([]);
    expect((await call(p, 'DELETE', '/v1/session')).statusCode).toBe(204);
    expect((await call(p, 'GET', '/v1/me')).statusCode).toBe(401);
  });
  it('a failing audit database does not block sign-in or reads', async () => {
    auditDown = 'all';
    try {
      const p = await person([{ key: 'viewer' }]);
      expect((await call(p, 'GET', '/v1/vehicles')).statusCode).toBe(200);
    } finally {
      auditDown = 'no';
    }
  });
});

describe('origin', () => {
  it('refuses changes from anywhere but our own pages, and changes nothing', async () => {
    const m = await person([{ key: 'fleet_manager' }]);
    const v = await vehicle();
    for (const headers of [
      { origin: 'https://evil.example' },
      { origin: 'null' },
      { origin: '' },
      { 'sec-fetch-site': 'cross-site' },
    ]) {
      expect(
        (await call(m, 'PATCH', `/v1/vehicles/${v}`, { status: 'retired' }, headers as never)).statusCode,
      ).toBe(403);
      expect((await call(m, 'DELETE', '/v1/session', undefined, headers as never)).statusCode).toBe(403);
    }
    expect((await q('SELECT status FROM vehicles WHERE id = $1', [v])).rows[0].status).toBe('available');
  });
});

describe('permissions', () => {
  it('each level reaches only its own routes, and a refusal is recorded', async () => {
    const v = await vehicle();
    const r = await rental(v);
    const body = {
      registration: plate(),
      make: 'a',
      model: 'b',
      year: 2020,
      branchId: 'kisumu',
      dailyRate: '10',
    };
    const viewer = await person([{ key: 'viewer' }]);
    const clerk = await person([{ key: 'clerk' }]);
    const admin = await person([{ key: 'access_admin' }]);
    const auditor = await person([{ key: 'auditor' }]);
    const before = (await auditRows('permission.denied')).length;
    expect((await call(viewer, 'GET', '/v1/rentals')).statusCode).toBe(200);
    expect((await call(viewer, 'POST', `/v1/rentals/${r}/confirm`, {})).statusCode).toBe(403);
    expect((await call(clerk, 'POST', '/v1/vehicles', body)).statusCode).toBe(403);
    expect((await call(clerk, 'PATCH', `/v1/vehicles/${v}`, { status: 'retired' })).statusCode).toBe(403);
    expect((await call(clerk, 'POST', `/v1/staff/${viewer.id}/deactivate`, {})).statusCode).toBe(403);
    for (const who of [admin, auditor]) {
      expect((await call(who, 'GET', '/v1/vehicles')).statusCode).toBe(403);
      expect((await call(who, 'GET', '/v1/rentals')).statusCode).toBe(403);
      expect((await call(who, 'POST', `/v1/rentals/${r}/cancel`, {})).statusCode).toBe(403);
    }
    expect(await statusOf(r)).toBe('requested');
    expect((await auditRows('permission.denied')).length - before).toBe(10);
  });
  it('a refused caller learns nothing about the fields', async () => {
    const viewer = await person([{ key: 'viewer' }]);
    const res = await call(viewer, 'POST', '/v1/vehicles', { nonsense: true });
    expect(res.statusCode).toBe(403);
    expect(res.body).not.toContain('registration');
  });
  it('/v1/me lists only what the person may do', async () => {
    const clerk = await person([{ key: 'clerk' }]);
    const actions = (await call(clerk, 'GET', '/v1/me'))
      .json()
      .actions.map((a: { action: string }) => a.action);
    expect(actions).toContain('car_hire.update_team');
    expect(actions).not.toContain('car_hire.manage_fleet');
    expect(actions).not.toContain('admin.manage_users');
  });
  it('a role that is taken away stops working on the next request', async () => {
    const m = await person([{ key: 'viewer' }]);
    expect((await call(m, 'GET', '/v1/vehicles')).statusCode).toBe(200);
    await q('DELETE FROM staff_roles WHERE staff_id = $1', [m.id]);
    expect((await call(m, 'GET', '/v1/vehicles')).statusCode).toBe(403);
  });
});

describe('scope', () => {
  it('another branch is invisible, cannot be changed, and the attempt is recorded', async () => {
    const mine = await vehicle('b-one');
    const theirs = await vehicle('b-two');
    const r = await rental(theirs);
    const m = await person([{ key: 'fleet_manager', branch: 'b-one' }]);
    const list = (await call(m, 'GET', '/v1/vehicles')).json().items.map((x: { id: string }) => x.id);
    expect(list).toEqual([mine]);
    expect((await call(m, 'GET', `/v1/rentals/${r}`)).statusCode).toBe(404);
    expect((await call(m, 'PATCH', `/v1/vehicles/${theirs}`, { status: 'retired' })).statusCode).toBe(404);
    expect((await call(m, 'POST', `/v1/rentals/${r}/confirm`, {})).statusCode).toBe(404);
    const made = await call(m, 'POST', '/v1/vehicles', {
      registration: plate(),
      make: 'a',
      model: 'b',
      year: 2020,
      branchId: 'b-two',
      dailyRate: '10',
    });
    expect(made.statusCode).toBe(403);
    expect(await statusOf(r)).toBe('requested');
    const denied = (await auditRows('permission.denied'))
      .map((x) => JSON.parse(x.payload_canonical))
      .filter((e) => e.actor === `staff:${m.id}`);
    expect(denied.map((e) => [e.detail.layer, e.detail.action, e.subject.type, e.subject.id])).toEqual([
      ['record', 'car_hire.view', 'rental', r],
      ['record', 'car_hire.manage_fleet', 'vehicle', theirs],
      ['record', 'car_hire.update_team', 'rental', r],
      ['record', 'car_hire.manage_fleet', 'branch', 'b-two'],
    ]);
  });
  it('a role limited to the car-hire line works; one limited to another line sees nothing', async () => {
    await vehicle('b-line');
    const hire = await person([{ key: 'viewer', line: 'car_hire' }]);
    const loans = await person([{ key: 'viewer', line: 'loans' }]);
    expect((await call(hire, 'GET', '/v1/vehicles')).json().items.length).toBeGreaterThan(0);
    expect((await call(loans, 'GET', '/v1/vehicles')).json().items).toEqual([]);
  });
  it('newer rentals of other branches do not push mine out of the list', async () => {
    const mine = await rental(await vehicle('b-old'));
    const busy = await vehicle('b-busy');
    for (let i = 0; i < 205; i++) await rental(busy);
    const m = await person([{ key: 'viewer', branch: 'b-old' }]);
    const items = (await call(m, 'GET', '/v1/rentals')).json().items;
    expect(items.map((x: { id: string }) => x.id)).toEqual([mine]);
  });
});

describe('rentals', () => {
  it('walks confirm, start, return with history, outbox and an exact deposit', async () => {
    const r = await rental(await vehicle());
    const c = await person([{ key: 'clerk' }]);
    const before = Number((await q('SELECT count(*) FROM outbox')).rows[0].count);
    const confirmed = await call(c, 'POST', `/v1/rentals/${r}/confirm`, { deposit: '1500.05' });
    expect(confirmed.json()).toMatchObject({
      status: 'confirmed',
      deposit: expect.stringMatching(/1,?500\.05/),
    });
    expect((await q('SELECT deposit_minor FROM rentals WHERE id = $1', [r])).rows[0].deposit_minor).toBe(
      '150005',
    );
    expect((await call(c, 'POST', `/v1/rentals/${r}/start`, {})).statusCode).toBe(200);
    expect((await call(c, 'POST', `/v1/rentals/${r}/return`, {})).statusCode).toBe(200);
    const actors = (
      await q('SELECT actor FROM rental_events WHERE rental_id = $1 AND event LIKE $2', [r, 'status:%'])
    ).rows;
    expect(actors.map((a) => a.actor)).toEqual(Array(3).fill(`staff:${c.id}`));
    expect(Number((await q('SELECT count(*) FROM outbox')).rows[0].count) - before).toBe(3);
  });
  it('illegal moves and overlaps are a plain 409 with no database wording', async () => {
    const v = await vehicle();
    const span = { from: '2040-01-01T00:00:00Z', to: '2040-01-05T00:00:00Z' };
    const one = await rental(v, span);
    const two = await rental(v, span);
    const c = await person([{ key: 'clerk' }]);
    const results = await Promise.all(
      [one, two].map((id) => call(c, 'POST', `/v1/rentals/${id}/confirm`, {})),
    );
    expect(results.map((x) => x.statusCode).sort()).toEqual([200, 409]);
    const loser = results.find((x) => x.statusCode === 409)!;
    expect(loser.body).not.toMatch(/exclu|constraint|during|vehicle_id/i);
    const open = await rental(await vehicle());
    for (const verb of ['start', 'return'])
      expect((await call(c, 'POST', `/v1/rentals/${open}/${verb}`, {})).statusCode).toBe(409);
    expect((await call(c, 'POST', `/v1/rentals/${open}/reject`, {})).statusCode).toBe(200);
    expect((await call(c, 'POST', `/v1/rentals/${open}/confirm`, {})).statusCode).toBe(409);
  });
  it('a vehicle in maintenance or retired cannot be confirmed or handed out', async () => {
    const c = await person([{ key: 'clerk' }]);
    for (const status of ['maintenance', 'retired']) {
      const v = await vehicle();
      const asked = await rental(v);
      const booked = await rental(v);
      expect((await call(c, 'POST', `/v1/rentals/${booked}/confirm`, {})).statusCode).toBe(200);
      await q('UPDATE vehicles SET status = $2 WHERE id = $1', [v, status]);
      expect((await call(c, 'POST', `/v1/rentals/${asked}/confirm`, {})).statusCode).toBe(409);
      expect((await call(c, 'POST', `/v1/rentals/${booked}/start`, {})).statusCode).toBe(409);
      expect((await call(c, 'POST', `/v1/rentals/${booked}/cancel`, {})).statusCode).toBe(200);
    }
  });
  it('RACE: a confirmation that arrives while the car is being retired waits, then refuses', async () => {
    const v = await vehicle();
    const r = await rental(v);
    const c = await person([{ key: 'clerk' }]);
    await db.owner.query('BEGIN');
    await q("UPDATE vehicles SET status = 'retired' WHERE id = $1", [v]);
    const pending = call(c, 'POST', `/v1/rentals/${r}/confirm`, {}).then((x) => x.statusCode);
    await new Promise((done) => setTimeout(done, 500));
    await db.owner.query('COMMIT');
    expect(await pending).toBe(409);
    expect(await statusOf(r)).toBe('requested');
  });
  it('one car cannot be out with two people at once, even when the periods do not overlap', async () => {
    const v = await vehicle();
    const first = await rental(v);
    const second = await rental(v);
    const c = await person([{ key: 'clerk' }]);
    for (const id of [first, second]) await call(c, 'POST', `/v1/rentals/${id}/confirm`, {});
    expect((await call(c, 'POST', `/v1/rentals/${first}/start`, {})).statusCode).toBe(200);
    expect((await call(c, 'POST', `/v1/rentals/${second}/start`, {})).statusCode).toBe(409);
    expect(await statusOf(second)).toBe('confirmed');
  });
  it('rejects bad input only after sign-in, and never changes anything', async () => {
    const v = await vehicle();
    const r = await rental(v);
    const m = await person([{ key: 'fleet_manager' }]);
    for (const deposit of ['-1', '1e3', '1.005', ' 5', 'NaN', 100, null])
      expect(
        (await call(m, 'POST', `/v1/rentals/${r}/confirm`, { deposit })).statusCode,
        String(deposit),
      ).toBe(400);
    expect((await call(m, 'POST', `/v1/rentals/${r}/reject`, { deposit: '5' })).statusCode).toBe(400);
    expect((await call(m, 'POST', `/v1/rentals/${r}/confirm`, { status: 'active' })).statusCode).toBe(400);
    for (const dailyRate of ['0', '0.00', '-5'])
      expect((await call(m, 'PATCH', `/v1/vehicles/${v}`, { dailyRate })).statusCode).toBe(400);
    expect((await call(m, 'PATCH', `/v1/vehicles/${v}`, {})).statusCode).toBe(400);
    expect((await call(m, 'GET', "/v1/rentals?status=requested'--")).statusCode).toBe(400);
    expect((await call(m, 'GET', '/v1/rentals/1')).statusCode).toBe(400);
    expect(await statusOf(r)).toBe('requested');
    const zero = await call(m, 'POST', `/v1/rentals/${r}/confirm`, { deposit: '0' });
    expect(zero.statusCode).toBe(200);
  });
});

describe('fleet', () => {
  const body = (registration: string) => ({
    registration,
    make: 'Toyota',
    model: 'Axio',
    year: 2019,
    branchId: 'kisumu',
    dailyRate: '4500',
  });
  it('one number plate is one vehicle, however it is typed', async () => {
    const m = await person([{ key: 'fleet_manager' }]);
    expect((await call(m, 'POST', '/v1/vehicles', body('KDA 123A'))).statusCode).toBe(201);
    for (const again of ['KDA123A', 'kda 123a', 'KDA  123A', ' KDA123A '])
      expect((await call(m, 'POST', '/v1/vehicles', body(again))).statusCode, again).toBe(409);
    await expect(
      q(
        `INSERT INTO vehicles (registration, make, model, year, branch_id, daily_rate_minor) VALUES ('KDA123A','a','b',2019,'x',1)`,
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });
  it('stores the plate tidied, so staff see one spelling', async () => {
    const m = await person([{ key: 'fleet_manager' }]);
    const res = await call(m, 'POST', '/v1/vehicles', body(' kdb   456b'));
    expect(res.statusCode).toBe(201);
    expect(res.json().registration).toBe('KDB 456B');
  });
  it('a plate of spaces is refused', async () => {
    const m = await person([{ key: 'fleet_manager' }]);
    expect((await call(m, 'POST', '/v1/vehicles', body('     '))).statusCode).toBe(400);
  });
});

describe('deactivating staff', () => {
  it('needs a recent sign-in; after proving identity it works and ends their sessions', async () => {
    const admin = await person([{ key: 'access_admin' }], { iat: secs() - 900 });
    const target = await person([{ key: 'viewer' }]);
    const stale = await call(admin, 'POST', `/v1/staff/${target.id}/deactivate`, {});
    expect(stale.statusCode).toBe(403);
    expect(stale.headers['x-reauth-required']).toBe('true');
    expect((await call(admin, 'POST', '/v1/session/reauth')).statusCode).toBe(403); // the same old token proves nothing new
    const fresh = { ...admin, jwt: await token(admin.email) };
    expect((await call(fresh, 'POST', '/v1/session/reauth')).statusCode).toBe(204);
    const done = await call(fresh, 'POST', `/v1/staff/${target.id}/deactivate`, {});
    expect(done.statusCode).toBe(200);
    expect(done.json()).toEqual({ deactivated: true, sessionsEnded: 1 });
    expect((await call(target, 'GET', '/v1/me')).statusCode).toBe(401);
    expect((await signIn(target.jwt)).statusCode).toBe(401);
    expect((await call(fresh, 'POST', `/v1/staff/${target.id}/deactivate`, {})).statusCode).toBe(404);
    expect((await call(fresh, 'POST', `/v1/staff/${admin.id}/deactivate`, {})).statusCode).toBe(409);
  });
  it('two administrators cannot remove each other at the same moment', async () => {
    for (let i = 0; i < 5; i++) {
      const a = await person([{ key: 'access_admin' }]);
      const b = await person([{ key: 'access_admin' }]);
      await Promise.all([
        call(a, 'POST', `/v1/staff/${b.id}/deactivate`, {}),
        call(b, 'POST', `/v1/staff/${a.id}/deactivate`, {}),
      ]);
      const left = await q('SELECT count(*)::int AS n FROM staff WHERE id = ANY($1) AND active', [
        [a.id, b.id],
      ]);
      expect(left.rows[0].n).toBe(1);
    }
  });
});

describe('audit', () => {
  it('records the intention before the outcome, and the chain verifies', async () => {
    const r = await rental(await vehicle());
    const c = await person([{ key: 'clerk' }]);
    await call(c, 'POST', `/v1/rentals/${r}/confirm`, {});
    await call(c, 'POST', `/v1/rentals/${r}/confirm`, {});
    const text = await auditText();
    const a = text.indexOf('rental.confirm.attempted');
    expect(a).toBeGreaterThan(-1);
    expect(text.indexOf('rental.confirm.done', a)).toBeGreaterThan(a);
    expect(text).toContain('rental.confirm.failed');
    expect(await verifyAuditLog(auditVerifier)).toMatchObject({ ok: true });
  });
  it('if the intention cannot be recorded, nothing changes', async () => {
    const v = await vehicle();
    const r = await rental(v);
    const m = await person([{ key: 'fleet_manager' }]);
    const admin = await person([{ key: 'access_admin' }]);
    const reg = plate();
    auditDown = 'all';
    try {
      for (const res of [
        await call(m, 'POST', `/v1/rentals/${r}/confirm`, {}),
        await call(m, 'PATCH', `/v1/vehicles/${v}`, { status: 'retired' }),
        await call(m, 'POST', '/v1/vehicles', {
          registration: reg,
          make: 'a',
          model: 'b',
          year: 2020,
          branchId: 'kisumu',
          dailyRate: '1',
        }),
        await call(admin, 'POST', `/v1/staff/${m.id}/deactivate`, {}),
      ])
        expect(res.statusCode).toBe(503);
    } finally {
      auditDown = 'no';
    }
    expect(await statusOf(r)).toBe('requested');
    expect((await q('SELECT status FROM vehicles WHERE id = $1', [v])).rows[0].status).toBe('available');
    expect((await q('SELECT 1 FROM vehicles WHERE registration = $1', [reg])).rowCount).toBe(0);
    expect((await q('SELECT active FROM staff WHERE id = $1', [m.id])).rows[0].active).toBe(true);
  });
});

describe('failure and logs', () => {
  it('a database that is gone gives 503, never access', async () => {
    const p = await person([{ key: 'viewer' }]);
    const dead = createPool({ connectionString: 'postgres://x:y@127.0.0.1:1/none', applicationName: 'dead' });
    const broken = await buildOfficeApi({ ...deps, main: dead, staff: new StaffSessions(dead) });
    expect((await call(p, 'GET', '/v1/vehicles', undefined, {}, broken)).statusCode).toBe(503);
    await broken.close();
    await dead.end();
  });
  it('logs carry no token, cookie, email or customer contact', () => {
    const all = logs.join('');
    expect(all.length).toBeGreaterThan(1000);
    expect(all).not.toContain('@example.test');
    expect(all).not.toContain('eyJ');
    expect(all).not.toMatch(/staff=[\w-]{43}/);
  });
});
