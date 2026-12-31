# 0024: Office screens and a local demo

- **Release:** v1.0.15
- **Area:** `apps/office`
- **Status:** end-to-end test passes; screens checked by eye from screenshots (desktop light and dark, narrow phone). Not deployed; not run on Windows.

## Summary

Bookings and Cars screens in the glass style, sign-out, a reduce-transparency switch, and a local demo.

## Why

The first screen listed raw field names and had no way to manage cars.

## What changed

`app/`, `lib/`, the end-to-end test, and `test/demo.ts`.

## How it works

Server-rendered pages and plain forms. A form may only ask for listed API calls. Glass is used for the frame; data and money sit on solid surfaces, following the UI design guide, section 9.

## Decisions and alternatives

The reduce-transparency choice is a cookie on this browser; the guide asks for it to be saved in the account, which is still to do. Deposit and labels show KES, the only currency in use.

## Research

Support for the reduced-transparency browser setting is limited, so the switch is on screen as well.

## Problems found and how they were solved

The end-to-end test created a role after the API had cached roles, and got a refusal. The test now creates it first.

## Tests and mutation checks

One end-to-end test covering sign-in, origin refusal, add, duplicate, change and sign-out. No weakening pass on the web code. No automated contrast or accessibility test.

## How to verify

```
pnpm check
pnpm test:db
pnpm --filter @co/office-web demo
```

## Known gaps and next steps

The "told twice" tests failed intermittently at this release: the second signal could end a server that had already finished cleanup. The servers now report finished cleanup and the tests require it.

Weakening pass, contrast test, staff screen, verify-identity-again button, account-saved transparency setting, customer portal.
