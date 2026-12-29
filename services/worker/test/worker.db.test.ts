import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { advance, commit, createDraft, myView, placeHold, updateDraft, withAccount } from '@co/front';
import { addVehicle, getRental, importRental, listRentals, moveRental, pendingOutbox } from '@co/rentals';
import { createPool } from '@co/sql';
import { makeTestDatabase } from '@co/sql/testing';
import { runImporter } from '../src/importer.ts';
import { runProjector } from '../src/projector.ts';

const root = join(import.meta.dirname, '..', '..', '..', 'db');
let frontDb: Awaited<ReturnType<typeof makeTestDatabase>>;
let mainDb: Awaited<ReturnType<typeof makeTestDatabase>>;
let customer: pg.Pool;
let frontWorker: pg.Pool;
let mainWorker: pg.Pool;
let office: pg.Pool;
let car: { id: string; registration: string };
let frontWorkerUrl: string;
let mainWorkerUrl: string;

const deps = () => ({ front: frontWorker, main: mainWorker });
let n = 0;

async function account(
  email = `w${++n}-${Math.random().toString(36).slice(2, 8)}@example.test`,
): Promise<string> {
  return (await frontDb.owner.query('INSERT INTO accounts (email) VALUES ($1) RETURNING id', [email])).rows[0]
    .id;
}
const rentalPayload = (over: Record<string, unknown> = {}) => ({
  vehicleId: car.id,
  from: '2034-03-10T09:00:00.000Z',
  to: '2034-03-12T09:00:00.000Z',
  pickup: 'kisumu_office',
  driverName: 'Ann Otieno',
  driverLicence: 'DL-1',
  ...over,
});
/** A customer's request, committed exactly as the customer API would do it. */
async function commitRental(
  accountId: string,
  payload: Record<string, unknown> = rentalPayload(),
  line: 'rental' | 'loan' = 'rental',
) {
  return withAccount(customer, accountId, `customer:${accountId}`, async (c) => {
    const d = await createDraft(c, accountId, line, 1, payload);
    await advance(c, d.id, 'submitted');
    return (await commit(c, d.id))!;
  });
}
const stateOf = async (id: string) =>
  (await frontDb.owner.query('SELECT state FROM submissions WHERE id = $1', [id])).rows[0].state as string;
const portal = (accountId: string) => withAccount(customer, accountId, 'c', (c) => myView(c));
const blocks = async (vehicleId: string) =>
  (
    await frontDb.owner.query('SELECT source_ref FROM vehicle_blocks WHERE vehicle_id = $1', [vehicleId])
  ).rows.map((r) => r.source_ref as string);
const drain = async () => {
  for (let i = 0; i < 5; i++) {
    await runImporter(deps());
    const p = await runProjector(deps());
    if (p.processed === 0) break;
  }
};

beforeAll(async () => {
  frontDb = await makeTestDatabase({
    migrationsDir: join(root, 'front', 'migrations'),
    rolesFile: join(root, 'roles.sql'),
  });
  mainDb = await makeTestDatabase({
    migrationsDir: join(root, 'main', 'migrations'),
    rolesFile: join(root, 'roles.sql'),
  });
  customer = createPool({
    connectionString: await frontDb.login('co_front_customer'),
    applicationName: 'customer',
    max: 10,
  });
  frontWorkerUrl = await frontDb.login('co_front_worker');
  mainWorkerUrl = await mainDb.login('co_main_worker');
  frontWorker = createPool({ connectionString: frontWorkerUrl, applicationName: 'fw', max: 15 });
  mainWorker = createPool({ connectionString: mainWorkerUrl, applicationName: 'mw', max: 15 });
  office = createPool({
    connectionString: await mainDb.login('co_main_office'),
    applicationName: 'office',
    max: 5,
  });
  car = await addVehicle(office, {
    registration: 'KDA 123A',
    make: 'Toyota',
    model: 'Axio',
    year: 2018,
    branchId: 'kisumu',
    dailyRateMinor: 550_000n,
    currency: 'KES',
  });
});
afterAll(async () => {
  await Promise.all([customer.end(), frontWorker.end(), mainWorker.end(), office.end()]);
  await Promise.all([frontDb.drop(), mainDb.drop()]);
});

