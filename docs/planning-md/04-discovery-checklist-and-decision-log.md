Company Business Platform: Loans, Car Hire and Software Services

Prepared by: Beyond (richardkuthita.com) · Version 0.4 (draft for review) · Period: Phase 0 (weeks 1 to 4)

# 1. Purpose

This document collects what we need from the company before the schema and build begin, and records each decision as it is made. Fill in the Answer column during discovery sessions. Anything left blank becomes an assumption in section 7 and is revisited before the foundation phase ends.

# 2. Stakeholders and roles

| **Name** | **Role**                | **Responsible for**            | **Can approve**              |
| -------- | ----------------------- | ------------------------------ | ---------------------------- |
|          | Owner or owners         | Final decisions, budget, risk  | Scope, thresholds, launch    |
|          | Operations manager      | Day-to-day workflows           | Process changes              |
|          | Finance or accountant   | Books, tax, reconciliation     | Ledger and chart of accounts |
|          | Loans lead              | Lending policy and collections | Loan products, limits        |
|          | Fleet lead              | Vehicles, pricing, maintenance | Fleet and rental rules       |
|          | Services lead           | Proposals, projects, delivery  | Service terms                |
|          | Legal adviser           | Licences, contracts, privacy   | Compliance sign-off          |
|          | Technical lead (Beyond) | Design and build               | Architecture                 |

# 3. Questions for the company

## 3.1 Company and compliance

| **ID** | **Question**                                                                                 | **Why it matters**                                                 | **Answer** |
| ------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ---------- |
| C-01   | In which country and regions does the company operate?                                       | Decides the laws, tax, payment methods, and data rules             |            |
| C-02   | What licences and registrations does it hold for lending, car hire, and software services?   | Lending is regulated; licence numbers must be shown and reported   |            |
| C-03   | Which regulators require reports, and how often?                                             | Defines reporting features                                         |            |
| C-04   | Is the company registered as a data controller or processor, and who is the privacy contact? | Privacy notice and breach procedure                                |            |
| C-05   | Does it already have a lawyer and an accountant?                                             | Review of contracts, retention, and accounting treatment           |            |
| C-06   | Is the company a licensed or registered lender, and what is the status of any application?   | Loans cannot go live without it; the plan gates Phase 3 on it      |            |
| C-07   | Must invoices be issued through the tax authority's electronic invoicing system (eTIMS)?     | Adds an integration and numbering rules to the ledger and invoices |            |

## 3.2 Loans

| **ID** | **Question**                                                                  | **Why it matters**          | **Answer** |
| ------ | ----------------------------------------------------------------------------- | --------------------------- | ---------- |
| L-01   | Does it lend its own funds, partner funds, or both?                           | Ledger and reporting design |            |
| L-02   | What loan products exist today (amount, tenor, rate method, fees, penalties)? | Product configuration       |            |
| L-03   | What is the approval policy, and who approves at which amount?                | Approval matrix             |            |
| L-04   | What documents, collateral, and guarantors are required?                      | Application and KYC fields  |            |
| L-05   | Which credit bureaus or data sources does it use?                             | Integrations and consent    |            |
| L-06   | How are arrears handled (stages, calls, visits, legal)?                       | Collections workflow        |            |
| L-07   | How are restructures and write-offs authorized?                               | Controls and reporting      |            |
| L-08   | How do customers repay (mobile money, bank, cash)?                            | Payments integration        |            |

## 3.3 Car hire

| **ID** | **Question**                                                                 | **Why it matters**              | **Answer** |
| ------ | ---------------------------------------------------------------------------- | ------------------------------- | ---------- |
| H-01   | How many vehicles, types, and branches?                                      | Data size and pricing structure |            |
| H-02   | Self-drive, with drivers, or both?                                           | Driver records and pricing      |            |
| H-03   | What are the pricing rules (daily, weekly, seasonal, extras, mileage, fuel)? | Pricing engine                  |            |
| H-04   | What deposit and damage policy applies?                                      | Deposit and claims workflow     |            |
| H-05   | What insurance covers the fleet and renters?                                 | Contract and claims data        |            |
| H-06   | Are one-way or cross-border rentals allowed?                                 | Booking rules                   |            |
| H-07   | How are fines, tolls, and late returns handled?                              | Charge-back workflow            |            |
| H-08   | Is telematics or GPS used or planned?                                        | Optional integration            |            |

