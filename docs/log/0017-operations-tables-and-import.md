# 0017: Operations tables in Main, the import function, and the rentals package

- **Release:** v1.0.10
- **Area:** `db/main/migrations/0003_operations.sql`, `db/front/migrations/0002_worker_contact.sql`, `packages/rentals`
- **Status:** verified (23 database tests; about 19 deliberate weakenings, all genuine ones caught)

## Summary

The back office's side of car hire: customers (parties), vehicles, rentals with a state machine and double-booking prevention, an append-only history, an outbox that drives the customer's view, and an idempotent function that takes one committed rental request from the Front database into Main.

## Why

The platform's first vertical slice is car hire (decision D-03, provisional). A request a customer committed on the public side must become a rental the staff can confirm, without the public side being able to reach Main and without ever double-booking a car.

## What changed

| File                              | What it is                                                                                                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0003_operations.sql` (Main)      | `parties`, `customer_links`, `vehicles`, `rental_transitions`, `rentals`, `rental_events`, `outbox`, `import_records`; functions `import_rental`, `rental_write_side_effects`; triggers; grants; `btree_gist` |
| `0002_worker_contact.sql` (Front) | `account_contact(account)`: the importer's only way to learn a customer's verified email or phone                                                                                                             |
| `packages/rentals/src/index.ts`   | `importRental`, `importOutcome`, `addVehicle`, `listVehicles`, `getRental`, `listRentals`, `moveRental`, `history`, `pendingOutbox`, `markProcessed`                                                          |

## How it works

- **`import_rental(submission, account, hash, canonical, email, phone)`** (SECURITY DEFINER, worker only). Takes an advisory lock per submission; if an import record exists, returns its result (idempotent). Recomputes the SHA-256 of the canonical text and refuses a mismatch outright (raises; no record is written, so a tampered submission is never "processed"). Reads the request, then either creates a rental or **records a rejection with a reason** (unknown vehicle, retired vehicle, unreadable request, invalid period, missing driver, or a contact that already belongs to another account): a submission is never silently dropped.
- **Strict reading of the request.** Times must match an ISO pattern and the vehicle id must be a uuid before any cast, because PostgreSQL's `timestamptz` parser accepts words like `tomorrow`, `now`, `epoch` and `infinity`. A backwards or empty period gets its own reason.
- **Customers.** The Front account links to a party. If the verified contact matches an existing party (for example one created at the counter) the link method is `matched_verified_contact`; if that party already has another account the import is recorded as rejected, because merging two accounts is a staff decision.
- **Rentals.** Start as `requested`, with the vehicle's daily rate **copied at import** (a later rate change never alters an existing rental). `rental_transitions` is a table of legal moves with the policy action each needs; a trigger enforces the table and keeps who, which vehicle, rate and source immutable; the period can change only while a request. An exclusion constraint forbids two `confirmed` or `active` rentals of one vehicle overlapping, so an import never fails on a clash: staff decide, and confirming a clashing request is refused.
- **History and outbox.** An AFTER trigger calls a SECURITY DEFINER function (callable only from a trigger, `pg_trigger_depth() >= 1`) that appends to `rental_events` (actor from `app.actor`, default `system`) and to `outbox` (status, vehicle, account, period, time). Outbox rows can be marked processed once and never edited or deleted.
- **Privileges.** Nobody can insert into `rentals` or `import_records` directly. The office updates status, period, deposit and notes only; the worker may call `import_rental` and mark outbox rows processed; the reporter reads.

## Decisions and alternatives

- **The import is one SQL function** so the check, the customer linking, the rental and the record are one transaction; the alternative (application code issuing several statements) leaves windows for half-imports.
- **The exclusion constraint applies only to confirmed and active rentals.** Making it apply to requests would make imports fail on legitimate overlapping requests and lose them.
- **No deposit rule is invented.** `deposit_minor` is empty until staff set it at confirmation; the company's rule is `[CONFIRM]`.

## Research

PostgreSQL behaviour checked by running it: exclusion constraints need `btree_gist` for a uuid plus range; the timestamp parser's special words; how a BEFORE DELETE trigger that returns NEW behaves.

## Problems found and how they were solved

| Symptom                                                                                   | Cause                                                                                                                             | Fix                                                                                                                                  |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Migration failed: `data type uuid has no default operator class for access method "gist"` | Missing extension in the Main database                                                                                            | `CREATE EXTENSION IF NOT EXISTS btree_gist` in the migration                                                                         |
| A request with `from: "tomorrow"` was imported as a rental                                | PostgreSQL accepts date words when casting text to `timestamptz`                                                                  | ISO regex and uuid regex checked before any cast; tests for `tomorrow`, `now`, `infinity`, a date without time, and a non-text value |
| A backwards period was reported as "could not be read"                                    | `tstzrange(a, b)` raises when `b < a`, and the blanket handler caught it                                                          | Compare the two times first and give "the period is not valid"                                                                       |
| Design hole found while planning tests                                                    | A person with one account by email and another by phone would collide on the one-account-per-party link forever                   | Recorded as a rejection with a reason for staff                                                                                      |
| Test expected `requested -> requested` to be refused                                      | It is a no-op, not a move                                                                                                         | Test corrected                                                                                                                       |
| A test failed building its own failure message                                            | `JSON.stringify` cannot serialise a bigint                                                                                        | Message built from a string field                                                                                                    |
| Weakening "no per-submission lock" survived                                               | Ten parallel imports rarely overlapped enough to collide                                                                          | Test now runs 12 submissions with 12 simultaneous callers each; the weakened code fails it                                           |
| Weakening "rentals can be deleted" survived                                               | Deleting every rental was also stopped by the rule against changing the period of a non-requested rental, masking the delete rule | Test deletes one rental still at "requested", where only the delete rule applies                                                     |

## Tests and mutation checks

23 database tests with real office, worker and reporter logins: a full import (party, link, rental at the vehicle's rate, record, history, outbox); idempotency including heavy concurrency; tampered payloads refused with nothing created; nine kinds of unusable request recorded with reasons; hostile text stored as data; party reuse and matching; rate snapshot; double booking (overlap refused, adjacent allowed, a cancellation frees the slot, ten simultaneous confirmations give one winner, the exclusion constraint holds even with triggers off); the state machine; immutability; history and outbox cannot be forged; vehicles; privileges.

Weakenings, all caught after the two test fixes above: hash unchecked; not idempotent; no lock; time words accepted; retired vehicles accepted; second account guessed; no exclusion; transition table ignored; immutable fields; period editable; rentals start confirmed; rentals deletable; history, import records and outbox editable; side-effect function callable directly; worker may update rentals; office may call import; office may change a rental's vehicle.

## How to verify

```
pnpm exec vitest run --config vitest.db.config.ts packages/rentals     # Tests 23 passed
```

## Known gaps and next steps

No payment or deposit handling, no ledger posting on confirmation (blocked on posting templates, `[CONFIRM]`), no loan or service import yet, and no office API to confirm rentals (not built). A rejected import creates no customer-visible record; the customer is not told.
