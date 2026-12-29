Company Business Platform: Loans, Car Hire and Software Services

Prepared by: Beyond (richardkuthita.com) · Version 0.4 (draft for review) · Period: Whole project (Phases 0 to 9)

# 1. Purpose and scope

This document describes the proposed architecture for a hybrid platform: an internal business management system for the owners and staff, and a customer-facing website and portal for the company's three lines of business (loans, car hire, and software development services). It explains the structure, components, data flow, access boundaries, technology direction, delivery phases, and risks. Detailed requirements and data design are in the Requirements & Data Specification. Security controls are in the Security, Privacy & Operations Plan. Open questions are in the Discovery Checklist & Decision Log.

# 2. Business context

| **Line**          | **What the system must support**                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Loans             | Application, identity and affordability checks, approval, disbursement, repayment, arrears and collections, regulatory reporting |
| Car hire          | Fleet records, availability and bookings, pickup and return inspections, deposits, fines and tolls, maintenance, insurance       |
| Software services | Enquiries, proposals, statements of work, projects, milestone and retainer invoicing, support                                    |
| Corporate         | Licences, registrations, insurance, tax deadlines, contracts, asset register, with expiry reminders                              |

Customers need to reach the company, verify themselves, request services, and follow progress. Staff need to review, approve, and run the business. Money from all three lines must land in one set of books.

# 3. Architecture principles

1.  **Separate the doors, share the truth.** Public and staff entry points are deployed separately. Business rules and the ledger exist once.

2.  **The back office is never reachable from the public internet.** Staff reach it through a zero-trust access layer.

3.  **Public input is untrusted.** Everything that arrives from outside is validated, size-limited, scanned, and escaped before staff see it.

4.  **One defined crossing.** Data moves between the two databases only through one audited path, always initiated from the back-office side.

5.  **One ledger.** Posted entries are never edited or deleted. Corrections are offsetting entries.

6.  **Least privilege.** Every component and person gets only the access they need. Staff access is granted module by module, with levels and record scopes (see the Requirements & Data Specification, section 7).

7.  **Assume the attacker knows the design.** Secrecy is never the control. Keys, access rules, and monitoring are.

8.  **Start as a modular monolith.** Extract a service only when a module genuinely needs independent scaling or ownership.

9.  **Reconcile to external truth.** Ledger totals are checked against bank, mobile-money, and provider statements.

10. **Foundation first.** Identity, ledger, payments, documents, notifications, and audit are built before the business modules.

# 4. System overview

Three surfaces: the public website (marketing and information), the customer portal (logged-in customers), and the back office (staff and owners).

Two databases: the **Front database** (intake and customer view) and the **Main database** (system of record).

Customer channels: the website and portal, an installable PWA, and later an optional Expo mobile app. Every customer channel uses the same customer API.

> Internet
>
> \|
>
> Public site · Customer portal · Customer API
>
> \|
>
> FRONT DATABASE (intake + customer view) \<- the only database the public side can reach
>
> ^ \|
>
> \| \| connections always start from the back-office side
>
> \| v
>
> Importer / projector (back-office zone)
>
> \|
>
> MAIN DATABASE (system of record) \<- reachable only from the back-office zone
>
> ^
>
> Back-office app (staff and owners, via zero-trust access)

# 5. Components

| **Component**              | **Responsibility**                                                                                                       | **Exposure**                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Public website             | Marketing pages for each line, listings, lead and enquiry forms                                                          | Public                                                             |
| Customer portal (Next.js)  | UI for sign-in, requests, tracking, payments, documents, and notifications. Installable as a PWA. Holds no database code | Public                                                             |
| Customer API (Fastify)     | Versioned API used by the portal and any mobile app. Token-based sign-in for mobile. Reaches only the Front database     | Public (customer login)                                            |
| Front database             | Customer accounts, drafts and submissions, consent records, payment inbox, portal view                                   | Private network; reached only by the customer API and the importer |
| Private file store (front) | Uploaded documents in quarantine                                                                                         | Private; signed URLs only                                          |
| Importer and projector     | Pulls committed submissions, validates, imports, pushes status updates                                                   | Back-office zone; outbound connections only                        |
| Back-office UI             | Next.js static export (client-rendered): review queues, approvals, fleet and project desks, finance, reports, admin      | Served only behind the zero-trust access layer                     |
| Back-office API (Fastify)  | Schema-validated JSON API, permission checks, business rules, ledger posting                                             | Zero-trust access only                                             |
| Main database              | Customer master, loans, ledger, rentals, projects, approvals, staff, corporate records                                   | Back-office zone only                                              |
| Ledger service             | Double-entry posting, payment reconciliation, invoices                                                                   | Internal                                                           |
| Audit store                | Append-only audit log and hash-chain checkpoints                                                                         | Write-only for apps; read by an independent verifier               |
| Notification service       | SMS and email, templates, delivery logs, opt-outs                                                                        | Internal                                                           |
| Access layer               | Identity-aware gateway in front of the back office                                                                       | Public edge with strong authentication                             |

