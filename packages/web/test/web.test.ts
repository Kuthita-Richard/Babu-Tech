import { connect } from 'node:net';
import { describe, expect, it } from 'vitest';
import {
  RateLimiter,
  bearerToken,
  createApp,
  keepRawJsonBody,
  parseTrustProxy,
  router,
  sendError,
  type App,
} from '../src/index.ts';

const TOKEN = 'A'.repeat(43);
type Who = { id: string };
const authBy = async (request: { headers: Record<string, unknown> }): Promise<Who | null> =>
  request.headers.authorization === `Bearer ${TOKEN}` ? { id: 'u1' } : null;

async function build(
  extra: (app: App) => void = () => undefined,
  options: Parameters<typeof createApp>[0] = { service: 't', version: '1' },
) {
  const app = await createApp(options);
  extra(app);
  await app.ready();
  return app;
}

describe('every route must declare its access', () => {
  it('refuses to start when a route was added the plain way', async () => {
    const app = await createApp({ service: 't', version: '1' });
    app.get('/sneaky', async () => ({ secret: true }));
    await expect(app.ready()).rejects.toThrow(/Routes without a declared access level.*GET \/sneaky/);
  });

  it('starts when everything goes through router(), including the automatic HEAD routes', async () => {
    const app = await build((a) =>
      router<Who>(a, authBy).route({ method: 'GET', url: '/mine' }, async (who) => ({ id: who.id })),
    );
    expect(
      (await app.inject({ url: '/mine', headers: { authorization: `Bearer ${TOKEN}` } })).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ method: 'HEAD', url: '/mine', headers: { authorization: `Bearer ${TOKEN}` } }))
        .statusCode,
    ).toBe(200);
    expect((await app.inject({ method: 'HEAD', url: '/mine' })).statusCode).toBe(401); // the HEAD twin is protected too
  });
});

describe('authorisation happens inside the handler call', () => {
  const hits = { n: 0 };
  const setup = (a: App) => {
    const r = router<Who>(a, authBy);
    r.route({ method: 'POST', url: '/act' }, async () => (hits.n++, { done: true }));
    router<Who>(a, async () => {
      throw new Error('database is down');
    }).route({ method: 'GET', url: '/broken-auth' }, async () => (hits.n++, 'should never run'));
  };

  it('never runs the handler without credentials, with bad ones, or when the auth backend fails', async () => {
    const app = await build(setup);
    for (const authorization of [
      undefined,
      '',
      'Bearer',
      `Bearer ${TOKEN}x`,
      `bearer ${TOKEN}`,
      `Basic ${TOKEN}`,
      'Bearer ' + 'B'.repeat(43),
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/act',
        ...(authorization === undefined ? {} : { headers: { authorization } }),
      });
      expect(res.statusCode, String(authorization)).toBe(401);
    }
    const broken = await app.inject({ url: '/broken-auth' });
    expect(broken.statusCode).toBe(503); // a broken checker is "unavailable", never "allowed"
    expect(broken.body).not.toMatch(/database/);
    expect(hits.n).toBe(0);
  });

  it('every 401 looks the same', async () => {
    const app = await build(setup);
    const bodies = new Set<string>();
    for (const authorization of [undefined, 'junk', `Bearer ${'C'.repeat(43)}`]) {
      const res = await app.inject({
        method: 'POST',
        url: '/act',
        ...(authorization ? { headers: { authorization } } : {}),
      });
      bodies.add(JSON.stringify({ ...res.json(), error: { ...res.json().error, requestId: '-' } }));
    }
    expect(bodies.size).toBe(1);
  });

  it('survives clients that disconnect at every moment: the protected handler still never runs', async () => {
    const before = hits.n;
    const app = await build(setup);
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as { port: number };
    const body = JSON.stringify({ x: 1 });
    const request = `POST /act HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`;
    await Promise.all(
      Array.from(
        { length: 60 },
        (_, i) =>
          new Promise<void>((resolve) => {
            const s = connect(port, '127.0.0.1', () => {
              // Cut the connection after a different amount of the request each time, some before it is even complete.
              const cut = (i * 7) % (request.length + 1);
              s.write(request.slice(0, cut));
              if (i % 2) setImmediate(() => s.destroy());
              else s.destroy();
            });
            s.on('error', () => undefined);
            s.on('close', () => resolve());
          }),
      ),
    );
    await new Promise((r) => setTimeout(r, 100));
    expect(hits.n).toBe(before);
    await app.close();
  });
});

