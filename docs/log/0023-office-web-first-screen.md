# 0023: Office web app, first screen

- **Release:** v1.0.14
- **Area:** `apps/office`
- **Status:** built, and tested end to end against the real office API with a local key server. Not deployed; not tried behind Cloudflare Access.

## Summary

Staff can sign in, see rentals and move them on. Plain HTML forms; the server talks to the API.

## Why

The office API had no screen.

## What changed

One page, one form handler, one helper, one end-to-end test.

## How it works

The browser's cookie, gateway token and origin are passed to the API unchanged, so the API's own checks apply. The form handler accepts only listed paths.

## Decisions and alternatives

Server rendering instead of client-side fetching, so no page code of ours runs in the browser. Glass styling is left for later.

## Research

Next.js pinned at 16.5.2, the December security release.

## Problems found and how they were solved

The first builds failed on type settings: TypeScript import endings, and test files being checked by the app build.

## Tests and mutation checks

One end-to-end test. No weakening pass yet. JavaScript loaded by the page, compressed, measured by hand: 130 KB, all framework.

## How to verify

```
pnpm check
pnpm test:db
```

## Known gaps and next steps

One database test failed once in the first clean-copy run and did not recur in nine further runs. Its name was not captured, so the cause is unknown; the verify script now prints failing names.

No weakening pass, vehicle or staff screens, fresh sign-in button, rate limiting by real client address (the API sees the web server's address), or size budget script.