# 6. The two-database model and the link

The Front database holds everything needed to reach out to customers and verify them: accounts, enquiries, applications and booking requests, verification results, consent records, and a read-only view of status and balances. The Main database holds the business itself and is the only source of truth.

A customer's information moves from Front to Main when a **commitment event** occurs (for example an accepted loan offer, a paid booking deposit, or a signed proposal). The importer then validates and imports it, creates a link between the two customer IDs, and staff approve inside Main. Rules, states, and table designs are in the Requirements & Data Specification, section 8.

# 7. Domain modules and where they live

| **Module**          | **Front database**                                | **Main database**                                 |
| ------------------- | ------------------------------------------------- | ------------------------------------------------- |
| Identity and access | Customer accounts and sessions                    | Staff accounts, roles, approvals                  |
| Customers           | Draft profile, verification status                | Customer master, final KYC records                |
| Loans               | Applications, offers, uploads                     | Loan accounts, schedules, collections             |
| Car hire            | Listings, availability snapshot, booking requests | Fleet master, contracts, inspections, fines       |
| Software services   | Enquiries, requested proposals                    | Clients, SOWs, projects, time, milestones         |
| Payments and ledger | Raw payment callbacks (inbox)                     | Ledger, posted payments, reconciliation, invoices |
| Documents           | Quarantined uploads                               | Signed agreements, verified documents             |
| Corporate records   | None                                              | Licences, insurance, tax calendar, assets         |
| Audit               | None                                              | Audit chain and checkpoints                       |

# 8. Hostnames and access

| **Hostname**        | **Purpose**                                    | **Exposure**                                                |
| ------------------- | ---------------------------------------------- | ----------------------------------------------------------- |
| example.com and www | Marketing site                                 | Public; no login; no database access                        |
| app.example.com     | Customer portal (and PWA)                      | Public; customer login                                      |
| api.example.com     | Customer API for the portal and the mobile app | Public; session or token authentication; strict rate limits |
| office.example.com  | Back office                                    | Zero-trust access only                                      |

Rules:

- The back office has its own certificate. It does not share a wildcard key with public servers.

- Cookies are host-only, with Secure, HttpOnly, and the \_\_Host- prefix. No cookie is scoped to the parent domain.

- No per-business subdomains. Use paths inside the portal.

- Keep a DNS inventory, and delete a record before retiring the service it points to, to prevent subdomain takeover.

- Keep CSRF protection on everywhere, because subdomains of one domain count as the same site.

# 9. Key flows

**Loan**

1.  The customer creates an account, completes the application, and uploads documents in the portal (Front).

2.  Automated checks verify phone, email, and identity data, and the results are stored.

3.  The customer accepts the offer. The submission is committed and locked, with a hash of what was accepted.

4.  The importer validates and imports into Main and links the customer IDs.

5.  Staff review and approve under the approval rules. High-value steps need two people.

6.  The agreement is signed, disbursement is posted to the ledger, and status flows back to the portal.

7.  Repayments arrive as payment callbacks, are confirmed with the provider, and post to the ledger and the loan schedule.

**Car hire**

1.  The customer searches availability and places a hold (Front).

2.  The deposit payment is confirmed and the booking is committed.

3.  Staff approve and assign a vehicle. The final availability check runs against Main.

4.  Pickup and return inspections with photos are recorded in Main. The deposit is released or claimed.

**Software services**

1.  A visitor submits an enquiry and staff qualify it.

2.  A proposal and then a statement of work are issued and accepted (commit).

3.  A project is opened in Main with milestones. Invoices post to the ledger and the portal shows progress.

**Payment callbacks**

1.  A provider callback reaches the public side and is stored raw in the payment inbox.

2.  The back office confirms it with the provider's status query and posts it idempotently.

