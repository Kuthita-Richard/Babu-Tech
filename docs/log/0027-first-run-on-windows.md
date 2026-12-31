# 0027: First run on the owner's Windows machine

- **Release:** v1.0.18
- **Area:** `apps/portal`, `apps/office`
- **Status:** tests pass; the scrollbar fix measured in a headless browser. Not rechecked on Windows.

## Summary

The owner ran the portal demo. The code screen now says where the demo code is, and the sign-in page no longer scrolls.

## Why

The owner's screenshot showed "Code sent to" an address when the demo sends nothing, and a scrollbar on a short page.

## What changed

Two style sheets, the portal sign-in page, one test line.

## How it works

The note appears only when the demo setting is on.

## Decisions and alternatives

The real wording is unchanged for production.

## Research

None needed.

## Problems found and how they were solved

A child's top margin passed through the body and added to its full-screen height.

## Tests and mutation checks

The portal test now expects the note. No weakening pass for this change.

## How to verify

```
pnpm test:db
```

## Known gaps and next steps

As in entry 0026.
