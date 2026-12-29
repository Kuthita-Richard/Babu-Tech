import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { Ajv } from 'ajv';
import Fastify, {
  LogController,
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifySchema,
} from 'fastify';

/**
 * The safe base both APIs are built on.
 *  - Every route declares its access ("public" or "authenticated") or the server refuses to start.
 *  - Authorization runs INSIDE the one function that calls the handler. There is no separate hook that a disconnecting client,
 *    an odd URL or a framework quirk could skip: a handler that runs has been authorised, by construction.
 *  - Errors have one shape, never contain a submitted value, and never reveal internals.
 */

export type ErrorCode =
  | 'invalid_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'too_large'
  | 'rate_limited'
  | 'unavailable'
  | 'internal';

const STATUS: Record<ErrorCode, number> = {
  invalid_request: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  too_large: 413,
  rate_limited: 429,
  unavailable: 503,
  internal: 500,
};
const MESSAGE: Record<ErrorCode, string> = {
  invalid_request: 'The request was not valid.',
  unauthorized: 'Authentication is required.',
  forbidden: 'You are not allowed to do that.',
  not_found: 'Not found.',
  conflict: 'That conflicts with the current state.',
  too_large: 'The request is too large.',
  rate_limited: 'Too many requests. Please wait and try again.',
  unavailable: 'The service is temporarily unavailable.',
  internal: 'Something went wrong.',
};

export interface FieldProblem {
  path: string;
  reason: string;
}

/** Sends the one error shape. Fields name where and why, never what was submitted. */
export function sendError(
  reply: FastifyReply,
  code: ErrorCode,
  fields?: readonly FieldProblem[],
): FastifyReply {
  return reply.status(STATUS[code]).send({
    error: {
      code,
      message: MESSAGE[code],
      requestId: reply.request.id,
      ...(fields?.length ? { fields } : {}),
    },
  });
}

/** TRUST_PROXY: the addresses or ranges of the proxies allowed to say who the client is. "true" is refused: it trusts every hop. */
export function parseTrustProxy(value: string | undefined): false | string[] {
  const raw = (value ?? '').trim();
  if (raw === '' || raw === 'false') return false;
  if (raw === 'true')
    throw new Error('TRUST_PROXY=true trusts every hop. List the proxy addresses or ranges instead.');
  const entries = raw.split(',').map((e) => e.trim());
  for (const entry of entries) {
    const [address = '', prefix, extra] = entry.split('/');
    const family = isIP(address);
    const maxPrefix = family === 4 ? 32 : 128;
    const prefixOk = prefix === undefined || (/^\d{1,3}$/.test(prefix) && Number(prefix) <= maxPrefix);
    if (family === 0 || !prefixOk || extra !== undefined)
      throw new Error(`TRUST_PROXY entry "${entry}" is not an IP address or CIDR range.`);
  }
  return entries;
}

/** Fixed-window counter per key, with a bounded memory footprint. Per process: the database holds the limits that must survive restarts. */
export class RateLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();
  private readonly now: () => number;
  private readonly maxKeys: number;
  constructor(options: { now?: () => number; maxKeys?: number } = {}) {
    this.now = options.now ?? Date.now;
    this.maxKeys = options.maxKeys ?? 50_000;
  }

  /** Counts one hit. Returns seconds to wait when over the limit, or 0 when allowed. */
  hit(key: string, max: number, windowMs: number): number {
    const t = this.now();
    let w = this.windows.get(key);
    if (!w || w.resetAt <= t) {
      if (this.windows.size >= this.maxKeys) this.purge(t);
      w = { count: 0, resetAt: t + windowMs };
      this.windows.set(key, w);
    }
    w.count += 1;
    return w.count > max ? Math.max(1, Math.ceil((w.resetAt - t) / 1000)) : 0;
  }

  private purge(t: number) {
    for (const [k, w] of this.windows) if (w.resetAt <= t) this.windows.delete(k);
    // Still full of live keys (an attack with many addresses): drop the oldest rather than grow without limit.
    while (this.windows.size >= this.maxKeys) this.windows.delete(this.windows.keys().next().value as string);
  }
}

export interface AppOptions {
  service: string;
  version: string;
  logger?: boolean | { level?: string; stream?: { write(msg: string): void } };
  trustProxy?: false | string[];
  bodyLimitBytes?: number;
  limiter?: RateLimiter;
  /** Exact origins allowed to make state-changing requests. Empty or absent: no origin check (the customer API is called server to server). */
  allowedOrigins?: readonly string[];
  /** Turns a failure from below (a database refusal, say) into a safe error. Return null to let it be treated as internal. */
  mapError?: (error: unknown) => ErrorCode | null;
}

export type Access = 'public' | 'authenticated';
interface Declared {
  co?: { access?: Access; action?: string };
}

export interface App extends FastifyInstance {
  limiter: RateLimiter;
  allowedOrigins: readonly string[];
  /** Every route and the access it declared, for tests that must cover all of them. */
  declaredRoutes: { method: string; url: string; access?: Access; action?: string }[];
}

