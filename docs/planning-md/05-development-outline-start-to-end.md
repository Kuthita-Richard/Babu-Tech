Company Business Platform: Loans, Car Hire and Software Services

Prepared by: Beyond (richardkuthita.com) · Version 0.4 (draft for review) · Period: Whole project (Phases 0 to 9)

# 1. Purpose and basis

This outline turns the architecture and requirements into a delivery plan: the phases, the work inside each phase, the quality gates, the release and cutover approach, and the people and dependencies that decide whether the plan holds. It follows the System Architecture & Design, the Requirements & Data Specification, the Security, Privacy & Operations Plan, and the Discovery Checklist & Decision Log. Requirement IDs (SH, LN, CH, SV, AC, NF) refer to the Requirements & Data Specification.

# 2. Planning assumptions and estimates

**Team scenarios.** The plan gives two sets of durations because the team size is not fixed yet.

| **Scenario**      | **Who**                                                                                                  | **Notes**                     |
| ----------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------- |
| A. Small team     | 2 developers, 1 designer or front-end specialist, part-time QA, part-time project owner from the company | Phases can overlap            |
| B. Solo developer | 1 full-time developer (Beyond) with part-time design, QA, accounting, and legal support                  | Phases run mostly in sequence |

**How reliable are the numbers?** Published estimates for lending platforms vary widely and mostly come from vendors with something to sell. A focused lending MVP is commonly quoted at about 3 to 6 months, fuller platforms at 6 to 14 months, and some vendors quote 10 to 18 months or more for a complete custom loan management system. One source puts a 4 to 6 engineer team at roughly 18 to 28 weeks for an MVP. This platform has three business lines, two databases, and a security-first design, so durations below are working estimates only.

- Durations are working weeks of effort, excluding waits for third parties (licences, payment-provider onboarding, credit bureaus, legal review).

- Add a contingency of 15 to 25 percent to the plan once the scope is baselined.

- All durations are re-estimated at the end of Phase 0 using the signed-off decision log and backlog.

- Delivery is phased so that value reaches the company early: the first business line goes live well before the whole platform is finished.

# 3. Delivery approach and ways of working

| **Area**         | **Approach**                                                                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Cadence          | Two-week sprints with planning, a mid-sprint check, a demo to the company, and a short retrospective                                                                                 |
| Backlog          | Epics from section 6, broken into stories with acceptance criteria written with the company's process owners                                                                         |
| Branching        | Trunk-based development or GitHub Flow with short-lived branches merged at least daily. The main branch is always deployable                                                         |
| Feature flags    | Incomplete features ship dark behind flags, which separates deployment from release                                                                                                  |
| Code review      | Every change reviewed. Security-sensitive changes (permissions, ledger, importer, payments) need a second reviewer                                                                   |
| Database changes | Expand-and-contract migrations so every release can be rolled back or rolled forward safely                                                                                          |
| CI pipeline      | On every push: formatting, type checks, unit and integration tests, permission-matrix tests, dependency and secret scanning, build                                                   |
| Stack            | TypeScript monorepo: Next.js (marketing site, portal, back-office UI), Fastify customer API and back-office API, Node worker, PostgreSQL. See the Technology Stack & UI Design Guide |
| Boundaries       | CI import-boundary rules: customer apps cannot import the Main database package, and the static back-office UI contains no server code                                               |
| Documentation    | Architecture decision records for each decision in the log, runbooks, API docs, and user guides written as features are built, not at the end                                        |
| Decisions        | Every scope or design change updates the decision log and, if it affects effort, the estimate                                                                                        |

**Roles**

| **Role**                                                 | **Responsibility**                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Company owner (sponsor)                                  | Final decisions, budget, approvals, sign-off at each gate                      |
| Company process owners (loans, fleet, services, finance) | Define rules, answer questions within a day or two, take part in demos and UAT |
| Technical lead (Beyond)                                  | Architecture, build, security, releases                                        |
| Designer or front-end specialist                         | Design system, public site, portal, back-office screens                        |
| QA (part-time)                                           | Test plans, exploratory testing, regression, UAT support                       |
| Accountant                                               | Chart of accounts, posting templates, period close, ledger sign-off            |
| Legal adviser                                            | Licences, contract templates, privacy notice, retention, e-signature validity  |
| Security tester                                          | Authorized penetration test, under a written scope                             |

# 4. Phase overview