describe('validation never reveals what a route expects to anyone who is not signed in', () => {
  it('an anonymous caller gets the same 401 whatever they send; a signed-in one gets the field problems', async () => {
    const app = await build((a) =>
      router<Who>(a, authBy).route(
        {
          method: 'POST',
          url: '/secret-shape',
          schema: {
            body: {
              type: 'object',
              additionalProperties: false,
              required: ['mySecretField'],
              properties: { mySecretField: { type: 'integer' } },
            },
          },
        },
        async () => ({ ok: true }),
      ),
    );
    const anon = [
      await app.inject({ method: 'POST', url: '/secret-shape', payload: {} }),
      await app.inject({ method: 'POST', url: '/secret-shape', payload: { mySecretField: 'wrong' } }),
      await app.inject({ method: 'POST', url: '/secret-shape', payload: { junk: 1 } }),
    ];
    expect(anon.map((r) => r.statusCode)).toEqual([401, 401, 401]);
    for (const r of anon) expect(r.body).not.toContain('mySecretField');
    const signed = await app.inject({
      method: 'POST',
      url: '/secret-shape',
      headers: { authorization: `Bearer ${TOKEN}` },
      payload: {},
    });
    expect(signed.statusCode).toBe(400);
    expect(signed.json().error.fields).toEqual([{ path: 'mySecretField', reason: 'required' }]);
    const extra = await app.inject({
      method: 'POST',
      url: '/secret-shape',
      headers: { authorization: `Bearer ${TOKEN}` },
      payload: { mySecretField: 1, junk: 1 },
    });
    expect(extra.json().error.fields).toEqual([{ path: 'junk', reason: 'additionalProperties' }]);
  });
});

describe('error shape and strict validation', () => {
  const setup = (a: App) => {
    router<Who>(a, 'public').route(
      {
        method: 'POST',
        url: '/typed',
        schema: {
          body: {
            type: 'object',
            additionalProperties: false,
            required: ['n'],
            properties: { n: { type: 'integer', minimum: 1 }, name: { type: 'string', maxLength: 5 } },
          },
        },
      },
      async (_c, req) => ({ got: req.body }),
    );
    router<Who>(a, 'public').route({ method: 'GET', url: '/boom' }, async () => {
      throw new Error('secret db password=hunter2');
    });
    router<Who>(a, 'public').route({ method: 'GET', url: '/gone/:id' }, async (_c, req, reply) =>
      sendError(reply, 'not_found'),
    );
  };

  it('does not coerce, strip or default, and never echoes what was submitted', async () => {
    const app = await build(setup);
    const post = (payload: unknown) =>
      app.inject({ method: 'POST', url: '/typed', payload: payload as object });
    expect((await post({ n: '12' })).statusCode).toBe(400); // a string is not an integer
    expect((await post({ n: 1, extra: true })).statusCode).toBe(400); // extra fields are not silently dropped
    expect((await post({ n: 0 })).statusCode).toBe(400);
    expect((await post({})).statusCode).toBe(400);
    const res = await post({ n: 1, name: 'way-too-long-S3CRET' });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('S3CRET');
    expect(res.json().error).toMatchObject({
      code: 'invalid_request',
      fields: [{ path: 'name', reason: 'maxLength' }],
    });
    expect((await post({ n: 3 })).json()).toEqual({ got: { n: 3 } });
  });

  it('returns one shape for malformed JSON, wrong content type, oversize bodies, unknown paths and thrown errors', async () => {
    const app = await build(setup, { service: 't', version: '1', bodyLimitBytes: 200 });
    const cases = [
      await app.inject({
        method: 'POST',
        url: '/typed',
        headers: { 'content-type': 'application/json' },
        payload: '{"n": 1,, "token":"S3CRET"}',
      }),
      await app.inject({
        method: 'POST',
        url: '/typed',
        headers: { 'content-type': 'text/plain' },
        payload: 'S3CRET',
      }),
      await app.inject({ method: 'POST', url: '/typed', payload: { n: 1, name: 'x'.repeat(500) } }),
      await app.inject({ url: '/nowhere/at/all' }),
      await app.inject({ method: 'DELETE', url: '/typed' }),
      await app.inject({ url: '/boom' }),
    ];
    expect(cases.map((c) => c.statusCode)).toEqual([400, 400, 413, 404, 404, 500]);
    for (const c of cases) {
      expect(c.json().error).toMatchObject({
        code: expect.any(String),
        message: expect.any(String),
        requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      });
      expect(c.body).not.toMatch(/S3CRET|hunter2|password|stack|node_modules/i);
    }
  });

  it('sets the safe headers on every response and ignores a client-chosen request id', async () => {
    const app = await build(setup);
    const res = await app.inject({ url: '/healthz', headers: { 'x-request-id': 'attacker-chosen' } });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers).toMatchObject({
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'content-security-policy': expect.stringContaining("default-src 'none'"),
    });
    expect(res.headers['x-powered-by']).toBeUndefined();
    const notFound = await app.inject({ url: '/zzz' });
    expect(notFound.headers['x-content-type-options']).toBe('nosniff');
  });

  it('logs the method, the path and the outcome, and nothing the client sent', async () => {
    const lines: string[] = [];
    const app = await build(setup, {
      service: 't',
      version: '1',
      logger: { level: 'info', stream: { write: (m: string) => void lines.push(m) } },
    });
    await app.inject({
      method: 'POST',
      url: '/typed?token=QUERYSECRET',
      headers: { authorization: 'Bearer HEADERSECRET', cookie: 'sid=COOKIESECRET' },
      payload: { n: 1, name: 'BODYSEC' },
    });
    await app.inject({ url: '/boom' });
    const log = lines.join('');
    expect(log).toContain('/typed');
    for (const secret of ['QUERYSECRET', 'HEADERSECRET', 'COOKIESECRET', 'BODYSEC', 'hunter2'])
      expect(log, secret).not.toContain(secret);
  });
});

