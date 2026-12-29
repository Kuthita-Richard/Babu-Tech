# 0012: forms (forms as data)

- **Release:** v1.0.8
- **Area:** `packages/forms`
- **Status:** verified (14 unit tests). No deliberate-weakening run on this package.

## Summary

A form is a plain description: its fields, their kinds and limits. One description validates input on the server and can be sent to a screen to draw the form, so the two cannot disagree. Example forms for the three business lines are included.

## Why

The instruction was for fully dynamic code where it makes the system easier to organise and debug. Hand-written validation in each route, plus separate front-end form code, is where drift and bugs breed.

## What changed

| File           | What it is                                                                     |
| -------------- | ------------------------------------------------------------------------------ |
| `src/index.ts` | `Form`, `FieldDef`, `validate`, `describe`, `normalizeEmail`, `normalizePhone` |
| `src/lines.ts` | `FORMS` (rental, loan, service), `isLine`                                      |

## How it works

- Field kinds: `text`, `integer`, `money`, `choice`, `date`, `datetime`, `uuid`, `email`, `phone`, `boolean`, each with `label`, optional `required` and `help`.
- `validate(form, input, {partial})` returns normalised values or a list of `{path, code}` problems, collecting every problem. **It never echoes a submitted value**; a problem names where and why only. `partial: true` is for drafts: required fields may be missing but anything present must be valid.
- **Unknown fields are refused**, including `__proto__` and `constructor` (a `JSON.parse` of `{"__proto__": ...}` creates an own property, so keys are checked with `Object.hasOwn`).
- No coercion: `"12"` is not an integer. Dates must be real calendar dates; datetimes are normalised to UTC ISO; money is parsed exactly and normalised (`"5000"` becomes `"5000.00"`); control characters in text are refused; strings over 20,000 characters are refused before any other check.
- `describe(form)` returns serialisable data with no functions, for a screen to render.
- Emails and phones are normalised by `normalizeEmail`/`normalizePhone`, which sign-in also uses, so one definition of "a valid phone number" exists.

## Decisions and alternatives

- **Own small validator vs a schema library.** The need (a dozen kinds, cross-field ordering, normalisation, drawing metadata) is small and the safety properties above are easiest to guarantee in code that is read in one sitting.
- **Version numbers on forms.** A committed submission records the form version, so a later change to a form does not reinterpret old submissions.

## Research

None needed. The three forms' fields are **examples from the planning documents**; the real fields, options and limits are `[CONFIRM]` with the company.

## Problems found and how they were solved

None found at this stage. The tests passed first time, which is itself a reason the package is on the list for a weakening pass.

## Tests and mutation checks

14 unit tests: acceptance and normalisation; all-problems-at-once with no echo; partial mode; non-objects; prototype-pollution keys; wrong types (12 cases); bounds on integers, money and text; real calendar dates and ordering rules; offset times equal to UTC; control characters and oversize; email and phone normalisation; empty values as "not given"; `describe` is plain data.

## How to verify

```
pnpm exec vitest run packages/forms      # Tests 14 passed
```

## Known gaps and next steps

Conditional fields (show X only if Y) and repeating groups are not supported yet. A weakening pass is owed.
