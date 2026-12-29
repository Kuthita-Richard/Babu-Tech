# 0003: kernel (money, configuration, clock, ids)

- **Release:** v1.0.6
- **Area:** `packages/kernel`
- **Status:** verified (31 unit tests). No deliberate-weakening run was done on this package; its confidence rests on the tests below, including randomised ones.

## Summary

The pure foundations every other package uses: exact money, settings described once as data, an injectable clock, time-ordered ids, a result type and a safe error class.

## Why

Money errors are the costliest class of bug in a lending and rental business, so money is exact by construction. Settings that are read in one place, documented in another and exampled in a third drift apart, so they are one description.

## What changed

| File                                     | What it is                                                                                                                                                  |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/money.ts`                           | `Money` (bigint minor units + currency), `add/subtract/compare/sum`, `divideRounded`, `scale`, `allocate`, `parseMoney`, `formatMoney`, `CURRENCY_DECIMALS` |
| `src/config.ts`                          | `text`, `integer`, `flag`, `choice`, `web`, `list`, `secretBytes`, `secretText`, `optional`, `loadConfig`, `describeConfig`, `ConfigError`                  |
| `src/ids.ts`                             | `uuidv7`                                                                                                                                                    |
| `src/clock.ts`, `result.ts`, `errors.ts` | `Clock`/`fixedClock`, `Ok/Err/Result`, `AppError`                                                                                                           |

## How it works

- **Money** is an integer count of the smallest unit as a `bigint`. Adding different currencies throws. `allocate` splits an amount by weights using the largest-remainder method, so the parts always add back to the total (tested over 2,000 random cases). `divideRounded` takes an explicit rule (`half-even`, `half-up`, `down`, `up`); nothing rounds implicitly. `parseMoney` is exact: "1.234" for a two-decimal currency is an error, not a rounding.
- **Config** is a table of field descriptions. `loadConfig(spec, env)` validates every field, collects every problem, and throws one `ConfigError` listing them all. Secret fields are never echoed in a message. `describeConfig(spec)` generates the `.env.example` text from the same table, so the example cannot disagree with the code.
- **uuidv7** puts the millisecond time in the first 48 bits (index-friendly, sortable) and a 12-bit counter after the version nibble so ids created in one millisecond, or after the clock steps back, never go backwards.
- **Clock** is passed in; code never reads the global clock for decisions, so tests can place any moment.

## Decisions and alternatives

- **bigint rather than a decimal library.** No dependency, exact, and the database column is `bigint`.
- **`optional()` as a wrapper rather than a flag on each field.** The first design stored `required: boolean` on the field and tried to derive the loaded type from it, which cannot work because a plain `boolean` carries no information at the type level. A wrapper that changes the field's type to `T | undefined` makes the loaded type correct.
- **Report all configuration problems at once** rather than the first, so a deployment is fixed in one pass.

## Research

None needed.

## Problems found and how they were solved

| Symptom                                                                    | Cause                                                                                                                             | Fix                                                                                                                    |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Test failed: `expected '89ab' to contain 'd'` for a uuid's variant digit   | In `uuidv7`, `(bytes[8] as number & 0x3f)` parses the cast first (`as (number & 0x3f)`), so the mask was never applied at runtime | `((bytes[8] as number) & 0x3f)                                                                                         | 0x80`. The test checks the version and variant bits on 200 ids |
| `tsc` error: config values typed `T \| undefined` even for required fields | `required` was a runtime `boolean`, not a type-level literal                                                                      | Introduced `optional()`; removed the optional flag from the options                                                    |
| A later test failed to compile with "Cannot find name 'optional'"          | Prettier had reflowed an import, so a scripted text replacement missed                                                            | Edited the reflowed import directly. Lesson recorded: after Prettier, scripted edits must anchor on the formatted text |

## Tests and mutation checks

31 unit tests: arithmetic and refusal cases, exact parsing and formatting round trips (500 random values), the rounding table, allocation (including negative totals and zero weights), id ordering (3,000 in one millisecond, clock stepping back), configuration (defaults, all-problems-at-once, secrets never printed, generated example).

## How to verify

```
pnpm exec vitest run packages/kernel      # Tests 31 passed
```

## Known gaps and next steps

Only six currencies are listed (KES, UGX, TZS, USD, EUR, GBP); others are a one-row addition. No mutation pass was run here.