| **Phase**                                     | **Goal**                                        | **Exit gate**                                           | **Small team (weeks)** | **Solo (weeks)**     |
| --------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------- | ---------------------- | -------------------- |
| 0\. Discovery and design                      | Agree scope, rules, and design                  | Signed-off decision log and baselined backlog           | 2 to 4                 | 3 to 5               |
| 1\. Foundation                                | Build the shared core and the two-database link | Foundation security and reconciliation tests pass       | 6 to 10                | 10 to 16             |
| 2\. First business line (car hire by default) | Go live with one complete line                  | Pilot users complete real bookings                      | 6 to 10                | 10 to 16             |
| 3\. Loans                                     | Lending lifecycle end to end                    | Compliance review passed; UAT signed                    | 8 to 14                | 14 to 22             |
| 4\. Software services                         | Proposals, SOWs, projects, invoicing            | UAT signed                                              | 4 to 8                 | 6 to 12              |
| 5\. Corporate records, reporting, and finance | Owners' paperwork, dashboards, period close     | Accountant sign-off on reports                          | 3 to 6                 | 6 to 10              |
| 6\. Hardening and readiness                   | Security, performance, recovery, training       | Penetration test findings closed; recovery drill passed | 4 to 6                 | 6 to 8               |
| 7\. Cutover and go-live                       | Move real operations onto the platform          | Go and no-go signed; hypercare begins                   | 2 to 3                 | 2 to 4               |
| 8\. Hypercare and operations                  | Stabilize and hand over                         | Hypercare exit review                                   | 2 to 4, then ongoing   | 2 to 4, then ongoing |
| 9\. Customer mobile app (optional)            | Expo app on the customer API, after the PWA     | Store release approved; mobile penetration test closed  | 6 to 10                | 10 to 16             |

**Reading the totals.** Added up with no overlap, the small-team plan is about 35 to 61 weeks of effort and the solo plan about 57 to 93 weeks. Overlap (for example corporate records and reporting built alongside the lines) shortens the calendar time. For planning, expect the first line live around months 3 to 6 with a small team and months 5 to 9 solo, and the full platform in roughly 8 to 13 months with a team or 13 to 21 months solo, before contingency. The optional mobile app in Phase 9 is not included in these totals.

**Car hire first, loans second.** Car hire is the suggested first line because it exercises the whole pipeline (portal, payments, documents, importer, ledger) with less regulatory risk than lending. If the company needs loans first, swap Phases 2 and 3 but keep the foundation first. This is decision D-03.

# 5. Phase details

## 5.1 Phase 0: Discovery and design

| **Workstream**        | **Main tasks**                                                                                                       | **Done when**                               |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Discovery sessions    | Work through the Discovery Checklist with each process owner; collect every form and paper in the document inventory | Questions answered or logged as assumptions |
| Process mapping       | Map loan, rental, and project processes as they run today and as they should run                                     | Maps agreed by process owners               |
| Roles and approvals   | Define job roles, module levels, record scopes, separation-of-duties rules, and approval limits                      | Role matrix and approval matrix signed      |
| Compliance review     | Legal adviser reviews licensing, KYC, data protection, retention, e-signature validity                               | Written compliance checklist                |
| UX design             | Customer journeys, wireframes, content plan, design system starter                                                   | Clickable prototype reviewed by users       |
| Technical set-up plan | Hosting choice, access-layer provider, payment providers, SMS and email providers                                    | Decisions D-04 to D-07 recorded             |
| Planning              | Backlog, estimates, risk register, communication plan                                                                | Scope baseline signed by the owner          |
| Long-lead items       | Start applications and onboarding (section 12)                                                                       | Requests submitted                          |

## 5.2 Phase 1: Foundation

