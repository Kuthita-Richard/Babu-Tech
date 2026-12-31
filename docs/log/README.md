# Build log

Each entry is one meaningful change, written like a commit message that explains everything: why, what, how it works, what was tried and rejected, what was researched, what broke and how it was found, how it was tested, and what is still missing. Rules for writing entries are in `../README.md`.

Create the next entry with `pnpm log "short name"`; `pnpm check` verifies numbering, required sections and this index.

| #    | Entry                                                                                    | Release | What it covers                                                                        |
| ---- | ---------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------- |
| 0001 | [Planning documents corrected to version 0.4](0001-planning-documents-v0-4.md)           | v1.0.6  | Ten documents read in full; ten problems fixed; Kenya lending and tax-invoicing gates |
| 0002 | [Workspace and tooling](0002-workspace-and-tooling.md)                                   | v1.0.6  | pnpm workspace, Node runs TypeScript directly, test configurations                    |
| 0003 | [kernel](0003-kernel.md)                                                                 | v1.0.6  | Exact money, configuration as data, clock, ids                                        |
| 0004 | [chain](0004-chain.md)                                                                   | v1.0.6  | Canonical form, hash chain, Merkle proofs, signed checkpoints                         |
| 0005 | [policy](0005-policy.md)                                                                 | v1.0.6  | The permission engine                                                                 |
| 0006 | [sql package](0006-sql-package.md)                                                       | v1.0.6  | Migration runner, pools, transactions, test harness                                   |
| 0007 | [Audit database](0007-audit-database.md)                                                 | v1.0.6  | Append-only hash-chained audit log                                                    |
| 0008 | [Access tables in Main](0008-access-main-database.md)                                    | v1.0.6  | Roles, staff, separation of duties                                                    |
| 0009 | [The ledger](0009-ledger.md)                                                             | v1.0.6  | Double-entry, hash-chained, idempotent                                                |
| 0010 | [Boundary checker and first release](0010-boundaries-and-first-release.md)               | v1.0.6  | Architecture rules as data; a documentation error corrected                           |
| 0011 | [The Front database](0011-front-database.md)                                             | v1.0.7  | Sign-in functions, row-level security, state machine, holds                           |
| 0012 | [forms](0012-forms.md)                                                                   | v1.0.8  | Forms as data                                                                         |
| 0013 | [Delivering the zips](0013-delivering-files.md)                                          | v1.0.8  | A process failure and its fix                                                         |
| 0014 | [web](0014-web-base.md)                                                                  | v1.0.9  | The safe HTTP base                                                                    |
| 0015 | [The customer API](0015-customer-api.md)                                                 | v1.0.9  | The first runnable service                                                            |
| 0016 | [The build log itself](0016-build-log.md)                                                | v1.0.10 | This log, its template and its checker                                                |
| 0017 | [Operations tables and the import function](0017-operations-tables-and-import.md)        | v1.0.10 | Parties, vehicles, rentals, double-booking prevention, idempotent import              |
| 0018 | [The worker](0018-worker.md)                                                             | v1.0.10 | Importer, projector, retry backoff                                                    |
| 0019 | [Gateway token verification and staff sessions](0019-gateway-and-staff-sessions.md)      | v1.0.11 | How staff sign in: gateway token plus server-side session                             |
| 0020 | [Route permissions and the same-origin rule](0020-route-permissions-and-origin-check.md) | v1.0.11 | Authorisation inside the route wrapper; origin check                                  |
| 0021 | [The office API (untested)](0021-office-api.md)                                          | v1.0.12 | Staff routes for car hire; written and compiling, tests still to do                   |
| 0022 | [Office API verified](0022-office-api-verified.md)                                       | v1.0.13 | Tests for the office API, fleet rules in the database, nine faults fixed              |
| 0023 | [Office web app, first screen](0023-office-web-first-screen.md)                          | v1.0.14 | Sign-in and rentals                                                                   |
| 0024 | [Office screens](0024-office-screens.md)                                                 | v1.0.15 | Bookings, cars, demo                                                                  |
| 0025 | [Customer portal](0025-customer-portal.md)                                               | v1.0.16 | Sign-in, requests, car list                                                           |
| 0026 | [Booked cars and form errors](0026-booked-cars-and-form-errors.md)                       | v1.0.17 | Holds, kept answers, manifest                                                         |
| 0027 | [First run on Windows](0027-first-run-on-windows.md)                                     | v1.0.18 | Demo note, scrollbar                                                                  |
| 0028 | [Public site and portal redesign](0028-public-site-and-portal-redesign.md)               | v1.0.19 | Home page, portal design                                                              |
