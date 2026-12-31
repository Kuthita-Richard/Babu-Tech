# 0026: Booked cars refused, answers kept, installable manifest

- **Release:** v1.0.17
- **Area:** `apps/portal`, `db/front/migrations/0005_hold_retry.sql`, web tests
- **Status:** tests pass and the listed weakenings are caught. Installing to a phone not tried. Not deployed.

## Summary

The portal refuses a car that is already taken, keeps what was typed, and names the answer at fault.

## Why

Entry 0025 let a customer ask for a booked car and lost their answers on any refusal.

## What changed

The portal form handler and page, a manifest and icon, one migration, two tests.

## How it works

The draft is saved first. A 15-minute hold is then placed, which fails if the dates are blocked or held. Only field names travel in the address, never values.

## Decisions and alternatives

A new hold replaces the same customer's own overlapping one, so a retry is not blocked.

## Research

No new outside facts were needed.

## Problems found and how they were solved

Without the migration a customer's own hold blocked their second attempt.

Mistake in this work: the first weakening round ran while the portal test was already failing at sign-out, so its results meant nothing. A clean-copy run exposed it. The test was fixed and every round repeated on a passing baseline. The office form list also moved to `lib/plan.ts`, so the server type check does not read browser code.

## Tests and mutation checks

Seven weakenings (four portal, one hold rule, two office form list); all caught after adding a direct test of the office list.

## How to verify

```
pnpm check
pnpm test:db
```

## Known gaps and next steps

A customer can hold many cars or very long periods and block others for 15 minutes at a time; limits need a business rule. Past dates are accepted. No service worker or offline use.
