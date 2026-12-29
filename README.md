# Company platform (new codebase)

One platform for a company with three businesses (loans, car hire, software services): public site, customer portal,
back office, and one ledger. Planning documents are in `docs/planning` (Word and PDF) and `docs/planning-md`.

This codebase was written from scratch from those documents. It shares nothing with the earlier starter.

## What exists (verified)

| Package       | What it is                                                                                                                                                                                                                                 | Checks                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `@co/kernel`  | Money (bigint, exact allocation, rounding rules), config described once as data (reads, documents, reports all problems, never echoes secrets), clock, ordered ids                                                                         | 31 unit tests                                                          |
| `@co/chain`   | Canonical form, hash chain, Merkle proofs, signed checkpoints, keyed hashes                                                                                                                                                                | 59 unit tests, 6 mutations                                             |
| `@co/policy`  | Permission engine as data: modules, levels, 9 layers, record rules, limits, masking, separation of duties                                                                                                                                  | 35 unit tests (incl. randomised invariants); 12 weakenings, all caught |
| `@co/sql`     | Migration runner (checksums, locking, rollback), pool and transaction helpers, test harness                                                                                                                                                | 13 database tests                                                      |
| `@co/audit`   | Append-only audit log writer, verifier, signed checkpoints                                                                                                                                                                                 | 17 database tests                                                      |
| `@co/access`  | Maps the Main database's roles and assignments to the policy engine                                                                                                                                                                        | 15 database tests                                                      |
| `@co/front`   | Front database access: sign-in as database functions, row-level security per customer, submission state machine (as a table), commit hashing, holds with an exclusion constraint, the worker's pull and project calls                      | 30 database tests; 20 weakenings, all caught                           |
| `@co/forms`   | Forms as data: one description validates on the server and can draw the form on screen; refuses unknown fields and `__proto__`, never echoes values                                                                                        | 14 unit tests                                                          |
| `@co/web`     | Safe base for both APIs: every route must declare its access or the server will not start; authorisation, then validation, inside one wrapper (nothing a disconnecting client can skip); one error shape; rate limiter; strict proxy trust | 16 unit tests; 12 weakenings, all caught                               |
| `@co/rentals` | Car-hire side of Main: customers, vehicles, rentals as a state machine, double-booking prevention, history, outbox, and the idempotent import of a committed request                                                                       | 23 database tests; about 19 weakenings, all caught                     |
| `@co/ledger`  | Double-entry ledger: one posting function, idempotent, mirror reversals, verification                                                                                                                                                      | 17 database tests                                                      |

Databases (`db/`): **audit** (append-only, hash chain recomputed by the database), **main** (staff and access; the ledger),
**front** (customer sign-in, submissions, holds, the customer's view). The Main database does not yet have customers, loans, car hire or services tables.

Documentation: `docs/log/` records every change with its reasons, problems and tests (start at `docs/log/README.md`).

Also tested: `services/office-api` (32 database tests).

Not built yet: the web apps (portal, office, marketing), real SMS and email, M-Pesa, documents upload and scanning, Docker, CI and deployment.

Services (`services/`):

| Service        | What it is                                                                                                                             | Checks                                                                                                                                                                    |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `customer-api` | Sign-in with one-time codes, sessions, forms, drafts, submit and commit, holds, consent, the customer's portal view, payment callbacks | 5 unit tests, 30 database tests (real HTTP, early-disconnect attacks, races, secrets in logs, a real server process); about 15 weakenings, all caught or shown equivalent |
| `worker`       | Importer (Front to Main, idempotent, with retry backoff) and projector (Main outbox to the customer's view and availability blocks)    | 16 database tests across two real databases, including a real process; 13 weakenings, all caught                                                                          |

Totals: 165 unit tests and 207 database tests.

## Run it

Needs Node 22.22 or later (it runs TypeScript directly) and PostgreSQL 16.

```
pnpm install
pnpm check          # format, typecheck, unit tests, boundaries
pnpm test:db        # needs TEST_ADMIN_URL (a superuser connection); see .env.example
```

`TEST_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres` in `.env` for local tests. Every database test makes and
drops its own throwaway database.

## Rules the code follows

- Money is a bigint count of the smallest unit. Never a float.
- The ledger is append-only. Mistakes are fixed with an exact mirror journal, never an edit.
- Anything security-relevant is enforced in the database as well as in code, and each guard has a test that tries to defeat it.
- `boundaries.json` states which package may import which. `pnpm boundaries` enforces it.