describe('client addresses and rate limits', () => {
  const ipOf = async (trust: false | string[], remote: string, forwarded?: string) => {
    const app = await build(
      (a) =>
        router<Who>(a, 'public').route({ method: 'GET', url: '/ip' }, async (_c, req) => ({ ip: req.ip })),
      { service: 't', version: '1', trustProxy: trust },
    );
    return (
      await app.inject({
        url: '/ip',
        remoteAddress: remote,
        ...(forwarded ? { headers: { 'x-forwarded-for': forwarded } } : {}),
      })
    ).json().ip as string;
  };

  it('parses the proxy allow-list and refuses the blanket setting', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('10.0.0.5, 10.1.0.0/16, ::1')).toEqual(['10.0.0.5', '10.1.0.0/16', '::1']);
    for (const bad of ['true', 'yes', '10.0.0.5/33', 'example.com', '10.0.0.256', '10.0.0.5,,'])
      expect(() => parseTrustProxy(bad), bad).toThrow();
  });

  it('believes x-forwarded-for only from a listed proxy, and takes the last untrusted hop', async () => {
    expect(await ipOf(['10.0.0.5'], '10.0.0.5', '203.0.113.9')).toBe('203.0.113.9');
    expect(await ipOf(['10.0.0.5'], '198.51.100.4', '1.2.3.4')).toBe('198.51.100.4');
    expect(await ipOf(false, '10.0.0.5', '1.2.3.4')).toBe('10.0.0.5');
    expect(await ipOf(['10.0.0.5'], '10.0.0.5', '9.9.9.9, 203.0.113.9')).toBe('203.0.113.9');
  });

  it('limits per address and route, answers 429 with a wait time, and different addresses do not share a budget', async () => {
    const clock = { t: 1_000_000 };
    const app = await build(
      (a) =>
        router<Who>(a, 'public').route(
          { method: 'GET', url: '/lim', limit: { max: 3, windowMs: 60_000 } },
          async () => ({ ok: true }),
        ),
      { service: 't', version: '1', limiter: new RateLimiter({ now: () => clock.t }) },
    );
    const get = (ip: string) => app.inject({ url: '/lim', remoteAddress: ip });
    for (let i = 0; i < 3; i++) expect((await get('1.1.1.1')).statusCode).toBe(200);
    const blocked = await get('1.1.1.1');
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await get('2.2.2.2')).statusCode).toBe(200);
    clock.t += 61_000;
    expect((await get('1.1.1.1')).statusCode).toBe(200);
  });

  it('keeps its memory bounded even under an attack with a million addresses', () => {
    const limiter = new RateLimiter({ maxKeys: 1000 });
    for (let i = 0; i < 100_000; i++) limiter.hit(`ip-${i}`, 5, 60_000);
    expect((limiter as unknown as { windows: Map<string, unknown> }).windows.size).toBeLessThanOrEqual(1000);
  });
});

