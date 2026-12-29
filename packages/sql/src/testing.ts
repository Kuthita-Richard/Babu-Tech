import pg from 'pg';

/** Test helpers: connect as the owner, try a statement as another role, and see exactly which database error came back. */
export const PG = {
  DENIED: '42501',
  UNIQUE: '23505',
  FOREIGN_KEY: '23503',
  CHECK: '23514',
  NOT_NULL: '23502',
  INTEGRITY: '23000',
  RAISED: 'P0001',
} as const;

export async function connectOwner(envName: string): Promise<pg.Client> {
  const url = process.env[envName];
  if (!url) throw new Error(`Set ${envName} to run the database tests (see .env.example).`);
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}

/** Everything inside happens in one transaction that is always rolled back, so tests leave nothing behind. */
export async function rollbackScope<T>(client: pg.Client, work: () => Promise<T>): Promise<T> {
  await client.query('BEGIN');
  try {
    return await work();
  } finally {
    await client.query('ROLLBACK');
  }
}

export const actAs = (client: pg.Client, role: string) =>
  client.query(`SET LOCAL ROLE ${pg.escapeIdentifier(role)}`);
export const actAsOwner = (client: pg.Client) => client.query('RESET ROLE');

export type Attempt = { ok: true; rows: unknown[] } | { ok: false; code: string; message: string };

/** Runs a statement inside a savepoint, so a refusal does not poison the rest of the test's transaction. */
export async function attempt(client: pg.Client, sql: string, params: unknown[] = []): Promise<Attempt> {
  await client.query('SAVEPOINT attempt');
  try {
    const res = await client.query(sql, params);
    await client.query('RELEASE SAVEPOINT attempt');
    return { ok: true, rows: res.rows };
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT attempt');
    return {
      ok: false,
      code: (error as { code?: string }).code ?? 'unknown',
      message: (error as Error).message,
    };
  }
}

/**
 * Like attempt, but opens its own transaction, for a client that is not already inside one. With commit, a successful
 * statement is kept; otherwise it is rolled back so the test leaves nothing behind.
 */
export async function tryStatement(
  client: pg.Client,
  sql: string,
  params: unknown[] = [],
  options: { commit?: boolean } = {},
): Promise<Attempt> {
  await client.query('BEGIN');
  try {
    const res = await client.query(sql, params);
    await client.query(options.commit ? 'COMMIT' : 'ROLLBACK');
    return { ok: true, rows: res.rows };
  } catch (error) {
    await client.query('ROLLBACK');
    return {
      ok: false,
      code: (error as { code?: string }).code ?? 'unknown',
      message: (error as Error).message,
    };
  }
}

/** For assertions: the database error code, or "ok". */
export const outcome = (a: Attempt): string => (a.ok ? 'ok' : a.code);

import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

/** Creates the group roles (once per cluster) and a throwaway database, runs its migrations, and returns connection strings. */
export async function makeTestDatabase(opts: { migrationsDir: string; rolesFile: string }) {
  const { migrate } = await import('./migrate.ts');
  const adminUrl = process.env.TEST_ADMIN_URL;
  if (!adminUrl) throw new Error('Set TEST_ADMIN_URL to a superuser connection (see .env).');
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query('SELECT pg_advisory_lock(7342002)');
  try {
    await admin.query(readFileSync(opts.rolesFile, 'utf8'));
  } finally {
    await admin.query('SELECT pg_advisory_unlock(7342002)');
  }
  const name = `co_test_${randomBytes(5).toString('hex')}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const connectionString = url.toString();
  await migrate({ connectionString, dir: opts.migrationsDir });
  const owner = new pg.Client({ connectionString });
  await owner.connect();
  const logins: string[] = [];
  return {
    owner,
    connectionString,
    /** A real login that is a member of one group role, so a test exercises the same privileges a service would have. */
    async login(groupRole: string): Promise<string> {
      const user = `t_${randomBytes(5).toString('hex')}`;
      await admin.query(
        `CREATE ROLE ${user} LOGIN PASSWORD 'test-only' IN ROLE ${pg.escapeIdentifier(groupRole)}`,
      );
      logins.push(user);
      const u = new URL(connectionString);
      u.username = user;
      u.password = 'test-only';
      return u.toString();
    },
    async drop() {
      await owner.end();
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      for (const user of logins) await admin.query(`DROP ROLE IF EXISTS ${user}`);
      await admin.end();
    },
  };
}