export async function createApp(options: AppOptions): Promise<App> {
  const app = Fastify({
    logger:
      options.logger === undefined
        ? false
        : options.logger === true
          ? { level: 'info' }
          : options.logger === false
            ? false
            : {
                level: options.logger.level ?? 'info',
                ...(options.logger.stream ? { stream: options.logger.stream } : {}),
              },
    // A client cannot choose its own request id.
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    trustProxy: options.trustProxy ?? false,
    bodyLimit: options.bodyLimitBytes ?? 100 * 1024,
    logController: new LogController({ disableRequestLogging: true }),
    routerOptions: { maxParamLength: 200 },
    // Strict validation: no type coercion ("12" is not 12), nothing silently stripped or defaulted.
    ajv: {
      customOptions: { coerceTypes: false, useDefaults: false, removeAdditional: false, allErrors: true },
    },
  }) as unknown as App;
  app.limiter = options.limiter ?? new RateLimiter();
  app.allowedOrigins = options.allowedOrigins ?? [];

  // Log what happened, never what was sent: method, path without the query string, status, time. No headers, no bodies.
  app.addHook('onResponse', async (request, reply) => {
    request.log.info(
      {
        method: request.method,
        path: request.url.split('?')[0],
        status: reply.statusCode,
        ms: Math.round(reply.elapsedTime),
      },
      'request',
    );
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-request-id', request.id);
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    reply.header('cross-origin-resource-policy', 'same-origin');
    reply.removeHeader('x-powered-by');
    return payload;
  });

  app.setErrorHandler(
    (
      error: {
        statusCode?: number;
        validation?: { instancePath?: string; keyword?: string }[];
        code?: string;
      },
      request,
      reply,
    ) => {
      if (error.validation) {
        const fields = error.validation.map((v) => ({
          path: (v.instancePath ?? '').replace(/^\//, '').replace(/\//g, '.'),
          reason: v.keyword ?? 'invalid',
        }));
        return sendError(reply, 'invalid_request', fields);
      }
      const mapped = options.mapError?.(error);
      if (mapped) return sendError(reply, mapped);
      if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE' || error.statusCode === 413)
        return sendError(reply, 'too_large');
      if (error.statusCode === 400 || error.code?.startsWith('FST_ERR_CTP'))
        return sendError(reply, 'invalid_request');
      request.log.error({ err: { name: (error as Error).name, code: error.code } }, 'unhandled error'); // the message may carry user data: log the kind only
      return sendError(reply, 'internal');
    },
  );
  app.setNotFoundHandler((_request, reply) => sendError(reply, 'not_found'));

  // Fail closed: a route nobody declared an access level for stops the server from starting.
  const routes: { method: string; url: string; access?: Access; action?: string }[] = [];
  app.addHook('onRoute', (route) => {
    const declared = (route.config as Declared | undefined)?.co;
    routes.push({
      method: String(route.method),
      url: route.url,
      ...(declared?.access ? { access: declared.access } : {}),
      ...(declared?.action ? { action: declared.action } : {}),
    });
  });
  app.declaredRoutes = routes;
  app.addHook('onReady', async () => {
    const missing = routes.filter((r) => !r.access).map((r) => `${r.method} ${r.url}`);
    if (missing.length > 0)
      throw new Error(`Routes without a declared access level (use router().route): ${missing.join(', ')}`);
  });

  app.get('/healthz', { config: { co: { access: 'public' } satisfies Declared['co'] } }, async () => ({
    status: 'ok',
    service: options.service,
    version: options.version,
  }));
  return app;
}

/** The same strict rules everywhere: no coercion, nothing stripped, nothing defaulted. */
const ajv = new Ajv({
  coerceTypes: false,
  useDefaults: false,
  removeAdditional: false,
  allErrors: true,
  strict: false,
});

function problemsOf(
  errors: { instancePath: string; keyword: string; params: Record<string, unknown> }[] | null | undefined,
): FieldProblem[] {
  return (errors ?? []).map((e) => {
    const base = e.instancePath.replace(/^\//, '').replace(/\//g, '.');
    const extra =
      typeof e.params.missingProperty === 'string'
        ? e.params.missingProperty
        : typeof e.params.additionalProperty === 'string'
          ? e.params.additionalProperty
          : '';
    return { path: [base, extra].filter(Boolean).join('.'), reason: e.keyword };
  });
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Facts a browser attaches to a request, used to refuse requests that did not come from our own pages. */
export interface RequestOriginFacts {
  origin: string | undefined;
  /** The browser's own statement of how the request relates to our site. */
  fetchSite: string | undefined;
}

/** A missing or "null" origin (sandboxed pages) is a refusal, even if "null" was allow-listed by mistake. */
export function isSameSiteRequest(facts: RequestOriginFacts, allowedOrigins: readonly string[]): boolean {
  if (facts.fetchSite !== undefined && facts.fetchSite !== 'same-origin') return false;
  if (facts.origin === undefined || facts.origin === 'null') return false;
  return allowedOrigins.includes(facts.origin);
}

export type Auth<Ctx> = (request: FastifyRequest) => Promise<Ctx | null>;

export interface RouteDef {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  /**
   * JSON Schemas for params, querystring and body. They are checked AFTER the caller is authorised, inside the same wrapper, so an
   * anonymous caller learns nothing about what a route expects.
   */
  schema?: { params?: object; querystring?: object; body?: object };
  /** Requests per window per client address. Checked before anything else is done. */
  limit?: { max: number; windowMs: number };
  /** The permission this route needs, by name. Recorded in the route table so tests can check every route declares one. */
  action?: string;
  /**
   * Decides, after the caller is known and before anything is validated or run, whether they may use this route at all.
   * 'deny' is a plain 403; 'reauth' is a 403 that tells the client to prove identity again.
   */
  authorize?: (ctx: never, request: FastifyRequest) => Promise<'allow' | 'deny' | 'reauth'>;
}

export type Authorize<Ctx> = (ctx: Ctx, request: FastifyRequest) => Promise<'allow' | 'deny' | 'reauth'>;

export type Handler<Ctx> = (ctx: Ctx, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

/**
 * The only way to add a route. `auth` is either 'public' or a function returning who is calling (or null).
 * Order inside the single wrapper: rate limit, authorise, then the handler. Nothing between them can be skipped.
 */
export function router<Ctx>(app: App, auth: 'public' | Auth<Ctx>) {
  return {
    route(def: Omit<RouteDef, 'authorize'> & { authorize?: Authorize<Ctx> }, handler: Handler<Ctx>): void {
      const access: Access = auth === 'public' ? 'public' : 'authenticated';
      const checks = (['params', 'querystring', 'body'] as const).flatMap((part) =>
        def.schema?.[part] ? [{ part, validate: ajv.compile(def.schema[part] as object) }] : [],
      );
      app.route({
        method: def.method,
        url: def.url,
        config: { co: { access, ...(def.action ? { action: def.action } : {}) } satisfies Declared['co'] },
        handler: async (request, reply) => {
          if (def.limit) {
            const wait = app.limiter.hit(
              `${def.method} ${def.url} ${request.ip}`,
              def.limit.max,
              def.limit.windowMs,
            );
            if (wait > 0) {
              reply.header('retry-after', String(wait));
              return sendError(reply, 'rate_limited');
            }
          }
          // State-changing requests must come from one of our own pages. A missing or null Origin is a refusal.
          if (app.allowedOrigins.length > 0 && UNSAFE.has(def.method)) {
            const origin = request.headers.origin;
            const fetchSite = request.headers['sec-fetch-site'];
            const ok = isSameSiteRequest(
              {
                origin: typeof origin === 'string' ? origin : undefined,
                fetchSite: typeof fetchSite === 'string' ? fetchSite : undefined,
              },
              app.allowedOrigins,
            );
            if (!ok) return sendError(reply, 'forbidden');
          }
          let ctx: Ctx | null;
          if (auth === 'public') ctx = {} as Ctx;
          else {
            try {
              ctx = await auth(request);
            } catch (error) {
              request.log.error({ err: { name: (error as Error).name } }, 'authentication backend failed');
              return sendError(reply, 'unavailable'); // never "allowed" because something broke
            }
          }
          if (ctx === null) return sendError(reply, 'unauthorized');
          if (def.authorize) {
            let verdict: 'allow' | 'deny' | 'reauth';
            try {
              verdict = await def.authorize(ctx, request);
            } catch (error) {
              request.log.error({ err: { name: (error as Error).name } }, 'authorisation backend failed');
              return sendError(reply, 'unavailable'); // a broken permission check is never "allowed"
            }
            if (verdict === 'reauth') reply.header('x-reauth-required', 'true');
            if (verdict !== 'allow') return sendError(reply, 'forbidden');
          }
          for (const check of checks) {
            if (
              !check.validate(
                check.part === 'params'
                  ? request.params
                  : check.part === 'querystring'
                    ? request.query
                    : request.body,
              )
            ) {
              return sendError(
                reply,
                'invalid_request',
                problemsOf(check.validate.errors).map((p) => ({
                  ...p,
                  path: check.part === 'body' ? p.path : [check.part, p.path].filter(Boolean).join('.'),
                })),
              );
            }
          }
          const result = await handler(ctx, request, reply);
          return reply.sent ? reply : result;
        },
      });
    },
  };
}

/** Reads "Authorization: Bearer <43 url-safe characters>". Anything else is "no credentials". */
export function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  const m = typeof header === 'string' ? /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header) : null;
  return m?.[1] ?? null;
}

/**
 * For callbacks whose exact bytes matter: keeps the body as the exact text received, and accepts no other content type at all.
 * Scope it to a plugin so the rest of the API keeps its normal parsing.
 */
export function keepRawJsonBody(app: FastifyInstance, limitBytes: number): void {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string', bodyLimit: limitBytes },
    (_request, body, done) => done(null, body),
  );
}

export type { FastifyBaseLogger, FastifyReply, FastifyRequest };
