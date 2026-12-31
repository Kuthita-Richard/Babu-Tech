# 0028: Public home page and portal redesign

- **Release:** v1.0.19
- **Area:** `apps/marketing`, `apps/portal`
- **Status:** tests pass; home page, sign-in and signed-in home checked from screenshots at 1366 pixels wide. Phone width not rechecked for these screens. Not deployed.

## Summary

A first public home page and a redesigned portal, closer to the planning documents.

## Why

The owner rejected the frontend. It had been built from one section of the UI design guide without reading the rest.

## What changed

New `apps/marketing` (static files), new portal styles, sign-in layout, summary cards, service cards and progress steps.

## How it works

The public site is exported as static files. Loans appear on neither app unless `LOANS_LICENSED=true`.

## Decisions and alternatives

Plain CSS was kept. The guide names Tailwind with shadcn/ui; this is still open. The name Babu-Tech is taken from the repository and is not confirmed.

## Research

Kisumu car hire listings were looked over for page shape only; no claims or prices were copied.

## Problems found and how they were solved

The first screens did not follow the documents; see Why.

## Tests and mutation checks

One new test for the static build and the loan rule. No weakening pass on the new screens.

## How to verify

```
pnpm check
pnpm test:db
pnpm --filter @co/marketing dev
```

## Known gaps and next steps

Pages per line and per car with real photos, enquiry form without sign-in, cookie consent, privacy notice, profile and ID upload, service worker, staff decisions shown to customers, automated contrast and accessibility checks, back office redesign.
