# 0008: Access tables in Main, and the access package

- **Release:** v1.0.6
- **Area:** `db/main/migrations/0001_access.sql`, `packages/access`
- **Status:** verified (15 database tests; 7 weakenings, all caught)

## Summary

Staff, roles and who holds what are stored in the Main database and map one-to-one onto the policy engine's types. Separation of duties and "nobody grants themselves access" are enforced by the database as well as by code.

## Why

Requirements 7.6 lists a permission data model. The engine (entry 0005) needs it loaded, cached briefly, and kept honest even if a screen forgets a rule.

## What changed

| File                           | What it is                                                                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `0001_access.sql`              | `staff`, `roles`, `role_levels`, `role_grants`, `role_limits`, `role_field_groups`, `role_record_rules`, `staff_roles`, `sod_conflicts`, triggers and grants |
| `packages/access/src/index.ts` | `loadPolicyData`, `loadSubject`, `PolicyDirectory`, `saveRole`                                                                                               |

## How it works

- Role data is rows: a level per module, named grants, a limit per action (bigint minor units), field groups, and record rules stored as JSON validated by a CHECK per rule kind.
- `staff_roles` assigns a role with optional branch, line, and start and end times, plus who granted it. A CHECK (`no_self_grant`) forbids `granted_by = staff_id`; the very first owner is therefore granted by an inactive bootstrap "system" staff row created at provisioning.
- `sod_conflicts` stores each conflicting pair once (smaller id first). A trigger on `staff_roles` refuses a role that conflicts with another the person currently holds, on insert **and** on update (so editing an assignment into a conflict is refused too). Ended roles do not count.
- `loadPolicyData` reads everything into engine types and runs `validateRoles` on each role; a role whose stored data does not fit the catalog is **left out and reported**, so it grants nothing until fixed (fail closed). `PolicyDirectory` caches definitions briefly (30 s default, `invalidate()` on change, one shared load for simultaneous callers) but reads a person's roles every time, so a revoked or expired role stops at once.

## Decisions and alternatives

- **Deactivate people, never delete them** (no DELETE grant), and keep role history by ending assignments with `valid_to`.
- **DB-level separation of duties in addition to the engine's.** A bug in a screen cannot assign conflicting roles.

## Research

None needed.

## Problems found and how they were solved

| Symptom                                         | Cause                                           | Fix                                             |
| ----------------------------------------------- | ----------------------------------------------- | ----------------------------------------------- |
| `tsc`: parameter properties not allowed         | `erasableSyntaxOnly` (entry 0002)               | Fields declared and assigned in the constructor |
| `tsc`: mutable role object vs readonly `Role`   | Building roles incrementally                    | A local `Draft` type, converted when complete   |
| Test import failed: `@co/sql/testing` not found | The package lacked a devDependency on `@co/sql` | Added                                           |

## Tests and mutation checks

15 database tests: stored roles round-trip exactly, including bigint limits; the decision for every role x action x three resources is identical to the in-memory result; an invalid stored role is left out and reported; table CHECKs refuse bad levels, negative limits, unknown rule kinds and bad keys; scopes and windows load; deactivation is stamped by a trigger; duplicate or malformed email refused; self-grant refused; SoD refused in both orders, allowed for different people and after a role has ended, and not dodgeable by editing an assignment; privileges per role; cache behaviour.

Weakenings, all caught: no SoD trigger; SoD counting ended roles; no self-grant check; office may delete staff; no deactivation stamp; loader drops `valid_to`; loader keeps invalid roles.

## How to verify

```
pnpm exec vitest run --config vitest.db.config.ts packages/access    # Tests 15 passed
```

## Known gaps and next steps

Role changes still need the two-person approval flow (office API, not built). There is no seed data; real roles and approval limits are `[CONFIRM]` with the company.
