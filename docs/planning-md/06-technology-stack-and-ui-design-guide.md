Company Business Platform: Loans, Car Hire and Software Services

Prepared by: Beyond (richardkuthita.com) · Version 0.4 (draft for review) · Period: Whole project (Phases 0 to 9)

# 1. Decision summary

The stack is TypeScript end to end. Next.js builds every user interface. Fastify provides the customer API and the back-office API. PostgreSQL holds the data. This guide records the choices, the rules that keep them safe, the deployment pattern, the performance approach, and the glassmorphism design system.

| **Decision**            | **Choice**                                                                                                               | **Status**                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| Language                | TypeScript everywhere, with shared schemas                                                                               | Decided                                 |
| UI framework            | Next.js (App Router) for the marketing site, customer portal, and back-office UI                                         | Decided                                 |
| Back-office API         | Fastify with schema-validated routes                                                                                     | Decided                                 |
| Customer API            | Fastify, versioned and described with OpenAPI, shared by the portal and any mobile app, reaching only the Front database | Recommended (D-19)                      |
| Mobile channel          | PWA first, then an Expo (React Native) customer app                                                                      | Decided (D-18)                          |
| Databases               | PostgreSQL: Front, Main, and a small audit store                                                                         | Recommended                             |
| Back-office UI delivery | Next.js static export (client-rendered), so the back office runs no Next.js server                                       | Assumption to confirm in Phase 1 (D-15) |
| Worker                  | Plain Node process for importer, projector, queue, reconciliation, and audit verification                                | Recommended                             |
| Hosting pattern         | Web UIs on a CDN or Vercel; APIs, worker, and databases in private containers (section 4)                                | Open (D-16)                             |
| Data access layer       | Drizzle or Kysely with reviewed SQL migrations                                                                           | Open (D-17)                             |

Why this shape: the public portal is the most exposed part, so it holds no database code at all. It is a thin UI over the customer API, and the Front database stays private. The back office, which holds the money and the permissions, has no Next.js server functions. Its only server surface is a conventional JSON API behind the zero-trust gateway. Every customer channel (website, PWA, and later the mobile app) uses the same customer API.

# 2. Repository layout

One monorepo (pnpm workspaces with Turborepo or Nx).

> repo/
>
> apps/
>
> marketing/ Next.js, static export, no server functions
>
> portal/ Next.js App Router, a thin UI over the customer API (no database code), installable as a PWA
>
> office-ui/ Next.js static export, client-rendered
>
> customer-api/ Fastify API for the portal and the mobile app, reaches the Front database only
>
> office-api/ Fastify API, reaches the Main database only
>
> worker/ Node process: importer, projector, queue, reconciliation, verifier
>
> mobile/ Expo (React Native) customer app, later phase
>
> packages/
>
> domain-\*/ loans, rentals, services, ledger, identity, permissions, audit
>
> db-front/ Front database client and migrations
>
> db-main/ Main database client and migrations
>
> contracts/ shared schemas: commit payloads and API types
>
> api-client/ typed client generated from the customer API's OpenAPI document
>
> ui/ design system: tokens and glass components
>
> config/ lint, TypeScript, and test configuration

Boundary rules, enforced in CI:

- marketing, portal, office-ui, and mobile import no database package. customer-api imports only db-front, office-api only db-main, and the worker both, each with its own limited role.

- marketing and office-ui contain no server code.

- No secret is ever placed in a NEXT_PUBLIC\_ variable.

- Domain packages hold the business rules. Next.js handlers and Fastify routes are thin adapters.

# 3. Technology by layer

