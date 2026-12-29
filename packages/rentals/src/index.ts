import type pg from 'pg';
import { inTransaction } from '@co/sql';

/** Typed access to the car-hire side of the Main database. */

export type RentalStatus = 'requested' | 'confirmed' | 'active' | 'returned' | 'cancelled' | 'rejected';

export interface Vehicle {
  id: string;
  registration: string;
  make: string;
  model: string;
  year: number;
  branchId: string;
  dailyRateMinor: bigint;
  currency: string;
  status: 'available' | 'maintenance' | 'retired';
}

export interface Rental {
  id: string;
  partyId: string;
  vehicleId: string;
  from: Date;
  to: Date;
  status: RentalStatus;
  dailyRateMinor: bigint;
  currency: string;
  depositMinor: bigint | null;
  driverName: string;
  pickup: string;
  sourceSubmissionId: string;
}

export interface ImportInput {
  submissionId: string;
  accountId: string;
  payloadHash: string;
  payloadCanonical: string;
  email: string | null;
  phone: string | null;
}

/** Takes one committed submission in, exactly once. Returns the rental id, or null when it was recorded as rejected. */
export async function importRental(db: pg.Pool | pg.ClientBase, i: ImportInput): Promise<string | null> {
  const { rows } = await db.query<{ id: string | null }>('SELECT import_rental($1,$2,$3,$4,$5,$6) AS id', [
    i.submissionId,
    i.accountId,
    i.payloadHash,
    i.payloadCanonical,
    i.email,
    i.phone,
  ]);
  return rows[0]?.id ?? null;
}

export async function importOutcome(
  db: pg.Pool | pg.ClientBase,
  submissionId: string,
): Promise<{ result: 'created' | 'rejected'; rentalId: string | null; reason: string | null } | null> {
  const { rows } = await db.query(
    'SELECT result, rental_id, reject_reason FROM import_records WHERE submission_id = $1',
    [submissionId],
  );
  return rows[0]
    ? { result: rows[0].result, rentalId: rows[0].rental_id, reason: rows[0].reject_reason }
    : null;
}

const VEHICLE = 'id, registration, make, model, year, branch_id, daily_rate_minor, currency, status';
const toVehicle = (r: Record<string, unknown>): Vehicle => ({
  id: r.id as string,
  registration: r.registration as string,
  make: r.make as string,
  model: r.model as string,
  year: r.year as number,
  branchId: r.branch_id as string,
  dailyRateMinor: BigInt(r.daily_rate_minor as string),
  currency: r.currency as string,
  status: r.status as Vehicle['status'],
});

export async function addVehicle(
  db: pg.Pool | pg.ClientBase,
  v: Omit<Vehicle, 'id' | 'status'> & { status?: Vehicle['status'] },
): Promise<Vehicle> {
  const { rows } = await db.query(
    `INSERT INTO vehicles (registration, make, model, year, branch_id, daily_rate_minor, currency, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${VEHICLE}`,
    [
      v.registration,
      v.make,
      v.model,
      v.year,
      v.branchId,
      v.dailyRateMinor.toString(),
      v.currency,
      v.status ?? 'available',
    ],
  );
  return toVehicle(rows[0]);
}

export async function listVehicles(db: pg.Pool | pg.ClientBase): Promise<Vehicle[]> {
  const { rows } = await db.query(`SELECT ${VEHICLE} FROM vehicles ORDER BY registration`);
  return rows.map(toVehicle);
}

const RENTAL =
  'id, party_id, vehicle_id, lower(during) AS from_at, upper(during) AS to_at, status, daily_rate_minor, currency, deposit_minor, driver_name, pickup, source_submission_id';
const toRental = (r: Record<string, unknown>): Rental => ({
  id: r.id as string,
  partyId: r.party_id as string,
  vehicleId: r.vehicle_id as string,
  from: r.from_at as Date,
  to: r.to_at as Date,
  status: r.status as RentalStatus,
  dailyRateMinor: BigInt(r.daily_rate_minor as string),
  currency: r.currency as string,
  depositMinor: r.deposit_minor === null ? null : BigInt(r.deposit_minor as string),
  driverName: r.driver_name as string,
  pickup: r.pickup as string,
  sourceSubmissionId: r.source_submission_id as string,
});

export async function getRental(db: pg.Pool | pg.ClientBase, id: string): Promise<Rental | null> {
  const { rows } = await db.query(`SELECT ${RENTAL} FROM rentals WHERE id = $1`, [id]);
  return rows[0] ? toRental(rows[0]) : null;
}

export async function listRentals(db: pg.Pool | pg.ClientBase, status?: RentalStatus): Promise<Rental[]> {
  const { rows } = await db.query(
    `SELECT ${RENTAL} FROM rentals ${status ? 'WHERE status = $1' : ''} ORDER BY created_at, id`,
    status ? [status] : [],
  );
  return rows.map(toRental);
}

/** Moves a rental to another status as `actor` (shown in its history). The database refuses an illegal move or a double booking. */
export function moveRental(
  pool: pg.Pool,
  id: string,
  to: RentalStatus,
  actor: string,
  options: { depositMinor?: bigint } = {},
): Promise<Rental | null> {
  return inTransaction(
    pool,
    async (client) => {
      const { rows } = await client.query(
        `UPDATE rentals SET status = $2, deposit_minor = COALESCE($3, deposit_minor) WHERE id = $1 RETURNING ${RENTAL}`,
        [id, to, options.depositMinor?.toString() ?? null],
      );
      return rows[0] ? toRental(rows[0]) : null;
    },
    { settings: { 'app.actor': actor } },
  );
}

export async function history(
  db: pg.Pool | pg.ClientBase,
  rentalId: string,
): Promise<{ event: string; actor: string }[]> {
  const { rows } = await db.query<{ event: string; actor: string }>(
    'SELECT event, actor FROM rental_events WHERE rental_id = $1 ORDER BY id',
    [rentalId],
  );
  return rows;
}

// ---- the outbox the projector works through ------------------------------------------------------------------------------
export interface OutboxItem {
  id: number;
  topic: string;
  payload: Record<string, unknown>;
}

export async function pendingOutbox(db: pg.Pool | pg.ClientBase, limit = 100): Promise<OutboxItem[]> {
  const { rows } = await db.query(
    'SELECT id, topic, payload FROM outbox WHERE processed_at IS NULL ORDER BY id LIMIT $1',
    [limit],
  );
  return rows.map((r) => ({ id: Number(r.id), topic: r.topic, payload: r.payload }));
}

export async function markProcessed(db: pg.Pool | pg.ClientBase, id: number): Promise<boolean> {
  const res = await db.query(
    'UPDATE outbox SET processed_at = now() WHERE id = $1 AND processed_at IS NULL',
    [id],
  );
  return res.rowCount === 1;
}
