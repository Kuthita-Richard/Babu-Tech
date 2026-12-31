import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTestDatabase } from '@co/sql/testing';

const root = join(import.meta.dirname, '..', '..', '..', 'db');
const serverFile = join(import.meta.dirname, '..', 'src', 'server.ts');
const ISSUER = 'https://acme.cloudflareaccess.com';
const AUD = 'c'.repeat(64);
type Db = Awaited<ReturnType<typeof makeTestDatabase>>;
let db: Db;
let auditDb: Db;
let keyServer: Server;
let env: Record<string, string>;
let sign: () => Promise<string>;
const children: ChildProcess[] = [];

beforeAll(async () => {
  const rolesFile = join(root, 'roles.sql');
  db = await makeTestDatabase({ migrationsDir: join(root, 'main', 'migrations'), rolesFile });
  auditDb = await makeTestDatabase({ migrationsDir: join(root, 'audit', 'migrations'), rolesFile });
  await db.owner.query(`INSERT INTO staff (email, display_name) VALUES ('real@example.test', 'Real')`);
  const pair = await generateKeyPair('RS256');
  const jwks = JSON.stringify({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k', alg: 'RS256' }] });
  keyServer = createServer((_q, res) => res.setHeader('content-type', 'application/json').end(jwks));
  await new Promise<void>((r) => keyServer.listen(0, '127.0.0.1', r));
  sign = () =>
    new SignJWT({ email: 'real@example.test' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k' })
      .setSubject('s')
      .setIssuer(ISSUER)
      .setAudience(AUD)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(pair.privateKey);
  env = {
    PATH: process.env.PATH ?? '',
    MAIN_DATABASE_URL: await db.login('co_main_office'),
    AUDIT_DATABASE_URL: await auditDb.login('co_audit_writer'),
    GATEWAY_ISSUER: ISSUER,
    GATEWAY_AUDIENCE: AUD,
    GATEWAY_JWKS_URL: `http://127.0.0.1:${(keyServer.address() as AddressInfo).port}/certs`,
    OFFICE_ORIGINS: 'http://office.test',
  };
});
afterAll(async () => {
  for (const c of children) c.kill('SIGKILL');
  keyServer.close();
  await db.drop();
  await auditDb.drop();
});

function run(extra: Record<string, string>) {
  const child = spawn(process.execPath, [serverFile], {
    env: { ...env, ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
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
async function up(base: string) {
  for (let i = 0; i < 150; i++) {
    if (
      await fetch(`${base}/healthz`).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}
const port = () => 5100 + Math.floor(Math.random() * 800);

describe('the real office server process', () => {
  it('fetches the gateway keys, signs staff in over HTTP, and stops cleanly even if told twice', async () => {
    const p = port();
    const proc = run({ PORT: String(p) });
    const base = `http://127.0.0.1:${p}`;
    await up(base);
    const jwt = await sign();
    const headers = { origin: 'http://office.test', 'cf-access-jwt-assertion': jwt };
    const opened = await fetch(`${base}/v1/session`, { method: 'POST', headers });
    expect(opened.status).toBe(204);
    const cookie = opened.headers.get('set-cookie')!.split(';')[0]!;
    const me = await fetch(`${base}/v1/me`, { headers: { ...headers, cookie } });
    expect(await me.json()).toMatchObject({ email: 'real@example.test' });
    expect(proc.output()).not.toContain(jwt);
    proc.child.kill('SIGTERM');
    proc.child.kill('SIGINT');
    const code = await proc.exited;
    // A second signal that lands while Node is already leaving may end it by signal. Cleanup must have finished first.
    expect(proc.output()).toContain('stopped cleanly');
    expect([0, null], proc.output()).toContain(code);
  });
  it('refuses to start in production with keys or pages served over plain HTTP, or with settings missing', async () => {
    for (const [extra, expected] of [
      [{ NODE_ENV: 'production', OFFICE_ORIGINS: 'https://office.test' }, /GATEWAY_JWKS_URL/],
      [{ NODE_ENV: 'production', GATEWAY_JWKS_URL: '' }, /OFFICE_ORIGINS/],
      [{ GATEWAY_AUDIENCE: '' }, /GATEWAY_AUDIENCE/],
    ] as const) {
      const proc = run({ PORT: String(port()), ...extra });
      expect(await proc.exited, proc.output()).toBe(1);
      expect(proc.output()).toMatch(expected);
    }
  });
});
