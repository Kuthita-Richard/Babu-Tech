# 0022: Office API verified, and the faults that testing found

- **Release:** v1.0.13
- **Area:** `services/office-api`, `services/customer-api`, `packages/access`, `db/main/migrations/0005_fleet_safety.sql`
- **Status:** verified by database tests against real PostgreSQL, including the real server processes. Not deployed; never run against a real Cloudflare Access application.

## Summary

The office API now has tests. They found nine faults, all fixed here.

## Why

Entry 0021 recorded the service as written but never run.

## What changed

| File                                             | What it is                                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `services/office-api/test/`                      | route, sign-in, origin, permission, scope, rental, fleet, deactivation, audit, failure and real-process tests |
| `db/main/migrations/0005_fleet_safety.sql`       | one plate per vehicle; one active rental per vehicle; only an available vehicle can be confirmed or started   |
| `services/office-api/src/app.ts`                 | line in every record check; scope before the list limit; record-level refusals audited; locked deactivation   |
| `services/office-api/src/config.ts`, `server.ts` | HTTPS signing keys in production; a second stop signal is ignored                                             |
| `services/customer-api/src/server.ts`            | a second stop signal is ignored                                                                               |
| `packages/access/src/index.ts`                   | policy queries run one at a time (pg 9 refuses side-by-side queries on one connection)                        |
| `package.json`                                   | Node floor raised to 22.24                                                                                    |

## How it works

The three fleet rules live in the database because requests race. The availability trigger takes a row lock on the vehicle, so a confirmation that arrives during a retirement waits and then sees the new status. Deactivation locks both staff rows in id order and requires the actor still to be active.

## Decisions and alternatives

- A car in maintenance or retired keeps its existing bookings, which staff can cancel. They cannot be confirmed or started. The owners have not confirmed this rule.
- The displayed plate keeps one space between groups; uniqueness ignores spaces and case.
- Migration 0005 will fail on a database that already holds duplicate plates or two active rentals for one car. Nothing is deployed, so no clean-up step was written.

## Research

- Node.js security releases: the December release for line 22 is 22.24.0. Line 22 is near end of life; plan the move to line 24: https://nodejs.org/en/about/previous-releases
- Next.js December security release (16.5.2), relevant to the web apps not yet built: Netlify and vendor advisories for the Next.js 16.5.2 release
- Kenya, Central Bank (Non-Deposit Taking Credit Providers) Regulations 2026 and their reported suspension by a parliamentary committee: https://bowmanslaw.com/insights/kenya-paused-rollout-of-the-non-deposit-taking-credit-provider-regulations-what-lenders-need-to-know-now/ . This needs a lawyer before lending features are relied on.
- `pnpm audit` at this release: no known vulnerabilities.

## Problems found and how they were solved

| Symptom                                         | Cause                                            | Fix                                  |
| ----------------------------------------------- | ------------------------------------------------ | ------------------------------------ |
| A role limited to the car-hire line saw nothing | record checks did not name the line              | pass `line: car_hire`                |
| Own rentals missing from the list               | branch filter ran after the 200-row limit        | filter in SQL first                  |
| A retired car could be confirmed and handed out | no rule on vehicle status                        | trigger                              |
| One car could be out with two people            | the period exclusion does not cover late returns | partial unique index                 |
| `KDA 123A` and `KDA123A` were two vehicles      | uniqueness on the exact text                     | unique index on the normalised plate |
| Two administrators could deactivate each other  | check and change were separate                   | one locked transaction               |
| Out-of-branch attempts left no trace            | only door-level refusals were audited            | record them                          |
| Production accepted signing keys over HTTP      | one rule for all environments                    | refuse in production                 |
| Two stop signals crashed both APIs              | pools closed twice                               | stop once                            |

Mistakes in this work: a new plate test sent 13 characters against a limit of 12 and failed every time, which inflated one round of weakening results. It hid that the vehicle row lock had no test. The input was fixed, a race test added and the rounds repeated.

## Tests and mutation checks

32 office API tests (30 application, 2 real process). Weakenings: 15 in the application, 5 in the migration, 1 in settings, 1 in shutdown. All were caught at the end; two application gaps and the row-lock gap were closed first.

## How to verify

```
pnpm check
pnpm test:db
```

## Known gaps and next steps

Signing-key rotation is not tested. Branch ids are free text, so a typing error creates a new branch. A confirmation is accepted for a period that has already passed. No role-assignment routes, maker-checker, office screens or ledger posting.
