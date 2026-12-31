# 0025: Customer portal, first version

- **Release:** v1.0.16
- **Area:** `apps/portal`, `db/front/migrations/0004_fleet_catalogue.sql`, `services/worker`, `services/customer-api`
- **Status:** end-to-end and catalogue tests pass; request form checked from a phone-width screenshot. Not deployed; no weakening pass; not run on Windows.

## Summary

Customers sign in with an emailed code, see their requests, and send hire, loan and service requests.

## Why

Customers had an API and no screen. They also had no way to choose a car.

## What changed

The portal app and demo, a public car catalogue kept by the worker, and `GET /v1/cars`.

## How it works

Server-rendered. Forms are drawn from the API's form descriptions. The session token is kept in an HttpOnly cookie, and posts from other origins are refused.

## Decisions and alternatives

The catalogue carries no plate, branch or status. It lists only available cars; booked dates are not shown, so a request can still be refused later.

## Research

No new outside facts were needed; this follows the UI design guide.

## Problems found and how they were solved

The end-to-end test first read a column that does not exist; the test was corrected.

## Tests and mutation checks

One portal end-to-end test and one catalogue test. No weakening pass yet.

## How to verify

```
pnpm check
pnpm test:db
pnpm --filter @co/portal-web demo
```

## Known gaps and next steps

SMS sign-in, installable app (PWA), public pages, saved drafts and editing, field-level error messages, pick-up point names from data, and a weakening pass. Real email sending is still needed: without a provider the API will not start in production. Behind a proxy, set TRUST_PROXY so rate limits see the customer's address.
