# 0006: sql (migrations, pools, transactions, test harness)

- **Release:** v1.0.6
- **Area:** `packages/sql`
- **Status:** verified (13 database tests; 5 weakenings: 4 caught, 1 equivalent)

## Summary

A migration runner that refuses edited history, pool and transaction helpers with time limits and safe retry, and the test harness every database suite uses (throwaway databases, real login users).

## Why

Migrations are the one place where "it worked on my machine" turns into a corrupted production database. The runner must be strict: exactly once, in order, never edited after the fact.

## What changed

| File             | What it is                                                                                           |
| ---------------- | ---------------------------------------------------------------------------------------------------- |
| `src/migrate.ts` | `readMigrations`, `migrate`                                                                          |
| `src/pool.ts`    | `createPool`, `inTransaction`                                                                        |
| `src/testing.ts` | `makeTestDatabase`, `attempt`, `tryStatement`, `rollbackScope`, `actAs`, `outcome`, `PG` error codes |

## How it works

- Files are named `0001_snake_case.sql` in one folder per database, numbered without gaps. Each runs in its own transaction and is recorded in `schema_migrations` with its SHA-256. An applied file that has changed is refused; so is a database containing a migration the folder lacks. A first line `-- no-transaction` runs a file outside a transaction (for `CREATE INDEX CONCURRENTLY`).
- A session advisory lock (key 7342001) means two simultaneous deploys cannot migrate at once; the second finds nothing left to apply.
- `createPool` sets `statement_timeout`, `idle_in_transaction_session_timeout` and a connection timeout, and always attaches an `error` handler (an idle connection dropping would otherwise crash the process).
- `inTransaction` retries on serialization failure (`40001`) and deadlock (`40P01`) only. Its `settings` option sets `app.*` values with `set_config(..., true)` (transaction-local); names must match `app.some_name`.
- `makeTestDatabase` creates the cluster roles once (idempotent `db/roles.sql`), creates a uniquely named database, migrates it, and returns an owner connection and `login(groupRole)`, which creates a real login that is a member of a group role. Tests therefore exercise the privileges a service would actually have.

## Decisions and alternatives

- **Group roles + login users.** Privileges attach to group roles (`co_front_customer`); services connect as logins that are members. Nothing is tied to a person or password.
- **Own runner vs a library.** About 100 lines, no dependency, and the checksum and lock behaviour are exactly what is wanted.

## Research

None needed.

## Problems found and how they were solved

| Symptom                                                   | Cause                                                                                             | Fix                                                                                                                     |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| One test failed in the first run                          | A leftover draft test I had left in the file used a foreign key to a table that was never created | Deleted; the proper test below it covers the case                                                                       |
| Weakening "no ROLLBACK after a failed migration" survived | Closing the connection makes PostgreSQL roll back anyway                                          | Recorded as an **equivalent** weakening; the explicit rollback stays because a pooled connection would otherwise linger |

## Tests and mutation checks

13 database tests against real PostgreSQL: naming and gap rules; apply once and idempotent re-run; add-only-the-new-file; edited applied file refused; missing file refused; a failing migration rolls back completely and is not recorded (a fixed file then applies); four simultaneous runners apply each migration exactly once; a no-transaction file; transactions commit-or-nothing; ten serializable increments lose no update (retry works); ordinary errors are not retried; settings do not leak between uses of a connection and odd names are refused.

Weakenings: no advisory lock (caught); skip checksum check (caught); no rollback (equivalent); no retry on serialization failure (caught); settings not transaction-local (caught).

## How to verify

```
/path/to/pgup.sh                      # sandbox helper: start PostgreSQL
pnpm exec vitest run --config vitest.db.config.ts packages/sql     # Tests 13 passed
```

`TEST_ADMIN_URL` (a superuser connection) must be set in `.env`.

## Known gaps and next steps

No down-migrations by design (fix forward). No `migrate --check` command yet.
