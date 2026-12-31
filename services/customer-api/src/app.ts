import { createHash, timingSafeEqual } from 'node:crypto';
import type pg from 'pg';
import { FORMS, describe, isLine, validate, type Form } from '@co/forms';
import {
  advance,
  commit,
  createDraft,
  getSubmission,
  grantConsent,
  listConsents,
  listSubmissions,
  myAccount,
  myView,
  placeHold,
  storeCallback,
  timeline,
  updateDraft,
  withAccount,
  withdrawConsent,
} from '@co/front';
import {
  type App,
  type FieldProblem,
  RateLimiter,
  bearerToken,
  createApp,
  keepRawJsonBody,
  router,
  sendError,
} from '@co/web';
import { type AuthService, InvalidDestination } from './auth.ts';
import { meaningOf } from './db-errors.ts';

/** A provider that posts payment callbacks to us. `extractId` reads the provider's own id for the event from the exact text received. */
export interface WebhookProvider {
  key: string;
  extractId(raw: string): string | null;
}

export interface CustomerApiDeps {
  pool: pg.Pool;
  auth: AuthService;
  webhooks?: Readonly<Record<string, WebhookProvider>>;
  trustProxy?: false | string[];
  limiter?: RateLimiter;
  logger?: Parameters<typeof createApp>[0]['logger'];
}

interface Customer {
  accountId: string;
  token: string;
}

const UUID = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
const idParams = {
  type: 'object',
  additionalProperties: false,
  required: ['id'],
  properties: { id: { type: 'string', pattern: UUID } },
} as const;
const channels = { type: 'string', enum: ['sms', 'email'] } as const;
const destination = { type: 'string', minLength: 5, maxLength: 254 } as const;

/** Consent purposes people can give or withdraw. A table, so adding one is a row and a notice version. */
export const CONSENT_PURPOSES = ['marketing', 'credit_check', 'data_sharing_partners'] as const;

const sameDigest = (a: string, b: string) => {
  const [x, y] = [createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest()];
  return timingSafeEqual(x, y);
};

function problems(result: { ok: false; errors: { path: string; code: string }[] }): FieldProblem[] {
  return result.errors.map((e) => ({ path: e.path, reason: e.code }));
}