describe('credentials and raw bodies', () => {
  it('reads only a well-formed bearer token', () => {
    const req = (authorization?: string) =>
      ({ headers: authorization === undefined ? {} : { authorization } }) as never;
    expect(bearerToken(req(`Bearer ${TOKEN}`))).toBe(TOKEN);
    for (const bad of [
      undefined,
      '',
      'Bearer',
      'Bearer short',
      `Bearer ${TOKEN}=`,
      `Bearer ${TOKEN} extra`,
      `Token ${TOKEN}`,
      `Bearer  ${TOKEN}`,
      `Bearer ${'+'.repeat(43)}`,
    ])
      expect(bearerToken(req(bad as string)), String(bad)).toBeNull();
  });

  it('keeps a body byte for byte, so a callback can be stored exactly as received', async () => {
    const raw = ' {"b":1,   "a":[1,2],"z":"é"}\n';
    const app = await build((a) => {
      keepRawJsonBody(a, 1024);
      router<Who>(a, 'public').route({ method: 'POST', url: '/raw' }, async (_c, req) => ({
        same: req.body === raw,
        len: String(req.body).length,
      }));
    });
    const res = await app.inject({
      method: 'POST',
      url: '/raw',
      headers: { 'content-type': 'application/json' },
      payload: raw,
    });
    expect(res.json()).toEqual({ same: true, len: raw.length });
    // Nothing but JSON is accepted on such a route, however the body is labelled.
    for (const type of [
      'text/plain',
      'application/x-www-form-urlencoded',
      'application/xml',
      'multipart/form-data; boundary=x',
    ])
      expect(
        (await app.inject({ method: 'POST', url: '/raw', headers: { 'content-type': type }, payload: raw }))
          .statusCode,
        type,
      ).toBe(400);
  });
});

