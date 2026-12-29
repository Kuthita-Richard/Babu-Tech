Company Business Platform: Loans, Car Hire and Software Services

Prepared by: Beyond (richardkuthita.com) · Version 0.4 (draft for review) · Period: Phases 0 and 1 (weeks 1 to 14)

# 1. Purpose and how to use this plan

This plan turns Phases 0 and 1 of the Development Outline into week-by-week and sprint-by-sprint work, so the build can start. Phase 0 (discovery and design) takes about 4 weeks. Phase 1 (foundation) takes about 10 weeks for a small team and 14 to 16 weeks for a solo developer. The plan ends at the Foundation gate. After that come the first business line with its installable PWA (Phase 2), loans, services, and later the optional customer mobile app (Phase 9).

Weeks are counted from the start date that the company sets on Day 1. All durations are working estimates, re-baselined at the end of Phase 0.

# 2. Before Day 1: accounts and access (all company-owned)

| **Item**                                                                   | **Owner**                              | **Why it matters**                                   | **Status** |
| -------------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------- | ---------- |
| GitHub organization, repositories, branch protection, MFA                  | Company owner, with Beyond as a member | The company owns the code from the first commit      | Open       |
| Domain registrar and DNS, with MFA                                         | Company owner                          | Hostnames, and protection against subdomain takeover | Open       |
| Cloudflare or equivalent account for DNS, WAF, and zero-trust access       | Company owner                          | Edge protection and the back-office gateway          | Open       |
| Container platform with private networking, and managed PostgreSQL         | Company owner                          | Customer API, back-office API, worker, and databases | Open       |
| CDN or Vercel account for the web UIs                                      | Company owner                          | Marketing site and portal UI                         | Open       |
| Secrets manager and a team password manager                                | Technical lead                         | No secrets in code or chat                           | Open       |
| Error tracking and logging account                                         | Technical lead                         | Observability baseline                               | Open       |
| SMS provider and transactional email domain (SPF, DKIM, DMARC)             | Company owner                          | Notifications                                        | Open       |
| Payment provider sandbox credentials (M-Pesa Daraja and any others chosen) | Finance lead                           | Payment framework                                    | Open       |
| Offsite backup storage with object lock                                    | Technical lead                         | Immutable backups                                    | Open       |
| Design workspace and brand assets                                          | Designer                               | Design system and prototype                          | Open       |

# 3. Phase 0 plan (weeks 1 to 4)

| **Week** | **Focus**                           | **Activities**                                                                                                                                                                                                      | **Outputs**                                                                    |
| -------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 1        | Set-up and scope                    | Confirm team scenario, sponsor, and single point of contact. Send the Discovery Checklist and document inventory. Open accounts. Start long-lead items: licence confirmation, payment provider, SMS sender, domains | Calendar and contact list, requests submitted                                  |
| 2        | Discovery: loans and car hire       | Sessions with the loans and fleet leads. Collect every form and paper. Map current processes with their rules and exceptions                                                                                        | Process maps v1, document inventory v1                                         |
| 3        | Discovery: services, finance, roles | Sessions with the services lead, accountant, and operations. Draft the chart of accounts and dimensions. Workshop job roles, module levels, record scopes, and approval limits                                      | Role matrix draft, approval matrix draft, ledger notes                         |
| 4        | Design and baseline                 | Customer journeys and wireframes. Glass design direction and tokens. Compliance checklist with the legal adviser. Close decisions D-15 to D-19. Estimates and backlog                                               | Clickable prototype, signed decision log, baselined backlog, re-estimated plan |

**Phase 0 exit gate**

☐ Decision log signed by the owner, and backlog baselined

☐ Role matrix and approval matrix reviewed by the owners

☐ Written compliance checklist from the legal adviser

☐ Long-lead items submitted

☐ Scope of the first business line agreed (decision D-03)

☐ Estimates re-baselined with a contingency buffer

# 4. Phase 1 plan (weeks 5 to 14)

