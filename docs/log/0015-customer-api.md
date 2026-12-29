# 0015: The customer API

- **Release:** v1.0.9
- **Area:** `services/customer-api`, additions to `packages/front` and `packages/forms`, `scripts/check-boundaries.mjs`
- **Status:** verified (5 unit tests, 30 database tests including real HTTP and a real server process)

## Summary

The first runnable service. Customers sign in with one-time codes, hold sessions, fetch form descriptions, create and commit submissions, hold vehicles, give and withdraw consent, read their own records, and the system accepts provider payment callbacks.

## Why

The public side of the platform (requirements shared foundation and car hire). It sits on the Front database (entry 0011) and the web base (entry 0014).

## What changed

| File                                 | What it is                                                                        |
| ------------------------------------ | --------------------------------------------------------------------------------- |
| `src/config.ts`                      | The settings description; `readConfig` refuses development settings in production |
| `src/auth.ts`                        | `AuthService`, `Notifier`, `ConsoleNotifier` (development only)                   |
| `src/app.ts`                         | `buildCustomerApi`: every route                                                   |
| `src/db-errors.ts`                   | Table mapping database error codes to safe client errors                          |
| `src/server.ts`                      | Process entry: config, provider check, pool, listen, SIGTERM                      |
| `scripts/gen-env.ts`, `.env.example` | `.env.example` generated from the settings description                            |

Routes: `GET /v1/forms/:line` (public); `POST /v1/auth/code`, `POST /v1/auth/verify` (public, rate limited); `POST /v1/auth/logout`, `GET /v1/me`; `POST/GET /v1/submissions`, `GET/PUT /v1/submissions/:id`, `.../timeline`, `.../submit`, `.../commit`, `.../withdraw`; `POST /v1/holds`; consent routes; `GET /v1/portal`; `POST /v1/webhooks/:provider/:key` (public, raw body).

## How it works

- **Sign-in.** Destinations are normalised (shared with the forms package), then hashed with `keyedHash` and a server-side pepper; codes are hashed with the destination so a code works only for the destination it was sent to. The database functions do the counting and expiry. A request for a code answers `202` whether the destination is new, known, cooling down or capped; only a malformed destination is reported. A failing message provider changes nothing the caller sees.
- **Every failure to verify is the same 401.** The session token is 256 random bits, stored only as SHA-256.
- **Submissions.** The server chooses the form version. Drafts are validated in partial mode; `submit` and `commit` re-validate the whole form from the stored draft. Commit freezes the draft as canonical text with its hash (the database recomputes it). Another customer's submission is exactly as invisible as one that does not exist (404 with an identical body) on every route.
- **Payment callbacks.** An unknown provider and a wrong key give the same 404. The exact text is stored once per `(provider, external_id)`; a repeat returns the same 200 so the provider stops retrying. No provider adapter is registered yet (see gaps).
- **Settings** come from one description that also generates `.env.example`; a test fails if the file drifts.

## Decisions and alternatives

- **The portal will call this API from its server**, so there is no CORS at all.
- **Chosen: validate after authorising** (see entry 0014).
- **Plain insert for callbacks**, not `ON CONFLICT`: see problems.

## Research

Fastify advisories and the Next.js security release notice (entries 0014 and later portal work). Safaricom Daraja's callback format has not been researched yet; that is a prerequisite for the M-Pesa adapter and is deliberately not guessed.

## Problems found and how they were solved

| Symptom                                                                                             | Cause                                                                                                                                                                                   | Fix                                                                                                                                              |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Payment callback returned 500; log showed `42501`                                                   | `INSERT ... ON CONFLICT (cols) DO NOTHING` requires read access on the table, which the customer role deliberately lacks                                                                | `storeCallback` uses a plain insert and treats a duplicate-key error (`23505`) as "already stored"                                               |
| A hold clash returned 500, not 409                                                                  | The database-error mapping was installed after the routes were registered; Fastify binds an error handler when a route is created                                                       | `mapError` option on `createApp`                                                                                                                 |
| Fastify warned that `disableRequestLogging` is deprecated and that the error handler was overridden | New logging option and the late handler                                                                                                                                                 | `LogController({ disableRequestLogging: true })`; mapping moved into `createApp`                                                                 |
| Webhook accepted a `text/plain` body                                                                | Default parser still present in the child scope                                                                                                                                         | `keepRawJsonBody` removes all parsers                                                                                                            |
| **Anonymous `POST /v1/submissions` returned 400**                                                   | Fastify validated before the wrapper authorised; found by a test that walks `app.declaredRoutes` and calls every authenticated route with no token, a made-up token and a revoked token | Validation moved inside the router after authorisation; the walking test remains and covers future routes automatically                          |
| Mutation "auth accepts any valid-looking token" survived                                            | A made-up token was only tested on `/v1/me`                                                                                                                                             | The route-table test above                                                                                                                       |
| Mutations "no rate limit on verify" and "failing provider changes the response" survived            | No test for either                                                                                                                                                                      | Added a code-guessing throttle test (11th and 12th attempt from one address get 429) and a failing-provider test (same response, nothing leaked) |
| Test of the real process hung or skipped                                                            | Sandbox PostgreSQL stopped between commands                                                                                                                                             | The test command starts it each time (sandbox only)                                                                                              |

## Tests and mutation checks

5 unit tests (configuration) and 30 database tests: sign-in end to end and "nothing usable is stored" (no token, no code, no destination in any column); identical responses for new and known destinations; identical failures; five wrong codes lock a code; cooldown and address limits; hostile Authorization headers; **every authenticated route** refuses no/made-up/revoked credentials; idle and absolute session expiry; the full submission path with the database-recomputed hash; field-level problems without echoing values; pollution and unknown fields; `__proto__`/`constructor` as form names; 413 for oversize; cross-customer 404 equality on six routes; ten parallel commits give one success; holds (clash 409 without database wording; twenty customers, one winner); consent; the portal view; payment callbacks (equality of 404s, exact text stored once, unusable callbacks refused); no CORS; error shape; **logs contain no codes, tokens, destinations or submitted text**; 60 sockets cut mid-request create nothing; a dead database gives 503 and leaks nothing; four tests of the real server process (starts and signs a customer in over HTTP; refuses to start without a provider, in production, with development settings, with a bad setting naming it without printing a secret, with a blanket proxy trust).

Weakenings tried (all caught or shown equivalent): any token accepted; other's submission answers 403; submit skips validation; commit allowed from draft; edits after commit (**equivalent**: the database blocks it and it maps to the same 409); webhook key unchecked; webhook accepts a missing id; webhook id over 200 characters (**equivalent**: the database CHECK refuses and maps to 400); database errors not mapped; any consent purpose; `in` instead of `hasOwn` on forms; no rate limit on code and on verify; client-chosen schema version (**equivalent**: the body schema refuses the field); held-back requests reported; a failing provider changing the response.

## How to verify

```
pnpm exec vitest run services/customer-api                                  # Tests 5 passed
pnpm exec vitest run --config vitest.db.config.ts services/customer-api     # Tests 30 passed
pnpm --filter @co/customer-api env:example                                  # regenerates .env.example
```

## Known gaps and next steps

- No SMS or email provider; the server refuses to start in production without one (T-20 in the planning documents).
- No M-Pesa adapter; needs the provider's current callback format first.
- Sessions are bearer tokens for the portal's server to hold; there is no cookie handling here by design (the portal does that).
- No upload endpoint for documents. No office-side or importer yet.
