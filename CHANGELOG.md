# Changelog

## v1.0.19

- Public home page and redesigned portal (log entry 0028).

## v1.0.18

- The demo says where the sign-in code is; no needless scrollbar (log entry 0027).

## v1.0.17

- Portal refuses booked cars, keeps typed answers, names the field at fault; app manifest (log entry 0026).

## v1.0.16

- Customer portal, public car catalogue (front migration 0004), and a portal demo (log entry 0025).

## v1.0.15

- Office screens for bookings and cars, and a local demo (log entry 0024).

## v1.0.14

- Office web app: sign-in and rentals (`apps/office`, log entry 0023).

## v1.0.13

- **Office API tested** (32 database tests) and nine faults fixed: see `docs/log/0022`.
- Main migration `0005_fleet_safety.sql`: one plate per vehicle, one active rental per car, no confirming or starting an unavailable car.
- Node floor 22.24. `.gitattributes` keeps line endings the same on Windows.
- Measured at this release: **165 unit tests, 207 database tests.**

## v1.0.12 (handover release)

- **Office API written** (`services/office-api`): staff sessions, vehicles, rentals and their five moves, staff deactivation, audit-before-change.
  It type-checks. **It has no tests and has never been run**: see `docs/log/0021-office-api.md` for the test plan.
- Shared database-error table moved to `@co/sql` (customer API re-tested: 30 database tests pass); `car_hire.manage_fleet` is manager-level.
- `docs/handover/`: the state of the project, the owner's standing rules, the working method, lessons, how to rebuild the sandbox and what to do
  next, plus a prompt for starting a new session. `scripts/sandbox/`: the database starter, the weakening runner and the clean-unzip verifier.
- Measured at this release: **165 unit tests, 175 database tests**, boundaries and log checks clean.

## v1.0.11 (snapshot, office API not yet built)

A safety snapshot of work in progress. Everything below has tests and passed `pnpm check`; the office API that uses it does not exist yet.

- `@co/gateway`: verifies the gateway's signed identity token (Cloudflare Access style: RS256/ES256 pinned, issuer, audience, expiry,
  email required, key-lookup failure means "not signed in"). 23 unit tests, 7 weakenings (3 equivalent, the rest caught).
- Main migration `0004_staff_sessions.sql` and `@co/staff`: server-side staff sessions as database functions on the database clock
  (idle and absolute limits, revocation, "proved identity recently" time, a stolen cookie used with another person's gateway login ends
  the session). 14 database tests, 3 cookie tests; 13 weakenings (2 equivalent, the rest caught).
- `@co/policy`: `permits()` (the coarse "could they ever do this" question), a `reauth` flag on catalog actions, `car_hire.manage_fleet`.
- `@co/web`: `authorize` runs inside the route wrapper after authentication and before validation (403, or 403 plus
  `x-reauth-required`; a broken check is 503); `allowedOrigins` refuses state-changing requests not from our own pages.
- **Log entries for these are still to be written** (next: 0019 onward). The log checker does not require one per package.

## v1.0.10

- **Build log:** `docs/log/` (18 entries covering everything so far), `pnpm log "name"` to add one, and a checker in `pnpm check`.
- **Main operations:** parties, vehicles, rentals with a state machine and an exclusion constraint against double booking, history, outbox,
  and `import_rental`, an idempotent function that re-verifies the payload hash. `@co/rentals`.
- **Worker:** importer and projector; Front gained retry backoff so stuck items cannot starve the queue. Full journey tested across
  two real databases: customer commits, importer, staff confirm, customer sees "Confirmed", availability blocks update.
- Found by testing: PostgreSQL's timestamp parser accepts words such as `tomorrow` (import now requires strict ISO); stuck and
  unhandled items occupied the head of the queue (backoff, and the importer pulls only lines it handles); a test of "never deleted"
  was masked by a different rule.
- **Not done:** the office API, ledger posting on confirmation, loan and service import, the web apps.

## v1.0.9

- **`@co/web` and `services/customer-api`.** The first runnable service: `node services/customer-api/src/server.ts` (see its generated `.env.example`).
- **Safe by construction:** routes must declare their access or the server refuses to start; authorisation, then validation, then the handler,
  all inside one function. Found by a test that walks the route table: validation used to run before authorisation, so an anonymous caller
  could learn a route's field names. Fixed.
- Found by testing: `ON CONFLICT` needs read access the customer role deliberately lacks (callbacks now use a plain insert and treat a
  duplicate key as "already stored"); Fastify binds an error handler to a route when it is created (the mapping now lives in `createApp`);
  a callback endpoint kept a default `text/plain` parser (now JSON only).
- Settings are one description that reads, validates, documents and generates `.env.example`; a test fails if the file drifts.
- Real-process tests: starts and serves, refuses to start without a provider, with dev settings in production, with a bad setting (naming it,
  never printing a secret), or with a blanket proxy trust.
- **Not done:** M-Pesa adapter (needs the provider's current callback format; no provider is registered, so every callback gets the same 404),
  SMS and email providers, the office API and worker.

## v1.0.8

- `@co/forms`: forms described as data (example forms for rental, loan and service; real fields are [CONFIRM]). Pure package.
- Zips are now attached to the reply; earlier replies only named them.

## v1.0.7

- **Front database** and `@co/front`. Sign-in (codes, sessions) runs as database functions, so the customer API role cannot read accounts,
  codes or sessions directly. Row-level security keeps each customer to their own rows, failing closed with no identity. The submission
  state machine is a table; committing freezes the payload and the database recomputes its hash. Holds use an exclusion constraint.
- Found by testing: the "created" timeline event was written before its row existed; PostgreSQL regex repetition is capped at 255;
  `pg_has_role` is true for any superuser (now direct membership); worker tests that "passed" with zero rows affected were tightened.
- Research notes that shape the next step: Fastify before 5.12.9 skipped a rejecting hook when a client disconnected early, so the APIs
  will authorize inside the single function that calls each handler. The Next.js 16.5.x security patch is due 15 December; the portal
  will avoid `use cache`, `unstable_cache`, Edge routes and image optimization, which most recent advisories concerned.

## v1.0.6

A new codebase, written from scratch from the planning documents (version 0.4). Nothing is carried over from the earlier starter.

- **Foundations:** workspace, strict TypeScript run directly by Node (no build step), data-driven boundary rules.
- **kernel, chain, policy:** pure packages (enforced). See README for counts.
- **sql, audit, access, ledger:** PostgreSQL 16, three of the planned three databases partly built (audit and main).
- Found and fixed by testing: a type-cast bug in id generation; the audit guard failing for the real writer role;
  concurrent audit and ledger writers colliding (now serialised by a shared lock).
- **Not built yet:** the front database, the customer and office APIs, the worker and importer, the portal, office UI and
  marketing site, payments, documents and notifications. No Docker, CI or deployment files yet.
