import type pg from 'pg';
import { canonical } from '@co/chain';
import { inTransaction } from '@co/sql';

/**
 * Typed access to the Front database. Every customer-scoped call runs inside withAccount(), which tells the database
 * which customer this transaction is for: row-level security then makes every other customer's rows invisible,
 * whatever the query says. Without it, a customer-scoped query returns nothing.
 */

export type Line = 'loan' | 'rental' | 'service';
export type SubmissionState =
  'draft' | 'submitted' | 'verified' | 'committed' | 'imported' | 'withdrawn' | 'expired';

/** Runs work as one customer, in one transaction. `actor` is what the submission timeline will show. */
export function withAccount<T>(
  pool: pg.Pool,
  accountId: string,
  actor: string,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  return inTransaction(pool, work, { settings: { 'app.account_id': accountId, 'app.actor': actor } });
}

// ---- sign-in (no account yet, so no withAccount) --------------------------------------------------------------------------
export interface IssueCode {
  targetHash: Buffer;
  codeHash: Buffer;
  purpose: 'signin' | 'track';
  ttlSeconds?: number;
  cooldownSeconds?: number;
  hourlyCap?: number;
}

/** True when a code was stored; false when the destination is cooling down or capped (the caller treats both alike). */
export async function issueCode(pool: pg.Pool, i: IssueCode): Promise<boolean> {
  const { rows } = await pool.query<{ ok: boolean }>('SELECT otp_issue($1, $2, $3, $4, $5, $6) AS ok', [
    i.targetHash,
    i.codeHash,
    i.purpose,
    i.ttlSeconds ?? 600,
    i.cooldownSeconds ?? 60,
    i.hourlyCap ?? 5,
  ]);
  return rows[0]?.ok === true;
}

export interface SignIn {
  targetHash: Buffer;
  codeHash: Buffer;
  /** Exactly one of email or phone, already normalised: the account is found or created from it. */
  email?: string;
  phone?: string;
  tokenHash: Buffer;
  userAgentHash?: Buffer | null;
  maxAttempts?: number;
  sessionSeconds?: number;
}

/** The account id on success, null for every failure. */
export async function signIn(pool: pg.Pool, s: SignIn): Promise<string | null> {
  const { rows } = await pool.query<{ id: string | null }>(
    'SELECT sign_in($1, $2, $3, $4, $5, $6, $7, $8) AS id',
    [
      s.targetHash,
      s.codeHash,
      s.email ?? null,
      s.phone ?? null,
      s.tokenHash,
      s.userAgentHash ?? null,
      s.maxAttempts ?? 5,
      s.sessionSeconds ?? 604_800,
    ],
  );
  return rows[0]?.id ?? null;
}

export async function accountForSession(
  pool: pg.Pool,
  tokenHash: Buffer,
  idleSeconds = 86_400,
): Promise<string | null> {
  const { rows } = await pool.query<{ id: string | null }>('SELECT session_account($1, $2) AS id', [
    tokenHash,
    idleSeconds,
  ]);
  return rows[0]?.id ?? null;
}

export async function endSession(pool: pg.Pool, tokenHash: Buffer): Promise<void> {
  await pool.query('SELECT session_end($1)', [tokenHash]);
}

// ---- the signed-in customer -------------------------------------------------------------------------------------------
export interface MyAccount {
  id: string;
  email: string | null;
  phone: string | null;
  status: string;
}

export async function myAccount(client: pg.ClientBase): Promise<MyAccount | null> {
  const { rows } = await client.query<MyAccount>('SELECT id, email, phone, status FROM my_account');
  return rows[0] ?? null;
}

export interface Submission {
  id: string;
  line: Line;
  state: SubmissionState;
  schemaVersion: number;
  payload: Record<string, unknown>;
  payloadHash: string | null;
  committedAt: Date | null;
}

const toSubmission = (r: {
  id: string;
  line: Line;
  state: SubmissionState;
  schema_version: number;
  draft_payload: Record<string, unknown>;
  payload_hash: string | null;
  committed_at: Date | null;
}): Submission => ({
  id: r.id,
  line: r.line,
  state: r.state,
  schemaVersion: r.schema_version,
  payload: r.draft_payload,
  payloadHash: r.payload_hash,
  committedAt: r.committed_at,
});
const COLUMNS = 'id, line, state, schema_version, draft_payload, payload_hash, committed_at';

export async function createDraft(
  client: pg.ClientBase,
  accountId: string,
  line: Line,
  schemaVersion: number,
  payload: Record<string, unknown> = {},
): Promise<Submission> {
  const { rows } = await client.query(
    `INSERT INTO submissions (account_id, line, schema_version, draft_payload) VALUES ($1,$2,$3,$4) RETURNING ${COLUMNS}`,
    [accountId, line, schemaVersion, JSON.stringify(payload)],
  );
  return toSubmission(rows[0]);
}

