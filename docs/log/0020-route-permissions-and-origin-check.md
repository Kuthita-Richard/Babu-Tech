# 0020: Route-level permission checks and the same-origin rule

- **Release:** v1.0.11 (snapshot)
- **Area:** `packages/policy`, `packages/web`
- **Status:** verified (policy 38 unit tests, web 23 unit tests)

## Summary

Two additions every office route needs: a permission check that runs inside the same wrapper as authentication (after it, before validation), and a rule that state-changing requests must come from the office's own pages.

## Why

Each office route names the policy action it needs. The question "could this person ever do this?" can be answered before the record is known; the finer question (this branch, this amount) needs the record and is asked in the handler. Browsers also carry credentials automatically, so a malicious page could otherwise make a signed-in staff member's browser change something.

## What changed

| File                                | What it is                                                                                                                                                                                                                   |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `policy/src/decide.ts`              | `permits()` (the coarse question) and a `coarse` option in `decide`                                                                                                                                                          |
| `policy/src/model.ts`, `catalog.ts` | `reauth` flag on actions; new `car_hire.manage_fleet`; eight actions flagged `reauth` (loan disbursement and write-off, refund approval, ledger adjustment and reversal, user and role management, approving access changes) |
| `web/src/index.ts`                  | `action` and `authorize` on a route, `allowedOrigins`, `isSameSiteRequest`, action recorded in `app.declaredRoutes`                                                                                                          |

## How it works

- **Order inside a route's single wrapper:** rate limit, origin check (unsafe methods), authenticate, **authorise**, validate, handler. The authorise callback returns `allow`, `deny` or `reauth`. `deny` is a plain 403. `reauth` is a 403 with `x-reauth-required: true` so a client knows to prove identity again. A callback that throws is a 503, never "allowed". Because authorisation precedes validation, a refused person learns nothing about the route's shape.
- **`permits(subject, action, ctx)`** checks the person, the module level, the capability and the named grant, and stops there. It is only ever more permissive than the full `decide` (tested over every role and action), so using it first never lets anything through that `decide` would refuse; the record-level check remains the handler's job.
- **Origin rule.** When `allowedOrigins` is set, a POST, PUT, PATCH or DELETE needs an `Origin` equal to an allowed value, and, if the browser sends `Sec-Fetch-Site`, that must be `same-origin`. A missing origin, `null`, another site, a trailing slash, `http` instead of `https`, and a look-alike domain are all refused, before authentication, so the check cannot be used to probe who is signed in.

## Decisions and alternatives

- **Declare the action on the route** so a test can walk the route table and prove every office route names one, rather than trusting each handler to remember.
- **Coarse check at the door, fine check in the handler.** Doing the record-level check at the door would need the record loaded before authorisation.

## Research

None beyond entry 0014 (the framework behaviour that motivated one wrapper instead of hooks).

## Problems found and how they were solved

| Symptom                                                           | Cause                                                                                                        | Fix                                                                                                                                  |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| After adding `coarse` to `decide`, type and test errors persisted | A scripted edit targeted the pre-Prettier text, so the new parameter was added in some places and not others | Edited the formatted text directly, in three small steps, re-running the type check each time (same lesson as entries 0003 and 0009) |
| A type error on the route table                                   | An interface for route metadata still lacked `action`                                                        | Added it                                                                                                                             |

## Tests and mutation checks

Policy (3 new): the coarse answer at module level without a record; refusal at module, capability, grant and person layers; coarse is never less permissive than full across every role and action; exactly the eight money and access actions carry `reauth`. Weakenings tried: coarse skips the named grant (caught); coarse never allows (caught); coarse skips the capability (could not be applied after formatting; the capability layer is covered by the earlier policy weakenings).

Web (7 new): refusal before validation without leaking the shape; `reauth` verdict and header; a broken check is 503; actions recorded; eight origin cases refused and two accepted; reads unaffected; refused before authentication.

## How to verify

```
pnpm exec vitest run packages/policy packages/web
```

## Known gaps and next steps

The office API that uses these does not exist yet (next entry).