describe("from a customer's request to the back office and back", () => {
  it('imports a committed request, marks it imported, and shows the customer a plain-words status', async () => {
    const a = await account();
    const sub = await commitRental(a);
    expect(await runImporter(deps())).toMatchObject({ imported: 1, rejected: 0, skipped: 0, failed: [] });
    expect(await stateOf(sub.id)).toBe('imported');
    const rental = (await listRentals(office)).find((r) => r.sourceSubmissionId === sub.id)!;
    expect(rental).toMatchObject({ status: 'requested', driverName: 'Ann Otieno' });
    expect(await runProjector(deps())).toMatchObject({ failed: 0 });
    expect(await portal(a)).toEqual([
      {
        objectType: 'rental',
        objectId: rental.id,
        status: 'Request received',
        summary: expect.objectContaining({ vehicle: 'Toyota Axio (KDA 123A)', code: 'requested' }),
      },
    ]);
  });

  it('is safe to run again: nothing new is imported or projected, and nothing is duplicated', async () => {
    const before = (await listRentals(office)).length;
    expect(await runImporter(deps())).toMatchObject({ imported: 0, rejected: 0, failed: [] });
    expect(await runProjector(deps())).toEqual({ processed: 0, failed: 0 });
    expect((await listRentals(office)).length).toBe(before);
  });

  it('confirming blocks the vehicle for everyone else; cancelling frees it; the customer sees each step', async () => {
    const v = await addVehicle(office, {
      registration: 'KBB 200B',
      make: 'Mazda',
      model: 'Demio',
      year: 2019,
      branchId: 'kisumu',
      dailyRateMinor: 400_000n,
      currency: 'KES',
    });
    const [a, other] = [await account(), await account()];
    await commitRental(
      a,
      rentalPayload({ vehicleId: v.id, from: '2034-05-01T09:00:00.000Z', to: '2034-05-04T09:00:00.000Z' }),
    );
    await drain();
    const rental = (await listRentals(office)).find((r) => r.vehicleId === v.id)!;
    expect(await blocks(v.id)).toEqual([]); // a request alone blocks nothing
    await moveRental(office, rental.id, 'confirmed', 'staff:amina', { depositMinor: 100_000n });
    await drain();
    expect((await portal(a)).find((p) => p.objectId === rental.id)?.status).toBe('Confirmed');
    expect(await blocks(v.id)).toEqual([rental.id]);
    // Another customer cannot hold an overlapping period, but can hold the day it ends.
    await expect(
      withAccount(customer, other, 'c', (c) =>
        placeHold(c, other, v.id, new Date('2034-05-03T09:00:00Z'), new Date('2034-05-05T09:00:00Z')),
      ),
    ).rejects.toMatchObject({ code: '23P01' });
    await expect(
      withAccount(customer, other, 'c', (c) =>
        placeHold(c, other, v.id, new Date('2034-05-04T09:00:00Z'), new Date('2034-05-05T09:00:00Z')),
      ),
    ).resolves.toBeDefined();
    await moveRental(office, rental.id, 'cancelled', 'staff:amina');
    await drain();
    expect((await portal(a)).find((p) => p.objectId === rental.id)?.status).toBe('Cancelled');
    expect(await blocks(v.id)).toEqual([]);
    await expect(
      withAccount(customer, other, 'c', (c) =>
        placeHold(c, other, v.id, new Date('2034-05-01T09:00:00Z'), new Date('2034-05-03T09:00:00Z')),
      ),
    ).resolves.toBeDefined();
  });

  it('records a request that cannot become a rental as rejected, and still marks it imported (it was handled, not lost)', async () => {
    const a = await account();
    const sub = await commitRental(a, rentalPayload({ vehicleId: randomUUID() }));
    expect(await runImporter(deps())).toMatchObject({ imported: 0, rejected: 1, failed: [] });
    expect(await stateOf(sub.id)).toBe('imported');
    const rec = (
      await mainDb.owner.query('SELECT result, reject_reason FROM import_records WHERE submission_id = $1', [
        sub.id,
      ])
    ).rows[0];
    expect(rec).toEqual({ result: 'rejected', reject_reason: 'no such vehicle' });
  });

  it('leaves lines it has no handler for exactly as they were', async () => {
    const a = await account();
    const sub = await commitRental(
      a,
      {
        amount: '5000.00',
        termMonths: 12,
        purpose: 'business',
        fullName: 'Ann Otieno',
        phone: '+254700000001',
        consentToCheck: true,
      },
      'loan',
    );
    const report = await runImporter(deps());
    expect(report.skipped).toBeGreaterThanOrEqual(1);
    expect(await stateOf(sub.id)).toBe('committed');
  });
});