## 3.4 Software services

| **ID** | **Question**                                                                    | **Why it matters**                        | **Answer** |
| ------ | ------------------------------------------------------------------------------- | ----------------------------------------- | ---------- |
| S-01   | Which services are offered, and which billing models (fixed, hourly, retainer)? | Invoicing design                          |            |
| S-02   | What templates exist for proposals, SOWs, and contracts?                        | Document generation                       |            |
| S-03   | Which tools does the delivery team use (tickets, repositories, time tracking)?  | Integrations instead of rebuilding        |            |
| S-04   | What are the IP, warranty, and support terms?                                   | Contract templates and handover checklist |            |

## 3.5 Finance, payments, and tax

| **ID** | **Question**                                                             | **Why it matters**                | **Answer** |
| ------ | ------------------------------------------------------------------------ | --------------------------------- | ---------- |
| F-01   | Which accounting software and chart of accounts exist today?             | Build versus integrate, migration |            |
| F-02   | Which payment methods and providers does it want to accept?              | Integration scope and fees        |            |
| F-03   | How are tax and VAT applied to each line?                                | Invoicing and ledger rules        |            |
| F-04   | Is revenue recognized differently for milestones, deposits, or interest? | Posting templates                 |            |
| F-05   | What reports do the owners, accountant, and regulators expect?           | Reporting scope                   |            |

## 3.6 People, customers, and operations

| **ID** | **Question**                                                                                                                 | **Why it matters**                                     | **Answer** |
| ------ | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ---------- |
| P-01   | Who will use the back office, and what can each role see and do?                                                             | Roles and permissions                                  |            |
| P-02   | Are staff on multiple branches or remote?                                                                                    | Access layer and device rules                          |            |
| P-03   | What channels do customers prefer (phone, SMS, WhatsApp, email)?                                                             | Notifications                                          |            |
| P-04   | Expected volumes: customers, loans, bookings, projects per month                                                             | Infrastructure sizing                                  |            |
| P-05   | Languages, currencies, and time zones needed                                                                                 | Localization                                           |            |
| P-06   | Peak hours and downtime tolerance                                                                                            | Availability and backup objectives                     |            |
| P-07   | Which job roles exist today, and which modules does each need (none, view, own records, branch records, manage, administer)? | Role bundles and levels in the access model            |            |
| P-08   | Which records or fields must be hidden from some workers (for example ID documents, salaries, deposits)?                     | Record rules and field masking                         |            |
| P-09   | Which two jobs must never be done by the same person?                                                                        | Separation-of-duties rules                             |            |
| P-10   | What share of customers use smartphones, which operating systems, and how reliable is their connectivity?                    | Mobile channel priority, PWA versus app, offline needs |            |

## 3.7 Existing records and paperwork

| **ID** | **Question**                                                                     | **Why it matters**            | **Answer** |
| ------ | -------------------------------------------------------------------------------- | ----------------------------- | ---------- |
| R-01   | What paper and spreadsheet records exist, and how far back?                      | Migration plan                |            |
| R-02   | Are there open loans, bookings, and projects to bring in?                        | Opening balances and cut-over |            |
| R-03   | How long are records currently kept, and where?                                  | Retention schedule            |            |
| R-04   | Which corporate documents have expiry dates (licences, insurance, permits, tax)? | Compliance calendar           |            |

## 3.8 Brand, content, and launch

| **ID** | **Question**                                                       | **Why it matters**                | **Answer** |
| ------ | ------------------------------------------------------------------ | --------------------------------- | ---------- |
| B-01   | Which domain names are owned, and who controls DNS?                | Hostnames and takeover prevention |            |
| B-02   | Is real photography, copy, and legal text available for each line? | Content readiness                 |            |
| B-03   | Which line should launch first, and what is the target date?       | Phase order                       |            |
| B-04   | Who will train staff and support customers?                        | Handover and support              |            |

# 4. Document and form inventory

List every form, register, and paper the company uses today. Each one becomes a feature, a template, or a data field.