| **Epic**                      | **Main tasks**                                                                                                                                                                                                                                                        | **Done when**                                                                   |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| E01 Project set-up            | Monorepo with the Next.js apps (marketing static export, portal, back-office static UI), Fastify customer API and back-office API, and worker skeletons, CI with import-boundary rules, environments, infrastructure as code, secrets manager, observability, backups | A change flows from commit to staging automatically                             |
| E02 Identity                  | Customer accounts (one-time code, passkeys option) and staff accounts, MFA, sessions, rate limits                                                                                                                                                                     | Sign-in tests pass for both user types                                          |
| E03 Access layer              | Zero-trust gateway in front of the back office, device and MFA policy, break-glass route                                                                                                                                                                              | Back office unreachable except through the gateway                              |
| E04 Roles and permissions     | Modules, levels, record scopes, field masking, separation-of-duties rules, role assignment with dates, two-person approvals                                                                                                                                           | Permission-matrix tests green (AC-01 to AC-12)                                  |
| E05 Ledger                    | Chart of accounts, dimensions, journals, insert-only ledger tables, posting service                                                                                                                                                                                   | Debits equal credits under every test, including failures                       |
| E06 Payments framework        | Payment inbox, state machine, idempotency, status-query verification, reconciliation job                                                                                                                                                                              | Duplicate, late, and out-of-order notifications handled in tests                |
| E07 Documents and e-signature | Private storage, signed URLs, versions, hashes, malware scanning, signature audit trail                                                                                                                                                                               | Upload, scan, sign, and retrieve flow works                                     |
| E08 Notifications             | Templates, SMS and email providers, delivery log, opt-out                                                                                                                                                                                                             | Test messages delivered and logged                                              |
| E09 Audit                     | Append-only audit log, hash chain, signed checkpoints, external anchor, nightly verifier                                                                                                                                                                              | Verifier detects a modified row and a truncated tail                            |
| E10 Consent and retention     | Consent register, retention schedule, purge jobs, request workflow shell                                                                                                                                                                                              | Consent captured and purge job runs on test data                                |
| E11 Two-database link         | Front and Main schemas, importer, projector, job leases, dead-letter, nightly count reconciliation                                                                                                                                                                    | A dummy submission travels Front to Main and back with status                   |
| E13 Portal shell              | Sign-in, profile, tracking with second factor, portal view                                                                                                                                                                                                            | Customer can sign in and see a test record                                      |
| E24 Design system             | Glass tokens and components with solid variants, Reduce transparency setting, Storybook, contrast and accessibility checks in CI                                                                                                                                      | Component library in use; contrast and axe checks green                         |
| E25 Performance baseline      | Query statistics, slow-query logging, load-test harness, performance budgets                                                                                                                                                                                          | Baseline numbers recorded for the first flows                                   |
| E26 Customer API              | Fastify customer API with versioned routes and OpenAPI, portal session handling, token endpoints for mobile, rate limits, Front-database access                                                                                                                       | The portal and a test client both complete sign-in and tracking through the API |

**Foundation exit gate:** all items above plus a backup restore drill, the public-credential attack tests (anonymous access reads nothing), and a design review of the access matrix.

## 5.3 Phase 2: First business line (car hire)

| **Area**       | **Main tasks**                                                                                                        | **Requirements**    |
| -------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------- |
| Public site    | Car hire pages, listings with real photos, lead forms with consent, structured data                                   | Surfaces            |
| Portal         | Search, hold, booking, deposit payment, driver verification, tracking                                                 | CH-02 to CH-05      |
| PWA            | Manifest, installability, service worker for offline statements and bookings view, push notifications where supported | MB-01               |
| Booking engine | Exclusion constraint, buffers, hold expiry, idempotent requests, availability projection                              | CH-02, CH-08        |
| Back office    | Fleet master, pricing, booking desk, handover and return, inspections with photos                                     | CH-01, CH-04, CH-06 |
| Money          | Deposits held, released, claimed; invoices; fines and tolls; ledger postings                                          | CH-05, CH-07        |
| Contracts      | Rental agreement templates, e-signature, insurance records                                                            | CH-09               |
| Reporting      | Utilization, revenue per vehicle per day, damage recovery, profit per vehicle                                         | CH-10               |
| Pilot          | UAT with staff, soft launch with a limited number of customers                                                        | Exit gate           |

## 5.4 Phase 3: Loans

| **Area**            | **Main tasks**                                                                                                                     | **Requirements** |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Products            | Versioned loan products, fees, penalties, rate methods                                                                             | LN-01            |
| Application and KYC | Application flow, document upload, KYC evidence, consent records                                                                   | LN-02, LN-03     |
| Assessment          | Affordability rules, scorecard versions, decision records                                                                          | LN-04            |
| Approval            | Multi-level approvals, reasons, overrides, two-person disbursement                                                                 | LN-05, LN-07     |
| Agreement           | Generation and e-signature                                                                                                         | LN-06            |
| Servicing           | Schedules, accruals, fees, penalties, backdated and value-dated entries                                                            | LN-08            |
| Repayments          | Payment callbacks, verification, ledger and schedule posting                                                                       | SH-05            |
| Collections         | Days past due, promise-to-pay, contact log, restructures, settlement quotes                                                        | LN-09, LN-10     |
| Reporting           | PAR30, PAR60, PAR90, non-performing loans, provisioning, regulatory and bureau reports                                             | LN-11, LN-12     |
| Compliance          | Licence or registration status confirmed and recorded (D-20); legal review of product terms, disclosures, and notices before pilot | Exit gate        |