describe('when things go wrong', () => {
  it('a submission whose content no longer matches its hash is refused, stays visible, and does not block the ones behind it', async () => {
    const [bad, good] = [await account(), await account()];
    const tampered = await commitRental(bad);
    await frontDb.owner.query('BEGIN');
    await frontDb.owner.query('SET LOCAL session_replication_role = replica'); // only someone who can switch triggers off could do this
    await frontDb.owner.query(
      `UPDATE submissions SET payload_canonical = replace(payload_canonical, 'Ann', 'Eve') WHERE id = $1`,
      [tampered.id],
    );
    await frontDb.owner.query('COMMIT');
    const fine = await commitRental(
      good,
      rentalPayload({ from: '2034-08-01T09:00:00.000Z', to: '2034-08-03T09:00:00.000Z' }),
    );
    const report = await runImporter(deps());
    expect(report.failed).toEqual([{ submissionId: tampered.id, reason: 'payload does not match its hash' }]);
    expect(await stateOf(tampered.id)).toBe('committed'); // not marked: still visible as unprocessed
    expect(await stateOf(fine.id)).toBe('imported'); // the next one went through
    expect((await listRentals(office)).some((r) => r.sourceSubmissionId === tampered.id)).toBe(false);
    expect(
      await mainDb.owner
        .query('SELECT 1 FROM import_records WHERE submission_id = $1', [tampered.id])
        .then((r) => r.rowCount),
    ).toBe(0);
  });

  it('an account that is no longer active is not imported, and is reported', async () => {
    const a = await account();
    const sub = await commitRental(a);
    await frontDb.owner.query("UPDATE accounts SET status = 'locked' WHERE id = $1", [a]);
    expect((await runImporter(deps())).failed).toContainEqual({
      submissionId: sub.id,
      reason: 'the account is not active',
    });
    expect(await stateOf(sub.id)).toBe('committed');
  });

  it('items that cannot be imported back off instead of being retried every pass, so they cannot starve the queue behind them', async () => {
    const stuck: string[] = [];
    for (let i = 0; i < 5; i++) {
      const a = await account();
      const sub = await commitRental(
        a,
        rentalPayload({
          from: `2038-0${1 + (i % 5)}-01T09:00:00.000Z`,
          to: `2038-0${1 + (i % 5)}-02T09:00:00.000Z`,
        }),
      );
      await frontDb.owner.query("UPDATE accounts SET status = 'locked' WHERE id = $1", [a]);
      stuck.push(sub.id);
    }
    const healthy = await commitRental(
      await account(),
      rentalPayload({ from: '2038-07-01T09:00:00.000Z', to: '2038-07-02T09:00:00.000Z' }),
    );
    // A batch of only 3 per pass: the 5 stuck (older) ones fill it more than once over.
    const first = await runImporter({ ...deps(), limit: 3 });
    expect(first.failed.length).toBe(3);
    const second = await runImporter({ ...deps(), limit: 3 });
    expect(second.failed.length).toBe(2); // the remaining two stuck ones; the first three are now waiting
    const third = await runImporter({ ...deps(), limit: 3 });
    expect(third.failed).toEqual([]); // everything stuck is backing off
    expect(await stateOf(healthy.id)).toBe('imported'); // and the healthy one behind them got through
    const row = (
      await frontDb.owner.query(
        'SELECT import_attempts, retry_after > now() AS waiting FROM submissions WHERE id = $1',
        [stuck[0]],
      )
    ).rows[0];
    expect(row).toEqual({ import_attempts: 1, waiting: true });
    // Once the delay has passed (simulated), it is tried again and the attempt count grows.
    await frontDb.owner.query(
      "UPDATE submissions SET retry_after = now() - interval '1 second' WHERE id = $1",
      [stuck[0]],
    );
    expect((await runImporter({ ...deps(), limit: 3 })).failed).toEqual([
      { submissionId: stuck[0], reason: 'the account is not active' },
    ]);
    expect(
      (await frontDb.owner.query('SELECT import_attempts FROM submissions WHERE id = $1', [stuck[0]])).rows[0]
        .import_attempts,
    ).toBe(2);
    await frontDb.owner.query(
      "UPDATE accounts SET status = 'active' WHERE id IN (SELECT account_id FROM submissions WHERE id = ANY($1))",
      [stuck],
    );
    await frontDb.owner.query('UPDATE submissions SET retry_after = NULL WHERE id = ANY($1)', [stuck]);
    expect((await runImporter({ ...deps(), limit: 10 })).failed).toEqual([]);
    for (const id of stuck) expect(await stateOf(id)).toBe('imported'); // fixing the cause lets them through
  });

  it('a crash between "taken into Main" and "marked imported" repeats cleanly', async () => {
    const a = await account();
    const sub = await commitRental(
      a,
      rentalPayload({ from: '2034-09-01T09:00:00.000Z', to: '2034-09-02T09:00:00.000Z' }),
    );
    const text = (
      await frontDb.owner.query('SELECT payload_canonical, payload_hash FROM submissions WHERE id = $1', [
        sub.id,
      ])
    ).rows[0];
    // The first half happened, then the process died:
    await importRental(mainWorker, {
      submissionId: sub.id,
      accountId: a,
      payloadHash: text.payload_hash,
      payloadCanonical: text.payload_canonical,
      email: 'x@example.test',
      phone: null,
    });
    expect(await stateOf(sub.id)).toBe('committed');
    expect((await runImporter(deps())).failed).toEqual([]);
    expect(await stateOf(sub.id)).toBe('imported');
    expect(
      (
        await mainDb.owner.query('SELECT count(*)::int AS n FROM rentals WHERE source_submission_id = $1', [
          sub.id,
        ])
      ).rows[0].n,
    ).toBe(1);
  });

  it('if Main cannot be reached, nothing is marked imported; once it is back the request goes through', async () => {
    const a = await account();
    const sub = await commitRental(
      a,
      rentalPayload({ from: '2039-03-01T09:00:00.000Z', to: '2039-03-02T09:00:00.000Z' }),
    );
    const deadMain = createPool({ connectionString: mainWorkerUrl, applicationName: 'dead-main', max: 1 });
    await deadMain.end();
    const report = await runImporter({ front: frontWorker, main: deadMain, limit: 200 });
    expect(report.failed.some((f) => f.submissionId === sub.id)).toBe(true);
    expect(await stateOf(sub.id)).toBe('committed'); // never claimed to be imported
    expect(
      (
        await mainDb.owner.query('SELECT count(*)::int AS n FROM rentals WHERE source_submission_id = $1', [
          sub.id,
        ])
      ).rows[0].n,
    ).toBe(0);
    await frontDb.owner.query('UPDATE submissions SET retry_after = NULL WHERE id = $1', [sub.id]); // simulate the delay passing
    expect((await runImporter({ ...deps(), limit: 200 })).failed).toEqual([]);
    expect(await stateOf(sub.id)).toBe('imported');
  });

  it('RACE: two importers working at once take each of thirty requests in exactly once', async () => {
    const accounts: string[] = [];
    for (let i = 0; i < 30; i++) accounts.push(await account());
    const subs = [];
    for (const [i, a] of accounts.entries())
      subs.push(
        await commitRental(
          a,
          rentalPayload({
            from: `2035-01-${String(1 + (i % 28)).padStart(2, '0')}T09:00:00.000Z`,
            to: `2035-01-${String(2 + (i % 28)).padStart(2, '0')}T09:00:00.000Z`,
          }),
        ),
      );
    const reports = await Promise.all([
      runImporter({ ...deps(), limit: 100 }),
      runImporter({ ...deps(), limit: 100 }),
      runImporter({ ...deps(), limit: 100 }),
    ]);
    expect(reports.flatMap((r) => r.failed)).toEqual([]);
    for (const s of subs) expect(await stateOf(s.id), s.id).toBe('imported');
    const { rows } = await mainDb.owner.query(
      'SELECT source_submission_id, count(*)::int AS n FROM rentals WHERE source_submission_id = ANY($1) GROUP BY 1',
      [subs.map((s) => s.id)],
    );
    expect(rows).toHaveLength(30);
    expect(rows.every((r) => r.n === 1)).toBe(true);
  });

  it('a projector that cannot reach Front leaves the work waiting, in order, and does it later', async () => {
    const v = await addVehicle(office, {
      registration: 'KEE 900E',
      make: 'T',
      model: 'M',
      year: 2020,
      branchId: 'kisumu',
      dailyRateMinor: 500_000n,
      currency: 'KES',
    });
    const a = await account();
    await commitRental(
      a,
      rentalPayload({ vehicleId: v.id, from: '2034-11-01T09:00:00.000Z', to: '2034-11-03T09:00:00.000Z' }),
    );
    await runImporter(deps());
    const dead = createPool({ connectionString: frontWorkerUrl, applicationName: 'dead', max: 1 });
    await dead.end();
    const waiting = (await pendingOutbox(mainWorker, 1000)).length;
    expect(waiting).toBeGreaterThan(0);
    const failed = await runProjector({ front: dead, main: mainWorker });
    expect(failed.failed).toBe(1);
    expect(failed.processed).toBe(0);
    expect((await pendingOutbox(mainWorker, 1000)).length).toBe(waiting); // nothing was lost or skipped
    expect((await runProjector(deps())).failed).toBe(0);
    expect((await pendingOutbox(mainWorker, 1000)).length).toBe(0);
  });

  it('keeps the newest status even if an older update is applied afterwards', async () => {
    const v = await addVehicle(office, {
      registration: 'KEE 901E',
      make: 'T',
      model: 'M',
      year: 2020,
      branchId: 'kisumu',
      dailyRateMinor: 500_000n,
      currency: 'KES',
    });
    const a = await account();
    await commitRental(
      a,
      rentalPayload({ vehicleId: v.id, from: '2034-12-01T09:00:00.000Z', to: '2034-12-03T09:00:00.000Z' }),
    );
    await drain();
    const rental = (await listRentals(office)).find((r) => r.vehicleId === v.id)!;
    await moveRental(office, rental.id, 'confirmed', 's');
    await moveRental(office, rental.id, 'cancelled', 's');
    await drain();
    expect((await portal(a)).find((p) => p.objectId === rental.id)?.status).toBe('Cancelled');
    // Replay an old "confirmed" notice by hand, as a delayed message would arrive.
    const { project } = await import('@co/front');
    await project(frontWorker, {
      accountId: a,
      objectType: 'rental',
      objectId: rental.id,
      status: 'Confirmed',
      summary: {},
      asOf: new Date('2000-01-01T00:00:00Z'),
    });
    expect((await portal(a)).find((p) => p.objectId === rental.id)?.status).toBe('Cancelled');
  });

  it('a customer sees only their own rentals', async () => {
    const [a, b] = [await account(), await account()];
    await commitRental(
      a,
      rentalPayload({ from: '2036-01-01T09:00:00.000Z', to: '2036-01-02T09:00:00.000Z' }),
    );
    await drain();
    expect((await portal(a)).length).toBeGreaterThanOrEqual(1);
    expect(await portal(b)).toEqual([]);
  });

  it("the worker's database logins cannot read drafts, accounts or sessions on Front, or write rentals on Main", async () => {
    const draftOwner = await account();
    await withAccount(customer, draftOwner, 'c', (c) =>
      createDraft(c, draftOwner, 'rental', 1, { secret: 'x' }).then((d) =>
        updateDraft(c, d.id, { pickup: 'kisumu_office' }),
      ),
    );
    expect((await frontWorker.query("SELECT 1 FROM submissions WHERE state = 'draft'")).rowCount).toBe(0);
    await expect(frontWorker.query('SELECT 1 FROM accounts')).rejects.toMatchObject({ code: '42501' });
    await expect(frontWorker.query('SELECT 1 FROM sessions')).rejects.toMatchObject({ code: '42501' });
    await expect(mainWorker.query("UPDATE rentals SET notes = 'x'")).rejects.toMatchObject({ code: '42501' });
    await expect(
      mainWorker.query(
        "INSERT INTO vehicles (registration, make, model, year, branch_id, daily_rate_minor) VALUES ('KZZ 001Z','a','b',2020,'k',1)",
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await getRental(mainWorker, randomUUID())).toBeNull();
  });
});

describe('the real worker process', () => {
  it('starts, imports and projects on its own, and stops cleanly on SIGTERM; refuses to start with bad settings', async () => {
    const a = await account();
    const sub = await commitRental(
      a,
      rentalPayload({ from: '2037-02-01T09:00:00.000Z', to: '2037-02-02T09:00:00.000Z' }),
    );
    const env = {
      PATH: process.env.PATH ?? '',
      FRONT_DATABASE_URL: frontWorkerUrl,
      MAIN_DATABASE_URL: mainWorkerUrl,
      POLL_SECONDS: '1',
    };
    const child = spawn(process.execPath, [join(import.meta.dirname, '..', 'src', 'server.ts')], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const end = Date.now() + 20_000;
    while (Date.now() < end && (await stateOf(sub.id)) !== 'imported')
      await new Promise((r) => setTimeout(r, 200));
    expect(await stateOf(sub.id)).toBe('imported');
    while (Date.now() < end && (await portal(a)).length === 0) await new Promise((r) => setTimeout(r, 200));
    expect((await portal(a))[0]?.status).toBe('Request received');
    const exited = new Promise<number | null>((r) => child.on('exit', (code) => r(code)));
    child.kill('SIGTERM');
    expect(await exited).toBe(0);
    expect(out).not.toMatch(/Ann Otieno|DL-1|@example\.test/); // logs carry ids and counts, never customer details

    const bad = spawn(process.execPath, [join(import.meta.dirname, '..', 'src', 'server.ts')], {
      env: { PATH: process.env.PATH ?? '', FRONT_DATABASE_URL: 'nope' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let badOut = '';
    bad.stderr.on('data', (d) => (badOut += d));
    expect(await new Promise<number | null>((r) => bad.on('exit', (code) => r(code)))).toBe(1);
    expect(badOut).toMatch(/FRONT_DATABASE_URL/);
    expect(badOut).toMatch(/MAIN_DATABASE_URL/);
  });
});
