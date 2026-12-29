Company Business Platform: Loans, Car Hire and Software Services

Prepared by: Beyond (richardkuthita.com) · Version 0.4 (draft for review) · Period: Whole project (Phases 0 to 9)

Changes in version 0.4: decision statuses corrected (D-01 to D-13 are proposals until the owner signs); delivery phases in document 01 aligned to Phases 0 to 9; Kenya lending-licence and tax-invoicing gates added (decisions D-20 to D-22, requirements SH-14 and LN-14, tickets T-23 to T-26); implementation status of the data model added to document 02; session storage clarified in documents 03 and 06.

# 1. What this set is

This is the planning and design pack for one platform that serves three businesses: loans, car hire, and software development services. It combines a customer-facing website and portal (with an installable PWA and, later, an optional mobile app) with a secure back office and one ledger. The documents are numbered. Read the ones that match your role first.

# 2. Document map

| **No.** | **Document**                        | **What it answers**                                                                      | **Main readers**                           |
| ------- | ----------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------ |
| 01      | System Architecture & Design        | What is being built, how the parts connect, and where each part runs                     | Owners, technical team                     |
| 02      | Requirements & Data Specification   | What each line and surface must do, the access model, and the data design                | Process owners, accountant, technical team |
| 03      | Security, Privacy & Operations Plan | How data and money are protected, and how the system is run                              | Owners, legal adviser, technical team      |
| 04      | Discovery Checklist & Decision Log  | What we still need to learn, and what has been decided                                   | Everyone in Phase 0                        |
| 05      | Development Outline: Start to End   | The phases, work, quality gates, cutover, and operations                                 | Owners, technical team                     |
| 06      | Technology Stack & UI Design Guide  | The stack, framework rules, deployment, performance, mobile, and the glass design system | Technical team, designer                   |
| 07      | Kickoff Plan: Phases 0 and 1        | Week-by-week and sprint-by-sprint plan to start                                          | Owners, technical team                     |
| 08      | Project Charter & Statement of Work | Scope, acceptance, responsibilities, change control, and payment terms                   | Owners, legal adviser                      |
| 09      | Discovery Workshop Pack & Templates | Session agendas and the templates used all project long                                  | Everyone                                   |

# 3. Suggested reading order

| **Reader**                              | **Read in this order**                                                        |
| --------------------------------------- | ----------------------------------------------------------------------------- |
| Owners and sponsor                      | 00, 01 (sections 1 to 4), 08, 05 (sections 1 to 4), 07, 04                    |
| Process owners (loans, fleet, services) | 00, 02 (your line), 09 (your session), 04 (your questions)                    |
| Accountant                              | 00, 02 (shared foundation and ledger templates), 05 (cutover), 09 (session 5) |
| Legal adviser                           | 00, 03 (section 6), 02 (compliance checklist), 08                             |
| Technical team                          | 01, 06, 02, 03, 05, 07                                                        |
| Designer                                | 06 (section 9), 02 (surfaces), 09 (session 9)                                 |

# 4. How the documents fit together

- **01** sets the shape. **02** fills in the detail. **03** adds the protection. **06** chooses the tools.

- **04** is the working list of questions and decisions. It feeds the others, and its answers update them.

- **05** and **07** turn all of that into phases and sprints. **08** turns it into an agreement. **09** supplies the meetings and forms.

- Version 0.4 of every document is a draft. Items marked \[CONFIRM\] need a decision from the company, the accountant, or a lawyer.

- No calendar dates are fixed. Every document shows its period, and the plan counts weeks from the start of Phase 0.

# 5. The first week

1.  Agree and sign the charter outline (08), with the legal adviser's review of the bracketed sections.

2.  Open the company-owned accounts listed in the Kickoff Plan (07, section 2).

3.  Send the Discovery Checklist and the document inventory (04) to the process owners.

4.  Book the ten discovery sessions (09, Part A).

5.  Start the long-lead items: licence confirmation, payment provider, SMS sender, and domains.

6.  Create the repository and protect the main branch (ticket T-01).

# 6. Glossary

| **Term**               | **Meaning**                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Front database         | The database behind the customer-facing side, for accounts, requests, verification, and the customer's view of status       |
| Main database          | The system of record for the business: customers, loans, ledger, rentals, projects, staff, and audit                        |
| Customer API           | The public API that serves the website, the PWA, and the mobile app. It reaches only the Front database                     |
| Back-office API        | The staff API. It sits behind the zero-trust gateway and reaches only the Main database                                     |
| Importer and projector | The worker that moves committed submissions from Front into Main and sends status updates back                              |
| Commitment event       | The moment a customer firmly agrees, for example by accepting a loan offer, paying a booking deposit, or signing a proposal |
| Zero-trust gateway     | A service that checks identity, MFA, and device before any request reaches the back office                                  |
| PWA                    | A web app that can be installed on a phone's home screen                                                                    |
| Ledger                 | The double-entry record of all money movements, shared by the three lines                                                   |
| Maker-checker          | A rule that one person prepares an action and a second person approves it                                                   |
| Record scope           | A rule limiting which rows a worker sees, such as own, branch, or business line                                             |
| Break-glass access     | Emergency access that needs a second approver, expires quickly, and is fully logged                                         |
| Hash chain             | A way of linking records so any change to earlier records is detectable                                                     |
| UAT                    | User acceptance testing: process owners confirm the system works for their real work                                        |
| Hypercare              | The short, closely supported period right after go-live                                                                     |
