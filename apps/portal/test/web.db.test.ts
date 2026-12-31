import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { makeTestDatabase } from '@co/sql/testing';

const app = join(import.meta.dirname, '..');
const repo = join(app, '..', '..');
const next = join(app, 'node_modules', 'next', 'dist', 'bin', 'next');
const children: ChildProcess[] = [];
let drop = async () => {};
afterAll(async () => {
  for (const c of children) c.kill('SIGKILL');
  await drop();
});
const until = async (check: () => Promise<boolean> | boolean) => {
  for (let i = 0; i < 150; i++) {
    if (
      await Promise.resolve()
        .then(check)
        .catch(() => false)
    )
      return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out');
};

describe('the customer portal against the real API', () => {
  it('signs in by code, offers the cars and sends a hire request', async () => {
    const db = await makeTestDatabase({
      migrationsDir: join(repo, 'db', 'front', 'migrations'),
      rolesFile: join(repo, 'db', 'roles.sql'),
    });
    drop = () => db.drop();
    const car = (
      await db.owner.query(
        `INSERT INTO fleet_catalogue VALUES (gen_random_uuid(), 'Toyota', 'Axio', 2019, 450000, 'KES') RETURNING vehicle_id`,
      )
    ).rows[0].vehicle_id as string;
    const PATH = process.env.PATH ?? '';
    let output = '';
    const api = spawn(process.execPath, [join(repo, 'services', 'customer-api', 'src', 'server.ts')], {
      env: {
        PATH,
        PORT: '4611',
        HOST: '127.0.0.1',
        DATABASE_URL: await db.login('co_front_customer'),
        AUTH_PEPPER: randomBytes(32).toString('base64'),
        DEV_PRINT_CODES: 'true',
      } as unknown as NodeJS.ProcessEnv,
    });
    api.stdout.on('data', (d) => (output += d));
    const env = {
      PATH,
      NODE_ENV: 'production' as const,
      CUSTOMER_API_URL: 'http://127.0.0.1:4611',
      INSECURE_DEMO: 'true',
    };
    execFileSync(process.execPath, [next, 'build'], { cwd: app, stdio: 'ignore', env });
    const web = spawn(process.execPath, [next, 'start', '-p', '3611'], { cwd: app, env, stdio: 'ignore' });
    children.push(api, web);
    const base = 'http://127.0.0.1:3611';
    await until(async () => (await fetch('http://127.0.0.1:4611/healthz')).ok && (await fetch(base)).ok);

    const jar = new Map<string, string>();
    const headers = () => ({ cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') });
    const post = async (fields: Record<string, string>, origin = base) => {
      const res = await fetch(`${base}/do`, {
        method: 'POST',
        redirect: 'manual',
        headers: { ...headers(), origin },
        body: new URLSearchParams(fields),
      });
      for (const c of res.headers.getSetCookie()) {
        const [k, v] = c.split(';')[0]!.split('=');
        jar.set(k!, v!);
      }
      return res;
    };
    const html = async (path: string) => (await fetch(base + path, { headers: headers() })).text();

    expect((await post({ what: 'code', email: 'ann@example.test' }, 'http://evil.test')).status).toBe(403);
    await post({ what: 'code', email: 'ann@example.test' });
    await until(() => /code is \d{6}/.test(output));
    await post({ what: 'verify', code: /code is (\d{6})/.exec(output)![1]! });
    expect(await html('/new/rental')).toContain('4,500.00');
    const sent = await post({
      what: 'request',
      line: 'rental',
      vehicleId: car,
      from: '2031-02-03T09:00',
      to: '2031-02-05T18:00',
      pickup: 'kisumu_office',
      driverName: 'Ann Otieno',
      driverLicence: 'DL12345',
    });
    expect(sent.headers.get('location')).toBe('/?sent=1');
    const saved = (await db.owner.query('SELECT state, payload_canonical FROM submissions')).rows[0];
    expect(saved.state).toBe('committed');
    expect(JSON.parse(saved.payload_canonical).from).toBe('2031-02-03T06:00:00.000Z');
    await post({ what: 'signout' });
    expect(await html('/')).toContain('Send me a code');
  }, 120_000);
});