## 5.5 Phase 4: Software services

| **Area**           | **Main tasks**                                                                | **Requirements**    |
| ------------------ | ----------------------------------------------------------------------------- | ------------------- |
| Pipeline           | Enquiries, qualification, client records                                      | SV-01, SV-03        |
| Proposals and SOWs | Separate records, templates, acceptance with evidence                         | SV-02               |
| Projects           | Milestones, change requests, time and expenses, handover checklist            | SV-04, SV-06, SV-08 |
| Billing            | Fixed milestone, time and materials, retainers; invoices posted to the ledger | SV-05               |
| Client portal      | Progress, files, invoices, support requests                                   | SV-07               |
| Reporting          | Project margin, utilization, unbilled work, burn against estimate             | SV-09               |

## 5.6 Phase 5: Corporate records, reporting, and finance

| **Area**          | **Main tasks**                                                                          | **Requirements** |
| ----------------- | --------------------------------------------------------------------------------------- | ---------------- |
| Corporate records | Licences, insurance, tax deadlines, assets, contracts, expiry reminders                 | SH-11            |
| Finance           | Reconciliation screens, period close, tax rules, accountant reports                     | SH-04, SH-05     |
| Reporting         | Consolidated profit and loss by line, cash position, receivables ageing, funnel metrics | SH-12            |
| Configuration     | Admin screens for products, pricing, thresholds, templates, with change history         | SH-13            |
| Access reviews    | Quarterly access review report                                                          | AC-11            |

## 5.7 Phase 6: Hardening and readiness

| **Area**                  | **Main tasks**                                                                    | **Done when**                           |
| ------------------------- | --------------------------------------------------------------------------------- | --------------------------------------- |
| Security testing          | Authorized penetration test under a written scope; fix and retest                 | High and critical findings closed       |
| Resilience                | Backup restore drill, disaster recovery test, break-glass test, alert test        | Recovery meets agreed targets           |
| Performance               | Load tests on public pages, portal, API, importer, and reports; slow-query review | Budgets in NF-03 and NF-09 met          |
| Patch drill               | Rehearse an emergency framework or dependency patch from advisory to production   | Patch released inside the agreed window |
| Accessibility and content | WCAG 2.2 AA checks, real photos, legal text, privacy notice                       | Checklist passed                        |
| Data migration            | Rehearsals, reconciliation, sign-off (section 9)                                  | Control totals match                    |
| Training and runbooks     | Role-based training, user guides, incident and recovery runbooks                  | Staff pass practical walk-throughs      |
| Release readiness         | Pre-launch checklist from the Security Plan, go and no-go criteria                | Checklist signed                        |

## 5.8 Phases 7 and 8: Cutover, hypercare, and operations

Covered in sections 9 and 15.

## 5.9 Phase 9: Customer mobile app (optional)

| **Area**        | **Main tasks**                                                                                                                                           | **Requirements** |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Foundations     | Expo project in the monorepo with Expo Router, shared design tokens, shared contracts and generated API client, CI builds, test devices                  | MB-02, MB-09     |
| Authentication  | OAuth with PKCE through the system browser, secure token storage, biometric unlock, step-up for payments and sensitive changes, remote logout            | MB-03, MB-04     |
| Core screens    | Sign-in, car search and booking, deposit payment, loan application with camera ID capture, repayments, statements, project progress, invoices, documents | Surfaces         |
| Notifications   | Push registration, templates, deep links, preferences                                                                                                    | MB-06            |
| Integrity       | Server-side attestation checks, minimum-version check, rate limits                                                                                       | MB-02, MB-05     |
| Store readiness | Developer accounts, privacy policy, financial declarations, licence documents, cost disclosures, listings, review submissions                            | MB-08            |
| Testing         | Device matrix including low-end Android, offline and push behaviour, accessibility, MASVS checklist, mobile penetration test                             | MB-10            |
| Release         | Staged rollout, crash reporting, support process                                                                                                         | Exit gate        |

