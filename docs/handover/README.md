# Handover

Everything a new session needs to continue without asking again. Read this file, then `docs/log/README.md`, then `CHANGELOG.md`, then act.

## What this project is

One platform for a company with three businesses (**loans, car hire, software development services**): a public website, a customer portal (PWA first, an Expo app later), a secure back office, and one ledger. The owner of the work is **Beyond** (richardkuthita.com), a web developer, building it for a client. It is behind schedule. The company side is not fully specified: many items are marked `[CONFIRM]` in `docs/planning`. The work is assumed to be in **Kenya** (the developer is in Maseno, Kisumu County); that assumption is itself unconfirmed (decision log A-09, question C-01).

## How the work is divided

- **Claude** researches, writes all code, writes tests and tries to break them, writes the documents and the log, packages and verifies releases.
- **Beyond** does what Claude cannot: create accounts and credentials (Cloudflare Access, an SMS or email provider, Safaricom Daraja, GitHub, hosting, domain), run external steps and deployments. Claude gives exact written steps for those.
- All code is written from scratch by Claude. An earlier starter codebase was deliberately discarded and must not be consulted or reused.

## The state of the code (measured, not estimated)

Run `pnpm check` and `pnpm test:db` to confirm. At the time of this handover: **165 unit tests and 207 database tests pass (32 are the office API).**

