import type pg from 'pg';
import { PolicyDirectory } from '@co/access';
import type { AuditEvent } from '@co/audit';
import { parseMoney, formatMoney, type CurrencyCode, MoneyError } from '@co/kernel';
import { CATALOG, decide, permits, type Context, type Subject } from '@co/policy';
import { type RentalStatus, addVehicle, moveRental } from '@co/rentals';
import { meaningOfDbError } from '@co/sql';
import { type GatewayIdentity, type GatewayVerifier } from '@co/gateway';
import {
  type StaffSession,
  type StaffSessions,
  clearedCookie,
  readCookie,
  serializeCookie,
  staffCookieName,
} from '@co/staff';
import {
  type App,
  type ErrorCode,
  type FastifyRequest,
  type Handler,
  type RateLimiter,
  type RouteDef,
  createApp,
  router,
  sendError,
} from '@co/web';
import { type AuditSink, AuditUnavailable } from './audit.ts';

export interface OfficeApiDeps {
  main: pg.Pool;
  staff: StaffSessions;
  verifyGateway: GatewayVerifier;
  directory: PolicyDirectory;
  audit: AuditSink;
  production: boolean;
  allowedOrigins: readonly string[];
  /** The header the gateway adds. Cloudflare Access uses cf-access-jwt-assertion. */
  gatewayHeader?: string;
  trustProxy?: false | string[];
  limiter?: RateLimiter;
  logger?: Parameters<typeof createApp>[0]['logger'];
  now?: () => Date;
}

/** Who is calling, once both halves (cookie and gateway token) have checked out. */
export interface StaffCtx {
  session: StaffSession;
  identity: GatewayIdentity;
  subject: Subject;
  policy: Context;
}

type GatewayCtx = { identity: GatewayIdentity };
const UUID = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
const idParams = {
  type: 'object',
  additionalProperties: false,
  required: ['id'],
  properties: { id: { type: 'string', pattern: UUID } },
} as const;
const MONEY = '^[0-9]{1,12}(\\.[0-9]{1,2})?$';

/** The rental moves staff can make: one table, so the routes, the audit names and the allowed deposit all come from the same rows. */
const MOVES = {
  confirm: { to: 'confirmed', deposit: true },
  reject: { to: 'rejected', deposit: false },
  cancel: { to: 'cancelled', deposit: false },
  start: { to: 'active', deposit: false },
  return: { to: 'returned', deposit: false },
} as const satisfies Record<string, { to: RentalStatus; deposit: boolean }>;

const RENTAL_SELECT = `SELECT r.id, r.status, lower(r.during) AS from_at, upper(r.during) AS to_at, r.daily_rate_minor, r.currency, r.deposit_minor,
       r.driver_name, r.pickup, r.created_at, v.id AS vehicle_id, v.registration, v.make, v.model, v.branch_id, p.full_name, p.phone, p.email
  FROM rentals r JOIN vehicles v ON v.id = r.vehicle_id JOIN parties p ON p.id = r.party_id`;

interface RentalRow {
  id: string;
  status: string;
  from_at: Date;
  to_at: Date;
  daily_rate_minor: string;
  currency: string;
  deposit_minor: string | null;
  driver_name: string;
  pickup: string;
  created_at: Date;
  vehicle_id: string;
  registration: string;
  make: string;
  model: string;
  branch_id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
}

const rentalView = (r: RentalRow) => ({
  id: r.id,
  status: r.status,
  from: r.from_at.toISOString(),
  to: r.to_at.toISOString(),
  dailyRate: formatMoney(
    { minor: BigInt(r.daily_rate_minor), currency: r.currency as CurrencyCode },
    { code: false },
  ),
  currency: r.currency,
  deposit:
    r.deposit_minor === null
      ? null
      : formatMoney(
          { minor: BigInt(r.deposit_minor), currency: r.currency as CurrencyCode },
          { code: false },
        ),
  driverName: r.driver_name,
  pickup: r.pickup,
  requestedAt: r.created_at.toISOString(),
  vehicle: {
    id: r.vehicle_id,
    registration: r.registration,
    make: r.make,
    model: r.model,
    branchId: r.branch_id,
  },
  customer: { name: r.full_name, phone: r.phone, email: r.email },
});