| **Sprint** | **Weeks** | **Goal**               | **Main work**                                                                                                                                                                                                                                                                                                                  | **Demo**                                                                                                                |
| ---------- | --------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| 1          | 5 and 6   | Pipeline and skeletons | Monorepo, CI with import-boundary rules, environments, infrastructure as code, secrets, observability baseline. Front, Main, and audit databases with roles and a migration tool. Fastify customer API and back-office API skeletons, Next.js skeletons (marketing, portal, back-office UI), design tokens and Storybook shell | A commit reaches staging automatically. Health endpoints respond. The back office is reachable only through the gateway |
| 2          | 7 and 8   | Identity and access    | Customer sign-in (one-time code, passkey option) through the customer API and the portal's server layer. Staff sign-in behind the gateway. Permission engine core: modules, levels, record scopes, field masking, separation of duties. Audit log writer. Consent register                                                     | Both user types sign in. The permission-matrix tests show allow and deny cases                                          |
| 3          | 9 and 10  | Ledger and payments    | Chart of accounts and dimensions, insert-only ledger tables, posting service, property-based tests. Payment inbox, state machine, idempotency, provider sandbox, callback handling, reconciliation job skeleton                                                                                                                | Duplicate, late, and out-of-order payment notifications are handled. Ledger invariants hold                             |
| 4          | 11 and 12 | The Front-to-Main link | Importer and projector with leases and dead-letter handling. Nightly count reconciliation. Private document storage with signed URLs and malware scanning. Notifications with delivery logs                                                                                                                                    | A dummy submission travels from the portal to Main and its status returns to the portal                                 |
| 5          | 13 and 14 | Hardening and gate     | Audit hash chain, signed checkpoints, and nightly verifier. Anonymous-access attack tests, rate limits, headers. Backup restore drill. Query statistics and performance baseline. Portal shell with tracking. Design system v1 with Reduce transparency                                                                        | Foundation gate checklist passes                                                                                        |

**Solo developer adjustment.** Plan 14 to 16 weeks for Phase 1. Split each sprint's scope across two sprints, in this order: identity first, then the ledger, then the link. Keep the design system minimal until the gate. Add a second reviewer for permission, ledger, importer, and payment code, and part-time QA for the gate.

# 5. First 26 tickets (22 original; T-23 to T-26 added in version 0.4)

| **ID** | **Ticket**                                                                                          | **Epic** | **Acceptance check**                                                                                                                        |
| ------ | --------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| T-01   | Create the company GitHub organization, repository, and branch protection                           | E01      | Protected main branch, MFA enforced; owned by the company organization (a temporary personal repository is transferred before Phase 1 ends) |
| T-02   | Scaffold the monorepo (apps and packages as in the Technology Stack guide)                          | E01      | Build and lint pass for every package                                                                                                       |
| T-03   | CI pipeline: format, types, tests, dependency and secret scans                                      | E01      | Pipeline fails on a seeded error                                                                                                            |
| T-04   | Import-boundary rules in CI                                                                         | E01      | Importing a database package into the portal fails the build                                                                                |
| T-05   | Dev and staging environments with infrastructure as code and private networking                     | E01      | A change deploys from commit to staging                                                                                                     |
| T-06   | Provision Front, Main, and audit databases with roles and default-deny                              | E11      | Anonymous and public credentials read nothing                                                                                               |
| T-07   | Migration tool and the first SQL migrations for each database                                       | E11      | Up and down migrations run in CI                                                                                                            |
| T-08   | Fastify skeletons for the customer API and back-office API                                          | E26      | Schema validation, helmet, rate limit, and structured logging in place                                                                      |
| T-09   | Next.js skeletons: marketing (static export), portal, back-office UI (static export)                | E01      | Marketing and back-office UI build with no server functions                                                                                 |
| T-10   | Design tokens, Storybook, GlassCard, and the automated contrast test                                | E24      | Contrast test passes on the lightest and darkest backgrounds                                                                                |
| T-11   | Customer sign-in: one-time code and session through the portal's server layer                       | E02      | Sign-in works with rate limits and uniform errors                                                                                           |
| T-12   | Staff sign-in behind the zero-trust gateway with MFA                                                | E03      | The back office is unreachable except through the gateway                                                                                   |
| T-13   | Permission engine: modules, roles, scopes, field masking, separation of duties                      | E04      | Generated matrix tests pass                                                                                                                 |
| T-14   | Insert-only audit log writer                                                                        | E09      | An update or delete on audit rows is rejected                                                                                               |
| T-15   | Consent register                                                                                    | E10      | Consent saved with purpose, notice version, and withdrawal                                                                                  |
| T-16   | Ledger schema, posting service, and property-based tests                                            | E05      | Debits equal credits under all tests, and edits are rejected                                                                                |
| T-17   | Payment inbox, state machine, idempotency, and sandbox integration                                  | E06      | Duplicate and late notifications create one posting                                                                                         |
| T-18   | Importer and projector with leases and dead-letter queue                                            | E11      | A replayed job creates no duplicates                                                                                                        |
| T-19   | Private document storage, signed URLs, and malware scanning                                         | E07      | Direct and unsigned access is denied                                                                                                        |
| T-20   | Notifications: templates, SMS and email, delivery log, opt-out                                      | E08      | Test messages are delivered and logged                                                                                                      |
| T-21   | Observability, backups, and a restore drill                                                         | E01      | A restore from backup succeeds and is timed                                                                                                 |
| T-22   | Anonymous-access attack test suite                                                                  | E21      | No public credential reads any table or file listing                                                                                        |
| T-23   | Decide whether eTIMS tax invoicing applies and, if so, run an integration spike against the sandbox | E05      | The accountant's written answer; if it applies, a test invoice is accepted in the sandbox                                                   |
| T-24   | Approver signatures: each approval is signed with the approver's own key                            | E04      | A tampered approval fails verification                                                                                                      |
| T-25   | Field-level encryption of ID numbers and uploads encrypted to a back-office public key              | E07      | Public-side credentials cannot read an ID number or a document                                                                              |
| T-26   | Software bill of materials generated for each release                                               | E01      | The bill of materials is attached to the release                                                                                            |

