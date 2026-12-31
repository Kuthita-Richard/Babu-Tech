/** Local demonstration only: a throwaway database, two sample cars, and sign-in codes printed in this window. */
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { makeTestDatabase } from '@co/sql/testing';

const app = join(import.meta.dirname, '..');
const repo = join(app, '..', '..');
const next = join(app, 'node_modules', 'next', 'dist', 'bin', 'next');
process.env.TEST_ADMIN_URL ??= 'postgres://postgres:postgres@127.0.0.1:5432/postgres';
const db = await makeTestDatabase({
  migrationsDir: join(repo, 'db', 'front', 'migrations'),
  rolesFile: join(repo, 'db', 'roles.sql'),
});
await db.owner.query(`INSERT INTO fleet_catalogue VALUES
  (gen_random_uuid(), 'Toyota', 'Axio', 2019, 450000, 'KES'), (gen_random_uuid(), 'Mazda', 'Demio', 2018, 350000, 'KES')`);
const env = { ...process.env } as NodeJS.ProcessEnv;
const api = spawn(process.execPath, [join(repo, 'services', 'customer-api', 'src', 'server.ts')], {
  stdio: 'inherit',
  env: {
    ...env,
    NODE_ENV: 'development',
    PORT: '4011',
    HOST: '127.0.0.1',
    DATABASE_URL: await db.login('co_front_customer'),
    AUTH_PEPPER: randomBytes(32).toString('base64'),
    DEV_PRINT_CODES: 'true',
  },
});
const prod = {
  ...env,
  NODE_ENV: 'production' as const,
  CUSTOMER_API_URL: 'http://127.0.0.1:4011',
  INSECURE_DEMO: 'true',
};
execFileSync(process.execPath, [next, 'build'], { cwd: app, stdio: 'inherit', env: prod });
const web = spawn(process.execPath, [next, 'start', '-H', '127.0.0.1', '-p', '3001'], {
  cwd: app,
  stdio: 'inherit',
  env: prod,
});
console.log(
  '\nPortal demo: http://localhost:3001  (the sign-in code appears in this window; Ctrl+C to stop)\n',
);
process.on('SIGINT', async () => {
  api.kill();
  web.kill();
  await db.drop().catch(() => {});
  process.exit(0);
});