| **Document**                                                   | **Line**  | **Who completes it** | **How often** | **Paper or digital** | **Kept for** | **Notes** |
| -------------------------------------------------------------- | --------- | -------------------- | ------------- | -------------------- | ------------ | --------- |
| Loan application form                                          | Loans     |                      |               |                      |              |           |
| ID copy and proof of income                                    | Loans     |                      |               |                      |              |           |
| Guarantor form and collateral record                           | Loans     |                      |               |                      |              |           |
| Loan agreement and repayment receipts                          | Loans     |                      |               |                      |              |           |
| Rental agreement                                               | Car hire  |                      |               |                      |              |           |
| Vehicle inspection sheet                                       | Car hire  |                      |               |                      |              |           |
| Vehicle logbook, insurance certificate, inspection certificate | Car hire  |                      |               |                      |              |           |
| Fines and toll register                                        | Car hire  |                      |               |                      |              |           |
| Proposal, SOW, and change request                              | Services  |                      |               |                      |              |           |
| Invoices and receipts                                          | All       |                      |               |                      |              |           |
| Business licences and permits                                  | Corporate |                      |               |                      |              |           |
| Tax returns and payment records                                | Corporate |                      |               |                      |              |           |
| Staff contracts and ID records                                 | Corporate |                      |               |                      |              |           |

# 5. Approval matrix (to be completed with the owners)

| **Action**                     | **Maker role** | **Checker role** | **Limit** |
| ------------------------------ | -------------- | ---------------- | --------- |
| Loan approval                  |                |                  |           |
| Loan disbursement              |                |                  |           |
| Ledger adjustment              |                |                  |           |
| Refund or deposit claim        |                |                  |           |
| Write-off or restructure       |                |                  |           |
| Rate, product, or price change |                |                  |           |
| User and role changes          |                |                  |           |

# 6. Decision log

| **ID** | **Decision**                          | **Options**                                                                                                                       | **Recommendation**                                                                                                                                                 | **Decided** | **Owner**                | **Period** |
| ------ | ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | ------------------------ | ---------- |
| D-01   | Architecture style                    | Modular monolith or separate services                                                                                             | Modular monolith with two entry points                                                                                                                             | Proposed    |                          |            |
| D-02   | Database structure                    | One database; six separate; Front and Main                                                                                        | Front (intake and customer view) and Main (system of record), linked by a one-way importer                                                                         | Proposed    |                          |            |
| D-03   | Delivery order                        | Car hire first or loans first                                                                                                     | Foundation first, then the line that is simplest to pilot or most needed                                                                                           | Proposed    |                          |            |
| D-04   | Staff access layer                    | Hosted zero-trust service or self-run VPN                                                                                         | Hosted zero-trust service with MFA                                                                                                                                 | Proposed    |                          |            |
| D-05   | Customer sign-in                      | One-time code, passwords, passkeys                                                                                                | One-time code with passkeys as an option                                                                                                                           | Proposed    |                          |            |
| D-06   | Hosting provider and region           | Several                                                                                                                           | Choose after C-01 and data rules are known                                                                                                                         | Proposed    |                          |            |
| D-07   | Payment providers                     | Mobile money, cards, bank transfer                                                                                                | Choose after F-02                                                                                                                                                  | Proposed    |                          |            |
| D-08   | Accounting                            | Internal ledger only, or integrate with accounting software                                                                       | Internal ledger; integrate if the accountant requires it                                                                                                           | Proposed    |                          |            |
| D-09   | Retention periods                     | Per data type                                                                                                                     | Set with the legal adviser                                                                                                                                         | Proposed    |                          |            |
| D-10   | Approval thresholds                   | Per action                                                                                                                        | Set with the owners using section 5                                                                                                                                | Proposed    |                          |            |
| D-11   | Penetration test                      | Provider, scope, date                                                                                                             | Before launch, with written authorization                                                                                                                          | Proposed    |                          |            |
| D-12   | Domain and hostname plan              | Marketing, app, and office hostnames                                                                                              | As in the System Architecture & Design                                                                                                                             | Proposed    |                          |            |
| D-13   | Staff access model                    | Single admin password; fixed roles; module-based roles with levels and record scopes                                              | Module-based roles with levels, record scopes, field masking, and separation-of-duties rules                                                                       | Proposed    |                          |            |
| D-14   | Application framework                 | Next.js throughout; Next.js plus Django back office; Next.js plus Fastify, Express, or NestJS API                                 | Next.js for all interfaces with a Fastify API for the back office                                                                                                  | Yes         | Beyond                   | Phase 0    |
| D-15   | Back-office UI delivery               | Next.js static export; Next.js server; separate single-page app                                                                   | Next.js static export, client-rendered, so the back office runs no Next.js server                                                                                  | Proposed    |                          |            |
| D-16   | Hosting pattern                       | Everything on Vercel; web UIs on a CDN or Vercel with APIs, worker, and databases in private containers; everything in containers | Web UIs on a CDN or Vercel. Customer API, back-office API, worker, and databases in private containers with no public database endpoint. Compare plan prices first | Open        |                          |            |
| D-17   | Typed query layer                     | Drizzle; Kysely                                                                                                                   | Decide in Phase 1 with a short trial on the booking and ledger slices                                                                                              | Open        |                          |            |
| D-18   | Mobile channel                        | PWA only; PWA first then an Expo customer app; Expo app from the start                                                            | PWA first, Expo customer app later                                                                                                                                 | Yes         | Beyond                   | Phase 0    |
| D-19   | Customer API shape and mobile sign-in | REST with OpenAPI over Fastify; session cookie via the portal's server for web; OAuth 2.0 with PKCE for mobile                    | Versioned REST API with OpenAPI, shared by the portal and the app                                                                                                  | Open        |                          |            |
| D-20   | Jurisdiction and lending licence gate | Confirm Kenya and the Central Bank non-deposit-taking credit provider regime; other jurisdiction                                  | Record the licence or registration status in the system. No loan product goes live until an owner confirms it and the legal adviser signs the compliance gate      | Open        | Owners and legal adviser | Phase 0    |
| D-21   | Tax invoicing                         | Internal invoices only; integrate with KRA eTIMS                                                                                  | The accountant confirms whether eTIMS invoicing applies per line. If it does, add an integration ticket (T-23)                                                     | Open        | Finance                  | Phase 0    |
| D-22   | Repository and account ownership      | Company GitHub organization from the first commit; personal repository transferred later                                          | Company-owned organization with the developer as a member. A temporary personal repository is allowed if it is transferred before Phase 1 ends                     | Proposed    | Owners                   | Phase 0    |