**Exit gate:** store release approved and mobile penetration test findings closed.

# 6. Backlog epics and traceability

| **Epic** | **Name**                                  | **Requirements covered** | **Phase** |
| -------- | ----------------------------------------- | ------------------------ | --------- |
| E01      | Project set-up, CI/CD, environments       | NF-04, NF-05             | 1         |
| E02      | Identity (customers and staff)            | SH-02                    | 1         |
| E03      | Access layer                              | SH-02, AC-07             | 1         |
| E04      | Roles and permissions engine              | SH-03, AC-01 to AC-12    | 1         |
| E05      | Ledger and dimensions                     | SH-04                    | 1         |
| E06      | Payments framework                        | SH-05                    | 1         |
| E07      | Documents and e-signature                 | SH-06                    | 1         |
| E08      | Notifications                             | SH-07                    | 1         |
| E09      | Audit trail and hash chain                | SH-08                    | 1         |
| E10      | Consent and retention                     | SH-09, SH-10             | 1 and 6   |
| E11      | Two-database link                         | Requirements section 8   | 1         |
| E12      | Public marketing site                     | Surfaces                 | 2 to 4    |
| E13      | Customer portal                           | Surfaces                 | 1 to 4    |
| E14      | Car hire                                  | CH-01 to CH-11           | 2         |
| E15      | Loans                                     | LN-01 to LN-13           | 3         |
| E16      | Software services                         | SV-01 to SV-09           | 4         |
| E17      | Corporate records and compliance calendar | SH-11                    | 5         |
| E18      | Reporting and dashboards                  | SH-12, KPIs              | 5         |
| E19      | Configuration admin                       | SH-13                    | 5         |
| E20      | Data migration                            | NF-06                    | 6 and 7   |
| E21      | Hardening, penetration test, recovery     | NF-01 to NF-03, NF-08    | 6         |
| E22      | Training and documentation                | Handover                 | 6 and 7   |
| E23      | Cutover and hypercare                     | Go-live                  | 7 and 8   |
| E24      | Design system and UI kit                  | NF-03, NF-09, NF-11      | 1 and 2   |
| E25      | Performance and scalability               | NF-09, NF-10             | 1 and 6   |
| E26      | Customer API                              | MB-02, MB-03             | 1         |
| E27      | PWA                                       | MB-01                    | 2         |
| E28      | Customer mobile app                       | MB-01 to MB-10           | 9         |

# 7. Quality gates and test strategy

**Test layers**

| **Layer**                           | **What it proves**                                                                                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Unit tests                          | Calculations (interest, fees, penalties, pricing, buffers), state machines, validation rules                                      |
| Ledger invariants                   | Property-based tests: debits always equal credits; no balance changes beyond the authorized amount; posted rows cannot be changed |
| Idempotency tests                   | Retries and repeated notifications never create duplicate postings or bookings                                                    |
| Golden datasets                     | Known inputs and independently calculated expected results for each loan product and pricing rule                                 |
| Integration tests                   | Importer, projector, payment callbacks (late, duplicate, out of order), notification providers, storage                           |
| Permission-matrix tests             | Every role, action, and scope behaves as specified, including denials, row scopes, field masking, and separation of duties        |
| End-to-end tests                    | Customer and staff journeys in a real browser                                                                                     |
| Reconciliation tests                | Ledger, loan subledger, provider data, and bank statements agree                                                                  |
| Security tests                      | Public credentials read nothing; one customer cannot read another's data; rate limits; headers; file handling                     |
| Performance and load tests          | k6 scenarios for booking contention, payment callback bursts, import backlogs, and report queries against the performance budgets |
| Accessibility                       | WCAG 2.2 AA, contrast checks on glass surfaces, Reduce transparency mode                                                          |
| Mobile tests (Phase 9)              | Device journeys, offline and push behaviour, token storage and attestation checks                                                 |
| User acceptance testing             | Process owners complete their real work; the accountant validates reports and sign-off is recorded                                |
| Penetration test and recovery drill | Independent attack attempt under written scope; restore and failover proven                                                       |

**Release gates**

