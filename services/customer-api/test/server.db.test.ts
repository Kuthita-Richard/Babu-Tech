import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTestDatabase } from '@co/sql/testing';

const root = join(import.meta.dirname, '..', '..', '..', 'db');
const serverFile = join(import.meta.dirname, '..', 'src', 'server.ts');
let db: Awaited<ReturnType<typeof makeTestDatabase>>;
let url: string;
const children: ChildProcess[] = [];

beforeAll(async () => {
  db = await makeTestDatabase({
    migrationsDir: join(root, 'front', 'migrations'),
    rolesFile: join(root, 'roles.sql'),
  });
  url = await db.login('co_front_customer');
});
afterAll(async () => {
  for (const c of children) c.kill('SIGKILL');
  await db.drop();
});

const baseEnv = () => ({
  PATH: process.env.PATH ?? '',
  DATABASE_URL: url,
  AUTH_PEPPER: randomBytes(32).toString('base64'),
  HOST: '127.0.0.1',
});

function run(env: Record<string, string>) {
  const child = spawn(process.execPath, [serverFile], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  return {
    child,
    output: () => out,
    exited: new Promise<number | null>((r) => child.on('close', (code) => r(code))),
  };
}

async function waitFor(check: () => Promise<boolean>, ms = 15_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out');
}

describe('the real server process', () => {
  it('starts, serves, signs a customer in over real HTTP, and shuts down on SIGTERM', async () => {
    const port = 4100 + Math.floor(Math.random() * 800);
    const p = run({ ...baseEnv(), PORT: String(port), DEV_PRINT_CODES: 'true' });
    const base = `http://127.0.0.1:${port}`;
    await waitFor(async () => (await fetch(`${base}/healthz`)).ok);
    const email = `real${Date.now()}@example.test`;
    const asked = await fetch(`${base}/v1/auth/code`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channel: 'email', destination: email }),
    });
    expect(asked.status).toBe(202);
    await waitFor(async () => /\d{6}/.test(p.output()));
    const code = /Your sign-in code is (\d{6})/.exec(p.output())?.[1];
    expect(code).toBeTruthy();
    const verified = await fetch(`${base}/v1/auth/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channel: 'email', destination: email, code }),
    });
    expect(verified.status).toBe(200);
    const { token } = (await verified.json()) as { token: string };
    const me = await fetch(`${base}/v1/me`, { headers: { authorization: `Bearer ${token}` } });
    expect(await me.json()).toMatchObject({ email });
    expect((await fetch(`${base}/v1/me`)).status).toBe(401);
    expect(p.output()).not.toContain(token); // the console shows the code (development only) but never the session token
    p.child.kill('SIGTERM');
    p.child.kill('SIGINT'); // told twice, it still stops once and cleanly
    const exitCode = await p.exited;
    // A second signal that lands while Node is already leaving may end it by signal. Cleanup must have finished first.
    expect(p.output()).toContain('stopped cleanly');
    expect([0, null], p.output()).toContain(exitCode);
  });

  it('refuses to start with no message provider, in production, or with development settings in production', async () => {
    for (const [name, env, expected] of [
      ['no provider', { ...baseEnv(), PORT: '4999' }, /No notification provider/],
      [
        'dev codes in production',
        { ...baseEnv(), PORT: '4999', NODE_ENV: 'production', DEV_PRINT_CODES: 'true' },
        /DEV_PRINT_CODES/,
      ],
      [
        'production without provider',
        { ...baseEnv(), PORT: '4999', NODE_ENV: 'production' },
        /No notification provider/,
      ],
    ] as const) {
      const p = run(env);
      expect(await p.exited, name).toBe(1);
      expect(p.output(), name).toMatch(expected);
    }
  });

  it('refuses to start with a missing or bad setting, naming it without printing any secret', async () => {
    const secret = 'my-very-secret-pepper-1234';
    const p = run({
      PATH: process.env.PATH ?? '',
      DATABASE_URL: 'not a url',
      AUTH_PEPPER: Buffer.from(secret).toString('base64'),
    });
    expect(await p.exited).toBe(1);
    expect(p.output()).toMatch(/DATABASE_URL/);
    expect(p.output()).toMatch(/AUTH_PEPPER/);
    expect(p.output()).not.toContain(secret);
    expect(p.output()).not.toContain(Buffer.from(secret).toString('base64'));
  });

  it('refuses a blanket proxy trust setting', async () => {
    const p = run({ ...baseEnv(), PORT: '4999', DEV_PRINT_CODES: 'true', TRUST_PROXY: 'true' });
    expect(await p.exited).not.toBe(0);
    expect(p.output()).toMatch(/TRUST_PROXY/);
  });
});