| Part                                                                     | Status                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/kernel`, `chain`, `policy`, `forms`, `gateway`                 | pure logic, tested; policy and chain had deliberate-weakening passes                                                                                                                                                                                                                                                 |
| `packages/sql`, `audit`, `access`, `ledger`, `front`, `rentals`, `staff` | PostgreSQL-backed, tested against real databases; weakening passes done                                                                                                                                                                                                                                              |
| `packages/web`                                                           | safe HTTP base, tested, weakening pass done                                                                                                                                                                                                                                                                          |
| `services/customer-api`                                                  | tested (30 database tests, real process, races, log hygiene)                                                                                                                                                                                                                                                         |
| `services/worker`                                                        | tested (16 database tests across two real databases, real process)                                                                                                                                                                                                                                                   |
| `services/office-api`                                                    | tested against real PostgreSQL (log entry 0022); never run behind a real gateway                                                                                                                                                                                                                                     |
| Databases                                                                | `db/audit`, `db/main` (0001 to 0004), `db/front` (0001 to 0003)                                                                                                                                                                                                                                                      |
| Not built at all                                                         | web apps (portal, office UI, marketing site), SMS and email providers, M-Pesa adapter, document upload and scanning, ledger posting from the business flow, loan and service import handlers, role-assignment screens and maker-checker approvals, audit checkpoint scheduler and KMS signer, Docker, CI, deployment |

Architecture in one paragraph: three PostgreSQL databases (Front for the public side, Main for the business and ledger, Audit for the tamper-evident log). The public side never reaches Main; a worker **pulls** committed submissions, re-verifies their hash, imports them idempotently into Main, and projects results back to the customer's view through an outbox. Staff sign in through a zero-trust gateway (Cloudflare Access style); the office API verifies the gateway token and keeps its own server-side session. Permissions are data (roles, levels, limits, scopes) checked by one engine. Everything security-relevant is enforced in the database as well as in code.

## Decisions

Signed by the owners: only D-14 (Next.js with a Fastify API) and D-18 (PWA first). Everything else in `docs/planning-md/04-...` is a **proposal** the code is built on. D-20 (Kenya lending licence gate), D-21 (eTIMS tax invoicing), D-22 (company-owned repository) were added by Claude and are open.

## Standing rules from the owner (apply to every reply)

1. **Every release is a zip named `v1.0.N`** (next is v1.0.20) **attached with the file-sharing tool** (present_files), with a PowerShell push block. Verify a zip by unzipping it in a clean folder and running the checks there before attaching. An unattached zip is not delivered (log entry 0013).
2. Prefer **Word or PDF** for documents. **No calendar dates in documents**: write periods, phases, releases.
3. **Research first** (web search for anything current: versions, advisories, provider APIs), then think, then implement.
4. **Be honest.** Test claims. When something passes first time, try to break it (the weakening pass below). Say plainly what is not done or not verified. **Never invent numbers**; measure them with a command.
5. **Short, plain, direct replies.** No padding. At most one question per reply, only when truly blocked. Do not wait for "continue": keep working until the budget ends.
6. **Do not touch money figures for the owner's coursework** (no costing, savings, ROI, NPV or payback numbers).
7. Preferences: **glassmorphism** UI (glass for atmosphere, solid surfaces for money, forms and tables), **Next.js** as the main framework, **speed, scalability and optimisation**, **unused JavaScript must not add load time** (measure what each page actually ships; Next.js 16 no longer prints First Load JS, so a measuring script is needed again), **fully dynamic, data-driven code where applicable** (forms, roles, state machines and settings are tables, not branches), cryptographic chaining is liked.
8. **Keep the build log:** every meaningful change gets an entry in `docs/log/` (`pnpm log "name"`), written after verification, stating only what was run. `pnpm check` enforces its shape.

## The working method (follow it)

1. Research the unknowns; note sources.
2. Write the code and tests together. Tests must try to **break** the behaviour: hostile input, races (many callers at once), crashes between steps, tampering as the database owner, privileges as the real login roles.
3. **Weakening pass:** for each safeguard, deliberately weaken the code or SQL (one change at a time) and confirm a test fails. `scripts/sandbox/mutgen.py FILE "TEST COMMAND" weakenings.json` does this. A survivor is either an _equivalent_ weakening (something else still blocks it: say so) or a **test gap** (add a test, rerun).
4. Write the log entry (problems found, causes, fixes, counts).
5. `pnpm check`, `pnpm test:db`, zip, **clean-unzip verification** (`scripts/sandbox/clean-verify.sh ZIP`), attach, give the git command.

## Lessons that cost time (do not repeat)

- **Prettier reflows code.** A scripted text replacement that anchors on pre-format text silently does nothing. After a format, re-read the real text, or edit by line range, and **verify the edit landed** (grep). This caused three bugs (entries 0003, 0009, 0020).
- In the sandbox, **PostgreSQL stops between commands**: start it inside every command that needs it (`scripts/sandbox/pgup.sh`). A "skipped" test run usually means it was down.
- **Background processes:** a backgrounded subshell keeps the tool's output pipe open and hangs for 300 seconds. Redirect the whole subshell (`( ... ) > log 2>&1 < /dev/null &`). **Never `pkill -f` or `ps | grep` a pattern that appears in your own command line**; it kills your own shell. Use `fuser -k PORT/tcp` or a script file.
- A single tool command is limited to 300 seconds; run long suites per package.
- **Numbers in documents come from a command**, never memory (entry 0010).
- A test that "passes" with zero rows affected proves nothing: assert the resulting state.
- `pg_has_role()` is true for any superuser; use real membership. `ON CONFLICT (...)` needs read access. PostgreSQL regex repetition is capped at 255. PostgreSQL's `timestamptz` cast accepts words like `tomorrow`. Text cannot contain NUL (use `bytea` separators).
- Fastify binds an error handler when a route is created; set `mapError` before routes. Fastify validates schemas **before** any wrapper: validation now runs inside the wrapper, after authentication.

## Rebuilding the working environment (the sandbox is wiped between sessions; only uploaded files survive)

```
apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y postgresql postgresql-contrib
corepack enable && corepack prepare pnpm@12.23.0 --activate          # Node 22.22 or later is required (it runs TypeScript directly)
unzip vX.zip && cd platform && pnpm install
cp scripts/sandbox/pgup.sh ~/pgup.sh && chmod +x ~/pgup.sh && ~/pgup.sh
su postgres -c "psql -c \"alter user postgres password 'postgres'\""
echo "TEST_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres" > .env
pnpm check && pnpm test:db      # expect green
```

`scripts/sandbox/pgup.sh` expects PostgreSQL 16 under Debian's `pg_ctlcluster 16 main`.

## What to do next, in order

1. **The office web app and customer portal** (item 3 below). The office API is done (log entry 0022).
2. **Owner steps to ask for (with exact written instructions from Claude):** a Cloudflare Access application for the back office (team domain, application tag); an SMS and email provider; Safaricom Daraja sandbox credentials. The repository exists.
3. **Customer and office web apps** in Next.js (use the latest 16.5.x patched release; the December security release fixed ten advisories; avoid `use cache`, `unstable_cache`, Edge routes and image optimisation). Forms are drawn from `describe(FORMS.x)`; the office UI reads `GET /v1/me` to show only permitted actions. Re-create the JavaScript budget measuring script and enforce budgets.
4. **Payments:** research Daraja's current callback format first, then the M-Pesa adapter for `POST /v1/webhooks/:provider/:key` and the payment inbox processing; ledger posting needs the posting templates (`[CONFIRM]`).
5. Loan and service import handlers (loans only after the lending licence gate, D-20), documents upload and scan, role-assignment routes with two-person approval for access changes, audit checkpoint scheduling with a KMS signer, retention and deletion schedules.
6. Docker, CI, deployment notes; the edge proxy must set `x-forwarded-for` and the APIs must list only that proxy in `TRUST_PROXY`.
7. The owner's **coursework** (below).

## The owner's coursework (Job A), unresolved

A lecturer's handwritten note "AttachLink Project" asks for a document with **Chapter 2 (analysis: feasibility evaluation)** and **Chapter 3 (3.1 system requirements, functional and non-functional; 3.2 diagrams: use case, flow charts, structure, UML class, deployment, data diagrams, ER, graphical interfaces, sequence, component)**, softcopy by email on "Friday 4th" (4 December passed; the owner never gave a new deadline). Skip all money items (financial feasibility, costing, savings, ROI, NPV, payback). Treat "AttachLink" as this platform unless told otherwise; keep the title in one editable line. The requirements text exists (`docs/planning-md/02-...`, non-functional NF-01 to NF-13). The 25 diagrams and 9 screenshots from the earlier line are **not in this repository**; ask the owner for the earlier zip or regenerate them. Deliver **one Word file and one PDF**. Ask the owner for the new deadline before spending effort on it.

## Repository

https://github.com/Kuthita-Richard/Babu-Tech.git. The owner works in Windows PowerShell: give one full block to paste with every release zip, which mirrors the zip into the clone and pushes.

## Git

The repository has not been created yet. First time (replace the URL; per the charter the repository should belong to the company organisation, a personal one may be a temporary start):

```
git init -b main && git add -A && git commit -m "vX.Y.Z: message" && git tag vX.Y.Z && git remote add origin <url> && git push -u origin main --tags
```

Afterwards: `git add -A && git commit -m "..." && git tag vX.Y.Z && git push origin HEAD --tags`.
