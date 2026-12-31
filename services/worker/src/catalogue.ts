import type pg from 'pg';

/** Makes the public car list match the fleet. Safe to repeat, and readers never see it half done. */
export async function syncCatalogue({ front, main }: { front: pg.Pool; main: pg.Pool }): Promise<number> {
  const { rows } = await main.query(
    `SELECT id AS vehicle_id, make, model, year, daily_rate_minor::text, currency FROM vehicles WHERE status = 'available'`,
  );
  const client = await front.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['fleet_catalogue']);
    await client.query('DELETE FROM fleet_catalogue');
    await client.query(
      'INSERT INTO fleet_catalogue SELECT * FROM jsonb_populate_recordset(NULL::fleet_catalogue, $1::jsonb)',
      [JSON.stringify(rows)],
    );
    await client.query('COMMIT');
    return rows.length;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
