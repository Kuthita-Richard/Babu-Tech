# 0021: The office API (written, compiles, NOT YET TESTED)

- **Release:** v1.0.12
- **Area:** `services/office-api`, `packages/sql/src/errors.ts`, `packages/policy/src/catalog.ts`
- **Status:** **superseded by entry 0022, which tests this service.** As written at v1.0.12: not verified. The code type-checks and the packages it depends on are tested (entries 0014, 0019, 0020). The service itself has **no tests, was never started, and was never exercised against a database.** Treat every behaviour below as intended, not proven.

## Summary

The back office's HTTP service, built on the safe web base: staff sign in through the gateway, see and move car-hire rentals, manage the fleet, and deactivate staff, with every route declaring a policy action and every change audited.

## Why

Staff must be able to act on what the importer brought in (confirm, reject, cancel, start, return a rental) without the public side being able to do any of it, and every action must be attributable and permission-checked.

## What changed

| File                                                  | What it is                                                                                                                                                     |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app.ts`                                          | `buildOfficeApi`: all routes                                                                                                                                   |
| `src/audit.ts`                                        | `AuditSink`, `databaseAudit`, `AuditUnavailable`                                                                                                               |
| `src/config.ts`, `scripts/gen-env.ts`, `.env.example` | Settings as one description                                                                                                                                    |
| `src/server.ts`                                       | Process entry: pools, gateway keys fetched from the issuer, listen, SIGTERM                                                                                    |
| `packages/sql/src/errors.ts`                          | `meaningOfDbError`: the one table turning database refusals into safe client errors (customer API now uses it too; its 30 database tests were re-run and pass) |
| `packages/policy/src/catalog.ts`                      | `car_hire.manage_fleet` is a manager-level action (capability `approve`), not a clerk's                                                                        |

## How it works

Everything in this section is the design as written in the code. None of it has been run yet.

- **Sign-in.** `POST /v1/session` needs only a valid gateway token; it opens a session and sets the `__Host-staff` cookie (204). Every other route needs the cookie **and** the gateway token for the same person. A stolen cookie used with another person's gateway login ends the session and is audited. `POST /v1/session/reauth` moves the proof-of-identity time forward; `DELETE /v1/session` signs out.
- **Permissions.** Each route names a catalog action. `permits()` runs at the door (inside the wrapper, after authentication, before validation); `decide()` with the branch runs in the handler once the record is known. A record outside the person's scope is reported as not found. Actions flagged `reauth` also require a recent gateway sign-in (403 with `x-reauth-required`).
- **Routes.** `GET /v1/me` (identity and the actions the person may take, for a screen to show only what applies); vehicles (list, create, change status or rate); rentals (list with optional status, one, and five moves from a table: confirm with optional deposit, reject, cancel, start, return); `POST /v1/staff/:id/deactivate` (cannot be applied to oneself; ends every open session of the person).
- **Audit.** For a change, the intention (`*.attempted`) is recorded **before** the change; if that cannot be recorded, nothing happens (503). The outcome (`*.done` or `*.failed`) is recorded after, best effort and logged on failure. Refusals (`permission.denied`) and session events are recorded best effort. Audit and Main are separate databases, so the pair is not atomic: the intention-first order is what keeps the trail honest.
- **Data-driven.** The five rental moves are one table (`MOVES`); routes, audit names and deposit handling all come from it.

## Decisions and alternatives

- **Intention first, outcome after** rather than one audit write after the change (which could be lost while the change stands) or an atomic cross-database write (not possible).
- **Roles and branch scopes from the database** through the existing `PolicyDirectory`: role definitions are cached 30 seconds, a person's assignments are read on every request.
- **No Front access.** The office API cannot see the customer side; stuck imports need a different route (a worker report) later.

## Research

Same sources as entry 0019 (Cloudflare Access token validation).

## Problems found and how they were solved

| Symptom                                                                   | Cause                                                                 | Fix                                              |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------ |
| Type error: no module `fastify` in the service                            | Imported a type from `fastify`, which only the web package depends on | Import it from `@co/web`, which re-exports it    |
| A "deposit of zero" workaround in the first draft (parsing `0` as `0.01`) | Amount parser rejected zero                                           | A clean `parseAmount(text, currency, allowZero)` |

## Tests and mutation checks

**None yet.** Planned, in this order (each must try to break the behaviour, then each safeguard gets a deliberate-weakening pass):

1. Route inventory: every route either names a catalog action or is in an explicit allow-list (session routes and `/v1/me`); every named action exists.
2. Sign-in: valid token opens a session with the right cookie attributes; no token, no cookie, expired, wrong audience, unknown staff, deactivated staff, machine token: all the same 401. Stolen cookie ends the session.
3. Origin rule: state-changing requests without a good `Origin` are refused.
4. Permissions: clerk versus fleet manager versus access administrator versus auditor on each route; denials are audited.
5. Branch scope: out-of-scope rentals and vehicles are invisible in lists and 404 individually.
6. Rental flow with real imports: confirm with deposit, overlap gives 409 with no database wording, illegal moves give 409, reject and cancel; the history shows the staff id and the outbox row exists.
7. Validation only after authentication; amounts parsed exactly.
8. Re-authentication: deactivation needs a recent gateway login; after `reauth` it works; the target's sessions end; self-deactivation refused.
9. Audit: intention before change; if the audit database is down the change does not happen; the log verifies afterwards.
10. Logs contain no tokens, cookies or emails; a dead database gives 503.
11. A real server process started against a small local server that publishes signing keys, including key rotation.

## How to verify

```
pnpm typecheck        # this much is verified
```

## Known gaps and next steps

All of the tests above. No role-assignment routes and no maker-checker approval for access changes (requirements AC-08). No office UI. No ledger posting on confirmation.
