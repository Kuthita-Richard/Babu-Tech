import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonical } from '@co/chain';
import { createPool } from '@co/sql';
import { PG, makeTestDatabase, outcome, tryStatement } from '@co/sql/testing';
import {
  type ImportInput,
  addVehicle,
  getRental,
  history,
  importOutcome,
  importRental,
  listRentals,
  listVehicles,
  markProcessed,
  moveRental,
  pendingOutbox,
} from '../src/index.ts';

const root = join(import.meta.dirname, '..', '..', '..', 'db');
let db: Awaited<ReturnType<typeof makeTestDatabase>>;
let office: pg.Pool;
let worker: pg.Pool;
let reporter: pg.Pool;
let car: { id: string };
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const q = (sql: string, params: unknown[] = []) => db.owner.query(sql, params);

let n = 0;
const submission = (
  over: Partial<Record<string, unknown>> = {},
  account = randomUUID(),
  contact: { email?: string | null; phone?: string | null } = {},
): ImportInput => {
  const payload = {
    vehicleId: car.id,
    from: '2031-06-10T09:00:00.000Z',
    to: '2031-06-12T09:00:00.000Z',
    pickup: 'kisumu_office',
    driverName: 'Ann Otieno',
    driverLicence: 'DL-1',
    ...over,
  };
  const text = canonical(payload);
  const i = ++n;
  return {
    submissionId: randomUUID(),
    accountId: account,
    payloadHash: sha(text),
    payloadCanonical: text,
    email: contact.email === undefined ? `c${i}@example.test` : contact.email,
    phone: contact.phone === undefined ? null : contact.phone,
  };
};
const window = (a: string, b: string) => ({ from: `${a}T09:00:00.000Z`, to: `${b}T09:00:00.000Z` });

