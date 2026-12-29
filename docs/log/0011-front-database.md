# 0011: The Front database and the front package

- **Release:** v1.0.7
- **Area:** `db/front/migrations/0001_front.sql`, `packages/front`
- **Status:** verified (30 database tests; 20 weakenings, all caught)

## Summary

The database the public side may touch: customer accounts and sign-in, drafts and committed submissions, consent, raw payment callbacks, the customer's read-only view of Main, and temporary vehicle holds. It holds no staff data and has no path to Main; a committed submission is pulled by the importer.

## Why

Architecture: the public side must not be able to read or alter anything of the business. Even a fully compromised customer API should be able to do only what one signed-in customer could do.

## What changed

| File                          | What it is                                                                                                                        |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `0001_front.sql`              | Tables, functions, triggers, row-level security and grants                                                                        |
| `packages/front/src/index.ts` | `withAccount`, sign-in functions, submissions, holds, consent, callbacks, the worker's `pullCommitted`, `markImported`, `project` |

## How it works

- **Sign-in is a set of database functions.** `otp_issue` (cooldown 60 s, hourly cap 5, advisory lock per target), `sign_in` (checks the newest code, counts the attempt and keeps the count even on failure, single use, creates the account and session), `session_account` (idle and absolute expiry, locked accounts refused), `session_end`. The customer API role has **no table access** to `accounts`, `otp_codes` or `sessions`; it can only call these. `my_account` is a security-barrier view of the caller's own row.
- **Row-level security** keyed on `app.account_id`, set per transaction by `withAccount`. `app_account_id()` returns NULL for a missing or malformed setting, so every policy fails closed. The worker role has its own narrow policies (it sees only committed and imported submissions).
- **The submission state machine is a table** (`submission_transitions`) saying which role may make which move. A trigger enforces it, records each step in the append-only timeline through a function that refuses to run outside a trigger (`pg_trigger_depth() >= 1`), and, at commit, recomputes the SHA-256 of `payload_canonical`, checks it equals `payload_hash` and equals the draft, stamps `committed_at`, and locks the content.
- **Holds** use `EXCLUDE USING gist (vehicle_id WITH =, during WITH &&)`; `place_hold` clears expired holds first, refuses blocked periods, refuses a foreign account id and bounds the time to live.
- **Callbacks**: `payment_inbox` stores the exact text received, once per `(provider, external_id)`, never edited.
- **Portal view**: written only by the projector; an older `as_of` never overwrites a newer one.
- **Expiry** is `expire_stale(interval)`, a function, so the worker never reads anyone's draft.

## Decisions and alternatives

- **Functions for sign-in** rather than letting the API read the tables: a stolen API credential cannot dump accounts. Cost: more SQL.
- **State machine as data** rather than `IF` chains: the allowed moves can be read and reviewed as rows.
- **The database clock** for expiry rather than an application-supplied time, so a compromised caller cannot extend a session. Tests simulate time by editing rows as the owner.

## Research

None beyond PostgreSQL behaviour checked by running it.

## Problems found and how they were solved

| Symptom                                                   | Cause                                                                                                    | Fix                                                                                        |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Every submission insert failed with a foreign key error   | The "created" timeline event was written in a BEFORE INSERT trigger, before the row existed              | Separate AFTER INSERT trigger                                                              |
| Document insert failed `2201B invalid regular expression` | PostgreSQL regexes cap repetition counts at 255; the path check used `{1,300}`                           | Length checked separately, regex simplified                                                |
| Expiry function blocked as if called by a customer        | `pg_has_role()` returns true for every superuser, so the test owner looked like a customer               | `in_group()` checks real direct membership                                                 |
| Worker tests "passed" with zero rows affected             | A worker that cannot see a draft updates nothing and gets no error; the test treated no error as success | Tests assert the resulting state; added `expire_stale` so the worker needs no draft access |
| A customer could mark their own upload "clean"            | INSERT was granted on all columns of `documents`, including `scan_status`                                | Column-level INSERT grant excluding `scan_status`                                          |
| A customer's "set state to imported" appeared to succeed  | Setting a state to its current value is a no-op, and the test ran it after the import                    | Test reordered: the attempt is made before the import                                      |
| Scripted test edits missed after Prettier                 | Anchors matched pre-format text                                                                          | Edits made by line range                                                                   |

## Tests and mutation checks

30 database tests as real customer and worker logins: sign-in and code behaviour, privilege denials, per-customer isolation (including hostile `app.account_id` values), the life cycle and every illegal move, commit hashing, locking, the worker's view, timeline forgery attempts, expiry, documents, consent, callbacks, the portal view, and holds including two races (10 parallel sign-ins make one session; 20 customers on one slot give one winner).

20 weakenings, all caught, including: RLS opened to everyone; commit hash unchecked; committed text need not equal the draft; transition table ignored; committed rows unlocked; no exclusion constraint; failed attempts not counted; used codes accepted; customer may set scan status; direct call of the timeline function allowed; customer may run expiry; `place_hold` trusting any account; old update overwriting new; consent editable; callback editable; revoked sessions accepted; no cooldown; superuser-style role check; scan result not final; blocked periods ignored.

## How to verify

```
pnpm exec vitest run --config vitest.db.config.ts packages/front    # Tests 30 passed
```

## Known gaps and next steps

No retention or deletion schedule yet (data protection requirements). Documents are rows only: no storage, upload or scanner.
