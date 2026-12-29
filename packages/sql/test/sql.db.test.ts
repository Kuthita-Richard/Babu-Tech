import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MigrationError, createPool, inTransaction, migrate, readMigrations } from '../src/index.ts';

const adminUrl = process.env.TEST_ADMIN_URL as string;
let admin: pg.Client;
const created: string[] = [];

beforeAll(async () => {
  if (!adminUrl)
    throw new Error('Set TEST_ADMIN_URL to a superuser connection on the postgres database (see .env).');
  admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
});
afterAll(async () => {
  for (const name of created) await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.end();
});

async function freshDb(): Promise<string> {
  const name = `co_test_${randomBytes(5).toString('hex')}`;
  await admin.query(`CREATE DATABASE ${name}`);
  created.push(name);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return url.toString();
}
function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'mig-'));
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql);
  return dir;
}
const tables = async (url: string) => {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const { rows } = await c.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1",
  );
  await c.end();
  return rows.map((r) => r.table_name as string);
};

describe('migration files', () => {
  it('reads in order and fingerprints', () => {
    const m = readMigrations(folder({ '0001_a.sql': 'select 1;', '0002_b.sql': 'select 2;' }));
    expect(m.map((x) => x.version)).toEqual(['0001', '0002']);
    expect(m[0]?.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(m[0]?.checksum).not.toBe(m[1]?.checksum);
  });
  it('refuses bad names, gaps and repeats', () => {
    expect(() => readMigrations(folder({ 'init.sql': 'x' }))).toThrow(MigrationError);
    expect(() => readMigrations(folder({ '0001_Bad.sql': 'x' }))).toThrow(MigrationError);
    expect(() => readMigrations(folder({ '0001_a.sql': 'x', '0003_c.sql': 'x' }))).toThrow(/without gaps/);
    expect(() => readMigrations(folder({ '0002_b.sql': 'x' }))).toThrow(/without gaps/);
  });
});

describe('running migrations', () => {
  it('applies and then is idempotent', async () => {
    const url = await freshDb();
    const dir = folder({
      '0001_a.sql': 'CREATE TABLE a (id int PRIMARY KEY);',
      '0002_b.sql': 'CREATE TABLE b (id int REFERENCES a(id));',
    });
    expect(await migrate({ connectionString: url, dir })).toEqual(['0001_a', '0002_b']);
    expect(await migrate({ connectionString: url, dir })).toEqual([]);
    expect(await tables(url)).toEqual(['a', 'b', 'schema_migrations']);
  });

  it('adds only the new file when one is added later', async () => {
    const url = await freshDb();
    const dir = folder({ '0001_a.sql': 'CREATE TABLE a (id int);' });
    await migrate({ connectionString: url, dir });
    writeFileSync(join(dir, '0002_b.sql'), 'CREATE TABLE b (id int);');
    expect(await migrate({ connectionString: url, dir })).toEqual(['0002_b']);
  });

  it('refuses an applied file that was edited afterwards', async () => {
    const url = await freshDb();
    const dir = folder({ '0001_a.sql': 'CREATE TABLE a (id int);' });
    await migrate({ connectionString: url, dir });
    writeFileSync(join(dir, '0001_a.sql'), 'CREATE TABLE a (id int, sneaky text);');
    await expect(migrate({ connectionString: url, dir })).rejects.toThrow(/changed after it was applied/);
  });

  it('refuses when the database has a migration the folder lacks', async () => {
    const url = await freshDb();
    await migrate({
      connectionString: url,
      dir: folder({ '0001_a.sql': 'CREATE TABLE a (id int);', '0002_b.sql': 'CREATE TABLE b (id int);' }),
    });
    await expect(
      migrate({ connectionString: url, dir: folder({ '0001_a.sql': 'CREATE TABLE a (id int);' }) }),
    ).rejects.toThrow(/changed|missing/);
  });

  it('a failing migration rolls back completely and is not recorded, and earlier ones stay', async () => {
    const url = await freshDb();
    const dir = folder({
      '0001_a.sql': 'CREATE TABLE a (id int);',
      '0002_bad.sql': 'CREATE TABLE half (id int); INSERT INTO nowhere VALUES (1);',
    });
    await expect(migrate({ connectionString: url, dir })).rejects.toThrow(/0002_bad failed/);
    expect(await tables(url)).toEqual(['a', 'schema_migrations']); // "half" was rolled back
    writeFileSync(join(dir, '0002_bad.sql'), 'CREATE TABLE fixed (id int);');
    expect(await migrate({ connectionString: url, dir })).toEqual(['0002_bad']); // the failed one was never recorded, so a fix can apply
  });

  it('two runners at the same time apply each migration exactly once', async () => {
    const url = await freshDb();
    const dir = folder({
      '0001_a.sql': 'CREATE TABLE a (id int);',
      '0002_b.sql': 'CREATE TABLE b (id int);',
      '0003_c.sql': 'CREATE TABLE c (id int);',
    });
    const results = await Promise.all([1, 2, 3, 4].map(() => migrate({ connectionString: url, dir })));
    expect(results.flat().sort()).toEqual(['0001_a', '0002_b', '0003_c']);
    expect(await tables(url)).toEqual(['a', 'b', 'c', 'schema_migrations']);
  });

  it('runs a no-transaction file outside a transaction', async () => {
    const url = await freshDb();
    const dir = folder({
      '0001_a.sql': 'CREATE TABLE a (id int);',
      '0002_idx.sql': '-- no-transaction\nCREATE INDEX CONCURRENTLY a_id ON a (id);',
    });
    expect(await migrate({ connectionString: url, dir })).toEqual(['0001_a', '0002_idx']);
  });
});

describe('transactions', () => {
  it('commits everything or nothing', async () => {
    const url = await freshDb();
    await migrate({
      connectionString: url,
      dir: folder({ '0001_t.sql': 'CREATE TABLE t (id int PRIMARY KEY, v int);' }),
    });
    const pool = createPool({ connectionString: url, applicationName: 'test' });
    await inTransaction(pool, async (c) => void (await c.query('INSERT INTO t VALUES (1, 10)')));
    await expect(
      inTransaction(pool, async (c) => {
        await c.query('INSERT INTO t VALUES (2, 20)');
        await c.query('INSERT INTO t VALUES (1, 99)'); // duplicate key
      }),
    ).rejects.toMatchObject({ code: '23505' });
    const { rows } = await pool.query('SELECT id FROM t ORDER BY id');
    expect(rows).toEqual([{ id: 1 }]);
    await pool.end();
  });

  it('retries when two serializable transactions conflict, and ends with the right total', async () => {
    const url = await freshDb();
    await migrate({
      connectionString: url,
      dir: folder({
        '0001_t.sql': 'CREATE TABLE counter (id int PRIMARY KEY, n int); INSERT INTO counter VALUES (1, 0);',
      }),
    });
    const pool = createPool({ connectionString: url, applicationName: 'test', max: 12 });
    const bump = () =>
      inTransaction(
        pool,
        async (c) => {
          const { rows } = await c.query('SELECT n FROM counter WHERE id = 1');
          await new Promise((r) => setTimeout(r, 15));
          await c.query('UPDATE counter SET n = $1 WHERE id = 1', [rows[0].n + 1]);
        },
        { isolation: 'serializable', retries: 20 },
      );
    await Promise.all(Array.from({ length: 10 }, bump));
    const { rows } = await pool.query('SELECT n FROM counter');
    expect(rows[0].n).toBe(10); // no lost updates
    await pool.end();
  });

  it('does not retry an ordinary error', async () => {
    const url = await freshDb();
    const pool = createPool({ connectionString: url, applicationName: 'test' });
    let runs = 0;
    await expect(
      inTransaction(pool, async (c) => {
        runs++;
        await c.query('SELECT * FROM does_not_exist');
      }),
    ).rejects.toMatchObject({ code: '42P01' });
    expect(runs).toBe(1);
    await pool.end();
  });

  it('sets row-level-security settings for this transaction only, and rejects odd names', async () => {
    const url = await freshDb();
    const pool = createPool({ connectionString: url, applicationName: 'test', max: 1 });
    const seen = await inTransaction(
      pool,
      async (c) => (await c.query("SELECT current_setting('app.customer_id', true) AS v")).rows[0].v,
      { settings: { 'app.customer_id': 'abc' } },
    );
    expect(seen).toBe('abc');
    const after = (await pool.query("SELECT current_setting('app.customer_id', true) AS v")).rows[0].v;
    expect(after === '' || after === null).toBe(true); // did not leak into the next use of the connection
    await expect(
      inTransaction(pool, async () => undefined, { settings: { 'app.x; DROP TABLE t': '1' } }),
    ).rejects.toThrow(/must look like/);
    await expect(
      inTransaction(pool, async () => undefined, { settings: { search_path: 'x' } }),
    ).rejects.toThrow(/must look like/);
    await pool.end();
  });
});