beforeAll(async () => {
  db = await makeTestDatabase({
    migrationsDir: join(root, 'main', 'migrations'),
    rolesFile: join(root, 'roles.sql'),
  });
  office = createPool({
    connectionString: await db.login('co_main_office'),
    applicationName: 'office',
    max: 20,
  });
  worker = createPool({
    connectionString: await db.login('co_main_worker'),
    applicationName: 'worker',
    max: 20,
  });
  reporter = createPool({
    connectionString: await db.login('co_main_reporter'),
    applicationName: 'reporter',
    max: 3,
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
  await Promise.all([office.end(), worker.end(), reporter.end()]);
  await db.drop();
});

describe('importing a committed rental request', () => {
  it("creates the customer, the link, a requested rental at today's rate, a record, a history entry and an outbox item", async () => {
    const s = submission({}, randomUUID(), { email: 'ann@example.test', phone: '+254700000001' });
    const id = await importRental(worker, s);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const rental = (await getRental(worker, id!))!;
    expect(rental).toMatchObject({
      status: 'requested',
      dailyRateMinor: 550_000n,
      currency: 'KES',
      driverName: 'Ann Otieno',
      depositMinor: null,
      sourceSubmissionId: s.submissionId,
    });
    expect(rental.from.toISOString()).toBe('2031-06-10T09:00:00.000Z');
    expect(await importOutcome(worker, s.submissionId)).toEqual({
      result: 'created',
      rentalId: id,
      reason: null,
    });
    const party = (
      await q(
        'SELECT p.email, p.phone, l.method FROM parties p JOIN customer_links l ON l.party_id = p.id WHERE l.front_account_id = $1',
        [s.accountId],
      )
    ).rows[0];
    expect(party).toEqual({ email: 'ann@example.test', phone: '+254700000001', method: 'created' });
    expect((await history(reporter, id!)).map((e) => e.event)).toEqual(['requested']);
    const box = (await pendingOutbox(worker, 1000)).filter((o) => o.payload.rentalId === id);
    expect(box).toHaveLength(1);
    expect(box[0]!.payload).toMatchObject({ status: 'requested', accountId: s.accountId, vehicleId: car.id });
  });

  it('is safe to repeat: the same submission gives the same rental, also under ten simultaneous calls', async () => {
    const s = submission();
    const first = await importRental(worker, s);
    expect(await importRental(worker, s)).toBe(first);
    // Many submissions, each imported by many callers at the same instant, so a missing lock cannot get lucky.
    const subs = Array.from({ length: 12 }, () => submission());
    const results = await Promise.all(
      subs.flatMap((sub) =>
        Array.from({ length: 12 }, () =>
          importRental(worker, sub).then((id) => ({ sub: sub.submissionId, id })),
        ),
      ),
    );
    for (const sub of subs)
      expect(
        new Set(results.filter((r) => r.sub === sub.submissionId).map((r) => r.id)).size,
        sub.submissionId,
      ).toBe(1);
    expect(
      (
        await q('SELECT count(*)::int AS n FROM rentals WHERE source_submission_id = ANY($1)', [
          subs.map((x) => x.submissionId),
        ])
      ).rows[0].n,
    ).toBe(12);
    expect(
      (
        await q('SELECT count(*)::int AS n FROM import_records WHERE submission_id = ANY($1)', [
          subs.map((x) => x.submissionId),
        ])
      ).rows[0].n,
    ).toBe(12);
  });

  it('refuses a payload that does not match its hash, and creates nothing', async () => {
    const s = submission();
    const before = (await q('SELECT count(*)::int AS n FROM rentals')).rows[0].n;
    for (const bad of [
      { ...s, payloadHash: 'a'.repeat(64) },
      { ...s, payloadCanonical: s.payloadCanonical.replace('Ann', 'Eve') },
      { ...s, payloadCanonical: s.payloadCanonical + ' ' },
    ]) {
      await expect(importRental(worker, bad)).rejects.toMatchObject({ code: PG.INTEGRITY });
    }
    expect((await q('SELECT count(*)::int AS n FROM rentals')).rows[0].n).toBe(before);
    expect(await importOutcome(worker, s.submissionId)).toBeNull(); // not even a record: a tampered submission is not "processed"
  });

  it('records, with a reason, a submission that cannot become a rental, instead of dropping it', async () => {
    const retired = await addVehicle(office, {
      registration: 'KAA 001A',
      make: 'Old',
      model: 'Car',
      year: 2005,
      branchId: 'kisumu',
      dailyRateMinor: 100_000n,
      currency: 'KES',
      status: 'retired',
    });
    const cases: [string, Partial<Record<string, unknown>>, RegExp][] = [
      ['unknown vehicle', { vehicleId: randomUUID() }, /no such vehicle/],
      ['retired vehicle', { vehicleId: retired.id }, /not available/],
      ['not a uuid', { vehicleId: 'not-a-uuid' }, /could not be read/],
      ['a date word', { from: 'tomorrow' }, /could not be read/],
      ['now', { to: 'now' }, /could not be read/],
      ['infinity', { to: 'infinity' }, /could not be read/],
      ['date only', { from: '2031-06-10' }, /could not be read/],
      ['not text', { from: 12345 }, /could not be read/],
      [
        'empty period',
        { from: '2031-06-10T09:00:00.000Z', to: '2031-06-10T09:00:00.000Z' },
        /period is not valid/,
      ],
      [
        'backwards period',
        { from: '2031-06-12T09:00:00.000Z', to: '2031-06-10T09:00:00.000Z' },
        /period is not valid/,
      ],
    ];
    for (const [name, over, reason] of cases) {
      const s = submission(over);
      expect(await importRental(worker, s), name).toBeNull();
      const out = await importOutcome(worker, s.submissionId);
      expect(out, name).toMatchObject({ result: 'rejected', rentalId: null });
      expect(out?.reason, name).toMatch(reason);
      expect(await importRental(worker, s), `${name} again`).toBeNull(); // repeating gives the same answer
    }
  });

  it('driver details missing is a rejection too', async () => {
    const s = submission({ driverName: null });
    expect(await importRental(worker, s)).toBeNull();
    expect((await importOutcome(worker, s.submissionId))?.reason).toMatch(/driver details/);
  });

  it('stores hostile text as plain data and never interprets it', async () => {
    const evil = "Robert'); DROP TABLE rentals;--";
    const s = submission({
      driverName: evil,
      notes: '<script>alert(1)</script>\u0000'.replace('\u0000', ''),
    });
    const id = await importRental(worker, s);
    expect((await getRental(worker, id!))?.driverName).toBe(evil);
    expect((await q('SELECT count(*)::int AS n FROM rentals')).rows[0].n).toBeGreaterThan(0);
  });

  it('reuses the customer for a second rental by the same account', async () => {
    const account = randomUUID();
    const a = await importRental(worker, submission({}, account, { email: 'rep@example.test' }));
    const b = await importRental(
      worker,
      submission(window('2031-07-01', '2031-07-03'), account, { email: 'rep@example.test' }),
    );
    expect((await getRental(worker, a!))?.partyId).toBe((await getRental(worker, b!))?.partyId);
    expect(
      (await q('SELECT count(*)::int AS n FROM customer_links WHERE front_account_id = $1', [account]))
        .rows[0].n,
    ).toBe(1);
  });

  it('matches an existing customer by verified contact once, and records a second account for the same person instead of guessing', async () => {
    await q("INSERT INTO parties (full_name, email) VALUES ('Walk-in Customer', 'walkin@example.test')");
    const a1 = randomUUID();
    const id = await importRental(worker, submission({}, a1, { email: 'walkin@example.test' }));
    expect(
      (await q('SELECT method FROM customer_links WHERE front_account_id = $1', [a1])).rows[0].method,
    ).toBe('matched_verified_contact');
    expect((await getRental(worker, id!))?.driverName).toBe('Ann Otieno'); // the rental's own driver, not the walk-in's name
    const a2 = randomUUID();
    const s = submission({}, a2, { email: null, phone: '+254799999999' });
    await q("UPDATE parties SET phone = '+254799999999' WHERE email = 'walkin@example.test'");
    expect(await importRental(worker, s)).toBeNull();
    expect((await importOutcome(worker, s.submissionId))?.reason).toMatch(
      /already belongs to another account/,
    );
  });

  it("keeps the rate it was given: changing the vehicle's rate later does not change an existing rental", async () => {
    const v = await addVehicle(office, {
      registration: 'KBB 777B',
      make: 'Mazda',
      model: 'Demio',
      year: 2019,
      branchId: 'kisumu',
      dailyRateMinor: 400_000n,
      currency: 'KES',
    });
    const id = await importRental(worker, submission({ vehicleId: v.id }));
    await office.query('UPDATE vehicles SET daily_rate_minor = 999999 WHERE id = $1', [v.id]);
    expect((await getRental(worker, id!))?.dailyRateMinor).toBe(400_000n);
  });
});

describe('confirming rentals and double booking', () => {
  async function request(a: string, b: string, vehicleId = car.id) {
    return (await importRental(worker, submission({ vehicleId, ...window(a, b) })))!;
  }
  const V = async (reg: string) =>
    addVehicle(office, {
      registration: reg,
      make: 'T',
      model: 'M',
      year: 2020,
      branchId: 'kisumu',
      dailyRateMinor: 500_000n,
      currency: 'KES',
    });

  it('two overlapping requests can both be requested, only one can be confirmed, and a cancellation frees the slot', async () => {
    const v = await V('KCC 111C');
    const [r1, r2] = [
      await request('2032-01-10', '2032-01-14', v.id),
      await request('2032-01-12', '2032-01-16', v.id),
    ];
    expect(
      (await moveRental(office, r1, 'confirmed', 'staff:amina', { depositMinor: 100_000n }))?.status,
    ).toBe('confirmed');
    await expect(moveRental(office, r2, 'confirmed', 'staff:amina')).rejects.toMatchObject({ code: '23P01' });
    expect((await getRental(office, r2))?.status).toBe('requested'); // the refusal left it untouched
    await moveRental(office, r1, 'cancelled', 'staff:amina');
    expect((await moveRental(office, r2, 'confirmed', 'staff:amina'))?.status).toBe('confirmed');
  });

  it('allows a rental that starts exactly when another ends', async () => {
    const v = await V('KCC 222C');
    const [r1, r2] = [
      await request('2032-02-10', '2032-02-12', v.id),
      await request('2032-02-12', '2032-02-14', v.id),
    ];
    await moveRental(office, r1, 'confirmed', 'staff:a');
    expect((await moveRental(office, r2, 'confirmed', 'staff:a'))?.status).toBe('confirmed');
  });

  it('RACE: ten staff confirm ten overlapping requests at once and exactly one wins', async () => {
    const v = await V('KCC 333C');
    const ids = await Promise.all(
      Array.from({ length: 10 }, (_, i) => request('2032-03-10', `2032-03-${11 + (i % 3)}`, v.id)),
    );
    const results = await Promise.allSettled(
      ids.map((id) => moveRental(office, id, 'confirmed', 'staff:racer')),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      (
        await q("SELECT count(*)::int AS n FROM rentals WHERE vehicle_id = $1 AND status = 'confirmed'", [
          v.id,
        ])
      ).rows[0].n,
    ).toBe(1);
  });

  it('even a direct insert by the owner cannot create overlapping confirmed rentals', async () => {
    const v = await V('KCC 444C');
    const r = await request('2032-04-10', '2032-04-14', v.id);
    await moveRental(office, r, 'confirmed', 'staff:a');
    const party = (await getRental(office, r))!.partyId;
    const dup = await tryStatement(
      db.owner,
      `INSERT INTO rentals (party_id, vehicle_id, during, status, daily_rate_minor, currency, driver_name, driver_licence, pickup, source_submission_id) VALUES ($1,$2,tstzrange('2032-04-12','2032-04-16'),'confirmed',1,'KES','x','x','x',gen_random_uuid())`,
      [party, v.id],
    );
    expect(outcome(dup)).toBe(PG.INTEGRITY); // a new rental must start as a request
    await q('BEGIN');
    await q('SET LOCAL session_replication_role = replica'); // as a superuser could: skip the triggers
    const forced = await q(
      `INSERT INTO rentals (party_id, vehicle_id, during, status, daily_rate_minor, currency, driver_name, driver_licence, pickup, source_submission_id) VALUES ($1,$2,tstzrange('2032-04-12','2032-04-16'),'confirmed',1,'KES','x','x','x',gen_random_uuid())`,
      [party, v.id],
    ).then(
      () => 'ok',
      (e: { code: string }) => e.code,
    );
    await q('ROLLBACK');
    expect(forced).toBe('23P01'); // the exclusion constraint still refuses
  });
});

describe('the rental state machine', () => {
  const fresh = async (reg: string) => {
    const v = await addVehicle(office, {
      registration: reg,
      make: 'T',
      model: 'M',
      year: 2020,
      branchId: 'kisumu',
      dailyRateMinor: 500_000n,
      currency: 'KES',
    });
    return (await importRental(worker, submission({ vehicleId: v.id })))!;
  };

  it('follows requested, confirmed, active, returned, and records each step with who did it', async () => {
    const id = await fresh('KDD 100D');
    await moveRental(office, id, 'confirmed', 'staff:amina', { depositMinor: 250_000n });
    await moveRental(office, id, 'active', 'staff:brian');
    const done = await moveRental(office, id, 'returned', 'staff:brian');
    expect(done).toMatchObject({ status: 'returned', depositMinor: 250_000n });
    expect(await history(reporter, id)).toEqual([
      { event: 'requested', actor: 'system' },
      { event: 'status:confirmed', actor: 'staff:amina' },
      { event: 'status:active', actor: 'staff:brian' },
      { event: 'status:returned', actor: 'staff:brian' },
    ]);
    const topics = (await pendingOutbox(worker, 5000))
      .filter((o) => o.payload.rentalId === id)
      .map((o) => o.payload.status);
    expect(topics).toEqual(['requested', 'confirmed', 'active', 'returned']);
  });

  it('refuses every move the table does not list', async () => {
    const id = await fresh('KDD 200D');
    for (const to of ['active', 'returned'] as const)
      await expect(moveRental(office, id, to, 's'), `requested -> ${to}`).rejects.toMatchObject({
        code: PG.INTEGRITY,
      });
    await moveRental(office, id, 'rejected', 's');
    for (const to of ['requested', 'confirmed', 'active', 'returned', 'cancelled'] as const)
      await expect(moveRental(office, id, to, 's'), `rejected -> ${to}`).rejects.toMatchObject({
        code: PG.INTEGRITY,
      });
  });

  it('never changes who, which vehicle, the rate or the source; the period changes only while it is a request', async () => {
    const id = await fresh('KDD 300D');
    const other = await addVehicle(office, {
      registration: 'KDD 301D',
      make: 'T',
      model: 'M',
      year: 2020,
      branchId: 'kisumu',
      dailyRateMinor: 1n,
      currency: 'KES',
    });
    for (const sql of [
      'UPDATE rentals SET vehicle_id = $2 WHERE id = $1',
      'UPDATE rentals SET daily_rate_minor = 1 WHERE id = $1',
      'UPDATE rentals SET party_id = gen_random_uuid() WHERE id = $1',
    ]) {
      const r = await tryStatement(db.owner, sql, sql.includes('$2') ? [id, other.id] : [id]);
      expect(outcome(r), sql).not.toBe('ok');
    }
    expect(
      outcome(
        await tryStatement(
          db.owner,
          "UPDATE rentals SET during = tstzrange('2032-09-01','2032-09-03') WHERE id = $1",
          [id],
        ),
      ),
    ).toBe('ok'); // still a request
    await moveRental(office, id, 'confirmed', 's');
    expect(
      outcome(
        await tryStatement(
          db.owner,
          "UPDATE rentals SET during = tstzrange('2032-09-05','2032-09-07') WHERE id = $1",
          [id],
        ),
      ),
    ).toBe(PG.INTEGRITY);
  });

  it('rentals, history and import records are never deleted or edited', async () => {
    const id = await fresh('KDD 400D');
    // A rental still at the "requested" stage, so no other rule could be what stops the delete.
    expect(outcome(await tryStatement(db.owner, 'DELETE FROM rentals WHERE id = $1', [id]))).toBe(
      PG.INTEGRITY,
    );
    for (const sql of [
      'UPDATE rental_events SET event = event',
      'DELETE FROM rental_events',
      'UPDATE import_records SET result = result',
      'DELETE FROM import_records',
    ])
      expect(outcome(await tryStatement(db.owner, sql)), sql).toBe(PG.INTEGRITY);
    expect(id).toBeTruthy();
  });

  it('history and outbox cannot be forged by calling the side-effect function directly', async () => {
    const id = await fresh('KDD 500D');
    for (const pool of [office, worker])
      await expect(pool.query("SELECT rental_write_side_effects($1, 'forged')", [id])).rejects.toMatchObject({
        code: PG.DENIED,
      });
    expect(
      outcome(await tryStatement(db.owner, "SELECT rental_write_side_effects($1, 'forged')", [id])),
    ).toBe(PG.DENIED);
  });
});

describe('vehicles', () => {
  it('validates registrations, years, rates and statuses', async () => {
    const base = {
      make: 'T',
      model: 'M',
      year: 2020,
      branchId: 'kisumu',
      dailyRateMinor: 1n,
      currency: 'KES',
    };
    for (const bad of [
      { registration: 'kda 123a' },
      { registration: 'AB' },
      { registration: 'KDA-123A;DROP' },
      { registration: 'KEE 111E', year: 1850 },
      { registration: 'KEE 112E', dailyRateMinor: 0n },
      { registration: 'KEE 113E', currency: 'kes' },
    ])
      await expect(addVehicle(office, { ...base, ...bad }), String(bad.registration)).rejects.toMatchObject({
        code: PG.CHECK,
      });
    await addVehicle(office, { ...base, registration: 'KEE 114E' });
    await expect(addVehicle(office, { ...base, registration: 'KEE 114E' })).rejects.toMatchObject({
      code: PG.UNIQUE,
    });
    expect((await listVehicles(reporter)).some((v) => v.registration === 'KEE 114E')).toBe(true);
  });
});

describe('privileges', () => {
  const code = (p: Promise<unknown>) =>
    p.then(
      () => 'ok',
      (e: { code: string }) => e.code,
    );
  it('the office changes status, period, deposit and notes only; nobody inserts rentals or journals of imports directly', async () => {
    const v = await addVehicle(office, {
      registration: 'KFF 001F',
      make: 'T',
      model: 'M',
      year: 2020,
      branchId: 'kisumu',
      dailyRateMinor: 500_000n,
      currency: 'KES',
    });
    const id = (await importRental(worker, submission({ vehicleId: v.id })))!;
    expect(await code(office.query("UPDATE rentals SET notes = 'called customer' WHERE id = $1", [id]))).toBe(
      'ok',
    );
    for (const sql of [
      'UPDATE rentals SET vehicle_id = vehicle_id',
      'UPDATE rentals SET party_id = party_id',
      'UPDATE rentals SET daily_rate_minor = 1',
      "UPDATE rentals SET driver_name = 'x'",
      'DELETE FROM rentals',
    ])
      expect(await code(office.query(sql)), sql).toBe(PG.DENIED);
    for (const pool of [office, worker, reporter]) {
      expect(
        await code(
          pool.query(
            "INSERT INTO rentals (party_id, vehicle_id, during, daily_rate_minor, currency, driver_name, driver_licence, pickup, source_submission_id) VALUES (gen_random_uuid(), gen_random_uuid(), tstzrange('2033-01-01','2033-01-02'), 1, 'KES', 'x','x','x', gen_random_uuid())",
          ),
        ),
      ).toBe(PG.DENIED);
      expect(
        await code(
          pool.query(
            "INSERT INTO import_records (submission_id, front_account_id, line, payload_hash, result, reject_reason) VALUES (gen_random_uuid(), gen_random_uuid(), 'rental', repeat('a',64), 'rejected', 'x')",
          ),
        ),
      ).toBe(PG.DENIED);
    }
  });

  it('only the worker may import; the office, the reporter and anyone else may not', async () => {
    const s = submission();
    expect(
      await code(
        office.query('SELECT import_rental($1,$2,$3,$4,$5,$6)', [
          s.submissionId,
          s.accountId,
          s.payloadHash,
          s.payloadCanonical,
          s.email,
          s.phone,
        ]),
      ),
    ).toBe(PG.DENIED);
    expect(
      await code(
        reporter.query('SELECT import_rental($1,$2,$3,$4,$5,$6)', [
          s.submissionId,
          s.accountId,
          s.payloadHash,
          s.payloadCanonical,
          s.email,
          s.phone,
        ]),
      ),
    ).toBe(PG.DENIED);
    expect(await importRental(worker, s)).toBeTruthy();
  });

  it('the reporter reads everything and changes nothing; the worker cannot touch rentals or vehicles', async () => {
    expect((await listRentals(reporter)).length).toBeGreaterThan(0);
    for (const sql of [
      "UPDATE rentals SET notes = 'x'",
      "UPDATE vehicles SET status = 'retired'",
      "UPDATE parties SET full_name = 'x'",
    ]) {
      expect(await code(reporter.query(sql)), `reporter ${sql}`).toBe(PG.DENIED);
      expect(await code(worker.query(sql)), `worker ${sql}`).toBe(PG.DENIED);
    }
  });

  it('the outbox is processed once, never edited or deleted, and only the worker marks it', async () => {
    const box = await pendingOutbox(worker, 1);
    const id = box[0]!.id;
    expect(await code(office.query('UPDATE outbox SET processed_at = now() WHERE id = $1', [id]))).toBe(
      PG.DENIED,
    );
    expect(await code(worker.query("UPDATE outbox SET payload = '{}' WHERE id = $1", [id]))).toBe(PG.DENIED);
    expect(await markProcessed(worker, id)).toBe(true);
    expect(await markProcessed(worker, id)).toBe(false);
    expect(
      outcome(await tryStatement(db.owner, "UPDATE outbox SET payload = '{}' WHERE id = $1", [id])),
    ).toBe(PG.INTEGRITY);
    expect(
      outcome(
        await tryStatement(
          db.owner,
          "UPDATE outbox SET processed_at = now() + interval '1 day' WHERE id = $1",
          [id],
        ),
      ),
    ).toBe(PG.INTEGRITY);
    expect(outcome(await tryStatement(db.owner, 'DELETE FROM outbox WHERE id = $1', [id]))).toBe(
      PG.INTEGRITY,
    );
    expect((await pendingOutbox(worker, 100000)).some((o) => o.id === id)).toBe(false);
  });
});
