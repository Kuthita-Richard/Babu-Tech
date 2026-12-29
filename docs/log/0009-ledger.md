# 0009: The ledger

- **Release:** v1.0.6
- **Area:** `db/main/migrations/0002_ledger.sql`, `packages/ledger`
- **Status:** verified (17 database tests; about 18 deliberate weakenings, all genuine ones caught)

## Summary

An append-only, double-entry, hash-chained ledger. Journals enter through one database function that parses the exact canonical text the application hashed, derives every stored row from it, recomputes the hash, checks the link and the balance, and refuses anything else. Mistakes are corrected only by an exact mirror reversal.

## Why

Requirements LD-series and the architecture's "one ledger": money must balance, never change, and be provable. Because rows are derived from the hashed text inside the database, the stored lines and the proof cannot disagree.

## What changed

| File                           | What it is                                                                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `0002_ledger.sql`              | `ledger_accounts`, `journals`, `ledger_entries`, `chain_hash`, `post_journal`, `ledger_head`, `account_balances` view, triggers and grants |
| `packages/ledger/src/index.ts` | `validateJournal`, `journalPayload`, `postJournal`, `mirrorOf`, `balances`, `verifyLedger`                                                 |

## How it works

- **Payload.** `{key, memo, postedAt (ISO text), reversalOfKey, lines:[{account (code), side, amount (bigint), currency}]}`. The ledger never reads the clock; `postedAt` is supplied. `key` is the idempotency key.
- **`post_journal(seq, prev, hash, canonical)`** (SECURITY DEFINER): takes an advisory lock, checks the link and `chain_hash`, parses the JSON, inserts the journal row and the entries from it, then checks every line (known account, active, matching currency, amount tagged `bigint`), that each currency balances and both sides exist, and for reversals that the lines are the exact mirror of the original. Inserts into the tables are not granted to anyone.
- **Second layer.** A deferred constraint trigger re-checks balance at commit for any row that arrives by another route (for example the owner inserting directly).
- **Idempotency.** `postJournal` first looks up the key: identical content returns the original (`replayed: true`); different content throws `IdempotencyConflict`. Simultaneous identical calls: one writes, the rest return the winner's result.
- **Immutability.** Journals and entries refuse update, delete and truncate; accounts never change code, type or currency and are closed (`active=false`), never deleted.
- **`verifyLedger`** checks the chain from stored text, that every stored line equals the line in the hashed text, and that the trial balance is zero per currency; with an anchor it also detects truncation and rewriting.

## Decisions and alternatives

- **Derive rows from the canonical text in the database** (rather than letting the application insert rows and a hash separately). The cost is a longer SQL function; the gain is that no code path can store lines that differ from what was hashed.
- **Reversal by mirror** only, enforced in SQL. Partial corrections are a new journal, not an edit.
- **Amounts are `bigint` in the payload.** An amount above the column's range fails in the database rather than wrapping.

## Research

None needed.

## Problems found and how they were solved

| Symptom                                                                 | Cause                                                                                                                                                                          | Fix                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| An unbalanced journal reported "ok" in a test                           | The balance check was only the deferred trigger, which fires at COMMIT, and the test rolled back                                                                               | `post_journal` now checks balance immediately (clear error); the deferred trigger remains as a second layer                                                                                                                                                                                            |
| 40 simultaneous posts failed with "journal N does not follow journal N" | The application read the head before `post_journal` took its lock, so two writers computed the same next number                                                                | Application takes the same advisory lock first. **The first attempt at this fix was silently not applied**: Prettier had reflowed the block, so the scripted replacement matched nothing and only a constant was added. Found by reproducing in an isolated script, then by grepping for the lock call |
| Later tests failed with "bigint out of range"                           | A "largest amount" test posted the maximum to the main cash account, so every later balance total overflowed                                                                   | Isolated on its own accounts; overflow failing loudly is the intended behaviour                                                                                                                                                                                                                        |
| Two verification weakenings survived                                    | The tamper test changed one side of a journal, which the trial-balance check also catches, shadowing the stored-versus-hashed check; no test made the trial balance fail alone | Added two scenarios: both sides changed by the same amount, and a lopsided journal whose lines match its hashed text                                                                                                                                                                                   |
| Two weakenings "survived" for a silly reason                            | They renamed a trigger instead of removing it, or produced invalid SQL                                                                                                         | Redone properly                                                                                                                                                                                                                                                                                        |

## Tests and mutation checks

17 database tests: code-side validation (including balanced-per-currency and unsupported cases); posting, balances (asset/liability/income natural signs); the same key posted once sequentially, concurrently and from different services; key reuse with different content refused; forty simultaneous different journals give one gapless chain; 40 random balanced journals match an independent calculation; the largest bigint amount; the database's own refusals (unbalanced, one-sided, too few lines, unknown account, wrong currency, closed account, zero amount, bad side, untagged amount, missing fields, not JSON, wrong position, wrong predecessor, wrong hash); direct owner inserts cannot leave an unbalanced journal; nothing is ever edited; reversals; privileges; owner-level tampering (changed amount, changed text, removed newest journal, both-sides change, lopsided journal).

Weakenings caught include: no application lock; replay ignores content; verify skips stored-versus-hashed lines; verify skips trial balance; no deferred trigger; no immediate balance check; no mirror check; no currency/active check; no hash recompute; journals editable; office may insert directly; reporter may post; accounts can change currency.

## How to verify

```
pnpm exec vitest run --config vitest.db.config.ts packages/ledger    # Tests 17 passed
```

## Known gaps and next steps

No posting templates yet (requirements 8.9, `[CONFIRM]`), no period close, no chart of accounts seed. Nothing posts to the ledger from the business flow yet.
