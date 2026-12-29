# 0018: The worker (importer and projector)

- **Release:** v1.0.10
- **Area:** `services/worker`, `db/front/migrations/0003_import_backoff.sql`, additions to `packages/front`
- **Status:** verified (16 database tests including a real worker process; 13 deliberate weakenings, all caught after one test was added)

## Summary

The service that moves work between the two databases. The importer pulls committed requests from Front, re-verifies their hash, and takes them into Main. The projector reads Main's outbox and updates the customer's view and the vehicle availability blocks in Front. Both are safe to run twice and from several instances at once.

## Why

The architecture says the public side never reaches Main: the back office side pulls. Something has to do the pulling, and what customers see afterwards has to be derived from Main without letting Front write to it.

## What changed

| File                                                  | What it is                                                                                                                                   |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/importer.ts`                                     | `runImporter`, `HANDLED_LINES`                                                                                                               |
| `src/projector.ts`                                    | `runProjector`, `STATUS_LABEL`                                                                                                               |
| `src/config.ts`, `scripts/gen-env.ts`, `.env.example` | Settings as one description                                                                                                                  |
| `src/server.ts`                                       | The loop, polling every `POLL_SECONDS`, clean stop on SIGTERM                                                                                |
| `0003_import_backoff.sql` (Front)                     | `import_attempts`, `retry_after`, `defer_import()`                                                                                           |
| `packages/front/src/index.ts`                         | `pullCommitted` (now by line and skipping delayed items), `countCommittedOutside`, `deferImport`, `setBlock`, `clearBlock`, `accountContact` |

## How it works

- **Importer pass.** For each committed submission of a handled line (currently `rental`): check the SHA-256 again (a mismatch is never sent to Main and never marked, so it stays visible); fetch the account's verified contact; call `import_rental`; **only then** mark the submission imported. A crash between the last two steps repeats the import (a no-op) and marks it next time. One failing item never blocks the ones behind it, and the failure reason is the error's code or kind, never its text.
- **Backoff.** A failed item is deferred with a growing delay (30 seconds doubling, up to an hour) through `defer_import`. Without it, stuck items are retried on every pass and, because the oldest are pulled first, enough of them would starve everything behind. Fixing the cause (reactivating an account) lets them through at the next attempt.
- **Only handled lines are pulled.** Items of lines with no handler yet (loans, services) are left untouched and merely counted (`skipped`), so they cannot occupy batch slots.
- **Projector pass.** For each outbox item in order: write the customer's view (plain-words status from a table, vehicle name, period) and publish or clear the availability block (only `confirmed` and `active` block; one row per rental), then mark the item processed. A failure stops the pass so order is kept; the item is retried next time. Repeating is harmless: the view keeps the newest time, a block is one row per rental, clearing a missing block does nothing.
- **Privilege.** The worker's Front login cannot read drafts, accounts or sessions; its Main login cannot write rentals or vehicles. It can call `import_rental` and mark outbox rows.

## Decisions and alternatives

- **Pull, poll, idempotent steps** rather than a queue broker: no new infrastructure, correctness from idempotency rather than delivery guarantees. Cost: a few seconds of latency (configurable).
- **At-least-once with idempotency** rather than attempting a transaction across two databases, which cannot exist.
- **Status wording as a table** so what customers read is reviewed in one place.

## Research

None needed.

## Problems found and how they were solved

| Symptom                                                                             | Cause                                                                                                 | Fix                                                                                                                                                        |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tests that expected no failures saw stale failures from earlier tests on every pass | A stuck item (tampered, locked account) was retried on every pass                                     | `retry_after` backoff and `defer_import`; the starvation test (5 stuck items, batch of 3, one healthy item behind them) proves the healthy one is imported |
| Same symptom persisted for the loan item                                            | Items with no handler were still pulled every pass and used batch slots                               | `pullCommitted(db, limit, lines)` and `countCommittedOutside`; the importer pulls only handled lines                                                       |
| Weakening "mark imported before Main has it" survived                               | The tamper test is caught by the worker's own earlier hash check, so the ordering was never exercised | Added a test where Main is unreachable: nothing may be marked imported, and once Main returns the request goes through                                     |

## Tests and mutation checks

16 database tests across two real databases: the full journey (customer commits, importer, office confirms, projector, customer sees "Confirmed", another customer cannot hold overlapping dates, cancelling frees them); a second run does nothing; rejected requests are recorded and marked handled; unsupported lines untouched; a tampered submission is refused, stays committed, and does not block the next one; inactive accounts; stuck items back off; crash between the two steps; Main unreachable; three importers at once take thirty requests exactly once; a projector that cannot reach Front leaves the work waiting in order; a late old update never overwrites a newer status; customers see only their own; the worker's privileges; the real process (starts, imports and projects on its own, logs without customer details, stops with exit 0 on SIGTERM, refuses to start with bad settings naming them).

Weakenings, all caught: importer skips its hash check; no backoff; takes every line; marks imported before Main has it (after the Main-unreachable test); outbox marked processed before projecting; continues after a failure; a request alone blocks the vehicle; blocks never cleared; customer view not projected.

## How to verify

```
pnpm exec vitest run --config vitest.db.config.ts services/worker     # Tests 16 passed
```

## Known gaps and next steps

- No visibility for staff of stuck items yet (needs the office API); `import_attempts` and `retry_after` record them.
- A request rejected at import is marked handled but the customer is not told.
- Only the `rental` line has an importer.
- No metrics or health endpoint for the worker.
