# 0014: web (the safe base for both APIs)

- **Release:** v1.0.9
- **Area:** `packages/web`
- **Status:** verified (16 unit tests; 12 deliberate weakenings, all caught)

## Summary

The base both HTTP services are built on. Every route must declare its access or the server refuses to start; rate limiting, authorisation, request validation and the handler run inside one function, in that order; errors have one shape and never contain what the client sent; proxies are trusted only by explicit address.

## Why

A recent Fastify advisory showed that an authentication hook could be skipped when a client disconnected early. The defence is structural: there should be no hook to skip.

## What changed

| File           | What it is                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| `src/index.ts` | `createApp`, `router`, `sendError`, `RateLimiter`, `parseTrustProxy`, `bearerToken`, `keepRawJsonBody` |

## How it works

- **`router(app, auth)`** is the only way to add a route. `auth` is `'public'` or a function returning who is calling (or `null`). Each route gets one handler that: checks the per-address rate limit; calls `auth` (a thrown error becomes 503, never "allowed"; `null` becomes the same 401 for every cause); **then** validates params, query and body with strict Ajv (no coercion, nothing stripped or defaulted) so an anonymous caller learns nothing about what a route expects; then runs the handler.
- **Fail closed at start-up.** An `onRoute` hook records each route's declared access; an `onReady` hook throws if any route has none. Plain `app.get(...)` therefore stops the server from starting. `app.declaredRoutes` exposes the table so tests can walk every route.
- **One error shape** `{error:{code,message,requestId,fields?}}`. Field problems list `{path, reason}` only. Internal errors are logged by kind only; a `mapError` option lets a service turn database refusals into safe client errors.
- **Safe headers** on every response (`cache-control: no-store`, `x-content-type-options`, `referrer-policy`, a deny-all CSP). Request ids are generated, never taken from the client. Logs record method, path without the query string, status and time; never headers or bodies.
- **`parseTrustProxy`** accepts only addresses or CIDR ranges; the value `true` (trust every hop) is refused. Fastify then takes the last untrusted address from `x-forwarded-for`.
- **`RateLimiter`** is a fixed window per key with a hard memory cap (oldest keys dropped under attack). It is per process; limits that must survive restarts live in the database.
- **`keepRawJsonBody`** removes every other content-type parser in its scope and keeps the body as the exact text received.

## Decisions and alternatives

- **No auth hooks, no framework rate-limit plugin.** Everything in one function removes the class of "a hook did not run" bugs, and removes a dependency.
- **Validate after authorising**, even though Fastify's built-in schema validation is convenient: it runs before any wrapper, which leaked field names to anonymous callers (see problems).

## Research

- Fastify advisories on osv.dev and Patchstack (GHSA entries for `fastify`), and the `fastify` package changelog: versions before 5.12.9 could run a protected handler after an authentication hook rejected when the client disconnected early; 5.12.9 also fixed a memory-amplification denial of service. Decision: depend on `^5.12.9`, and design so authorisation does not rely on hooks at all. The installed version is 5.12.9 or later.
- Fastify server documentation for `logController` (the old `disableRequestLogging` option is deprecated).

## Problems found and how they were solved

| Symptom                                                                                                               | Cause                                                                                                                          | Fix                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Deliberate weakening "no fail-closed check" could not be applied                                                      | The anchor text had been reflowed by Prettier                                                                                  | Re-anchored on the formatted text and re-run: the test fails as it should                                                 |
| Anonymous `POST /v1/submissions` returned 400, not 401 (found later by the customer-API route-table test, entry 0015) | Fastify validates `schema` before any wrapper runs, so validation happened before authorisation and revealed field names       | Validation moved inside `router`, after auth; a unit test asserts anonymous callers get identical 401s whatever they send |
| A webhook scope still accepted `text/plain`                                                                           | The default parser remained when only JSON was added                                                                           | `keepRawJsonBody` removes all parsers first; tested with four other content types                                         |
| A service's error mapping did not apply                                                                               | Fastify binds an error handler to a route when the route is created; setting a handler after routes exist does not affect them | `mapError` is a `createApp` option, set before any route                                                                  |

## Tests and mutation checks

16 unit tests: undeclared routes stop start-up (and HEAD twins are protected); the handler never runs without credentials, with bad ones, or when the auth backend fails; every 401 looks the same; 60 sockets cut at every point of a request never run the handler; validation leaks nothing to anonymous callers; strict validation without coercion or stripping and no value echo; one error shape for malformed JSON, wrong type, oversize, unknown path, thrown errors; safe headers and no client-chosen request id; logs contain no query, header, cookie or body; proxy parsing and spoofing; rate limiting and memory bound; bearer parsing; raw bodies byte for byte and single content type.

Weakenings, all caught: no fail-closed check; broken auth allows the request; no 401 on null; rate limit skipped; Ajv coerces; Ajv strips; client chooses request id; log includes the query; trust every proxy; errors echo the message; unbounded limiter; loose bearer pattern.

## How to verify

```
pnpm exec vitest run packages/web      # Tests 16 passed
```

## Known gaps and next steps

No CORS support (deliberately: the portal calls the API from its server). In-process rate limiting is not shared between instances; an edge limiter is needed in production.