| **Layer**          | **Choice**                                                                            | **Notes**                                                                              |
| ------------------ | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Marketing site     | Next.js static export on a CDN                                                        | No database, no server functions                                                       |
| Customer portal    | Next.js App Router, server-rendered, installable as a PWA                             | A thin UI that calls the customer API. No database access                              |
| Customer API       | Fastify, TypeScript, schema-validated routes, OpenAPI                                 | Serves the portal and the mobile app. Front database only                              |
| Back-office UI     | Next.js static export with TanStack Table, React Hook Form, Zod                       | Served by the API container behind the gateway                                         |
| Back-office API    | Fastify, TypeScript, schema-validated routes                                          | Permission engine and business rules via domain packages                               |
| Worker             | Node process                                                                          | Importer, projector, queue consumers, reconciliation, audit verifier                   |
| Mobile app (later) | Expo (React Native) with Expo Router                                                  | Calls the customer API. Shares schemas, the API client, and design tokens, not screens |
| Queue              | Postgres-backed queue (such as pg-boss or Graphile Worker)                            | No extra Redis, fits the lease design                                                  |
| Customer sign-in   | One-time codes and passkeys, via an in-app library or a self-hosted identity provider | Separate from staff identity                                                           |
| Staff access       | Zero-trust gateway with passkeys or hardware keys                                     | As in the Security Plan                                                                |
| Files              | S3-compatible private storage, signed URLs, malware scanning                          | No public buckets                                                                      |
| Payments           | M-Pesa Daraja behind a provider interface; others can be added                        | Callbacks stored raw in the payment inbox                                              |
| Messaging          | SMS provider (such as Africa's Talking) and transactional email with SPF, DKIM, DMARC | Templates and delivery logs                                                            |
| Styling            | Tailwind CSS with shadcn/ui and Radix primitives                                      | Glass tokens in section 9                                                              |
| Observability      | Structured logs (pino), OpenTelemetry or Sentry                                       | Request IDs everywhere                                                                 |
| CI/CD              | GitHub Actions                                                                        | Section 10                                                                             |

# 4. Deployment pattern

| **Component**                | **Where**                                                  | **Network and access**                                                                               |
| ---------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Marketing site               | CDN or static host (Vercel is fine)                        | Public, no database                                                                                  |
| Customer portal UI           | CDN, Vercel, or containers                                 | Public. Calls the customer API and holds no database credentials                                     |
| Customer API                 | Container on a private network with a public entry point   | Reaches only the Front database                                                                      |
| Back-office API and UI files | Container on a private network                             | Reachable only through the zero-trust gateway                                                        |
| Worker                       | Container on the same private network                      | Outbound connections only, including to Front                                                        |
| Databases                    | Managed PostgreSQL, separate instances, no public endpoint | Front reachable only from the customer API and worker. Main only from the back-office API and worker |

**Why this is simpler.** Because the portal holds no database code, the Front database can stay fully private. No fixed outbound IPs or IP allow-lists are needed for serverless functions, and the serverless connection-exhaustion problem does not arise: the two Fastify APIs and the worker are long-running servers with small in-process pools.

**Hosting facts to keep in mind**

- Plan features such as private networking vary between providers. Plan prices were not compared in this guide. Check them before committing (D-16).

- On Vercel, outbound IPs are dynamic by default, and fixed IPs and private networking are plan-dependent. This only matters if a serverless function ever needs database access, which this design avoids.

- Never expose the Main database to serverless hosting.

**Self-hosting Next.js (if the portal runs in containers): what to handle**

- Share the same Server Functions encryption key across all instances.

- Configure a cache handler if running several instances. Authenticated pages stay dynamic and never use a shared cache.

- Use deployment identifiers and keep old assets briefly to avoid version skew during rolling deploys.

- Install sharp for image optimization.

- Build one Docker image and promote it through environments with runtime variables. Use a multi-stage, non-root image (the UNSHUR Dockerfile is a good starting point).

# 5. Next.js rules

1.  **API client layer.** The portal has no database access. Server components and server actions call the customer API through one server-only client layer that attaches the session, handles errors, and returns minimal data. Only that layer reads environment variables.

2.  **Every server action and route handler is a public endpoint.** Each one checks identity, checks permission, and validates input with Zod. Page-level authentication does not cover them.

3.  **proxy.ts (formerly middleware) is never the only authorization.** Use it for redirects and early filtering. The data layer makes the real decision.

4.  **No server functions on the marketing site or the back-office UI.** Static export removes that attack surface.

5.  **Narrow origins.** Keep the allowed origins for server actions tight, and set CSP and the other security headers in the Next.js configuration.

6.  **Never cache user data.** Authenticated pages are dynamic. Private responses never go to a shared cache.

7.  **Import guards.** Keep database packages out of the marketing site, portal, back-office UI, and mobile app, and enforce the boundary rules from section 2 in CI.

8.  **Heavy work stays in the worker.** Request handlers do not run imports, reconciliation, or long jobs.

9.  **Patch fast.** Follow section 11.

# 6. Fastify rules

1.  **Schema on every route.** Validate body, params, query, and headers with TypeBox or Zod through a type provider. Reject unknown fields. Generate the OpenAPI document and the typed client for the back-office UI from the same schemas.

2.  **Plugin per module.** Use Fastify's encapsulation so each domain module registers its own routes and decorators.

3.  **Authentication and permissions as hooks.** A pre-handler loads the session, and a permission hook checks module.action, record scope, and field rules. The domain layer repeats the check on the data it returns.

4.  **Security plugins.** Helmet for headers, a rate limiter (strict on login, lookups, and approvals), and CSRF protection for cookie sessions. For the back-office API, CORS is off because the UI and API share one origin. For the customer API, browser code calls it through the portal's server layer, and CORS allows only the portal's origin if it is needed at all.

5.  **Cookies. Secure, HttpOnly, SameSite=Strict, with the \_\_Host- prefix where possible. Sessions are stored server-side: customer sessions in the Front database, staff sessions in Main.**

6.  **Proxy and limits.** Configure trust proxy correctly behind the gateway. Set body size limits and request timeouts.

7.  **Errors and logs.** One central error handler that never leaks stack traces. Structured pino logs with request IDs and redaction of secrets and personal data.

8.  **No Express compatibility layer.** Do not use the Express compatibility plugin. It has had a published security advisory.

9.  **Operations.** Health and readiness endpoints, graceful shutdown, and backpressure protection.

10. **Stay current.** Keep Fastify and every plugin on the latest patch release.

11. **Customer API specifics.** Version routes (v1), keep old versions working for a defined period, and expose a minimum-app-version check. The web portal holds the session on its server side. The mobile app uses OAuth 2.0 with PKCE tokens. The customer API is the public entry point, so it gets the strictest rate limits and sits behind a WAF.

# 7. Data layer and database practices

- **Migrations are reviewed SQL.** Constraints, roles, row-level security, and triggers live in SQL. Drizzle or Kysely provides typed queries on top.

- **Default-deny.** Where row-level security is used, it is default-deny with deliberate policies. No public key reads anything.

- **Constraints do the hard work.** An exclusion constraint prevents overlapping bookings. Triggers block updates and deletes on ledger tables.

- **Connection pooling.** The two Fastify APIs and the worker are long-running, so each instance keeps a small in-process pool sized as the database's connection cap divided by the number of instances. If a serverless function ever needs database access, use a pooler in transaction mode with prepared statements disabled.

- **Direct connections where needed.** Transaction-mode poolers do not support advisory locks or LISTEN/NOTIFY. The worker, queue, and migrations use direct or session connections.

- **Ledger design for scale.** Posted rows are insert-only. High-traffic accounts such as the company bank account do not keep a running balance in a single row. Derive balances from entries or periodic snapshots, and use sub-accounts per payment provider and branch. A nightly job re-derives every balance and alerts on any difference.

- **Queries.** Index for the real access paths, use keyset pagination for long lists, avoid N+1 patterns, and review slow queries with query statistics.

# 8. Performance and scalability

**Proposed budgets (to confirm after load profiling)**

| **Area**                   | **Target**                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------------- |
| Public pages               | Largest contentful paint under 2.5 seconds, interaction latency under 200 ms, no layout shift |
| Glass effects              | At most 2 to 3 blurred elements per mobile viewport, blur 6 to 8 px on mobile                 |
| Back-office common screens | 95th-percentile server time under 300 ms                                                      |
| Typical database queries   | 95th percentile under 50 ms                                                                   |
| Payment callbacks          | Acknowledge immediately, process in the worker                                                |
| Reports and reconciliation | Run off-peak on a read replica or reporting schema                                            |

**Scale-up ladder.** Volumes are assumed modest and confirmed in discovery question P-04. Move down the list only when measurements demand it.

1.  Fix queries and indexes.

2.  Add or tune the connection pooler.

3.  Cache public, non-user data only.

4.  Move reports to a replica and precompute daily aggregates.

5.  Partition large append-only tables (ledger entries, audit log) by month.

6.  Move heavy work into queues.

7.  Only then consider sub-account sharding or batching for hot accounts.

**Load tests (k6)** cover booking contention on one vehicle, payment callback bursts with duplicates, an import backlog, and heavy report queries. Run them against staging before each go-live.

# 9. UI design system: glassmorphism

**Principle: glass for atmosphere, solid for anything that matters.** Glass adds depth and a modern feel. Reading, deciding, and money screens stay solid and high-contrast.

| **Surface**     | **Glass**                                                              | **Solid**                                                           |
| --------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Public site     | Hero, navigation bar, feature cards over a gradient or mesh background | Body text blocks, forms                                             |
| Customer portal | Shell (top bar, side menu), summary cards, status timeline             | Inputs, tables, payment, consent, and signature screens             |
| Back office     | Sidebar, modals and drawers, KPI tiles                                 | Data tables, ledgers, approval forms, anything staff read for hours |

**Rules**

- **Contrast.** Body text 4.5 to 1, large text and interface components 3 to 1. Place glass over gradients you control, never over photographs.

- **Blur and opacity.** Roughly 10 to 16 px blur at 0.6 to 0.8 opacity on desktop. On mobile, 6 to 8 px and at most 2 or 3 glass elements per viewport. Never animate the blur.

- **Reduced transparency.** The browser setting is not supported everywhere. Ship an in-app "Reduce transparency" toggle saved in the account, and respect the contrast preference too.

- **No glass behind amounts, approvals, consent, or signatures.**

- **Do not rely on colour alone.** Status uses icon and text as well as colour.

- **Motion.** Honour the reduced-motion preference.

**Starter CSS**

> .glass { background: rgb(255 255 255 / 0.85); }
>
> @supports (backdrop-filter: blur(1px)) {
>
> .glass {
>
> background: rgb(255 255 255 / 0.65);
>
> backdrop-filter: blur(12px) saturate(1.4);
>
> -webkit-backdrop-filter: blur(12px) saturate(1.4);
>
> border: 1px solid rgb(255 255 255 / 0.25);
>
> }
>
> }
>
> @media (prefers-reduced-transparency: reduce) {
>
> .glass { background: rgb(255 255 255 / 0.95); backdrop-filter: none; }
>
> }
>
> \[data-reduce-transparency="true"\] .glass {
>
> background: rgb(255 255 255 / 0.95); backdrop-filter: none;
>
> }

**Components and tokens**

- Design tokens for glass alpha, blur, border, solid surfaces, text, and status colours, in light and dark themes.

- A GlassCard, GlassPanel, GlassNav, and GlassDrawer built on accessible primitives, plus solid variants of each for dense screens.

- Everything documented in Storybook, with visual regression tests.

- An automated contrast test that checks text on glass against the lightest and darkest background in each theme.

- axe and Lighthouse checks in CI.

# 10. Quality toolchain

| **Purpose**                          | **Tools**                                                                          |
| ------------------------------------ | ---------------------------------------------------------------------------------- |
| Unit and domain tests                | Vitest                                                                             |
| Ledger invariants                    | fast-check (property-based)                                                        |
| Integration with a real database     | Testcontainers for PostgreSQL                                                      |
| End-to-end journeys                  | Playwright                                                                         |
| Mobile device journeys (later phase) | A device-testing tool such as Maestro or Detox, plus a low-end Android test device |
| Permission matrix                    | Generated tests for every role, action, and scope                                  |
| Load tests                           | k6                                                                                 |
| Accessibility and performance        | axe, Lighthouse CI, bundle analyzer                                                |
| Component documentation              | Storybook                                                                          |
| Security checks in CI                | Dependency audit, secret scanning (such as gitleaks), container scanning           |
| Dependency updates                   | Renovate or Dependabot with automatic pull requests                                |

# 11. Patch and dependency policy

Recent security history shows why this matters. Next.js and React have had a critical remote-code-execution flaw in server function handling and several authorization bypasses in middleware or proxy logic. Other frameworks have had comparable issues. The defence is containment plus speed.

- Critical security advisories for Next.js, React, Fastify, plugins, the database driver, and (once the app exists) Expo, React Native, and their native modules are applied within 24 to 48 hours. Other updates are reviewed weekly.

- Versions are pinned and lockfiles committed. Automated pull requests run the full test suite and a staging smoke test.

- Advisory alerts are enabled on the repository, and one named person watches them.

- A WAF rule set sits in front of the public apps.

- Every release keeps a rollback path (Development Outline, section 8). A patch drill is rehearsed in Phase 6.

- Generate and store a software bill of materials for each release.

# 12. Mobile channel

**Path:** PWA first, then an Expo customer app (D-18). The app is an alternative to browsing, with the same functions as the portal.

## 12.1 PWA (Phase 2)

The portal becomes installable on the home screen, with a manifest and a service worker for offline viewing of statements and bookings. Push notifications work where the platform supports them. This adds only a few days of work to the portal.

## 12.2 Expo customer app (Phase 9, optional)

- **Functions:** sign-in with biometrics, car search and booking with deposit payment, loan application with camera ID capture, repayments and statements, project progress and invoices, documents, push notifications, consent and data requests.

- **What is shared:** Zod schemas and contracts, the generated API client, pure functions (pricing, schedule display), and design tokens.

- **What is not shared:** screen components. The web and native interfaces differ, so each gets its own. Solito is available later if navigation sharing becomes worthwhile.

- **Routing:** Expo Router for the app.

## 12.3 Customer API for mobile

- Versioned routes and a minimum-app-version check, so old app versions keep working for a defined period and can be forced to update.

- OAuth 2.0 with PKCE through the system browser, short-lived access tokens, rotating refresh tokens, and storage in the platform's secure store.

- Biometric unlock, and step-up authentication before payments and sensitive changes.

- Play Integrity and App Attest verdicts verified on the server, with a fresh nonce for sensitive actions.

- Certificate pinning only with a backup pin and a rotation plan. No secrets in the app bundle.

- Push messages carry no sensitive details.

## 12.4 Permissions and store rules

- The app requests camera access for document capture only. It does not request photo library, contacts, location, or call-log access.

- If the app includes loans, store policies apply. Google Play requires a financial features declaration, the Finance category, and cost disclosures (repayment period, maximum APR, a representative total-cost example). Some countries also require licence documentation. Google Play also limits short-term loans and high APRs. Apple limits the maximum APR including fees and requires repayment terms longer than 60 days, and expects a support page, a privacy policy that names the lender, and a verified email domain that matches the company.

- Read the live policy text before submitting, because these rules change and differ by country.

- Option: launch car hire and software services in the app first, and add lending after licences are confirmed.

## 12.5 Glass on mobile

Share the design tokens and give each platform its own blur component. Test on low-end Android phones, keep few blurred layers per screen, and offer the same Reduce transparency setting.

## 12.6 Testing and release

Device matrix, offline and push behaviour, the OWASP MASVS checklist, a mobile penetration test, staged rollout, crash reporting, and a support process.

# 13. Open items

| **ID** | **Item**                                                                                                    | **Needed by**                        |
| ------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| D-15   | Confirm that the back-office UI works as a client-rendered static export, or choose a Next.js server for it | Phase 1                              |
| D-16   | Hosting pattern and plans (prices to be compared)                                                           | Phase 0                              |
| D-17   | Drizzle or Kysely as the typed query layer                                                                  | Phase 1                              |
| D-18   | Mobile channel: PWA first, then an Expo customer app (decided)                                              | PWA in Phase 2; app in a later phase |
| D-19   | Customer API shape, versioning policy, and mobile token model                                               | Phase 1                              |
| P-04   | Expected volumes, to size infrastructure and confirm the budgets                                            | Phase 0                              |
| P-10   | Smartphone share, operating systems, and connectivity of customers                                          | Phase 0                              |