| **Gate**                  | **Criteria**                                                                                    | **Signed by**                    |
| ------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------- |
| Sprint done               | Acceptance criteria met, tests green, reviewed, documented                                      | Technical lead and process owner |
| Foundation                | Phase 1 exit items, restore drill, anonymous-access tests                                       | Technical lead and owner         |
| Pilot go-live (each line) | UAT signed, reconciliation clean, compliance items closed, training done, rollback plan written | Owner, process owner, accountant |
| Full go-live              | Pen test closed, recovery drill passed, migration reconciled, go and no-go met                  | Owner                            |
| Hypercare exit            | Stable operations, backlog agreed, runbooks accepted                                            | Owner                            |

# 8. Environments and release management

| **Environment** | **Purpose**                                                    | **Data rules**                                       |
| --------------- | -------------------------------------------------------------- | ---------------------------------------------------- |
| Local           | Developer work                                                 | Synthetic data only                                  |
| Development     | Integrated builds, early testing                               | Synthetic data only                                  |
| Staging         | Mirrors production for rehearsals, UAT, and migration dry runs | Synthetic data, or masked copies only after approval |
| Production      | Live operations                                                | Real data, strict access                             |

- Staging should truly mirror production, because a staging environment that only approximates production produces production incidents.

- Follow the deployment pattern in the Technology Stack & UI Design Guide: static marketing site and portal UI on a CDN or Vercel, and the customer API, back-office API, worker, back-office UI files, and databases in private containers, with the back office behind the zero-trust gateway.

- Short-lived branches merge to main; CI deploys main to staging; production deploys need a named approver and happen in agreed windows, not late on Fridays or before month-end close.

- Use feature flags to switch features on for pilot users first.

- Prefer roll-forward fixes for small issues. Keep rollback ready for each release, backed by backward-compatible migrations.

- Keep a change log and a release note for staff for every production release.

- Hotfix path: a fix on a short branch, tested in staging, approved by the technical lead and the owner, deployed with extra monitoring.

- Production access is break-glass only, logged and reviewed (Security Plan, section 5).

# 9. Data migration and cutover

**Principles**

- Treat migration as a business project, not just a technical transfer. The company decides what data matters, which system owns it, and what old inconsistencies get corrected instead of carried over.

- Inventory every source: paper files, spreadsheets, accounting software, phone contacts.

- Clean and map data first. Open items and rounding differences are resolved in the old records before the final load.

- Rehearse at least two or three times. One dry run catches more problems than weeks of extra planning, and the last one should be at least two weeks before go-live so the runbook can be fixed.

- Control totals (loan balances, deposits held, receivables, vehicle counts) must reconcile exactly. Agree tolerances for non-critical fields in writing.

**Cutover approach**

| **Choice**       | **Recommendation**                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overall strategy | Pilot per line first (a small population, one branch or product), then widen. Avoid a big-bang switch of all three lines                                      |
| Finance          | Run the old books and the new ledger in parallel for one full month. The parallel run is not finished until the month reconciles and differences are resolved |
| Old records      | Keep read-only access to old systems and paper files until the first period-end close is signed off                                                           |

**Cutover timeline (adapt per line)**

| **Time**         | **Activity**                                                                    |
| ---------------- | ------------------------------------------------------------------------------- |
| T minus 72 hours | Final data extract and load into production                                     |
| T minus 48 hours | Reconcile migrated data against the old records; each process owner signs       |
| T minus 24 hours | Freeze writes in the old process                                                |
| T minus 12 hours | Final incremental sync                                                          |
| T zero           | Go-live: customers and staff switch                                             |
| T plus 2 hours   | First live transaction check (a real booking, a real repayment, a real invoice) |
| T plus 24 hours  | First-day review with every process owner                                       |
| T plus 72 hours  | Rollback decision point                                                         |

**Governance:** a named person gives the go or no-go on evidence agreed in advance. The rollback trigger is defined in writing before the first record loads. Rollback in practice usually means delaying go-live, extending the parallel period, or running a controlled manual process until the cutover can be reattempted.

# 10. Training, documentation, and handover

- **Staff training** by role, using the role bundles: short sessions on the real workflows, a practice environment, and a practical walk-through before go-live.

- **User guides** per role, and a short customer help section in the portal.

- **Runbooks:** incident response, recovery from backup, key rotation, break-glass access, importer dead-letter handling, reconciliation exceptions, and month-end close.

- **Technical documentation:** architecture, decision records, data model, API docs, deployment guide, and environment inventory.

