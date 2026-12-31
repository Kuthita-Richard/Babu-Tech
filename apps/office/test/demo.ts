/**
 * Local demonstration only: throwaway databases, sample data, and a stand-in for Cloudflare Access that signs you in as
 * a made-up manager. It listens on this computer only and must never be deployed.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { join } from 'node:path';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { makeTestDatabase } from '@co/sql/testing';

const app = join(import.meta.dirname, '..');
const repo = join(app, '..', '..');
const next = join(app, 'node_modules', 'next', 'dist', 'bin', 'next');
const [SITE, WEB, API, KEYS] = [3005, 3006, 4012, 4013];
const ISSUER = 'https://demo.cloudflareaccess.com';
const AUD = 'd'.repeat(64);

process.env.TEST_ADMIN_URL ??= 'postgres://postgres:postgres@127.0.0.1:5432/postgres';
const rolesFile = join(repo, 'db', 'roles.sql');
const db = await makeTestDatabase({ migrationsDir: join(repo, 'db', 'main', 'migrations'), rolesFile });
const audit = await makeTestDatabase({ migrationsDir: join(repo, 'db', 'audit', 'migrations'), rolesFile });
await db.owner.query(
  `INSERT INTO staff (email, display_name) VALUES ('demo@example.test', 'Demo'), ('boss@example.test', 'Boss')`,
);
await db.owner.query(`INSERT INTO roles (key, name) VALUES ('fleet', 'Fleet')`);
await db.owner.query(
  `INSERT INTO role_levels (role_id, module, level) SELECT id, 'car_hire', 'manager' FROM roles`,
);
await db.owner.query(`INSERT INTO staff_roles (staff_id, role_id, granted_by)
  SELECT s.id, r.id, b.id FROM staff s, roles r, staff b WHERE s.email = 'demo@example.test' AND b.email = 'boss@example.test'`);
const car = (
  await db.owner.query(`INSERT INTO vehicles (registration, make, model, year, branch_id, daily_rate_minor)
  VALUES ('KDA 123A', 'Toyota', 'Axio', 2019, 'kisumu', 450000) RETURNING id`)
).rows[0].id;
const booking = JSON.stringify({
  driverLicence: 'DEMO',
  driverName: 'Sample Driver',
  from: '2031-02-03T06:00:00.000Z',
  pickup: 'kisumu_office',
  to: '2031-02-05T15:00:00.000Z',
  vehicleId: car,
});
await db.owner.query(
  `SELECT import_rental(gen_random_uuid(), gen_random_uuid(), encode(sha256(convert_to($1, 'UTF8')), 'hex'), $1, 'sample@example.test', NULL)`,
  [booking],
);

const pair = await generateKeyPair('RS256');
const jwks = JSON.stringify({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'demo', alg: 'RS256' }] });
createServer((_q, res) => res.setHeader('content-type', 'application/json').end(jwks)).listen(
  KEYS,
  '127.0.0.1',
);

const env = { ...process.env, NODE_ENV: 'development' } as NodeJS.ProcessEnv;
const children = [
  spawn(process.execPath, [join(repo, 'services', 'office-api', 'src', 'server.ts')], {
    stdio: 'inherit',
    env: {
      ...env,
      PORT: String(API),
      MAIN_DATABASE_URL: await db.login('co_main_office'),
      AUDIT_DATABASE_URL: await audit.login('co_audit_writer'),
      GATEWAY_ISSUER: ISSUER,
      GATEWAY_AUDIENCE: AUD,
      GATEWAY_JWKS_URL: `http://127.0.0.1:${KEYS}/`,
      OFFICE_ORIGINS: `http://localhost:${SITE}`,
    },
  }),
];
execFileSync(process.execPath, [next, 'build'], {
  cwd: app,
  stdio: 'inherit',
  env: { ...env, NODE_ENV: 'production' },
});
children.push(
  spawn(process.execPath, [next, 'start', '-H', '127.0.0.1', '-p', String(WEB)], {
    cwd: app,
    stdio: 'inherit',
    env: { ...env, NODE_ENV: 'production', OFFICE_API_URL: `http://127.0.0.1:${API}` },
  }),
);

createServer(async (incoming, outgoing) => {
  const jwt = await new SignJWT({ email: 'demo@example.test' })
    .setProtectedHeader({ alg: 'RS256', kid: 'demo' })
    .setSubject('demo')
    .setIssuer(ISSUER)
    .setAudience(AUD)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(pair.privateKey);
  const onward = request(
    {
      host: '127.0.0.1',
      port: WEB,
      path: incoming.url,
      method: incoming.method,
      headers: { ...incoming.headers, 'cf-access-jwt-assertion': jwt },
    },
    (res) => {
      outgoing.writeHead(res.statusCode ?? 502, res.headers);
      res.pipe(outgoing);
    },
  );
  onward.on('error', () => outgoing.writeHead(502).end('Still starting. Reload in a moment.'));
  incoming.pipe(onward);
}).listen(SITE, '127.0.0.1', () => console.log(`\nDemo ready: http://localhost:${SITE}  (Ctrl+C to stop)\n`));

process.on('SIGINT', async () => {
  for (const c of children) c.kill();
  await Promise.all([db.drop(), audit.drop()]).catch(() => {});
  process.exit(0);
});
