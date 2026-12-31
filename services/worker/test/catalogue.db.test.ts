import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPool } from '@co/sql';
import { makeTestDatabase } from '@co/sql/testing';
import { syncCatalogue } from '../src/catalogue.ts';

const root = join(import.meta.dirname, '..', '..', '..', 'db');
const rolesFile = join(root, 'roles.sql');

describe('the public car list', () => {
  it('holds only bookable cars, follows changes, and customers cannot edit it', async () => {
    const front = await makeTestDatabase({ migrationsDir: join(root, 'front', 'migrations'), rolesFile });
    const main = await makeTestDatabase({ migrationsDir: join(root, 'main', 'migrations'), rolesFile });
    const pools = [
      createPool({ connectionString: await front.login('co_front_worker'), applicationName: 'w' }),
      createPool({ connectionString: await main.login('co_main_worker'), applicationName: 'w' }),
      createPool({ connectionString: await front.login('co_front_customer'), applicationName: 'c' }),
    ] as const;
    const [frontPool, mainPool, customer] = pools;
    await main.owner
      .query(`INSERT INTO vehicles (registration, make, model, year, branch_id, daily_rate_minor, status)
      VALUES ('KAA 001A', 'A', 'a', 2019, 'k', 100, 'available'), ('KAA 002A', 'B', 'b', 2019, 'k', 100, 'retired')`);
    const sync = () => syncCatalogue({ front: frontPool, main: mainPool });
    const makes = async () =>
      (await customer.query('SELECT make FROM fleet_catalogue')).rows.map((r) => r.make);
    expect(await sync()).toBe(1);
    await Promise.all([sync(), sync()]);
    expect(await makes()).toEqual(['A']);
    await main.owner.query(`UPDATE vehicles SET status = 'maintenance'`);
    await sync();
    expect(await makes()).toEqual([]);
    for (const sql of ['DELETE FROM fleet_catalogue', `UPDATE fleet_catalogue SET make = 'x'`])
      await expect(customer.query(sql)).rejects.toMatchObject({ code: '42501' });
    await Promise.all(pools.map((p) => p.end()));
    await front.drop();
    await main.drop();
  });
});