- **Ownership and access:** the company owns the domains, hosting accounts, repositories, and payment and SMS provider accounts, with MFA on every account. The developer's access is time-bound and removed at handover. Contract terms on IP, warranty period, and support should be reviewed by the company's lawyer.

- **Support model:** who answers staff questions, who answers customers, response targets, and an escalation path. Agree a support and maintenance arrangement before go-live.

# 11. Governance and communication

| **Practice**            | **Detail**                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Weekly update           | Short written status: done, next, blockers, risks                                                                              |
| Sprint demo             | Every two weeks with the process owners, working software only                                                                 |
| Monthly owners' review  | Progress against milestones, budget, risks, and decisions needed                                                               |
| RAID log                | Risks, assumptions, issues, and dependencies, each with an owner and date                                                      |
| Change control          | A request that changes scope gets a decision-log entry, an impact note on time and cost, and owner approval before work starts |
| Acceptance              | Each deliverable has written acceptance criteria and a named approver                                                          |
| Single point of contact | One person at the company who can answer or route questions within two working days                                            |

# 12. Long-lead dependencies (start early)

| **Item**                                                                                                                               | **Why it takes time**                                                         | **Start by**                              |
| -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------- |
| Lending licence or registration (in Kenya, the Central Bank non-deposit-taking credit provider regime) and other regulatory approvals  | Outside the team's control; existing operators have a fixed transition window | Phase 0                                   |
| Payment provider onboarding, API credentials, and callback whitelisting                                                                | Approval and testing cycles                                                   | Phase 0                                   |
| SMS sender registration and email domain set-up (SPF, DKIM, DMARC)                                                                     | Registration lead times                                                       | Phase 0                                   |
| Credit bureau agreements and integration access                                                                                        | Contracts and certification                                                   | Phase 0                                   |
| Domains, DNS control, hosting and access-layer accounts with MFA                                                                       | Ownership questions                                                           | Phase 0                                   |
| Container platform with private networking for the APIs, worker, and databases; CDN or Vercel for the web UIs                          | Plan limits and account set-up                                                | Phase 0                                   |
| Apple Developer and Google Play developer accounts for the later mobile app, with financial-feature declarations and licence documents | Verification and review lead times                                            | Phase 4, or earlier if the app is planned |
| Legal review of contract templates, privacy notice, and retention periods                                                              | Counsel availability                                                          | Phase 0 and ongoing                       |
| Accountant input on chart of accounts and posting templates                                                                            | Accountant availability                                                       | Phase 1                                   |
| Real photography, vehicle details, and marketing copy                                                                                  | Content collection                                                            | Phase 1                                   |
| Insurance details and vehicle documents                                                                                                | Collection and verification                                                   | Phase 1                                   |
| Penetration test booking and written authorization                                                                                     | Tester availability                                                           | Phase 4                                   |
| Staff time for UAT and training                                                                                                        | Competes with daily work                                                      | Phase 2                                   |
| Tax-authority invoicing (eTIMS) answer from the accountant                                                                             | Decides whether an integration is needed                                      | Phase 0                                   |

# 13. Risk register (top risks)

| **Risk**                                      | **Likelihood and impact** | **Mitigation**                                                                            | **Owner**                     |
| --------------------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------- |
| Scope grows faster than the plan              | High and high             | Change control, phased delivery, feature flags, MVP per line                              | Owner and technical lead      |
| Regulatory requirements change or are misread | Medium and high           | Early legal review, compliance gate before the loans pilot                                | Legal adviser                 |
| Process owners are slow to answer             | High and medium           | Single point of contact, answer targets, decisions logged                                 | Owner                         |
| Ledger or reconciliation errors               | Medium and high           | Invariant tests, daily reconciliation, accountant sign-off                                | Technical lead and accountant |
| Security flaw reaches production              | Medium and high           | Security tests in CI, code review, penetration test, minimal public surface               | Technical lead                |
| Provider onboarding delays                    | Medium and medium         | Start in Phase 0, use sandboxes, keep a fallback provider                                 | Technical lead                |
| Data migration quality                        | High and high             | Early inventory, rehearsals, control-total reconciliation                                 | Process owners                |
| Single point of failure (one developer)       | High if solo              | Documentation, runbooks, second reviewer or backup contractor, access held by the company | Owner                         |
| Staff resist the new system                   | Medium and medium         | Involve staff in demos, training, hypercare support                                       | Operations manager            |
| Hosting or gateway outage                     | Low and high              | Break-glass route, tested recovery, status monitoring                                     | Technical lead                |
| Estimates prove too low                       | High and medium           | Contingency, re-baseline after Phase 0, track velocity                                    | Technical lead                |