3.  A nightly reconciliation compares the ledger with provider and bank statements.

# 10. Technology direction

The full rationale, rules, and design system are in the Technology Stack & UI Design Guide.

| **Decision**            | **Direction**                                                                                | **Status**                     |
| ----------------------- | -------------------------------------------------------------------------------------------- | ------------------------------ |
| Language and repository | TypeScript monorepo with shared schemas                                                      | Decided                        |
| UI framework            | Next.js (App Router) for the marketing site, customer portal, and back-office UI             | Decided                        |
| Back-office API         | Fastify with schema-validated routes; business rules in domain packages                      | Decided                        |
| Customer API            | Fastify customer API (versioned, OpenAPI) used by the portal and any mobile app              | Recommended                    |
| Mobile channel          | PWA first; Expo (React Native) customer app later                                            | Decided (D-18)                 |
| Back-office UI delivery | Next.js static export, client-rendered, so the back office runs no Next.js server            | Assumption to confirm (D-15)   |
| Worker                  | Plain Node process for importer, projector, queue consumers, reconciliation, audit verifier  | Recommended                    |
| Architecture style      | Modular monolith in one repository, with separate deployable apps                            | Recommended                    |
| Databases               | PostgreSQL for Front and Main on separate instances, plus a small audit store                | Recommended                    |
| Data access             | Drizzle or Kysely with reviewed SQL migrations                                               | Open (D-17)                    |
| Queue between databases | Postgres-backed job queue with leases and idempotent handlers                                | Recommended                    |
| Staff access            | Hosted identity-aware zero-trust service with MFA and passkeys                               | To confirm with hosting choice |
| Staff permissions       | Module-based roles, levels, and record scopes enforced on the server                         | Recommended                    |
| Customer sign-in        | Email or phone with one-time code; passkeys as an option                                     | To confirm                     |
| UI design               | Tailwind CSS with shadcn/ui and a glassmorphism design system that keeps money screens solid | Recommended                    |
| File storage            | Private buckets, signed URLs, malware scanning                                               | Recommended                    |
| Backups                 | 3-2-1 with an immutable copy, point-in-time recovery, scheduled restore tests                | Recommended                    |
| Audit integrity         | Hash chain with signed checkpoints anchored externally                                       | Recommended                    |

## 10.1 Deployment pattern

| **Component**                | **Where**                                                  | **Network and access**                                                                               |
| ---------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Marketing site               | CDN or static host                                         | Public, no database                                                                                  |
| Customer portal UI           | CDN, Vercel, or containers                                 | Public. Calls the customer API and holds no database credentials                                     |
| Customer API                 | Container on a private network with a public entry point   | Reaches only the Front database                                                                      |
| Back-office API and UI files | Container on a private network                             | Reachable only through the zero-trust gateway                                                        |
| Worker                       | Container on the same private network                      | Outbound connections only                                                                            |
| Databases                    | Managed PostgreSQL, separate instances, no public endpoint | Front reachable only from the customer API and worker. Main only from the back-office API and worker |

Because the portal holds no database code, the Front database can stay fully private, and no IP allow-listing of serverless functions is needed. Plan features and prices are to be compared before committing (D-16).

# 11. Delivery plan

| **Phase**                                           | **Scope**                                                                                                                          | **Exit criteria**                                      |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 0\. Discovery                                       | Process maps, paperwork inventory, roles and approval matrix, regulatory checklist, licence and tax-invoicing confirmation         | Signed-off decision log                                |
| 1\. Foundation                                      | Identity, access layer, both databases, importer, ledger, payments, documents, notifications, audit, role and permission engine    | Security tests pass; reconciliation works end to end   |
| 2\. First business line (car hire by default, D-03) | Car hire with portal, installable PWA, and back office                                                                             | Pilot with real users                                  |
| 3\. Loans                                           | Lending lifecycle from application to collections. Starts only when the lending licence or registration status is confirmed (D-20) | Compliance review passed; UAT signed                   |
| 4\. Software services                               | Proposals, SOWs, projects, invoicing                                                                                               | UAT signed                                             |
| 5\. Corporate records, reporting, and finance       | Compliance calendar, consolidated reports, reconciliation and period close, configuration admin                                    | Accountant sign-off on reports                         |
| 6\. Hardening and readiness                         | Authorized penetration test, backup drills, performance, training, migration rehearsals                                            | Findings closed; recovery drill passed                 |
| 7\. Cutover and go-live                             | Move real operations onto the platform, with a parallel run of the books                                                           | Go and no-go signed                                    |
| 8\. Hypercare and operations                        | Stabilize, hand over, run                                                                                                          | Hypercare exit review                                  |
| 9\. Customer mobile app (optional)                  | Expo app on the customer API, after the PWA                                                                                        | Store release approved; mobile penetration test closed |

