import { createHash, randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { project } from '@co/front';
import { createPool } from '@co/sql';
import { makeTestDatabase } from '@co/sql/testing';
import type { App } from '@co/web';
import { buildCustomerApi } from '../src/app.ts';
import { AuthService, type Notifier } from '../src/auth.ts';

const root = join(import.meta.dirname, '..', '..', '..', 'db');
let db: Awaited<ReturnType<typeof makeTestDatabase>>;
let pool: pg.Pool;
let worker: pg.Pool;
let app: App;
const sent: { destination: string; body: string }[] = [];
const logLines: string[] = [];
const PEPPER = randomBytes(32);
const WEBHOOK_KEY = 'k'.repeat(32);
const notifier: Notifier = {
  async send(m) {
    sent.push({ destination: m.destination, body: m.body });
  },
};

let ipCounter = 0;
const ip = () => `10.1.${Math.floor(++ipCounter / 250)}.${(ipCounter % 250) + 1}`;
const codeFor = (destination: string) =>
  /(\d{6})/.exec([...sent].reverse().find((m) => m.destination === destination)?.body ?? '')?.[1] ?? '';
const post = (url: string, payload?: unknown, headers: Record<string, string> = {}, remoteAddress = ip()) =>
  app.inject({
    method: 'POST',
    url,
    remoteAddress,
    headers,
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
const get = (url: string, token?: string) =>
  app.inject({
    url,
    remoteAddress: ip(),
    ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
  });
const authed = (token: string) => ({ authorization: `Bearer ${token}` });

async function signUp(email = `u${++ipCounter}-${randomBytes(3).toString('hex')}@example.test`) {
  expect((await post('/v1/auth/code', { channel: 'email', destination: email })).statusCode).toBe(202);
  const res = await post('/v1/auth/verify', { channel: 'email', destination: email, code: codeFor(email) });
  expect(res.statusCode).toBe(200);
  return { email, token: res.json().token as string };
}

const RENTAL = {
  vehicleId: '11111111-1111-4111-8111-111111111111',
  from: '2031-01-10T09:00:00Z',
  to: '2031-01-12T09:00:00Z',
  pickup: 'kisumu_office',
  driverName: 'Ann Otieno',
  driverLicence: 'DL-12345',
};

beforeAll(async () => {
  db = await makeTestDatabase({
    migrationsDir: join(root, 'front', 'migrations'),
    rolesFile: join(root, 'roles.sql'),
  });
  pool = createPool({
    connectionString: await db.login('co_front_customer'),
    applicationName: 'api',
    max: 30,
  });
  worker = createPool({
    connectionString: await db.login('co_front_worker'),
    applicationName: 'worker',
    max: 5,
  });
  app = await buildCustomerApi({
    pool,
    auth: new AuthService(pool, notifier, {
      pepper: PEPPER,
      sessionSeconds: 7 * 86_400,
      idleSeconds: 86_400,
    }),
    webhooks: {
      testpay: {
        key: WEBHOOK_KEY,
        extractId: (raw) => {
          try {
            const v = (JSON.parse(raw) as { id?: unknown }).id;
            return typeof v === 'string' ? v : null;
          } catch {
            return null;
          }
        },
      },
    },
    logger: { level: 'debug', stream: { write: (m: string) => void logLines.push(m) } },
  });
  await app.ready();
});
afterAll(async () => {
  if (process.env.DEBUG_LOG)
    console.error(
      logLines
        .filter((l) => l.includes('unhandled') || l.includes('"level":50'))
        .slice(0, 6)
        .join(''),
    );
  await app.close();
  await Promise.all([pool.end(), worker.end()]);
  await db.drop();
});

describe('signing in', () => {
  it('request, verify, use the session, sign out; and nothing usable is stored', async () => {
    const { email, token } = await signUp();
    const me = await get('/v1/me', token);
    expect(me.json()).toMatchObject({ email });
    const code = codeFor(email);
    const stored = JSON.stringify([
      (await db.owner.query('SELECT * FROM sessions')).rows.map((r) => ({
        ...r,
        token_hash: r.token_hash.toString('hex'),
      })),
      (await db.owner.query('SELECT * FROM otp_codes')).rows.map((r) => ({
        ...r,
        code_hash: r.code_hash.toString('hex'),
        target_hash: r.target_hash.toString('hex'),
      })),
    ]);
    expect(stored).not.toContain(token);
    expect(stored).not.toContain(createHash('sha256').update(token).digest('base64url')); // not even a different encoding of it
    expect(stored).not.toContain(`"${code}"`);
    expect(stored).not.toContain(email);
    expect((await post('/v1/auth/logout', undefined, authed(token))).statusCode).toBe(204);
    expect((await get('/v1/me', token)).statusCode).toBe(401);
  });

  it('answers a new and a known destination identically, and reports only a malformed one', async () => {
    const known = (await signUp()).email;
    const a = await post('/v1/auth/code', { channel: 'email', destination: known });
    const b = await post('/v1/auth/code', {
      channel: 'email',
      destination: `brand-new-${randomBytes(3).toString('hex')}@example.test`,
    });
    expect([a.statusCode, b.statusCode]).toEqual([202, 202]);
    expect(a.body).toBe(b.body);
    expect((await post('/v1/auth/code', { channel: 'email', destination: 'not-an-email' })).statusCode).toBe(
      400,
    );
    expect((await post('/v1/auth/code', { channel: 'sms', destination: '0700000001' })).statusCode).toBe(400);
    expect((await post('/v1/auth/code', { channel: 'fax', destination: 'x@y.zz' })).statusCode).toBe(400);
    expect(
      (await post('/v1/auth/code', { channel: 'email', destination: 'a@b.cc', extra: 1 })).statusCode,
    ).toBe(400);
  });

  it('every failure to verify looks the same: wrong, none, replayed, other destination, bad shape', async () => {
    const email = `v${++ipCounter}@example.test`;
    await post('/v1/auth/code', { channel: 'email', destination: email });
    const right = codeFor(email);
    const wrong = right === '000000' ? '000001' : '000000';
    const shapes = new Set<string>();
    const note = (r: { statusCode: number; json: () => { error: { code: string; message: string } } }) =>
      shapes.add(JSON.stringify([r.statusCode, r.json().error.code, r.json().error.message]));
    note(await post('/v1/auth/verify', { channel: 'email', destination: email, code: wrong }));
    note(
      await post('/v1/auth/verify', {
        channel: 'email',
        destination: `other${ipCounter}@example.test`,
        code: right,
      }),
    );
    note(await post('/v1/auth/verify', { channel: 'email', destination: 'garbage', code: right }));
    const ok = await post('/v1/auth/verify', { channel: 'email', destination: email, code: right });
    expect(ok.statusCode).toBe(200);
    note(await post('/v1/auth/verify', { channel: 'email', destination: email, code: right })); // replay
    expect(shapes.size).toBe(1);
    expect(
      (await post('/v1/auth/verify', { channel: 'email', destination: email, code: '12345' })).statusCode,
    ).toBe(400); // wrong shape is a validation error
  });

  it('five wrong codes lock the code even for the right answer', async () => {
    const email = `lock${++ipCounter}@example.test`;
    await post('/v1/auth/code', { channel: 'email', destination: email });
    const right = codeFor(email);
    const wrong = right === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++)
      expect(
        (await post('/v1/auth/verify', { channel: 'email', destination: email, code: wrong })).statusCode,
      ).toBe(401);
    expect(
      (await post('/v1/auth/verify', { channel: 'email', destination: email, code: right })).statusCode,
    ).toBe(401);
  });

  it('holds back repeat requests for one destination without saying so, and limits one address', async () => {
    const email = `cool${++ipCounter}@example.test`;
    const before = sent.length;
    const results = [];
    for (let i = 0; i < 3; i++)
      results.push(await post('/v1/auth/code', { channel: 'email', destination: email }));
    expect(results.map((r) => r.statusCode)).toEqual([202, 202, 202]);
    expect(sent.length - before).toBe(1); // only the first sent a message
    const fixed = ip();
    const codes = [];
    for (let i = 0; i < 7; i++)
      codes.push(
        (
          await post(
            '/v1/auth/code',
            { channel: 'email', destination: `rl${i}-${ipCounter}@example.test` },
            {},
            fixed,
          )
        ).statusCode,
      );
    expect(codes).toEqual([202, 202, 202, 202, 202, 429, 429]);
    expect(
      (await post('/v1/auth/code', { channel: 'email', destination: 'someone@example.test' }, {}, ip()))
        .statusCode,
    ).toBe(202); // another address is unaffected
  });

  it('throttles code guessing per address on top of the per-code attempt limit', async () => {
    const fixed = ip();
    const email = `guess${++ipCounter}@example.test`;
    const codes: number[] = [];
    for (let i = 0; i < 12; i++)
      codes.push(
        (await post('/v1/auth/verify', { channel: 'email', destination: email, code: '000000' }, {}, fixed))
          .statusCode,
      );
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
  });

  it('a failing message provider changes nothing the caller sees, and leaks nothing', async () => {
    const failing: Notifier = {
      async send() {
        throw new Error('provider key sk_live_ABC123 rejected');
      },
    };
    const lines: string[] = [];
    const broken = await buildCustomerApi({
      pool,
      auth: new AuthService(pool, failing, { pepper: PEPPER, sessionSeconds: 1000, idleSeconds: 1000 }),
      logger: { level: 'debug', stream: { write: (m: string) => void lines.push(m) } },
    });
    await broken.ready();
    const ok = await broken.inject({
      method: 'POST',
      url: '/v1/auth/code',
      remoteAddress: ip(),
      payload: { channel: 'email', destination: `prov${++ipCounter}@example.test` },
    });
    const other = await post('/v1/auth/code', {
      channel: 'email',
      destination: `prov2${ipCounter}@example.test`,
    });
    expect(ok.statusCode).toBe(202);
    expect(ok.body).toBe(other.body);
    expect(ok.body + lines.join('')).not.toMatch(/sk_live|ABC123|provider key/);
    await broken.close();
  });

  it('rejects hostile Authorization headers on a protected route, all alike', async () => {
    const { token } = await signUp();
    const bodies = new Set<string>();
    for (const authorization of [
      undefined,
      '',
      'Bearer',
      'Bearer x',
      `Basic ${token}`,
      `bearer ${token}`,
      `Bearer ${token}x`,
      `Bearer ${token} extra`,
      `Bearer ${'A'.repeat(43)}`,
      `Bearer ${token.slice(0, -1)}A`,
      "Bearer ' OR 1=1 --",
    ]) {
      const res = await app.inject({
        url: '/v1/me',
        remoteAddress: ip(),
        ...(authorization === undefined ? {} : { headers: { authorization } }),
      });
      if (authorization !== `Bearer ${token.slice(0, -1)}A` || token.slice(-1) !== 'A')
        expect(res.statusCode, String(authorization)).toBe(401);
      if (res.statusCode === 401)
        bodies.add(JSON.stringify({ ...res.json(), error: { ...res.json().error, requestId: '-' } }));
    }
    expect(bodies.size).toBe(1);
    expect((await app.inject({ url: `/v1/me?token=${token}`, remoteAddress: ip() })).statusCode).toBe(401); // never from the query string
  });

  it('EVERY authenticated route refuses no credentials, a made-up token and a revoked one (walks the route table, so new routes are covered)', async () => {
    const { token } = await signUp();
    await post('/v1/auth/logout', undefined, authed(token));
    const secured = app.declaredRoutes.filter((r) => r.access === 'authenticated');
    expect(secured.length).toBeGreaterThanOrEqual(15);
    const fill = (url: string) =>
      url.replace(/:id/g, '99999999-9999-4999-8999-999999999999').replace(/:[a-z]+/g, 'x');
    for (const r of secured) {
      for (const authorization of [
        undefined,
        `Bearer ${randomBytes(32).toString('base64url')}`,
        `Bearer ${token}`,
      ]) {
        const res = await app.inject({
          method: r.method as 'GET',
          url: fill(r.url),
          remoteAddress: ip(),
          ...(authorization ? { headers: { authorization } } : {}),
          ...(r.method === 'GET' || r.method === 'HEAD' ? {} : { payload: {} }),
        });
        expect(
          res.statusCode,
          `${r.method} ${r.url} with ${authorization ? 'a bad token' : 'no token'}`,
        ).toBe(401);
      }
    }
  });

  it('sessions end by idle time and absolute time', async () => {
    const a = await signUp();
    await db.owner.query(
      "UPDATE sessions SET last_seen_at = now() - interval '2 days' WHERE token_hash = $1",
      [createHash('sha256').update(a.token).digest()],
    );
    expect((await get('/v1/me', a.token)).statusCode).toBe(401);
    const b = await signUp();
    await db.owner.query(
      "UPDATE sessions SET created_at = now() - interval '9 days', expires_at = now() - interval '2 days' WHERE token_hash = $1",
      [createHash('sha256').update(b.token).digest()],
    );
    expect((await get('/v1/me', b.token)).statusCode).toBe(401);
  });
});

describe('submissions', () => {
  it('draft, edit, submit, commit: the full path, with the hash recomputed by the database', async () => {
    const { token } = await signUp();
    const created = await post(
      '/v1/submissions',
      { line: 'rental', payload: { pickup: 'kisumu_office' } },
      authed(token),
    );
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    expect((await post(`/v1/submissions/${id}/submit`, undefined, authed(token))).statusCode).toBe(400); // incomplete
    const put = await app.inject({
      method: 'PUT',
      url: `/v1/submissions/${id}`,
      remoteAddress: ip(),
      headers: authed(token),
      payload: { payload: RENTAL },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().payload.from).toBe('2031-01-10T09:00:00.000Z'); // normalised
    expect((await post(`/v1/submissions/${id}/commit`, undefined, authed(token))).statusCode).toBe(409); // not submitted yet
    expect((await post(`/v1/submissions/${id}/submit`, undefined, authed(token))).json().state).toBe(
      'submitted',
    );
    const committed = await post(`/v1/submissions/${id}/commit`, undefined, authed(token));
    expect(committed.json()).toMatchObject({
      state: 'committed',
      payloadHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    const row = (
      await db.owner.query('SELECT payload_canonical, payload_hash FROM submissions WHERE id = $1', [id])
    ).rows[0];
    expect(createHash('sha256').update(row.payload_canonical).digest('hex')).toBe(row.payload_hash);
    // locked now
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: `/v1/submissions/${id}`,
          remoteAddress: ip(),
          headers: authed(token),
          payload: { payload: { ...RENTAL, notes: 'changed' } },
        })
      ).statusCode,
    ).toBe(409);
    expect((await post(`/v1/submissions/${id}/withdraw`, undefined, authed(token))).statusCode).toBe(409);
    const t = (await get(`/v1/submissions/${id}/timeline`, token))
      .json()
      .items.map((e: { event: string }) => e.event);
    expect(t).toEqual(['created', 'state:submitted', 'state:committed']);
  });

  it('reports validation problems by field and reason, never echoing values, and refuses pollution and unknowns', async () => {
    const { token } = await signUp();
    const bad = await post(
      '/v1/submissions',
      { line: 'rental', payload: { vehicleId: 'S3CRET-not-a-uuid', pickup: 'moon', unknownThing: 1 } },
      authed(token),
    );
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.fields).toEqual(
      expect.arrayContaining([
        { path: 'payload.vehicleId', reason: 'bad_format' },
        { path: 'payload.pickup', reason: 'not_an_option' },
        { path: 'payload.unknownThing', reason: 'unknown_field' },
      ]),
    );
    expect(bad.body).not.toContain('S3CRET');
    const polluted = await app.inject({
      method: 'POST',
      url: '/v1/submissions',
      remoteAddress: ip(),
      headers: { ...authed(token), 'content-type': 'application/json' },
      payload: '{"line":"rental","payload":{"__proto__":{"isAdmin":true},"constructor":{"x":1}}}',
    });
    expect(polluted.statusCode).toBe(400);
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
    expect((await post('/v1/submissions', { line: 'nonsense' }, authed(token))).statusCode).toBe(400);
    expect(
      (await post('/v1/submissions', { line: 'rental', schemaVersion: 99 }, authed(token))).statusCode,
    ).toBe(400); // the version is the server's to choose
    const huge = await post(
      '/v1/submissions',
      { line: 'service', payload: { description: 'x'.repeat(300_000) } },
      authed(token),
    );
    expect(huge.statusCode).toBe(413);
  });

  it("another customer's submission is exactly as invisible as one that does not exist, on every route", async () => {
    const [a, b] = [await signUp(), await signUp()];
    const id = (await post('/v1/submissions', { line: 'rental', payload: RENTAL }, authed(a.token))).json()
      .id as string;
    const ghost = '99999999-9999-4999-8999-999999999999';
    const call = (method: 'GET' | 'POST' | 'PUT', path: string, token: string, payload?: unknown) =>
      app.inject({
        method,
        url: path,
        remoteAddress: ip(),
        headers: authed(token),
        ...(payload ? { payload: payload as object } : {}),
      });
    for (const [method, suffix, payload] of [
      ['GET', '', undefined],
      ['GET', '/timeline', undefined],
      ['PUT', '', { payload: RENTAL }],
      ['POST', '/submit', undefined],
      ['POST', '/commit', undefined],
      ['POST', '/withdraw', undefined],
    ] as const) {
      const theirs = await call(method, `/v1/submissions/${id}${suffix}`, b.token, payload);
      const none = await call(method, `/v1/submissions/${ghost}${suffix}`, b.token, payload);
      expect(theirs.statusCode, `${method} ${suffix}`).toBe(404);
      expect(JSON.stringify({ ...theirs.json(), error: { ...theirs.json().error, requestId: '-' } })).toBe(
        JSON.stringify({ ...none.json(), error: { ...none.json().error, requestId: '-' } }),
      );
    }
    expect((await get('/v1/submissions', b.token)).json().items).toEqual([]);
    expect((await get(`/v1/submissions/${id}`, a.token)).json().state).toBe('draft'); // untouched by B's attempts
  });

  it('serves the form descriptions that the screens draw from', async () => {
    const loan = await get('/v1/forms/loan');
    expect(loan.statusCode).toBe(200);
    expect(loan.json().fields.map((f: { name: string }) => f.name)).toContain('termMonths');
    expect((await get('/v1/forms/unknown')).statusCode).toBe(404);
    expect((await get('/v1/forms/__proto__')).statusCode).toBe(404);
    expect((await get('/v1/forms/constructor')).statusCode).toBe(404);
  });

  it('RACE: ten parallel commits of one submission give exactly one success', async () => {
    const { token } = await signUp();
    const id = (await post('/v1/submissions', { line: 'rental', payload: RENTAL }, authed(token))).json()
      .id as string;
    await post(`/v1/submissions/${id}/submit`, undefined, authed(token));
    const results = await Promise.all(
      Array.from({ length: 10 }, () => post(`/v1/submissions/${id}/commit`, undefined, authed(token))),
    );
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 409)).toHaveLength(9);
    expect(
      (
        await db.owner.query(
          "SELECT count(*)::int AS n FROM submission_events WHERE submission_id = $1 AND event = 'state:committed'",
          [id],
        )
      ).rows[0].n,
    ).toBe(1);
  });
});