# 6. Phase 1 exit gate (Foundation)

☐ All Phase 1 tickets accepted, and tests green in CI

☐ A commit reaches staging automatically, and production deployment needs a named approver

☐ Anonymous and public credentials read nothing in either database

☐ Permission-matrix tests cover every role, action, and scope

☐ Ledger tables reject updates and deletes, and invariants hold

☐ Duplicate, late, and out-of-order payment notifications are handled

☐ A dummy submission completes the Front-to-Main round trip, including a replayed job

☐ Audit hash chain verifies, and the verifier detects a modified row and a truncated tail

☐ Backup restore drill passed with recorded timings

☐ Security headers, rate limits, and spam protection verified

☐ Performance baseline recorded for the first flows

☐ Owner demo held, and the Phase 2 scope confirmed

# 7. Working agreements

- Two-week sprints: planning on the first Monday, a mid-sprint check, a demo on the last Friday, and a short retrospective.

- Short-lived branches, review on every change, and a second reviewer on security-sensitive code.

- Every scope or design change updates the decision log, with an effort note.

- A short weekly written update: done, next, blockers, risks.

- The company's single point of contact answers questions within two working days.

- Staging data is synthetic. Real customer data never enters development or staging.

# 8. Risks in the first 14 weeks

| **Risk**                                    | **Mitigation**                                                                  |
| ------------------------------------------- | ------------------------------------------------------------------------------- |
| Discovery answers arrive late               | Single point of contact, answer targets, unanswered items logged as assumptions |
| Provider onboarding delays (payments, SMS)  | Start in week 1, use sandboxes, keep a fallback provider                        |
| Scope pulled into Phase 1 from later phases | Change control, the Foundation gate definition, feature flags                   |
| Security shortcuts to save time             | Gate checklist, attack tests in CI, second reviewer                             |
| Solo developer overload                     | Longer sprints, narrower scope, part-time QA, documented runbooks               |
| Hosting plan limits discovered late         | Confirm private networking and plan features in week 1                          |

# 9. Day 1 checklist

☐ Confirm the start date, sponsor, and single point of contact

☐ Agree the Project Charter & Statement of Work (document 08), with the legal adviser's review

☐ Confirm the team scenario (small team or solo) and set the Phase 1 duration

☐ Open the company-owned accounts in section 2

☐ Send the Discovery Checklist and the document inventory to the process owners

☐ Book the ten discovery sessions in the Discovery Workshop Pack (document 09, Part A)

☐ Submit the long-lead requests: licence confirmation, payment provider, SMS sender, domains

☐ Create the repository and protect the main branch (ticket T-01)

☐ Schedule the Phase 0 exit review with the owner

# 10. After the Foundation gate

Phase 2 builds the first business line (car hire by default, decision D-03) with real photos and content, the installable PWA, and a pilot. Start the Apple and Google developer accounts when the mobile app is planned, and prepare the financial declarations and licence documents early if loans will appear in the app. The optional customer mobile app (Phase 9) starts after the loans pilot.