export async function buildOfficeApi(deps: OfficeApiDeps): Promise<App> {
  const now = deps.now ?? (() => new Date());
  const header = (deps.gatewayHeader ?? 'cf-access-jwt-assertion').toLowerCase();
  const cookieName = staffCookieName(deps.production);

  const app = await createApp({
    service: 'office-api',
    version: '0.1.0',
    allowedOrigins: deps.allowedOrigins,
    mapError: (error) =>
      error instanceof AuditUnavailable ? 'unavailable' : (meaningOfDbError(error) as ErrorCode | null),
    ...(deps.logger !== undefined ? { logger: deps.logger } : {}),
    ...(deps.trustProxy !== undefined ? { trustProxy: deps.trustProxy } : {}),
    ...(deps.limiter ? { limiter: deps.limiter } : {}),
  });

  const identityOf = (request: FastifyRequest) => {
    const raw = request.headers[header];
    return deps.verifyGateway(typeof raw === 'string' ? raw : undefined);
  };

  // ---- audit helpers -----------------------------------------------------------------------------------------------------
  type Detail = Record<string, string | number | boolean | null>;
  const eventOf = (
    actor: string,
    action: string,
    subject: { type: string; id: string },
    request: FastifyRequest,
    detail?: Detail,
  ): AuditEvent => ({
    actor,
    action,
    subject,
    requestId: request.id,
    at: now().toISOString(),
    ...(detail ? { detail } : {}),
  });
  /** Best effort: used for things that happened (a refusal, a sign-in). A failure is logged, never allowed to change the response. */
  const note = async (event: AuditEvent, request: FastifyRequest) => {
    try {
      await deps.audit.record(event);
    } catch {
      request.log.error({ audit: event.action }, 'audit write failed');
    }
  };
  /**
   * For a change: the intention is recorded FIRST, and if that cannot be recorded nothing happens. The outcome is recorded after;
   * if only that fails, the intention is already on record and the failure is logged.
   */
  async function audited<T>(
    ctx: StaffCtx,
    request: FastifyRequest,
    name: string,
    subject: { type: string; id: string },
    detail: Detail,
    work: () => Promise<T>,
  ): Promise<T> {
    const actor = `staff:${ctx.session.staffId}`;
    try {
      await deps.audit.record(eventOf(actor, `${name}.attempted`, subject, request, detail));
    } catch {
      throw new AuditUnavailable();
    }
    try {
      const result = await work();
      await note(eventOf(actor, `${name}.done`, subject, request, detail), request);
      return result;
    } catch (error) {
      await note(
        eventOf(actor, `${name}.failed`, subject, request, {
          ...detail,
          reason: meaningOfDbError(error) ?? (error as Error).name,
        }),
        request,
      );
      throw error;
    }
  }

  // ---- who is calling ----------------------------------------------------------------------------------------------------
  const gateway = router<GatewayCtx>(app, async (request) => {
    const identity = await identityOf(request);
    return identity ? { identity } : null;
  });

  const staffRouter = router<StaffCtx>(app, async (request): Promise<StaffCtx | null> => {
    const identity = await identityOf(request);
    const result = await deps.staff.authenticate(readCookie(request.headers.cookie, cookieName), identity);
    if (result.kind === 'mismatch') {
      await note(
        eventOf(
          `staff:${result.staffId}`,
          'staff.session.stolen_cookie',
          { type: 'session', id: result.sessionId },
          request,
        ),
        request,
      );
      return null;
    }
    if (result.kind !== 'ok' || !identity) return null;
    const subject = await deps.directory.subject(result.session.staffId);
    if (!subject?.active) return null;
    return { session: result.session, identity, subject, policy: await deps.directory.context(now()) };
  });

  /** A route that needs a policy action. The action must exist in the catalog (checked at start-up), and is checked at the door. */
  function guarded(
    def: Omit<RouteDef, 'authorize' | 'action'> & { action: string },
    handler: Handler<StaffCtx>,
  ): void {
    if (!Object.hasOwn(CATALOG.actions, def.action))
      throw new Error(`route ${def.method} ${def.url} names an unknown action "${def.action}"`);
    const needsReauth = CATALOG.actions[def.action]?.reauth === true;
    staffRouter.route(
      {
        ...def,
        authorize: async (ctx, request) => {
          const decision = permits(ctx.subject, def.action, ctx.policy);
          if (!decision.allowed) {
            await note(
              eventOf(
                `staff:${ctx.session.staffId}`,
                'permission.denied',
                { type: 'action', id: def.action },
                request,
                { layer: decision.layer },
              ),
              request,
            );
            return 'deny';
          }
          if (needsReauth && !deps.staff.isRecentlyAuthenticated(ctx.session)) return 'reauth';
          return 'allow';
        },
      },
      handler,
    );
  }

  /** The record-level question, asked once the record is known. The line must be named or a line-limited role reaches nothing. */
  const mayAt = (ctx: StaffCtx, action: string, record: { branchId: string; status?: string }) =>
    decide(ctx.subject, action, { ...record, line: 'car_hire' }, ctx.policy).allowed;

  /** Reaching for a record outside one's scope is answered quietly, but it is written down. */
  const outOfScope = (
    ctx: StaffCtx,
    request: FastifyRequest,
    action: string,
    subject: { type: string; id: string },
  ) =>
    note(
      eventOf(`staff:${ctx.session.staffId}`, 'permission.denied', subject, request, {
        layer: 'record',
        action,
      }),
      request,
    );

  // ---- sessions ----------------------------------------------------------------------------------------------------------
  gateway.route(
    { method: 'POST', url: '/v1/session', limit: { max: 20, windowMs: 60_000 } },
    async (g, request, reply) => {
      const opened = await deps.staff.open(g.identity);
      if (!opened) {
        await note(
          eventOf('anonymous', 'staff.session.refused', { type: 'session', id: 'none' }, request),
          request,
        );
        return sendError(reply, 'unauthorized'); // not a staff member looks the same as any other failure
      }
      reply.header(
        'set-cookie',
        serializeCookie(cookieName, opened.token, {
          maxAgeSeconds: opened.maxAgeSeconds,
          secure: deps.production,
        }),
      );
      await note(
        eventOf(
          `staff:${opened.staffId}`,
          'staff.session.opened',
          { type: 'staff', id: opened.staffId },
          request,
        ),
        request,
      );
      return reply.status(204).send();
    },
  );

  staffRouter.route(
    { method: 'POST', url: '/v1/session/reauth', limit: { max: 20, windowMs: 60_000 } },
    async (ctx, request, reply) => {
      if (!(await deps.staff.reauthenticate(ctx.session, ctx.identity))) {
        reply.header('x-reauth-required', 'true');
        return sendError(reply, 'forbidden');
      }
      await note(
        eventOf(
          `staff:${ctx.session.staffId}`,
          'staff.session.reauthenticated',
          { type: 'session', id: ctx.session.sessionId },
          request,
        ),
        request,
      );
      return reply.status(204).send();
    },
  );

  staffRouter.route({ method: 'DELETE', url: '/v1/session' }, async (ctx, request, reply) => {
    await deps.staff.end(ctx.session);
    reply.header('set-cookie', clearedCookie(cookieName, deps.production));
    await note(
      eventOf(
        `staff:${ctx.session.staffId}`,
        'staff.session.ended',
        { type: 'session', id: ctx.session.sessionId },
        request,
      ),
      request,
    );
    return reply.status(204).send();
  });

  /** Who I am, and which actions I may take at all, so a screen can show only what applies. */
  staffRouter.route({ method: 'GET', url: '/v1/me', limit: { max: 120, windowMs: 60_000 } }, async (ctx) => {
    const { rows } = await deps.main.query<{ display_name: string }>(
      'SELECT display_name FROM staff WHERE id = $1',
      [ctx.session.staffId],
    );
    const actions = Object.entries(CATALOG.actions)
      .filter(([id]) => permits(ctx.subject, id, ctx.policy).allowed)
      .map(([id, def]) => ({ action: id, needsRecentSignIn: def.reauth === true }));
    return {
      id: ctx.session.staffId,
      email: ctx.session.email,
      name: rows[0]?.display_name ?? null,
      recentSignIn: deps.staff.isRecentlyAuthenticated(ctx.session),
      actions,
    };
  });

  // ---- vehicles ----------------------------------------------------------------------------------------------------------
  const vehicleView = (r: {
    id: string;
    registration: string;
    make: string;
    model: string;
    year: number;
    branch_id: string;
    daily_rate_minor: string;
    currency: string;
    status: string;
  }) => ({
    id: r.id,
    registration: r.registration,
    make: r.make,
    model: r.model,
    year: r.year,
    branchId: r.branch_id,
    dailyRate: formatMoney(
      { minor: BigInt(r.daily_rate_minor), currency: r.currency as CurrencyCode },
      { code: false },
    ),
    currency: r.currency,
    status: r.status,
  });
  const VEHICLE = 'id, registration, make, model, year, branch_id, daily_rate_minor, currency, status';
  /** An exact amount in minor units, or null when the text is not a valid amount (or is zero where zero makes no sense). */
  const parseAmount = (text: string, currency: CurrencyCode, allowZero = false) => {
    try {
      const m = parseMoney(text, currency);
      return m.minor > 0n || (allowZero && m.minor === 0n) ? m.minor : null;
    } catch (error) {
      if (error instanceof MoneyError) return null;
      throw error;
    }
  };

  guarded(
    { method: 'GET', url: '/v1/vehicles', action: 'car_hire.view', limit: { max: 120, windowMs: 60_000 } },
    async (ctx) => {
      const { rows } = await deps.main.query(`SELECT ${VEHICLE} FROM vehicles ORDER BY registration`);
      const seen = rows.filter((r) =>
        mayAt(ctx, 'car_hire.view', { branchId: r.branch_id, status: r.status }),
      );
      return { items: seen.map(vehicleView) };
    },
  );

  guarded(
    {
      method: 'POST',
      url: '/v1/vehicles',
      action: 'car_hire.manage_fleet',
      limit: { max: 30, windowMs: 60_000 },
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['registration', 'make', 'model', 'year', 'branchId', 'dailyRate'],
          properties: {
            registration: { type: 'string', pattern: '^[A-Za-z0-9 ]{4,12}$' },
            make: { type: 'string', minLength: 1, maxLength: 60 },
            model: { type: 'string', minLength: 1, maxLength: 60 },
            year: { type: 'integer', minimum: 1990, maximum: 2100 },
            branchId: { type: 'string', minLength: 1, maxLength: 60 },
            dailyRate: { type: 'string', pattern: MONEY },
            currency: { type: 'string', enum: ['KES'] },
          },
        },
      },
    },
    async (ctx, request, reply) => {
      const b = request.body as {
        registration: string;
        make: string;
        model: string;
        year: number;
        branchId: string;
        dailyRate: string;
        currency?: 'KES';
      };
      if (!mayAt(ctx, 'car_hire.manage_fleet', { branchId: b.branchId })) {
        await outOfScope(ctx, request, 'car_hire.manage_fleet', { type: 'branch', id: b.branchId });
        return sendError(reply, 'forbidden');
      }
      const currency: CurrencyCode = b.currency ?? 'KES';
      const rate = parseAmount(b.dailyRate, currency);
      if (rate === null)
        return sendError(reply, 'invalid_request', [{ path: 'dailyRate', reason: 'bad_amount' }]);
      const registration = b.registration.trim().replace(/ +/g, ' ').toUpperCase();
      const vehicle = await audited(
        ctx,
        request,
        'vehicle.create',
        { type: 'vehicle', id: registration },
        { registration, branchId: b.branchId },
        () =>
          addVehicle(deps.main, {
            registration,
            make: b.make,
            model: b.model,
            year: b.year,
            branchId: b.branchId,
            dailyRateMinor: rate,
            currency,
          }),
      );
      return reply.status(201).send({ id: vehicle.id, registration: vehicle.registration });
    },
  );

  guarded(
    {
      method: 'PATCH',
      url: '/v1/vehicles/:id',
      action: 'car_hire.manage_fleet',
      limit: { max: 60, windowMs: 60_000 },
      schema: {
        params: idParams,
        body: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            status: { type: 'string', enum: ['available', 'maintenance', 'retired'] },
            dailyRate: { type: 'string', pattern: MONEY },
          },
        },
      },
    },
    async (ctx, request, reply) => {
      const id = (request.params as { id: string }).id;
      const b = request.body as { status?: string; dailyRate?: string };
      const { rows } = await deps.main.query<{ branch_id: string; currency: string; status: string }>(
        'SELECT branch_id, currency, status FROM vehicles WHERE id = $1',
        [id],
      );
      const v = rows[0];
      if (!v) return sendError(reply, 'not_found');
      if (!mayAt(ctx, 'car_hire.manage_fleet', { branchId: v.branch_id, status: v.status })) {
        await outOfScope(ctx, request, 'car_hire.manage_fleet', { type: 'vehicle', id });
        return sendError(reply, 'not_found'); // out of scope looks like absent
      }
      let rate: bigint | null = null;
      if (b.dailyRate !== undefined) {
        rate = parseAmount(b.dailyRate, v.currency as CurrencyCode);
        if (rate === null)
          return sendError(reply, 'invalid_request', [{ path: 'dailyRate', reason: 'bad_amount' }]);
      }
      await audited(
        ctx,
        request,
        'vehicle.update',
        { type: 'vehicle', id },
        { status: b.status ?? null, rateChanged: rate !== null },
        () =>
          deps.main.query(
            'UPDATE vehicles SET status = COALESCE($2, status), daily_rate_minor = COALESCE($3, daily_rate_minor) WHERE id = $1',
            [id, b.status ?? null, rate?.toString() ?? null],
          ),
      );
      const out = await deps.main.query(`SELECT ${VEHICLE} FROM vehicles WHERE id = $1`, [id]);
      return vehicleView(out.rows[0]);
    },
  );

  // ---- rentals -----------------------------------------------------------------------------------------------------------
  guarded(
    {
      method: 'GET',
      url: '/v1/rentals',
      action: 'car_hire.view',
      limit: { max: 120, windowMs: 60_000 },
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            status: {
              type: 'string',
              enum: ['requested', 'confirmed', 'active', 'returned', 'cancelled', 'rejected'],
            },
          },
        },
      },
    },
    async (ctx, request) => {
      const status = (request.query as { status?: string }).status ?? null;
      // Scope is applied before the limit, or other branches' newer rentals would push this person's own off the list.
      const groups = await deps.main.query<{ branch_id: string; status: string }>(
        'SELECT DISTINCT v.branch_id, r.status FROM rentals r JOIN vehicles v ON v.id = r.vehicle_id',
      );
      const mine = groups.rows.filter((g) =>
        mayAt(ctx, 'car_hire.view', { branchId: g.branch_id, status: g.status }),
      );
      const { rows } = await deps.main.query<RentalRow>(
        `${RENTAL_SELECT} WHERE ($1::text IS NULL OR r.status = $1)
           AND (v.branch_id, r.status) IN (SELECT * FROM unnest($2::text[], $3::text[]))
         ORDER BY r.created_at DESC, r.id LIMIT 200`,
        [status, mine.map((g) => g.branch_id), mine.map((g) => g.status)],
      );
      return { items: rows.map(rentalView) };
    },
  );

  const loadRental = async (id: string) =>
    (await deps.main.query<RentalRow>(`${RENTAL_SELECT} WHERE r.id = $1`, [id])).rows[0];

  guarded(
    { method: 'GET', url: '/v1/rentals/:id', action: 'car_hire.view', schema: { params: idParams } },
    async (ctx, request, reply) => {
      const r = await loadRental((request.params as { id: string }).id);
      if (!r) return sendError(reply, 'not_found');
      if (mayAt(ctx, 'car_hire.view', { branchId: r.branch_id, status: r.status })) return rentalView(r);
      await outOfScope(ctx, request, 'car_hire.view', { type: 'rental', id: r.id });
      return sendError(reply, 'not_found');
    },
  );

  for (const [verb, move] of Object.entries(MOVES)) {
    guarded(
      {
        method: 'POST',
        url: `/v1/rentals/:id/${verb}`,
        action: 'car_hire.update_team',
        limit: { max: 60, windowMs: 60_000 },
        schema: {
          params: idParams,
          body: {
            type: 'object',
            additionalProperties: false,
            properties: move.deposit ? { deposit: { type: 'string', pattern: MONEY } } : {},
          },
        },
      },
      async (ctx, request, reply) => {
        const id = (request.params as { id: string }).id;
        const r = await loadRental(id);
        if (!r) return sendError(reply, 'not_found');
        if (!mayAt(ctx, 'car_hire.update_team', { branchId: r.branch_id, status: r.status })) {
          await outOfScope(ctx, request, 'car_hire.update_team', { type: 'rental', id });
          return sendError(reply, 'not_found');
        }
        let deposit: bigint | undefined;
        const text = (request.body as { deposit?: string } | undefined)?.deposit;
        if (text !== undefined) {
          const parsed = parseAmount(text, r.currency as CurrencyCode, true); // a deposit of nothing is allowed
          if (parsed === null)
            return sendError(reply, 'invalid_request', [{ path: 'deposit', reason: 'bad_amount' }]);
          deposit = parsed;
        }
        await audited(
          ctx,
          request,
          `rental.${verb}`,
          { type: 'rental', id },
          { from: r.status, to: move.to, branchId: r.branch_id },
          () =>
            moveRental(
              deps.main,
              id,
              move.to,
              `staff:${ctx.session.staffId}`,
              deposit !== undefined ? { depositMinor: deposit } : {},
            ),
        );
        const updated = await loadRental(id);
        return rentalView(updated as RentalRow);
      },
    );
  }

  // ---- staff administration ----------------------------------------------------------------------------------------------
  guarded(
    {
      method: 'POST',
      url: '/v1/staff/:id/deactivate',
      action: 'admin.manage_users',
      limit: { max: 20, windowMs: 60_000 },
      schema: { params: idParams, body: { type: 'object', additionalProperties: false } },
    },
    async (ctx, request, reply) => {
      const id = (request.params as { id: string }).id;
      if (id === ctx.session.staffId) return sendError(reply, 'conflict'); // nobody removes their own access
      const found = await deps.main.query('SELECT 1 FROM staff WHERE id = $1 AND active', [id]);
      if (found.rowCount === 0) return sendError(reply, 'not_found');
      const ended = await audited(ctx, request, 'staff.deactivate', { type: 'staff', id }, {}, async () => {
        await deactivate(deps.main, ctx.session.staffId, id);
        return deps.staff.endAllFor(id); // every open session of that person ends now
      });
      return { deactivated: true, sessionsEnded: ended };
    },
  );

  return app;
}

/**
 * Two administrators removing each other at the same moment would leave nobody. Both rows are locked in one order, and
 * the one doing the removing must still be active once the lock is held.
 */
async function deactivate(pool: pg.Pool, actorId: string, targetId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: string; active: boolean }>(
      'SELECT id, active FROM staff WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
      [[actorId, targetId]],
    );
    if (!rows.find((r) => r.id === actorId)?.active)
      throw Object.assign(new Error('the actor is no longer active'), { code: '23000' });
    await client.query('UPDATE staff SET active = false WHERE id = $1', [targetId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
