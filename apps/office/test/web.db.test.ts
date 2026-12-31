import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeTestDatabase } from '@co/sql/testing';
import { plan } from '../lib/plan.ts';

const root = join(import.meta.dirname, '..', '..', '..', 'db');
const serverFile = join(root, '..', 'services', 'office-api', 'src', 'server.ts');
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
    exited: new Promise<number | null>((r) => child.on('exit', (code) => r(code))),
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

const app = join(import.meta.dirname, '..');
const next = join(app, 'node_modules', 'next', 'dist', 'bin', 'next');

describe('what a form may ask for', () => {
  it('is only the listed calls, for a well-formed id', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const ask = (what: string, value: string) => plan(what, (name) => (name === 'id' ? value : ''));
    expect(ask('confirm', id)?.path).toBe(`/v1/rentals/${id}/confirm`);
    expect(ask('deactivate', id)).toBeNull();
    for (const bad of ['', 'x', `${id}/../../staff`])
      for (const what of ['confirm', 'setcar']) expect(ask(what, bad)).toBeNull();
  });
});

describe('the office pages against the real API', () => {
  it('signs in through a form, shows rentals, and keeps the origin rule', async () => {
    execFileSync(process.execPath, [next, 'build'], {
      cwd: app,
      stdio: 'ignore',
      env: { PATH: env.PATH, NODE_ENV: 'production' },
    });
    await db.owner.query(`
      WITH role AS (INSERT INTO roles (key, name) VALUES ('fleet', 'Fleet') RETURNING id)
      INSERT INTO role_levels (role_id, module, level) SELECT id, 'car_hire', 'manager' FROM role`);
    const [apiPort, webPort] = [port(), port() + 900];
    await up(`http://127.0.0.1:${(run({ PORT: String(apiPort) }), apiPort)}`);
    const web = spawn(process.execPath, [next, 'start', '-p', String(webPort)], {
      cwd: app,
      env: {
        PATH: env.PATH,
        NODE_ENV: 'production',
        OFFICE_API_URL: `http://127.0.0.1:${apiPort}`,
      } as NodeJS.ProcessEnv,
      stdio: 'ignore',
    });
    children.push(web);
    const base = `http://127.0.0.1:${webPort}`;
    for (let i = 0; i < 150; i++) {
      if (
        await fetch(base).then(
          (r) => r.ok,
          () => false,
        )
      )
        break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const jwt = await sign();
    const post = (origin: string, fields: Record<string, string>, cookie = '') =>
      fetch(`${base}/do`, {
        method: 'POST',
        redirect: 'manual',
        headers: { origin, cookie, 'cf-access-jwt-assertion': jwt },
        body: new URLSearchParams(fields),
      });
    const refused = await post('http://evil.test', { what: 'signin' });
    expect(refused.headers.get('location')).toBe('/?error=403');
    expect(refused.headers.get('set-cookie')).toBeNull();
    const opened = await post('http://office.test', { what: 'signin' });
    expect(opened.headers.get('location')).toBe('/');
    const cookie = opened.headers.get('set-cookie')!.split(';')[0]!;
    const page = await fetch(base, { headers: { cookie, 'cf-access-jwt-assertion': jwt } });
    expect(await page.text()).toContain('Your role does not include car hire');
    await db.owner.query(`
      WITH boss AS (INSERT INTO staff (email, display_name) VALUES ('boss@example.test', 'B') RETURNING id)
      INSERT INTO staff_roles (staff_id, role_id, granted_by)
      SELECT s.id, r.id, boss.id FROM staff s, roles r, boss WHERE s.email = 'real@example.test' AND r.key = 'fleet'`);
    const html = async (path: string) =>
      (await fetch(base + path, { headers: { cookie, 'cf-access-jwt-assertion': jwt } })).text();
    const car = {
      what: 'addcar',
      back: '/cars',
      registration: 'KDA 123A',
      make: 'Toyota',
      model: 'Axio',
      year: '2019',
      branchId: 'kisumu',
      dailyRate: '4500',
    };
    expect((await post('http://office.test', car, cookie)).headers.get('location')).toBe('/cars');
    expect((await post('http://office.test', car, cookie)).headers.get('location')).toBe('/cars?error=409');
    const cars = await html('/cars');
    for (const text of ['KDA 123A', '4,500.00', 'Save car', 'Add a car']) expect(cars).toContain(text);
    const id = (await db.owner.query('SELECT id FROM vehicles')).rows[0].id as string;
    await post(
      'http://office.test',
      { what: 'setcar', back: '/cars', id, status: 'maintenance', dailyRate: '' },
      cookie,
    );
    expect((await db.owner.query('SELECT status FROM vehicles')).rows[0].status).toBe('maintenance');
    expect(await html('/')).toContain('No bookings here yet');
    expect((await post('http://office.test', { what: '../staff', id: 'x' }, cookie)).status).toBe(404);
    await post('http://office.test', { what: 'signout' }, cookie);
    expect(await html('/')).toContain('Sign in');
  }, 120_000);
});