describe('holds, consent and the portal view', () => {
  const V = (n: number) => `${String(n).padStart(8, '0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
  const hold = (token: string, vehicleId: string, from: string, to: string) =>
    post('/v1/holds', { vehicleId, from, to }, authed(token));

  it('places a hold, refuses a clash with 409 and no database wording, and allows the period right after', async () => {
    const [a, b] = [await signUp(), await signUp()];
    expect((await hold(a.token, V(1), '2031-03-01T09:00:00Z', '2031-03-03T09:00:00Z')).statusCode).toBe(201);
    const clash = await hold(b.token, V(1), '2031-03-02T09:00:00Z', '2031-03-04T09:00:00Z');
    expect(clash.statusCode).toBe(409);
    expect(clash.body).not.toMatch(/exclusion|constraint|violates|holds_|23P01/i);
    expect((await hold(b.token, V(1), '2031-03-03T09:00:00Z', '2031-03-05T09:00:00Z')).statusCode).toBe(201);
    expect((await hold(b.token, V(1), '2031-03-06T09:00:00Z', '2031-03-05T09:00:00Z')).statusCode).toBe(400);
    expect((await hold(b.token, 'nope', '2031-03-06T09:00:00Z', '2031-03-07T09:00:00Z')).statusCode).toBe(
      400,
    );
    expect(
      (await post('/v1/holds', { vehicleId: V(1), from: '2031-04-01T09:00:00Z', to: '2031-04-02T09:00:00Z' }))
        .statusCode,
    ).toBe(401);
  });

  it('RACE: twenty customers go for the same slot and exactly one wins', async () => {
    const people = await Promise.all(Array.from({ length: 20 }, () => signUp()));
    const results = await Promise.all(
      people.map((p) => hold(p.token, V(2), '2031-05-01T09:00:00Z', '2031-05-03T09:00:00Z')),
    );
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 409)).toHaveLength(19);
  });

  it('consent: grant, list, withdraw once; only known purposes; private', async () => {
    const [a, b] = [await signUp(), await signUp()];
    const granted = await post(
      '/v1/consents',
      { purpose: 'marketing', noticeVersion: 'v3' },
      authed(a.token),
    );
    expect(granted.statusCode).toBe(201);
    const id = granted.json().id as string;
    expect((await get('/v1/consents', a.token)).json().items).toHaveLength(1);
    expect((await get('/v1/consents', b.token)).json().items).toEqual([]);
    expect((await post(`/v1/consents/${id}/withdraw`, undefined, authed(b.token))).statusCode).toBe(404);
    expect((await post(`/v1/consents/${id}/withdraw`, undefined, authed(a.token))).statusCode).toBe(204);
    expect((await post(`/v1/consents/${id}/withdraw`, undefined, authed(a.token))).statusCode).toBe(404);
    expect(
      (await post('/v1/consents', { purpose: 'sell_everything', noticeVersion: 'v1' }, authed(a.token)))
        .statusCode,
    ).toBe(400);
    expect((await get('/v1/consents', a.token)).json().items[0].withdrawnAt).not.toBeNull();
  });

  it('shows a customer only their own projected records', async () => {
    const [a, b] = [await signUp(), await signUp()];
    const idA = (await db.owner.query('SELECT id FROM accounts WHERE email = $1', [a.email])).rows[0].id;
    await project(worker, {
      accountId: idA,
      objectType: 'rental',
      objectId: 'R1',
      status: 'confirmed',
      summary: { vehicle: 'KDA 123A' },
      asOf: new Date(),
    });
    expect((await get('/v1/portal', a.token)).json().items).toEqual([
      { objectType: 'rental', objectId: 'R1', status: 'confirmed', summary: { vehicle: 'KDA 123A' } },
    ]);
    expect((await get('/v1/portal', b.token)).json().items).toEqual([]);
  });
});

describe('payment callbacks', () => {
  const hook = (provider: string, key: string, body: string, ct = 'application/json') =>
    app.inject({
      method: 'POST',
      url: `/v1/webhooks/${provider}/${key}`,
      remoteAddress: ip(),
      headers: { 'content-type': ct },
      payload: body,
    });
  const stored = async () =>
    (await db.owner.query('SELECT external_id, raw_payload FROM payment_inbox ORDER BY received_at')).rows;

  it('an unknown provider and a wrong key are indistinguishable, and store nothing', async () => {
    const before = (await stored()).length;
    const a = await hook('nosuch', WEBHOOK_KEY, '{"id":"X1"}');
    const b = await hook('testpay', 'w'.repeat(32), '{"id":"X1"}');
    const c = await hook('__proto__', WEBHOOK_KEY, '{"id":"X1"}');
    expect([a.statusCode, b.statusCode, c.statusCode]).toEqual([404, 404, 404]);
    for (const r of [b, c])
      expect(JSON.stringify({ ...r.json(), error: { ...r.json().error, requestId: '-' } })).toBe(
        JSON.stringify({ ...a.json(), error: { ...a.json().error, requestId: '-' } }),
      );
    expect((await stored()).length).toBe(before);
  });

  it('stores the exact text received, once, and answers a repeat the same way', async () => {
    const raw = ' {"id":"PAY-1",   "amount": 100.50,"note":"é"}\n';
    const first = await hook('testpay', WEBHOOK_KEY, raw);
    const again = await hook('testpay', WEBHOOK_KEY, raw);
    expect([first.statusCode, again.statusCode]).toEqual([200, 200]);
    expect(first.body).toBe(again.body);
    const rows = (await stored()).filter((r) => r.external_id === 'PAY-1');
    expect(rows).toHaveLength(1);
    expect(rows[0].raw_payload).toBe(raw); // byte for byte
  });

  it('refuses unusable callbacks without storing them', async () => {
    const before = (await stored()).length;
    expect((await hook('testpay', WEBHOOK_KEY, '{"no":"id"}')).statusCode).toBe(400);
    expect((await hook('testpay', WEBHOOK_KEY, 'not json')).statusCode).toBe(400);
    expect((await hook('testpay', WEBHOOK_KEY, JSON.stringify({ id: 'y'.repeat(300) }))).statusCode).toBe(
      400,
    );
    expect(
      (await hook('testpay', WEBHOOK_KEY, JSON.stringify({ id: 'big', pad: 'z'.repeat(70_000) }))).statusCode,
    ).toBe(413);
    expect((await hook('testpay', WEBHOOK_KEY, '{"id":"form"}', 'text/plain')).statusCode).toBe(400);
    expect((await stored()).length).toBe(before);
  });
});

describe('the surface and the logs', () => {
  it('has no CORS, no cache, safe headers, and the same error shape everywhere', async () => {
    const options = await app.inject({
      method: 'OPTIONS',
      url: '/v1/me',
      remoteAddress: ip(),
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET' },
    });
    expect(options.statusCode).toBe(404);
    expect(options.headers['access-control-allow-origin']).toBeUndefined();
    const res = await get('/v1/forms/loan');
    expect(res.headers).toMatchObject({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    for (const r of [
      await get('/nope'),
      await app.inject({ method: 'DELETE', url: '/v1/me', remoteAddress: ip() }),
      await get('/v1/me'),
    ])
      expect(r.json().error).toMatchObject({ code: expect.any(String), requestId: expect.any(String) });
  });

  it('after everything above, the logs contain no codes, tokens, destinations or submitted text', async () => {
    const log = logLines.join('');
    expect(log.length).toBeGreaterThan(1000);
    expect(log).not.toMatch(
      /Bearer|authorization|"token"|S3CRET|@example\.test|Ann Otieno|DL-12345|PAY-1|"body"/,
    );
    for (const m of sent)
      expect(log).not.toContain(m.body.match(/\d{6}/)?.[0] ? ` ${m.body.match(/\d{6}/)![0]} ` : '\u0000');
  });

  it('a request that dies halfway, at every point, never creates anything', async () => {
    const { token } = await signUp();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as { port: number };
    const before = (await db.owner.query('SELECT count(*)::int AS n FROM submissions')).rows[0].n as number;
    const body = JSON.stringify({ line: 'rental', payload: RENTAL });
    // An unauthenticated attacker's request cut off at many points, and a valid customer's request cut off before it completes.
    const attack = (auth: string | null, cut: number) =>
      new Promise<void>((resolve) => {
        const head = `POST /v1/submissions HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n${auth ? `Authorization: Bearer ${auth}\r\n` : ''}Content-Length: ${body.length}\r\n\r\n`;
        const s = connect(port, '127.0.0.1', () => {
          s.write((head + body).slice(0, cut));
          s.destroy();
        });
        s.on('error', () => undefined);
        s.on('close', () => resolve());
      });
    await Promise.all([
      ...Array.from({ length: 40 }, (_, i) => attack(null, 20 + i * 11)),
      ...Array.from({ length: 20 }, (_, i) => attack(token, 20 + i * 9)),
    ]);
    await new Promise((r) => setTimeout(r, 200));
    const after = (await db.owner.query('SELECT count(*)::int AS n FROM submissions')).rows[0].n as number;
    expect(after).toBe(before);
  });
});

describe('when the database fails', () => {
  it('a protected route answers 503, never 200, and a public one does not leak the failure', async () => {
    const dead = createPool({
      connectionString: await db.login('co_front_customer'),
      applicationName: 'dead',
      max: 2,
    });
    const broken = await buildCustomerApi({
      pool: dead,
      auth: new AuthService(dead, notifier, {
        pepper: PEPPER,
        sessionSeconds: 100_000,
        idleSeconds: 100_000,
      }),
    });
    await broken.ready();
    await dead.end();
    const me = await broken.inject({
      url: '/v1/me',
      remoteAddress: ip(),
      headers: { authorization: `Bearer ${'A'.repeat(43)}` },
    });
    expect(me.statusCode).toBe(503);
    expect(me.body).not.toMatch(/pool|connect|ECONN|postgres|password/i);
    const code = await broken.inject({
      method: 'POST',
      url: '/v1/auth/code',
      remoteAddress: ip(),
      payload: { channel: 'email', destination: 'x@example.test' },
    });
    expect([500, 503]).toContain(code.statusCode);
    expect(code.body).not.toMatch(/pool|connect|ECONN|postgres|password/i);
    await broken.close();
  });
});