# 12. Risks and mitigations

| **Risk**                                                           | **Mitigation**                                                                                                                                                                                                            |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Permissive database rules or exposed keys leak data                | Default-deny policies, server-side access only, automated tests that attack the public endpoints                                                                                                                          |
| Framework or dependency vulnerability (Next.js, Fastify, packages) | Patch critical advisories within 24 to 48 hours, pinned versions, automated alerts, containment by zones and narrow database roles, WAF in front of public apps, no server functions on the marketing site or back office |
| Mobile token theft or a tampered app                               | Short-lived tokens in secure storage, step-up authentication, server-side attestation checks, mobile penetration test                                                                                                     |
| App store rejection or policy change for lending features          | Financial declarations and licence documents prepared early, camera-only permissions, launch non-lending features first if needed                                                                                         |
| Staff credential theft                                             | Zero-trust access, MFA, device checks, separate admin accounts, two-person approval                                                                                                                                       |
| Workers with more access than their job needs                      | Module-based roles, record scopes, quarterly access reviews, permission tests                                                                                                                                             |
| Fraudulent or poisoned submissions                                 | Validation at import, file scanning, staff review, rate limits                                                                                                                                                            |
| Ledger and loan balances drift apart                               | Idempotent posting, nightly reconciliation, offsetting-entry corrections                                                                                                                                                  |
| Double-booked vehicles                                             | Database constraint, holds with expiry, availability re-check at approval                                                                                                                                                 |
| Regulatory gaps in lending                                         | Early legal review in Phase 0. In Kenya, the Central Bank non-deposit-taking credit provider regime applies: no loan product goes live until the licence or registration status is confirmed and recorded (D-20)          |
| Small-team overload                                                | Phased delivery, hosted services for access and email, modular monolith                                                                                                                                                   |

## 12.1 Regulatory and tax gates (Kenya) \[CONFIRM jurisdiction\]

If the company operates in Kenya (question C-01), the loans line falls under the Central Bank of Kenya (Non-Deposit Taking Credit Providers) Regulations, 2026 (Legal Notice 191). They replace the 2022 digital credit rules and bring non-bank lenders, including buy-now-pay-later providers, under the Central Bank. Existing operators must apply for a licence or registration within six months of the regulations taking effect. Digital credit providers that are already licensed are treated as licensed but must follow the new operating rules.

Consequence for the plan: no loan product is activated, and no loan marketing goes live, until an owner records the licence or registration status in the system and the legal adviser has signed the compliance gate at the end of Phase 3. This supports starting with car hire (D-03). The legal adviser confirms which category applies and the exact deadline.

Tax invoicing: the Kenya Revenue Authority's eTIMS is the electronic system for issuing and recording tax invoices, and it connects to business systems through its OSCU and VSCU interfaces. The accountant confirms whether, and from when, rental, services, and fee invoices must be issued through it. If so, an integration ticket is added (D-21, ticket T-23).

# 13. Companion documents

| **Document**                        | **Purpose**                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Requirements & Data Specification   | What to capture, access model, data design, the Front-to-Main link                                      |
| Security, Privacy & Operations Plan | Controls, audit and cryptography, testing, operations                                                   |
| Discovery Checklist & Decision Log  | Questions for the company, decisions, sign-offs                                                         |
| Development Outline: Start to End   | Phases, work breakdown, quality gates, cutover, and operations                                          |
| Technology Stack & UI Design Guide  | Stack decisions, framework rules, deployment, performance, and the glassmorphism design system          |
| Kickoff Plan: Phases 0 and 1        | Week-by-week and sprint-by-sprint plan, first tickets, accounts, and gate checklists to start the build |
| Project Charter & Statement of Work | Scope, acceptance, responsibilities, change control, and payment terms                                  |
| Discovery Workshop Pack & Templates | Session agendas and the templates used through the project                                              |
| Start Here: Document Guide          | Document map, reading order, the first week, and a glossary                                             |
