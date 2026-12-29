import pg from 'pg';

export interface PoolOptions {
  connectionString: string;
  /** Shown in pg_stat_activity, so a slow query can be traced to a service. */
  applicationName: string;
  max?: number;
  statementTimeoutMs?: number;
}

/**
 * One pool per service per database. Time limits are set here so a stuck query cannot hold a connection forever, and the
 * error handler exists because an idle connection dropping would otherwise crash the whole process.
 */
export function createPool(options: PoolOptions): pg.Pool {
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    application_name: options.applicationName,
    max: options.max ?? 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: options.statementTimeoutMs ?? 15_000,
    idle_in_transaction_session_timeout: 30_000,
  });
  pool.on('error', (error) => {
    process.stderr.write(`[sql] idle connection error: ${error.message}\n`);
  });
  return pool;
}

const RETRYABLE = new Set(['40001', '40P01']); // serialization failure, deadlock

export interface TxOptions {
  isolation?: 'read committed' | 'repeatable read' | 'serializable';
  /** Retries when the database asks for it (conflicting concurrent updates). The work must be safe to run again. */
  retries?: number;
  /** Settings visible to row-level security for this transaction only, for example { 'app.customer_id': id }. */
  settings?: Record<string, string>;
}

/** Runs work in one transaction: all of it commits or none of it does. */
export async function inTransaction<T>(
  pool: pg.Pool,
  work: (client: pg.PoolClient) => Promise<T>,
  options: TxOptions = {},
): Promise<T> {
  const attempts = (options.retries ?? 2) + 1;
  for (let attempt = 1; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query(`BEGIN ISOLATION LEVEL ${(options.isolation ?? 'read committed').toUpperCase()}`);
      for (const [key, value] of Object.entries(options.settings ?? {})) {
        if (!/^app\.[a-z_]+$/.test(key)) throw new Error(`setting "${key}" must look like app.some_name`);
        await client.query('SELECT set_config($1, $2, true)', [key, value]);
      }
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      const code = (error as { code?: string }).code;
      if (code && RETRYABLE.has(code) && attempt < attempts) continue;
      throw error;
    } finally {
      client.release();
    }
  }
}
