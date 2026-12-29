# 0007: Audit database and the audit package

- **Release:** v1.0.6
- **Area:** `db/audit`, `db/roles.sql`, `packages/audit`
- **Status:** verified (17 database tests; 6 weakenings, all caught)

## Summary

A separate PostgreSQL database holding an append-only, hash-chained record of who did what. The application computes each entry's canonical text and hash; the database recomputes the hash itself, refuses anything that is not exactly the next link, refuses every later change (even by the owner), and derives its searchable columns from the exact text that was hashed.

## Why

Security plan section 7: an audit trail that an administrator, or an attacker who reaches the database, cannot quietly rewrite. A table that merely forbids UPDATE is not enough, so tampering must be detectable and a head must be anchored somewhere the database owner cannot edit.

## What changed

| File                                     | What it is                                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `db/roles.sql`                           | Idempotent creation of the cluster's group roles (`co_audit_writer`, `co_audit_reader`, `co_audit_verifier`, plus the Main and Front roles) |
| `db/audit/migrations/0001_audit_log.sql` | `audit_log`, `audit_checkpoints`, `chain_hash()`, guard and freeze triggers, `audit_head()`                                                 |
| `packages/audit/src/index.ts`            | `appendAudit`, `verifyAuditLog`, `writeCheckpoint`, `AuditEvent`                                                                            |

## How it works

- `audit_log` stores `seq`, `prev_hash`, `hash` and `payload_canonical` (the exact text hashed). `actor`, `action`, `subject_type`, `subject_id` and `request_id` are **generated columns** computed from that text, so they cannot disagree with it. A CHECK requires the payload to be a JSON object with `actor`, `action`, `subject`, `requestId` and `at`.
- `chain_hash(prev, seq, canonical)` in SQL builds the same bytes as the TypeScript `hashCanonical` (separators are `bytea` zero bytes) and a BEFORE INSERT guard refuses a row whose hash does not match its content, whose `seq` is not last+1, or whose `prev_hash` is not the last hash.
- Update, delete and truncate are refused by triggers, even for a superuser. The writer role can INSERT and can learn only the current head via `audit_head()`; it cannot read history.
- `appendAudit` runs `pg_advisory_xact_lock`, reads the head, inserts the next link, all in one transaction, so any number of writers queue instead of colliding.
- `audit_checkpoints` holds a signed Merkle root over a range; a trigger refuses a checkpoint whose head hash is not the real entry at that position. The signature key lives outside the database.
- `verifyAuditLog` reads in pages, checks every link from the stored text, and checks an externally supplied anchor.

## Decisions and alternatives

- **The application hashes, the database re-checks.** Moving hashing into SQL alone would tie the format to PostgreSQL; checking in both means neither side can silently drift.
- **Generated columns instead of separate columns.** Separate columns could be written inconsistently with the hashed text.
- **Serialise appends with an advisory lock** rather than optimistic retry; see problems.

## Research

PostgreSQL behaviour confirmed by running it: SECURITY DEFINER with a pinned `search_path`; `sha256()` is core since version 11; text cannot contain a NUL byte.

## Problems found and how they were solved

| Symptom                                                                        | Cause                                                                                        | Fix                                                                                                                                                        |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The real writer role could not INSERT: `permission denied for table audit_log` | The guard trigger reads the log as the caller, and the writer deliberately cannot read it    | Guard functions are `SECURITY DEFINER` with `SET search_path = pg_catalog, public`. Found only because tests ran as the real writer login, not a superuser |
| 10 concurrent writers: duplicate-key failures after 6 retries                  | Optimistic "read head, insert, retry on conflict" does not scale with writers                | Advisory lock around read-head-and-insert; retries kept only for serialization errors                                                                      |
| Migration failed: `invalid byte sequence for encoding "UTF8": 0x00`            | Used `E'\x00'` text separators in SQL; PostgreSQL text cannot hold NUL                       | Built the hash input as `bytea` concatenation                                                                                                              |
| Tests expected `23505` for a repeated number                                   | The chain guard fires before the primary key, so it is reported as a guard refusal (`23000`) | Expectations updated; both refuse                                                                                                                          |
| A test helper failed outside a transaction                                     | `attempt` uses a savepoint                                                                   | Added `tryStatement`, which opens its own transaction                                                                                                      |

## Tests and mutation checks

17 database tests as real writer, reader and verifier logins: 30 sequential events verify across several pages; 10 writers x 5 events give one gapless chain; undefined values refused before a connection is used; generated columns come from the text; wrong number, wrong predecessor, wrong hash, malformed JSON, missing keys, oversize all refused; privileges; owner-level tampering (an edited entry is found at exactly that entry; a removed entry is a gap; a truncated or fully rebuilt chain is invisible alone and caught by an anchor); the SQL and TypeScript hashes are equal; signed checkpoints.

Weakenings, all caught: no append lock; no freeze trigger; no chain guard; writer may read the log; no checkpoint guard; no truncate guard.

## How to verify

```
pnpm exec vitest run --config vitest.db.config.ts packages/audit    # Tests 17 passed
```

## Known gaps and next steps

Nothing calls `writeCheckpoint` on a schedule yet, and no KMS-backed signer exists. The event catalog (the list of audit action names) is not defined.
