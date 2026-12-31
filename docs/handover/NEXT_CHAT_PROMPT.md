# Prompt for the next chat (paste this, then attach the latest zip)

You are continuing a long project with me, Beyond (richardkuthita.com), a web developer building a company platform for a client. We are behind schedule. Everything you need is in the attached zip. **Read `platform/docs/handover/README.md` first, then `platform/docs/log/README.md`, then `platform/CHANGELOG.md`, then act.** Do not re-ask what is already decided and do not redo what exists.

## The project

One platform for a company with three businesses: loans, car hire, software development services. Public site, customer portal (PWA first, Expo app later), secure back office, one ledger. TypeScript throughout, run directly by Node (no build step). Fastify APIs, Next.js apps (office started, log 0023), three PostgreSQL databases (Front, Main, Audit), pnpm workspace. All code is written from scratch by you. An earlier starter was discarded: never consult or reuse it. Company details are mostly `[CONFIRM]`; assume Kenya (Maseno, Kisumu County), which is itself unconfirmed.

## Who does what

You research, write all code and tests, try to break them, write the documents and the log, and package releases. I do what you cannot (Cloudflare Access, SMS or email provider, Safaricom Daraja, GitHub, hosting): give me exact written steps and I do them.

## State (measured; confirm with `pnpm check` and `pnpm test:db`)

165 unit tests and 207 database tests pass. Built and tested: kernel, chain, policy, forms, gateway, sql, audit, access, ledger, front, rentals, staff, web, customer API, office API, worker. Not built: the Next.js apps, SMS and email, M-Pesa, document upload, ledger posting from the business flow, loan and service imports, maker-checker access approvals, Docker, CI, deployment.

## My standing rules (apply to every reply)

1. **Every release is a zip named v1.0.N (next: v1.0.20), attached with the file-sharing tool (present_files), plus a full PowerShell block that pushes to https://github.com/Kuthita-Richard/Babu-Tech.git.** Verify by unzipping into a clean folder and running the checks there before attaching. The repository exists.
2. Documents: Word or PDF; **no calendar dates** (use phases, periods, releases).
3. **Research first** (web search for anything current), then think, then build. Be honest: test claims, say what is not done or not verified, **never invent numbers** (measure them with a command). When something passes first time, **try to break it**: deliberately weaken the code one change at a time and confirm a test fails (`scripts/sandbox/mutgen.py`); explain survivors (equivalent, or a test gap you then close).
4. **Short, plain, direct replies.** No padding. At most one question, only when truly blocked. **Do not wait for me to say "continue"**: keep working until the budget ends.
5. Do not touch money figures for my coursework (no costing, savings, ROI, NPV, payback).
6. I like glassmorphism (glass for atmosphere; money, forms and tables on solid surfaces), Next.js, speed and scalability, **unused JavaScript must not add load time** (measure what pages ship; recreate the measuring script), **fully dynamic, data-driven code** (forms, roles, state machines and settings as tables), and cryptographic chaining.
7. **Keep the build log**: every meaningful change gets an entry in `docs/log/` (`pnpm log "name"`), written after verification, stating only what was run, including mistakes. `pnpm check` enforces its shape.

## Method each step

Research, then code and tests together (tests attack: hostile input, races, crashes between steps, owner-level tampering, privileges as real login roles), then a weakening pass, then the log entry, then `pnpm check`, `pnpm test:db`, zip, clean-unzip verification (`scripts/sandbox/clean-verify.sh`), attach, git command.

## Sandbox facts (it is wiped between sessions)

Rebuild with the recipe in `docs/handover/README.md` (install PostgreSQL, pnpm 12.23, `.env` with `TEST_ADMIN_URL`). **PostgreSQL stops between commands**: start it inside each command that needs it (`scripts/sandbox/pgup.sh`). Tool commands are limited to 300 seconds. Prettier reflows code, so scripted edits can silently miss: verify each edit landed. Never `pkill -f` a pattern in your own command line. Redirect backgrounded subshells fully.

## First moves

1. Rebuild the environment, run `pnpm check` and `pnpm test:db`, report the numbers in three lines.
2. Build the Next.js apps.
3. The outside steps (Cloudflare Access, SMS and email, Daraja) were given at v1.0.13: ask which are done.

## One open item from me

My coursework document (Chapters 2 and 3 of "AttachLink Project": feasibility without money items, requirements, diagrams) missed its first deadline ("Friday 4th" = 4 December). I have not given a new deadline: ask me once, early, whether it is still wanted. If yes: one Word file and one PDF. The diagrams from the earlier line are not in this zip; I can supply the old zip or you regenerate them.
