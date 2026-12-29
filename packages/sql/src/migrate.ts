import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

/**
 * A migration is a file named 0001_what_it_does.sql in one folder per database. They run in order, each in its own
 * transaction, exactly once. Applied files are fingerprinted: editing one afterwards is refused, because a database
 * built from the edited file would no longer match the ones already in the field.
 */
export interface MigrationFile {
  version: string;
  name: string;
  sql: string;
  checksum: string;
  /** A first line of "-- no-transaction" lets a file run statements that cannot sit in a transaction (CREATE INDEX CONCURRENTLY). */
  transactional: boolean;
}

export class MigrationError extends Error {}

const FILE = /^(\d{4})_([a-z0-9_]+)\.sql$/;

export function readMigrations(dir: string): MigrationFile[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const out: MigrationFile[] = [];
  for (const file of files) {
    const m = FILE.exec(file);
    if (!m) throw new MigrationError(`"${file}" does not match 0001_snake_case_name.sql`);
    const sql = readFileSync(join(dir, file), 'utf8');
    out.push({
      version: m[1] as string,
      name: m[2] as string,
      sql,
      checksum: createHash('sha256').update(sql).digest('hex'),
      transactional: !/^\s*--\s*no-transaction/i.test(sql),
    });
  }
  out.forEach((f, i) => {
    if (Number(f.version) !== i + 1)
      throw new MigrationError(
        `migration numbers must run 0001, 0002, ... without gaps or repeats (saw ${f.version} at position ${i + 1})`,
      );
  });
  return out;
}

export interface MigrateOptions {
  connectionString: string;
  dir: string;
  log?: (line: string) => void;
}

const LOCK_KEY = 7_342_001; // one lock for the migration runner, so two deploys cannot migrate at once

export async function migrate(options: MigrateOptions): Promise<string[]> {
  const log = options.log ?? (() => undefined);
  const files = readMigrations(options.dir);
  const client = new pg.Client({ connectionString: options.connectionString, application_name: 'migrator' });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY, name text NOT NULL, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const { rows } = await client.query<{ version: string; checksum: string }>(
      'SELECT version, checksum FROM schema_migrations ORDER BY version',
    );
    const done = new Map(rows.map((r) => [r.version, r.checksum]));
    for (const f of files) {
      const have = done.get(f.version);
      if (have !== undefined && have !== f.checksum)
        throw new MigrationError(
          `migration ${f.version}_${f.name} was changed after it was applied. Add a new migration instead of editing an old one.`,
        );
    }
    for (const version of done.keys()) {
      if (!files.some((f) => f.version === version))
        throw new MigrationError(`the database has migration ${version}, which is missing from the folder`);
    }
    for (const f of files) {
      if (done.has(f.version)) continue;
      log(`applying ${f.version}_${f.name}`);
      try {
        if (f.transactional) await client.query('BEGIN');
        await client.query(f.sql);
        await client.query('INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)', [
          f.version,
          f.name,
          f.checksum,
        ]);
        if (f.transactional) await client.query('COMMIT');
      } catch (error) {
        if (f.transactional) await client.query('ROLLBACK').catch(() => undefined);
        throw new MigrationError(`migration ${f.version}_${f.name} failed: ${(error as Error).message}`);
      }
      applied.push(`${f.version}_${f.name}`);
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
    await client.end();
  }
  return applied;
}