describe('route-level permission checks', () => {
  type Staff = { id: string; can: string[] };
  const staffAuth = async (r: { headers: Record<string, unknown> }): Promise<Staff | null> =>
    r.headers.authorization === `Bearer ${TOKEN}` ? { id: 'u1', can: ['read'] } : null;
  const ran: string[] = [];
  const setup = (a: App) => {
    const r = router<Staff>(a, staffAuth);
    r.route(
      {
        method: 'GET',
        url: '/read',
        action: 'things.read',
        authorize: async (s) => (s.can.includes('read') ? 'allow' : 'deny'),
      },
      async () => (ran.push('read'), { ok: true }),
    );
    r.route(
      {
        method: 'POST',
        url: '/write',
        action: 'things.write',
        schema: {
          body: {
            type: 'object',
            required: ['x'],
            additionalProperties: false,
            properties: { x: { type: 'integer' } },
          },
        },
        authorize: async (s) => (s.can.includes('write') ? 'allow' : 'deny'),
      },
      async () => (ran.push('write'), { ok: true }),
    );
    r.route(
      { method: 'POST', url: '/sensitive', action: 'money.move', authorize: async () => 'reauth' },
      async () => (ran.push('sensitive'), { ok: true }),
    );
    r.route(
      {
        method: 'GET',
        url: '/broken-check',
        action: 'x.y',
        authorize: async () => {
          throw new Error('policy store down');
        },
      },
      async () => (ran.push('broken'), { ok: true }),
    );
  };
  const hdr = { authorization: `Bearer ${TOKEN}` };

  it("refuses before validating or running when the person may not, and says nothing about the route's shape", async () => {
    ran.length = 0;
    const app = await build(setup);
    const denied = await app.inject({
      method: 'POST',
      url: '/write',
      headers: hdr,
      payload: { wrong: 'S3CRET-shape' },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.body).not.toMatch(/S3CRET|required|additional|"x"/);
    expect((await app.inject({ url: '/read', headers: hdr })).statusCode).toBe(200);
    expect((await app.inject({ url: '/read' })).statusCode).toBe(401); // authentication still comes first
    expect(ran).toEqual(['read']);
  });

  it('a reauth verdict is a 403 that tells the client to prove identity again, and the handler does not run', async () => {
    ran.length = 0;
    const app = await build(setup);
    const res = await app.inject({ method: 'POST', url: '/sensitive', headers: hdr, payload: {} });
    expect(res.statusCode).toBe(403);
    expect(res.headers['x-reauth-required']).toBe('true');
    expect(ran).toEqual([]);
  });

  it('a permission check that breaks is "unavailable", never "allowed"', async () => {
    ran.length = 0;
    const app = await build(setup);
    const res = await app.inject({ url: '/broken-check', headers: hdr });
    expect(res.statusCode).toBe(503);
    expect(res.body).not.toMatch(/policy store/);
    expect(ran).toEqual([]);
  });

  it('records the action of each route in the route table', async () => {
    const app = await build(setup);
    const table = Object.fromEntries(
      app.declaredRoutes.filter((r) => r.action).map((r) => [`${r.method} ${r.url}`, r.action]),
    );
    expect(table).toMatchObject({
      'GET /read': 'things.read',
      'POST /write': 'things.write',
      'POST /sensitive': 'money.move',
    });
  });
});

describe('state-changing requests must come from our own pages', () => {
  const ORIGIN = 'https://office.example.com';
  const setup = (a: App) => {
    router<Who>(a, authBy).route({ method: 'POST', url: '/change' }, async () => ({ changed: true }));
    router<Who>(a, authBy).route({ method: 'GET', url: '/look' }, async () => ({ looked: true }));
  };
  const hdr = (extra: Record<string, string> = {}) => ({ authorization: `Bearer ${TOKEN}`, ...extra });

  it('accepts our origin, and refuses none, null, other sites and a browser that says cross-site', async () => {
    const app = await build(setup, { service: 't', version: '1', allowedOrigins: [ORIGIN] });
    const post = (headers: Record<string, string>) =>
      app.inject({ method: 'POST', url: '/change', headers: hdr(headers), payload: {} });
    expect((await post({ origin: ORIGIN, 'sec-fetch-site': 'same-origin' })).statusCode).toBe(200);
    expect((await post({ origin: ORIGIN })).statusCode).toBe(200); // an older browser without fetch metadata
    for (const bad of [
      {},
      { origin: 'null' },
      { origin: 'null', 'sec-fetch-site': 'same-origin' },
      { origin: 'https://evil.example' },
      { origin: ORIGIN, 'sec-fetch-site': 'cross-site' },
      { origin: `${ORIGIN}/` },
      { origin: ORIGIN.replace('https', 'http') },
      { origin: `${ORIGIN}.evil.example` },
    ])
      expect((await post(bad)).statusCode, JSON.stringify(bad)).toBe(403);
  });

  it('does not stand in the way of reads, and is off when no origins are configured', async () => {
    const app = await build(setup, { service: 't', version: '1', allowedOrigins: [ORIGIN] });
    expect((await app.inject({ url: '/look', headers: hdr() })).statusCode).toBe(200);
    const open = await build(setup);
    expect(
      (await open.inject({ method: 'POST', url: '/change', headers: hdr(), payload: {} })).statusCode,
    ).toBe(200);
  });

  it('a refused cross-site request never reaches authentication, so it cannot be used to probe who is signed in', async () => {
    const app = await build(setup, { service: 't', version: '1', allowedOrigins: [ORIGIN] });
    const a = await app.inject({
      method: 'POST',
      url: '/change',
      headers: { origin: 'https://evil.example' },
      payload: {},
    });
    const b = await app.inject({
      method: 'POST',
      url: '/change',
      headers: { origin: 'https://evil.example', authorization: `Bearer ${TOKEN}` },
      payload: {},
    });
    expect([a.statusCode, b.statusCode]).toEqual([403, 403]);
  });
});
