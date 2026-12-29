# 0005: policy (the permission engine)

- **Release:** v1.0.6
- **Area:** `packages/policy`
- **Status:** verified (35 unit tests including randomised invariants; 12 deliberate weakenings, all caught)

## Summary

A permission engine driven by data: modules, levels, actions, named grants, record rules, approval limits, field masking and separation of duties. It decides yes or no with a per-role trace, so a refusal can be explained. It knows nothing about any particular company; roles are rows.

## Why

Requirements section 7 describes seven layers of access control and says approval limits and separation of duties must be enforceable, not conventions. Permissions scattered through route code are unreviewable; here every action the system can check is one table.

## What changed

| File               | What it is                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------- |
| `src/model.ts`     | Levels, capabilities, reach, `Role`, `Assignment`, `Subject`, `Resource`, `RecordRule`, `SodRule` |
| `src/catalog.ts`   | `CATALOG`: modules, field groups, and every action with its capability and flags                  |
| `src/decide.ts`    | `decide(subject, action, resource, ctx)` returning allowed, layer, reason and trace               |
| `src/fields.ts`    | `maskRecord`, `canViewFieldGroup`                                                                 |
| `src/sod.ts`       | `findConflicts`, `conflictsIfAssigned`, `isDistinctChecker`, `validateRoles`, `validateCatalog`   |
| `test/fixtures.ts` | Illustrative roles after requirements 7.4 (real roles are `[CONFIRM]`)                            |

## How it works

- **Levels carry capabilities.** `none`, `viewer` (read), `officer_own` (read, write own), `officer_team` (plus write team), `manager` (plus approve), `admin` (read and configure only). Admin deliberately does **not** approve business items, as the requirements say.
- **Reach.** `officer_own` reaches only records the person owns or is assigned; every other level reaches the whole of its assignment scope (branch, business line).
- **Nine layers, in order:** person active, action known, module level, capability, named grant (for `sensitive` actions), scope, ownership, record rules, amount limit. Allowed if **any** current assignment passes all nine. Otherwise the refusal names the furthest layer reached, and `trace` lists each role's outcome.
- **Fail closed everywhere.** An action marked `limited` with no limit set is refused (no limit never means unlimited). A missing record attribute that a rule needs makes the rule fail. An unknown role grants nothing. Assignments have an inclusive start and exclusive end.
- **Masking** replaces fields of every group the person lacks with `[hidden]`, at any depth in the record, without mutating the original.
- **Separation of duties** is data (pairs of roles) plus helper functions; the database enforces the same rule (entry 0008).

## Decisions and alternatives

- **Role id in the engine is the stable `key`, not a uuid**, so logs and tests read as `loan_officer`.
- **Actions live in code, role data in the database.** The code implements actions; an administrator edits who may do them. `validateRoles` checks stored role data against the catalog so a typo is found before it is saved.
- **Capabilities rather than a linear ladder.** A linear ladder would make admin outrank manager and inherit approval.

## Research

Requirements sections 7.1 to 7.6 of the planning documents (re-read during this work).

## Problems found and how they were solved

| Symptom                                                | Cause                                                                                            | Fix                                                                          |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Test "auditor reads everything" failed on `admin.view` | The fixture auditor has no `admin` module, and the requirements give the auditor audit logs only | Expectation corrected                                                        |
| `tsc` rejected `{ branchId: undefined }`               | `exactOptionalPropertyTypes`                                                                     | The test passes the case with a cast; the engine handles runtime `undefined` |

## Tests and mutation checks

35 tests: every layer's allow and deny, scope and ownership, record rules, limits (including zero and missing), validity windows, multiple roles, masking, separation of duties, validators, and four **randomised invariants** that must hold for any role data (nothing is allowed that level, grants and limits do not permit; adding a role never removes access; inactive people are always refused; time before a window never helps), seeded so failures reproduce.

Deliberate weakenings, all caught: no-limit-means-unlimited; limit off by one; branch scope ignored; sensitive grant skipped; ownership skipped; expired role still works; end date made inclusive; inactive ignored; `in` instead of `hasOwn` on the action table (prototype keys); record rule skipped; masking not recursive; admin level given approve.

## How to verify

```
pnpm exec vitest run packages/policy      # Tests 35 passed
```

## Known gaps and next steps

Break-glass (emergency access) is not built. Role changes needing two-person approval are enforced in the office API (not yet built), not here.