# 7. Assumptions register

| **ID** | **Assumption**                                                                                                        | **Risk if wrong**                                                                          | **Confirm by**                        |
| ------ | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------- |
| A-01   | One company runs all three lines under common ownership                                                               | Separate entities would need separate ledgers or entity dimensions                         | Phase 0                               |
| A-02   | Lending and rental rules allow online applications and e-signatures                                                   | Features may need paper steps                                                              | Phase 0, legal adviser                |
| A-03   | Customers have mobile phones and can receive one-time codes                                                           | Alternative verification needed                                                            | Phase 0                               |
| A-04   | Staff have reliable internet and managed devices                                                                      | Access layer rules may need adjusting                                                      | Phase 0                               |
| A-05   | Existing records can be digitized within the project                                                                  | Migration may need its own workstream                                                      | Phase 0                               |
| A-06   | The example role bundles roughly match the company's real job roles                                                   | Role and level design must be redone                                                       | Phase 0, owners                       |
| A-07   | Customer and transaction volumes are modest, so one well-indexed PostgreSQL instance per database is enough at launch | Earlier scale-up work and different hosting plans                                          | Phase 0, question P-04                |
| A-08   | Most customers will reach the platform on smartphones, so the mobile channel matters early                            | Priority and sequencing of the PWA and the app                                             | Phase 0, question P-10                |
| A-09   | The company operates in Kenya, and its lending falls under the Central Bank non-deposit-taking credit provider regime | Licensing, reporting, tax-invoicing, and data rules change; the loans phase may be blocked | Phase 0, question C-01, legal adviser |

# 8. Sign-off

| **Name** | **Role** | **Decision or section approved** | **Signature** | **Date** |
| -------- | -------- | -------------------------------- | ------------- | -------- |
|          |          |                                  |               |          |
|          |          |                                  |               |          |
|          |          |                                  |               |          |