export async function getSubmission(client: pg.ClientBase, id: string): Promise<Submission | null> {
  const { rows } = await client.query(`SELECT ${COLUMNS} FROM submissions WHERE id = $1`, [id]);
  return rows[0] ? toSubmission(rows[0]) : null;
}

export async function listSubmissions(client: pg.ClientBase): Promise<Submission[]> {
  const { rows } = await client.query(`SELECT ${COLUMNS} FROM submissions ORDER BY created_at DESC, id`);
  return rows.map(toSubmission);
}

export async function updateDraft(
  client: pg.ClientBase,
  id: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const res = await client.query('UPDATE submissions SET draft_payload = $2 WHERE id = $1', [
    id,
    JSON.stringify(payload),
  ]);
  return res.rowCount === 1;
}

export async function advance(
  client: pg.ClientBase,
  id: string,
  to: Exclude<SubmissionState, 'draft' | 'committed'>,
): Promise<boolean> {
  const res = await client.query('UPDATE submissions SET state = $2 WHERE id = $1', [id, to]);
  return res.rowCount === 1;
}

/** Commits: freezes the draft as canonical text with its SHA-256. The database recomputes the hash and locks the row. */
export async function commit(client: pg.ClientBase, id: string): Promise<Submission | null> {
  const current = await client.query<{ draft_payload: unknown }>(
    'SELECT draft_payload FROM submissions WHERE id = $1 FOR UPDATE',
    [id],
  );
  if (!current.rows[0]) return null;
  const text = canonical(current.rows[0].draft_payload);
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update(text, 'utf8').digest('hex');
  const { rows } = await client.query(
    `UPDATE submissions SET state = 'committed', payload_canonical = $2, payload_hash = $3 WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, text, hash],
  );
  return rows[0] ? toSubmission(rows[0]) : null;
}

export async function timeline(
  client: pg.ClientBase,
  submissionId: string,
): Promise<{ event: string; actor: string }[]> {
  const { rows } = await client.query<{ event: string; actor: string }>(
    'SELECT event, actor FROM submission_events WHERE submission_id = $1 ORDER BY id',
    [submissionId],
  );
  return rows;
}

export async function placeHold(
  client: pg.ClientBase,
  accountId: string,
  vehicleId: string,
  from: Date,
  to: Date,
  ttlSeconds = 900,
): Promise<string> {
  const { rows } = await client.query<{ id: string }>('SELECT place_hold($1, $2, $3, $4, $5) AS id', [
    vehicleId,
    accountId,
    from,
    to,
    ttlSeconds,
  ]);
  return (rows[0] as { id: string }).id;
}

// ---- the worker side: pull committed submissions, mark imported, project the customer's view ----------------------------
export interface Committed {
  id: string;
  accountId: string;
  line: Line;
  schemaVersion: number;
  payloadCanonical: string;
  payloadHash: string;
  committedAt: Date;
}

/**
 * Committed submissions of the given lines not yet imported and not waiting out a delay, oldest first. The worker role can see
 * nothing else. Asking for specific lines matters: items nobody handles yet must not occupy batch slots at the head of the queue.
 */
export async function pullCommitted(
  db: pg.Pool | pg.ClientBase,
  limit = 50,
  lines: readonly Line[] = ['loan', 'rental', 'service'],
): Promise<Committed[]> {
  const { rows } = await db.query(
    `SELECT id, account_id, line, schema_version, payload_canonical, payload_hash, committed_at FROM submissions
      WHERE state = 'committed' AND line = ANY($2) AND (retry_after IS NULL OR retry_after <= now()) ORDER BY committed_at, id LIMIT $1`,
    [limit, lines],
  );
  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    line: r.line,
    schemaVersion: r.schema_version,
    payloadCanonical: r.payload_canonical,
    payloadHash: r.payload_hash,
    committedAt: r.committed_at,
  }));
}

/** How many committed submissions are waiting on lines that have no handler yet (so they can be seen, not forgotten). */
export async function countCommittedOutside(
  db: pg.Pool | pg.ClientBase,
  handled: readonly Line[],
): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    "SELECT count(*) AS n FROM submissions WHERE state = 'committed' AND NOT (line = ANY($1))",
    [handled],
  );
  return Number(rows[0]?.n ?? 0);
}

/** The importer could not take this one in: try it again later, with a growing delay (30 s, 1 min, 2 min ... up to an hour). */
export async function deferImport(db: pg.Pool | pg.ClientBase, id: string): Promise<void> {
  await db.query('SELECT defer_import($1)', [id]);
}

export async function markImported(db: pg.Pool | pg.ClientBase, id: string): Promise<boolean> {
  const res = await db.query(
    "UPDATE submissions SET state = 'imported' WHERE id = $1 AND state = 'committed'",
    [id],
  );
  return res.rowCount === 1;
}

export interface ProjectedItem {
  accountId: string;
  objectType: string;
  objectId: string;
  status: string;
  summary: Record<string, unknown>;
  asOf: Date;
}

export async function project(db: pg.Pool | pg.ClientBase, item: ProjectedItem): Promise<void> {
  await db.query(
    `INSERT INTO portal_view (account_id, object_type, object_id, status, summary, as_of) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (account_id, object_type, object_id) DO UPDATE SET status = EXCLUDED.status, summary = EXCLUDED.summary, as_of = EXCLUDED.as_of`,
    [item.accountId, item.objectType, item.objectId, item.status, JSON.stringify(item.summary), item.asOf],
  );
}

export async function myView(
  client: pg.ClientBase,
): Promise<{ objectType: string; objectId: string; status: string; summary: Record<string, unknown> }[]> {
  const { rows } = await client.query(
    'SELECT object_type, object_id, status, summary FROM portal_view ORDER BY object_type, object_id',
  );
  return rows.map((r) => ({
    objectType: r.object_type,
    objectId: r.object_id,
    status: r.status,
    summary: r.summary,
  }));
}

// ---- consent and payment callbacks ------------------------------------------------------------------------------------------
export interface Consent {
  id: string;
  purpose: string;
  noticeVersion: string;
  channel: string;
  grantedAt: Date;
  withdrawnAt: Date | null;
}

export async function grantConsent(
  client: pg.ClientBase,
  accountId: string,
  purpose: string,
  noticeVersion: string,
  channel: 'web' | 'app' | 'staff' | 'paper' = 'web',
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    'INSERT INTO consents (account_id, purpose, notice_version, channel) VALUES ($1,$2,$3,$4) RETURNING id',
    [accountId, purpose, noticeVersion, channel],
  );
  return (rows[0] as { id: string }).id;
}

export async function withdrawConsent(client: pg.ClientBase, id: string): Promise<boolean> {
  const res = await client.query(
    'UPDATE consents SET withdrawn_at = now() WHERE id = $1 AND withdrawn_at IS NULL',
    [id],
  );
  return res.rowCount === 1;
}

export async function listConsents(client: pg.ClientBase): Promise<Consent[]> {
  const { rows } = await client.query(
    'SELECT id, purpose, notice_version, channel, granted_at, withdrawn_at FROM consents ORDER BY granted_at, id',
  );
  return rows.map((r) => ({
    id: r.id,
    purpose: r.purpose,
    noticeVersion: r.notice_version,
    channel: r.channel,
    grantedAt: r.granted_at,
    withdrawnAt: r.withdrawn_at,
  }));
}

/**
 * Stores a provider callback exactly as received. The same callback arriving twice is stored once. True when newly stored.
 * A plain insert, not ON CONFLICT: that form needs read access to the table, which the customer role deliberately lacks.
 */
export async function storeCallback(
  db: pg.Pool | pg.ClientBase,
  provider: string,
  externalId: string,
  rawPayload: string,
): Promise<boolean> {
  try {
    await db.query('INSERT INTO payment_inbox (provider, external_id, raw_payload) VALUES ($1,$2,$3)', [
      provider,
      externalId,
      rawPayload,
    ]);
    return true;
  } catch (error) {
    if ((error as { code?: string }).code === '23505') return false;
    throw error;
  }
}

// ---- availability published from Main (worker role) ----------------------------------------------------------------------
export interface Block {
  vehicleId: string;
  from: Date;
  to: Date;
  reason: 'rented' | 'maintenance' | 'reserved';
  sourceRef: string;
}

/** Publishes that a vehicle is unavailable for a period. Repeating it is harmless: one row per source. */
export async function setBlock(db: pg.Pool | pg.ClientBase, b: Block): Promise<void> {
  await db.query(
    `INSERT INTO vehicle_blocks (vehicle_id, during, reason, source_ref) VALUES ($1, tstzrange($2, $3, '[)'), $4, $5)
     ON CONFLICT (vehicle_id, source_ref) DO UPDATE SET during = EXCLUDED.during, reason = EXCLUDED.reason`,
    [b.vehicleId, b.from, b.to, b.reason, b.sourceRef],
  );
}

export async function clearBlock(db: pg.Pool | pg.ClientBase, sourceRef: string): Promise<void> {
  await db.query('DELETE FROM vehicle_blocks WHERE source_ref = $1', [sourceRef]);
}

/** The verified contact details of an account that has a committed submission, for the importer. */
export async function accountContact(
  db: pg.Pool | pg.ClientBase,
  accountId: string,
): Promise<{ email: string | null; phone: string | null } | null> {
  const { rows } = await db.query<{ email: string | null; phone: string | null }>(
    'SELECT email, phone FROM account_contact($1)',
    [accountId],
  );
  return rows[0] ?? null;
}