# 14. Milestones and decision points

| **Milestone** | **Meaning**                                        | **Target (small team, weeks from start)** |
| ------------- | -------------------------------------------------- | ----------------------------------------- |
| M0            | Scope baseline signed                              | 2 to 4                                    |
| M1            | Foundation complete                                | 8 to 14                                   |
| M2            | First line pilot live                              | 14 to 24                                  |
| M3            | Loans pilot live                                   | 22 to 38                                  |
| M4            | Software services live                             | 26 to 46                                  |
| M5            | Reporting, corporate records, and finance complete | 29 to 52                                  |
| M6            | Hardening complete; go and no-go for full go-live  | 33 to 58                                  |
| M7            | Full go-live and start of hypercare                | 35 to 61                                  |
| M8            | Hypercare exit                                     | 37 to 65                                  |
| M9 (optional) | Customer mobile app in the stores                  | About 6 to 10 weeks after it starts       |

Add 3 to 5 months to each target for the solo scenario and the contingency buffer to both. These targets are re-set at the end of Phase 0.

# 15. Operations after go-live

| **Frequency** | **Activity**                                                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Daily         | Review alerts; check backups, reconciliation, and import dead-letter queue                                                                      |
| Weekly        | Dependency and security update review; support queue review; release if ready                                                                   |
| Monthly       | Period-end close with the accountant; metrics review; update the RAID log                                                                       |
| Quarterly     | Access review; backup restore test; break-glass test; privacy and retention checks                                                              |
| Annually      | Independent penetration test; policy and notice review; disaster recovery exercise; licence and insurance renewals from the compliance calendar |

Maintenance and enhancement continue through a prioritized backlog, with small frequent releases.

# 16. Effort split and budget categories

As a rough benchmark for similar projects, effort is often split as: discovery and planning 10 to 15 percent, design 10 to 20 percent, development 45 to 60 percent, quality and security 10 to 15 percent, and infrastructure and launch 5 to 10 percent. Use these only to sanity-check the plan.

| **Category**          | **Examples**                                          |
| --------------------- | ----------------------------------------------------- |
| People                | Development, design, QA, project ownership            |
| Professional services | Legal review, accountant time, penetration test       |
| Infrastructure        | Hosting, databases, storage, backups, monitoring      |
| Security services     | Zero-trust access, secrets management, scanning tools |
| Communications        | SMS, email, and WhatsApp costs                        |
| Mobile (optional)     | Developer accounts, push services, device testing     |
| Payments              | Provider fees and onboarding costs                    |
| Compliance            | Licence fees, data-protection registration            |
| Training and launch   | Training time, materials, support during hypercare    |
| Contingency           | 15 to 25 percent of the total                         |

# 17. The first 14 days

| **Day**  | **Action**                                                                                               |
| -------- | -------------------------------------------------------------------------------------------------------- |
| 1 to 2   | Confirm the team scenario, the sponsor, and the single point of contact. Agree the working calendar      |
| 2 to 4   | Send the Discovery Checklist and document inventory to the process owners; schedule discovery sessions   |
| 3 to 5   | Start long-lead items: licence confirmation, payment provider, SMS sender, domains and accounts with MFA |
| 5 to 8   | Run discovery sessions for loans, car hire, services, and finance; capture answers and assumptions       |
| 8 to 10  | Workshop the roles, levels, and approval limits; draft the access matrix                                 |
| 10 to 12 | Choose hosting and the access-layer provider; record decisions D-04 to D-07                              |
| 12 to 14 | Set up repositories, CI, and the development environment; draft the backlog and first estimates          |

# Appendix A. Definitions of Ready and Done

**A story is ready when**

- The business rule is written and agreed by the process owner

- Acceptance criteria and test examples exist

- Data fields, permissions, and approval needs are known

- Dependencies are available or scheduled

- The estimate fits in one sprint

**A story is done when**

- Acceptance criteria pass and automated tests are written and green

- Permission, audit, and consent behaviour are covered where relevant

- The change is reviewed, and security-sensitive changes have a second reviewer

- Migrations are backward compatible and tested on staging

- Documentation and the release note are updated

- The process owner has seen it working in the sprint demo