export async function buildCustomerApi(deps: CustomerApiDeps): Promise<App> {
  const app = await createApp({
    service: 'customer-api',
    mapError: meaningOf, // a database refusal becomes a safe, uniform error; the database's own message is never passed on
    version: '0.1.0',
    ...(deps.logger !== undefined ? { logger: deps.logger } : {}),
    ...(deps.trustProxy !== undefined ? { trustProxy: deps.trustProxy } : {}),
    ...(deps.limiter ? { limiter: deps.limiter } : {}),
  });
  const { pool, auth } = deps;

  const open = router<Record<string, never>>(app, 'public');
  /** Who is signed in. The database decides; a failure here becomes "unavailable", never "allowed". */
  const signedIn = router<Customer>(app, async (request) => {
    const token = bearerToken(request);
    if (!token) return null;
    const accountId = await auth.authenticate(token);
    return accountId ? { accountId, token } : null;
  });
  const as = <T>(c: Customer, work: Parameters<typeof withAccount<T>>[3]) =>
    withAccount(pool, c.accountId, `customer:${c.accountId}`, work);

  // ---- ready-to-draw forms -----------------------------------------------------------------------------------------------
  open.route(
    {
      method: 'GET',
      url: '/v1/forms/:line',
      schema: {
        params: {
          type: 'object',
          required: ['line'],
          properties: { line: { type: 'string', maxLength: 20 } },
        },
      },
      limit: { max: 120, windowMs: 60_000 },
    },
    async (_c, req, reply) => {
      const { line } = req.params as { line: string };
      return isLine(line) ? describe(FORMS[line] as Form) : sendError(reply, 'not_found');
    },
  );

  // ---- sign-in -----------------------------------------------------------------------------------------------------------
  open.route(
    {
      method: 'POST',
      url: '/v1/auth/code',
      limit: { max: 5, windowMs: 60_000 },
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['channel', 'destination'],
          properties: { channel: channels, destination },
        },
      },
    },
    async (_c, req, reply) => {
      const { channel, destination: to } = req.body as { channel: 'sms' | 'email'; destination: string };
      try {
        await auth.requestCode(channel, to);
      } catch (error) {
        if (error instanceof InvalidDestination)
          return sendError(reply, 'invalid_request', [{ path: 'destination', reason: 'format' }]);
        throw error;
      }
      return reply.status(202).send({ status: 'accepted' });
    },
  );

  open.route(
    {
      method: 'POST',
      url: '/v1/auth/verify',
      limit: { max: 10, windowMs: 60_000 },
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['channel', 'destination', 'code'],
          properties: { channel: channels, destination, code: { type: 'string', pattern: '^[0-9]{6}$' } },
        },
      },
    },
    async (_c, req, reply) => {
      const {
        channel,
        destination: to,
        code,
      } = req.body as { channel: 'sms' | 'email'; destination: string; code: string };
      const ua = req.headers['user-agent'];
      const session = await auth.verifyCode(channel, to, code, typeof ua === 'string' ? ua : undefined);
      return session
        ? { token: session.token, expiresAt: session.expiresAt.toISOString() }
        : sendError(reply, 'unauthorized');
    },
  );

  signedIn.route({ method: 'POST', url: '/v1/auth/logout' }, async (c, _req, reply) => {
    await auth.logout(c.token);
    return reply.status(204).send();
  });

  signedIn.route(
    { method: 'GET', url: '/v1/me', limit: { max: 120, windowMs: 60_000 } },
    async (c, _req, reply) => {
      const me = await as(c, (client) => myAccount(client));
      return me ? { id: me.id, email: me.email, phone: me.phone } : sendError(reply, 'unauthorized');
    },
  );

  // ---- submissions -------------------------------------------------------------------------------------------------------
  const formOf = (line: string): Form | null => (isLine(line) ? (FORMS[line] as Form) : null);
  const submissionView = (s: Awaited<ReturnType<typeof getSubmission>> & object) => ({
    id: s.id,
    line: s.line,
    state: s.state,
    schemaVersion: s.schemaVersion,
    payload: s.payload,
    payloadHash: s.payloadHash,
    committedAt: s.committedAt,
  });

  signedIn.route(
    {
      method: 'POST',
      url: '/v1/submissions',
      limit: { max: 30, windowMs: 60_000 },
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['line'],
          properties: { line: { type: 'string', maxLength: 20 }, payload: { type: 'object' } },
        },
      },
    },
    async (c, req, reply) => {
      const { line, payload = {} } = req.body as { line: string; payload?: unknown };
      const form = formOf(line);
      if (!form) return sendError(reply, 'invalid_request', [{ path: 'line', reason: 'not_an_option' }]);
      const checked = validate(form, payload, { partial: true });
      if (!checked.ok)
        return sendError(
          reply,
          'invalid_request',
          problems(checked).map((p) => ({ ...p, path: `payload.${p.path}` })),
        );
      const draft = await as(c, (client) =>
        createDraft(
          client,
          c.accountId,
          form.id as 'rental' | 'loan' | 'service',
          form.version,
          checked.value,
        ),
      );
      return reply.status(201).send(submissionView(draft));
    },
  );

  signedIn.route(
    { method: 'GET', url: '/v1/submissions', limit: { max: 120, windowMs: 60_000 } },
    async (c) => ({ items: (await as(c, (client) => listSubmissions(client))).map(submissionView) }),
  );

  // A submission that is not yours answers exactly like one that does not exist: 404, so ids cannot be probed.
  const mine = async (c: Customer, id: string) => as(c, (client) => getSubmission(client, id));

  signedIn.route(
    { method: 'GET', url: '/v1/submissions/:id', schema: { params: idParams } },
    async (c, req, reply) => {
      const s = await mine(c, (req.params as { id: string }).id);
      return s ? submissionView(s) : sendError(reply, 'not_found');
    },
  );

  signedIn.route(
    { method: 'GET', url: '/v1/submissions/:id/timeline', schema: { params: idParams } },
    async (c, req, reply) => {
      const id = (req.params as { id: string }).id;
      if (!(await mine(c, id))) return sendError(reply, 'not_found');
      return { items: await as(c, (client) => timeline(client, id)) };
    },
  );

  signedIn.route(
    {
      method: 'PUT',
      url: '/v1/submissions/:id',
      limit: { max: 60, windowMs: 60_000 },
      schema: {
        params: idParams,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['payload'],
          properties: { payload: { type: 'object' } },
        },
      },
    },
    async (c, req, reply) => {
      const id = (req.params as { id: string }).id;
      const current = await mine(c, id);
      if (!current) return sendError(reply, 'not_found');
      if (current.state !== 'draft' && current.state !== 'submitted') return sendError(reply, 'conflict');
      const checked = validate(formOf(current.line) as Form, (req.body as { payload: unknown }).payload, {
        partial: true,
      });
      if (!checked.ok)
        return sendError(
          reply,
          'invalid_request',
          problems(checked).map((p) => ({ ...p, path: `payload.${p.path}` })),
        );
      await as(c, (client) => updateDraft(client, id, checked.value));
      return submissionView((await mine(c, id)) as NonNullable<typeof current>);
    },
  );

  /** Moves a submission along. Every step re-checks the whole form, so nothing incomplete can be sent or committed. */
  const stepRoute = (
    path: string,
    from: readonly string[],
    act: (client: pg.ClientBase, id: string) => Promise<unknown>,
    needsComplete: boolean,
  ) =>
    signedIn.route(
      {
        method: 'POST',
        url: `/v1/submissions/:id/${path}`,
        limit: { max: 30, windowMs: 60_000 },
        schema: { params: idParams },
      },
      async (c, req, reply) => {
        const id = (req.params as { id: string }).id;
        const current = await mine(c, id);
        if (!current) return sendError(reply, 'not_found');
        if (!from.includes(current.state)) return sendError(reply, 'conflict');
        if (needsComplete) {
          const checked = validate(formOf(current.line) as Form, current.payload);
          if (!checked.ok)
            return sendError(
              reply,
              'invalid_request',
              problems(checked).map((p) => ({ ...p, path: `payload.${p.path}` })),
            );
        }
        await as(c, (client) => act(client, id));
        return submissionView((await mine(c, id)) as NonNullable<typeof current>);
      },
    );
  stepRoute('submit', ['draft'], (client, id) => advance(client, id, 'submitted'), true);
  stepRoute('commit', ['submitted'], (client, id) => commit(client, id), true);
  stepRoute('withdraw', ['draft', 'submitted'], (client, id) => advance(client, id, 'withdrawn'), false);

  signedIn.route({ method: 'GET', url: '/v1/cars', limit: { max: 120, windowMs: 60_000 } }, async (c) => ({
    items: (
      await as(c, (client) =>
        client.query(
          `SELECT vehicle_id AS id, make, model, year, daily_rate_minor::text AS "dailyRateMinor", currency
           FROM fleet_catalogue ORDER BY make, model, vehicle_id`,
        ),
      )
    ).rows,
  }));

  // ---- holds -------------------------------------------------------------------------------------------------------------
  const HOLD_FORM: Form = {
    id: 'hold',
    version: 1,
    title: 'Hold a vehicle',
    fields: {
      vehicleId: { kind: 'uuid', label: 'Vehicle', required: true },
      from: { kind: 'datetime', label: 'From', required: true },
      to: { kind: 'datetime', label: 'To', required: true },
    },
    rules: [{ kind: 'after', field: 'to', than: 'from' }],
  };
  signedIn.route(
    {
      method: 'POST',
      url: '/v1/holds',
      limit: { max: 20, windowMs: 60_000 },
      schema: { body: { type: 'object' } },
    },
    async (c, req, reply) => {
      const checked = validate(HOLD_FORM, req.body);
      if (!checked.ok) return sendError(reply, 'invalid_request', problems(checked));
      const v = checked.value as { vehicleId: string; from: string; to: string };
      const id = await as(c, (client) =>
        placeHold(client, c.accountId, v.vehicleId, new Date(v.from), new Date(v.to), 900),
      );
      return reply.status(201).send({ id, expiresInSeconds: 900 });
    },
  );

  // ---- consent -----------------------------------------------------------------------------------------------------------
  signedIn.route(
    {
      method: 'POST',
      url: '/v1/consents',
      limit: { max: 30, windowMs: 60_000 },
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['purpose', 'noticeVersion'],
          properties: {
            purpose: { type: 'string', enum: [...CONSENT_PURPOSES] },
            noticeVersion: { type: 'string', minLength: 1, maxLength: 40 },
          },
        },
      },
    },
    async (c, req, reply) => {
      const b = req.body as { purpose: string; noticeVersion: string };
      return reply.status(201).send({
        id: await as(c, (client) => grantConsent(client, c.accountId, b.purpose, b.noticeVersion, 'web')),
      });
    },
  );
  signedIn.route({ method: 'GET', url: '/v1/consents' }, async (c) => ({
    items: await as(c, (client) => listConsents(client)),
  }));
  signedIn.route(
    { method: 'POST', url: '/v1/consents/:id/withdraw', schema: { params: idParams } },
    async (c, req, reply) =>
      (await as(c, (client) => withdrawConsent(client, (req.params as { id: string }).id)))
        ? reply.status(204).send()
        : sendError(reply, 'not_found'),
  );

  // ---- the customer's view of their own records (written by the projector, read-only here) -----------------------------
  signedIn.route({ method: 'GET', url: '/v1/portal', limit: { max: 120, windowMs: 60_000 } }, async (c) => ({
    items: await as(c, (client) => myView(client)),
  }));

  // ---- payment callbacks -------------------------------------------------------------------------------------------------
  await app.register(async (scope) => {
    keepRawJsonBody(scope, 64 * 1024);
    router<Record<string, never>>(scope as App, 'public').route(
      {
        method: 'POST',
        url: '/v1/webhooks/:provider/:key',
        limit: { max: 300, windowMs: 60_000 },
        schema: {
          params: {
            type: 'object',
            required: ['provider', 'key'],
            properties: {
              provider: { type: 'string', maxLength: 30 },
              key: { type: 'string', maxLength: 200 },
            },
          },
        },
      },
      async (_c, req, reply) => {
        const { provider, key } = req.params as { provider: string; key: string };
        const known =
          deps.webhooks && Object.hasOwn(deps.webhooks, provider) ? deps.webhooks[provider] : undefined;
        // An unknown provider and a wrong key look identical: nothing is revealed about which providers exist.
        if (!known || !sameDigest(known.key, key)) return sendError(reply, 'not_found');
        const raw = typeof req.body === 'string' ? req.body : '';
        const externalId = known.extractId(raw);
        if (!externalId || externalId.length > 200) return sendError(reply, 'invalid_request');
        await storeCallback(pool, provider, externalId, raw);
        return reply.status(200).send({ status: 'received' }); // the same answer for a repeat, so the provider stops retrying
      },
    );
  });

  return app;
}
