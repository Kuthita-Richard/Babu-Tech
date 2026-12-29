Company Business Platform: Loans, Car Hire and Software Services

Prepared by: Beyond (richardkuthita.com) · Version 0.4 (draft for review) · Period: Whole project (Phases 0 to 9)

# 1. How to read this document

Requirement IDs: SH (shared foundation), LN (loans), CH (car hire), SV (software services), AC (access control), MB (mobile channel), NF (non-functional). Priority: **M** = must, **S** = should, **C** = could. Items marked **\[CONFIRM\]** depend on the company's answers in the Discovery Checklist & Decision Log.

# 2. Shared foundation

| **ID** | **Requirement**                                                                                                                                                                                          | **Pri** |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| SH-01  | One Party model with roles (customer, borrower, renter, client, guarantor, staff) so one person is never duplicated across lines                                                                         | M       |
| SH-02  | Customer sign-in is separate from staff sign-in. MFA is mandatory for staff                                                                                                                              | M       |
| SH-03  | Module-based role access control (section 7), with two-person approval above set thresholds (disbursement, ledger adjustment, refund, write-off)                                                         | M       |
| SH-04  | One double-entry ledger shared by all lines, with dimensions: business line, branch, vehicle, project, loan product                                                                                      | M       |
| SH-05  | Payments: state machine, idempotency keys, raw payload storage, webhook log, settlement reconciliation                                                                                                   | M       |
| SH-06  | Documents: versioned, hashed, private storage, e-signature with an audit trail kept as long as the document                                                                                              | M       |
| SH-07  | Notifications: templates, delivery logs, opt-out, channel preferences                                                                                                                                    | M       |
| SH-08  | Audit trail: who, what, which record, when, from where, before and after values. Includes failed logins and reads of sensitive records                                                                   | M       |
| SH-09  | Consent register: purpose, date, notice version, channel, withdrawal                                                                                                                                     | M       |
| SH-10  | Retention schedule per data type with purge jobs; access, correction, and erasure workflow; breach procedure                                                                                             | M       |
| SH-11  | Corporate records and compliance calendar with expiry reminders (licences, insurance, tax, contracts, assets)                                                                                            | M       |
| SH-12  | Reporting per line and consolidated, with export                                                                                                                                                         | S       |
| SH-13  | Configuration (products, pricing rules, thresholds, templates) editable by authorized admins, with change history                                                                                        | S       |
| SH-14  | Tax invoicing: invoices carry the data and numbering the tax authority requires. Where electronic tax invoicing applies (eTIMS in Kenya), invoices are issued through it \[CONFIRM with the accountant\] | M       |

# 3. Loans

Lifecycle: prospect, application, verification (KYC and AML), assessment, approval, agreement, disbursement, servicing, arrears and collections, restructure or write-off, closure.

| **ID** | **Requirement**                                                                                                                                                                       | **Pri** |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| LN-01  | Product configuration: limits, tenor, grace period, fees, penalties, rate method (flat or reducing balance). Products are versioned and each loan keeps the terms it was signed under | M       |
| LN-02  | Application capture: identity, income, employment, existing debts, collateral, guarantors, documents                                                                                  | M       |
| LN-03  | KYC and AML evidence with consent records (data collection, credit-bureau checks, agreement acceptance)                                                                               | M       |
| LN-04  | Affordability and scoring, with the rule or scorecard version stored on each decision                                                                                                 | M       |
| LN-05  | Multi-level approvals with reasons and recorded overrides                                                                                                                             | M       |
| LN-06  | Agreement generation and e-signature                                                                                                                                                  | M       |
| LN-07  | Disbursement posted to the ledger with two-person approval                                                                                                                            | M       |
| LN-08  | Repayment schedules, accruals, fees, penalties. Support backdated and value-dated transactions                                                                                        | M       |
| LN-09  | Collections: days past due, promise-to-pay, contact attempts, outcomes                                                                                                                | M       |
| LN-10  | Restructure and reschedule with a separate register; early settlement quotes                                                                                                          | M       |
| LN-11  | Portfolio metrics: PAR30, PAR60, PAR90, non-performing loans, provisioning, write-offs, recoveries, yield                                                                             | M       |
| LN-12  | Regulatory and credit-bureau reporting under local rules \[CONFIRM\]                                                                                                                  | M       |
| LN-13  | Complaints log and resolution tracking                                                                                                                                                | S       |
| LN-14  | Lending licence or registration status is recorded in the system. A loan product cannot be activated until an owner confirms the status, and the confirmation is audited \[CONFIRM\]  | M       |

# 4. Car hire

| **ID** | **Requirement**                                                                                                                                                                           | **Pri** |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| CH-01  | Fleet master: registration, type, purchase cost, insurance and inspection expiry, service schedule, odometer, status (available, rented, maintenance, out of service)                     | M       |
| CH-02  | Booking engine: a database exclusion constraint prevents overlapping bookings per vehicle, with a turnaround buffer. Holds expire (for example after 10 minutes). Requests are idempotent | M       |
| CH-03  | Driver verification (licence, ID, age, driving history) at account creation, not at booking                                                                                               | M       |
| CH-04  | Pricing: rate tables, seasons, extras, mileage and fuel policy, late fees, cancellation rules                                                                                             | M       |
| CH-05  | Deposits taken at booking, released after a clean return inspection, claimed on damage                                                                                                    | M       |
| CH-06  | Pickup and return inspections with photos, mileage, fuel, and notes                                                                                                                       | M       |
| CH-07  | Fines and tolls tracked, matched to rentals, and charged to customers                                                                                                                     | S       |
| CH-08  | Maintenance and out-of-service blocks that remove availability immediately                                                                                                                | M       |
| CH-09  | Rental agreement e-signed; insurance coverage recorded                                                                                                                                    | M       |
| CH-10  | Metrics: utilization, revenue per vehicle per day, maintenance cost per vehicle, damage recovery rate, profit per vehicle                                                                 | M       |
| CH-11  | Optional telematics (odometer, GPS)                                                                                                                                                       | C       |

To confirm: with or without drivers, number of branches, one-way rentals, cross-border use, insurance arrangements **\[CONFIRM\]**.

# 5. Software services

| **ID** | **Requirement**                                                                                                                      | **Pri** |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| SV-01  | Lead and enquiry pipeline with qualification                                                                                         | M       |
| SV-02  | Proposal and statement of work are separate records. The SOW states scope, deliverables, timeline, payment terms, and change control | M       |
| SV-03  | Client record: identity, contacts, invoicing address, currency, contract, PO, or SOW reference                                       | M       |
| SV-04  | Change requests: estimate, client approval, supplemental invoice                                                                     | M       |
| SV-05  | Billing models: fixed milestone, time and materials, retainer with overage                                                           | M       |
| SV-06  | Time and expense tracking against the estimate or retainer allocation                                                                | S       |
| SV-07  | Client portal: milestone status, files, invoices, support requests                                                                   | M       |
| SV-08  | Handover checklist: repository, credentials, documentation, warranty period, support terms                                           | S       |
| SV-09  | Metrics: project margin, utilization, unbilled work, burn against estimate, overdue invoices                                         | M       |

Do not rebuild a full project-management tool. Keep milestones, status, files, and invoices in the portal and link out to the delivery tools the team already uses.

# 6. Surfaces

| **Surface**                       | **Must capture and show**                                                                                                                                                                                                                                                     |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Marketing site                    | A page per line and per product, vehicle, or service. Lead forms with consent. Cookie consent. Targets: largest contentful paint under 2.5 seconds, WCAG 2.2 AA, structured data, full mobile parity                                                                          |
| Customer portal                   | Profile and ID upload, requests, tracking, loan self-service (schedule, balance, repay, statements, settlement quote), bookings, project status, invoices and payments, documents, notification preferences, consent management, data export and deletion request, complaints |
| Installable PWA                   | The customer portal installable on the home screen, with offline viewing of statements and bookings, and push notifications where supported                                                                                                                                   |
| Customer mobile app (later phase) | An Expo app on the same customer API: sign-in with biometrics, car booking, loan application with camera ID capture, repayments and statements, project progress, push notifications, consent requests                                                                        |
| Back office                       | Work queues (KYC review, approvals, collections), fleet and handover desk, project desk, finance (ledger, reconciliation, period close, tax), reports, admin (users, roles, products, pricing, thresholds), audit viewer, corporate records                                   |

## 6.1 Mobile channel requirements

| **ID** | **Requirement**                                                                                                                                                    | **Pri** |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| MB-01  | The portal is installable as a PWA, with a manifest and a service worker for offline viewing                                                                       | M       |
| MB-02  | One versioned customer API serves the portal and the mobile app. Old versions keep working for a defined period, and the API can require a minimum app version     | M       |
| MB-03  | Mobile sign-in uses OAuth 2.0 with PKCE through the system browser, short-lived access tokens, rotating refresh tokens, and storage in the platform's secure store | M       |
| MB-04  | Biometric unlock, and step-up authentication before payments and changes to payout or contact details                                                              | M       |
| MB-05  | App and device integrity checks (Play Integrity, App Attest) verified on the server for sensitive actions                                                          | S       |
| MB-06  | Push notifications for status, payments, and reminders, with no sensitive details in the message text                                                              | M       |
| MB-07  | Camera capture for documents, with no access to the photo library, contacts, location, or call logs                                                                | M       |
| MB-08  | Store compliance for lending features: financial declarations, cost disclosures, licence details, and privacy policy \[CONFIRM\]                                   | S       |
| MB-09  | Shared design tokens and the in-app Reduce transparency setting                                                                                                    | M       |
| MB-10  | The mobile app is included in the penetration test and in the patch policy                                                                                         | M       |

# 7. Access control model (module-based)

Staff access works module by module, similar to the app-level access model in Odoo: each worker is given a level per module, and finer rules narrow it further. Customers are a separate class of user (the equivalent of Odoo's portal users) who can only see their own data through the portal.

## 7.1 Layers

Access is checked in this order, and every layer must allow the action:

1.  **Module access.** Which modules the worker can open at all. Modules not granted are hidden and denied by the API.

2.  **Level inside the module.** None, Viewer, Officer (own records), Officer (branch or team), Manager, Admin.

3.  **Action permissions.** Read, create, and update, plus named actions such as approve, disburse, reverse, export, and view sensitive data. Business records are reversed or voided, never deleted.

4.  **Record rules.** Which rows the worker can see: own, assigned, branch, business line, status (for example collections officers see only loans past due), and amount limits.

5.  **Field rules.** KYC documents, ID numbers, and staff data are masked unless the role carries that field group.

6.  **Separation-of-duties rules.** Combinations that no one may hold together, such as creating and approving the same disbursement.

7.  **Approval limits.** The maker-checker thresholds in the Security, Privacy & Operations Plan.

## 7.2 Modules

Customers, Loans (applications, underwriting, servicing, collections), Car hire (fleet, booking desk, maintenance), Services (pipeline, proposals, projects), Finance (ledger, payments and reconciliation, invoices, tax), Documents and e-signature, Corporate records, Reports, Administration (users and roles, configuration), and Audit viewer.

## 7.3 Levels

| **Level**                | **Meaning**                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| None                     | Module is hidden and the API denies every request                                                 |
| Viewer                   | Read-only within the record scope                                                                 |
| Officer (own)            | Create and edit records the worker owns or is assigned                                            |
| Officer (branch or team) | Create and edit records across the worker's branch or team                                        |
| Manager                  | Approve within limits, reassign work, see manager reports                                         |
| Admin                    | Configure the module (products, rates, templates). Does not include business approvals by default |

## 7.4 Example role bundles

| **Role**             | **Customers** | **Loans**              | **Car hire**     | **Services**  | **Finance** | **Corporate**     | **Reports** | **Admin**               |
| -------------------- | ------------- | ---------------------- | ---------------- | ------------- | ----------- | ----------------- | ----------- | ----------------------- |
| Loan officer         | Own           | Officer (own)          | None             | None          | None        | None              | Own         | None                    |
| Collections officer  | Viewer        | Collections (assigned) | None             | None          | None        | None              | Own         | None                    |
| Loans manager        | Branch        | Manager                | None             | None          | Viewer      | None              | Manager     | None                    |
| Fleet clerk          | Branch        | None                   | Officer (branch) | None          | Viewer      | None              | Own         | None                    |
| Fleet manager        | Branch        | None                   | Manager          | None          | Viewer      | Vehicle documents | Manager     | None                    |
| Services officer     | Own           | None                   | None             | Officer (own) | None        | None              | Own         | None                    |
| Project manager      | Viewer        | None                   | None             | Manager       | Viewer      | None              | Manager     | None                    |
| Accountant           | Viewer        | Viewer                 | Viewer           | Viewer        | Officer     | None              | All         | None                    |
| Finance manager      | Viewer        | Viewer                 | Viewer           | Viewer        | Manager     | Viewer            | All         | None                    |
| Owner                | Viewer        | Manager                | Manager          | Manager       | Manager     | Manager           | All         | Approves access changes |
| Access administrator | None          | None                   | None             | None          | None        | None              | None        | Users and roles only    |
| Auditor              | Viewer        | Viewer                 | Viewer           | Viewer        | Viewer      | Viewer            | All         | Audit logs              |

The final role list and levels come from the company's job roles **\[CONFIRM\]**. A worker can hold several roles, each with its own scope (for example, Fleet clerk at one branch only) and a validity period, so temporary cover expires automatically.

## 7.5 Requirements

| **ID** | **Requirement**                                                                                                                                         | **Pri** |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| AC-01  | Access is granted per module and level, through role bundles that administrators can edit                                                               | M       |
| AC-02  | Record rules limit rows by owner, assignment, branch, business line, status, and amount                                                                 | M       |
| AC-03  | Field-level masking for KYC, ID numbers, and staff data, with a separate permission to view                                                             | M       |
| AC-04  | Named action permissions (approve, disburse, reverse, export, view sensitive) separate from read and write                                              | M       |
| AC-05  | Separation-of-duties conflicts are defined and the system refuses assignments that break them                                                           | M       |
| AC-06  | New users start with no access. Roles can carry start and end dates                                                                                     | M       |
| AC-07  | No superuser bypass. Emergency access is break-glass: second approver, time-limited, fully logged                                                       | M       |
| AC-08  | At least two owner-level approvers exist, and a recovery procedure is documented, so the company cannot lock itself out of access administration        | M       |
| AC-09  | The access administrator cannot approve loans or post ledger entries. Role and permission changes require two-person approval                           | M       |
| AC-10  | Every permission check runs on the server. Hiding a menu is cosmetic only. Database row-level security with default deny backs up sensitive tables      | M       |
| AC-11  | Quarterly access review report listing every user, role, scope, and last use                                                                            | S       |
| AC-12  | Automated tests cover every role, action, and scope (allow and deny), separation-of-duties conflicts, row-scope leaks, field masking, and export limits | M       |

## 7.6 Permission data model (Main database)

| **Table**        | **Purpose**                                                        |
| ---------------- | ------------------------------------------------------------------ |
| modules          | The list of modules and their actions                              |
| permissions      | Module, action, and optional field group                           |
| roles            | Named bundles of permissions with a level per module               |
| role_permissions | Which permissions each role includes, with record-rule definitions |
| user_roles       | User, role, scope (branch, line), valid_from, valid_to, granted_by |
| record_scopes    | Reusable row filters (own, assigned, branch, line, status, amount) |
| field_groups     | Sets of sensitive fields and who may view them                     |
| approval_limits  | Maximum amount per action and role                                 |
| sod_conflicts    | Pairs of permissions or roles that may not be held together        |
| access_reviews   | Review records with reviewer, date, and outcome                    |

# 8. Data design: two databases and the link

## 8.1 Conventions

- Primary keys are UUIDs. Money is stored as integer minor units or fixed-point decimal, never floating point. Timestamps are stored in UTC.

- Business records change state; they are not deleted. Posted ledger rows are never updated.

- Collect the minimum personal data each step needs. Every table has created_at and updated_at.

## 8.2 Front database (intake and customer view)

| **Table**             | **Key fields**                                                                                            | **Purpose**                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| accounts              | id, email, phone, auth methods, status                                                                    | Customer sign-in only                                |
| customers_front       | customer_id, name, contact, verification_level                                                            | Draft profile and verification status                |
| submissions           | id, customer_id, line (loan, rental, service), state, payload, schema_version, payload_hash, committed_at | Applications, booking requests, enquiries            |
| submission_events     | submission_id, event, actor, at                                                                           | Timeline                                             |
| documents             | id, submission_id, storage_path, sha256, mime, size, scan_status                                          | Quarantined uploads                                  |
| consents              | id, customer_id, purpose, notice_version, granted_at, withdrawn_at, channel                               | Consent register                                     |
| payment_inbox         | id, provider, raw_payload, received_at, verified_at, status                                               | Raw callbacks, append-only                           |
| portal_view           | customer_id, object_type, object_id, status, summary, as_of                                               | Read-only projection from Main                       |
| availability_snapshot | vehicle_id, blocked_ranges, updated_at                                                                    | Pushed from Main                                     |
| holds                 | id, vehicle_id, period, expires_at                                                                        | Temporary reservations, with an exclusion constraint |
| otp_codes             | id, target, code_hash, expires_at, attempts                                                               | One-time sign-in and tracking codes                  |

## 8.3 Main database (system of record)

| **Area**            | **Tables**                                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------- |
| Identity and access | staff, roles, permissions, user_roles, approvals (see section 7.6)                                         |
| Customers           | parties, customer_links, kyc_records                                                                       |
| Import              | import_jobs                                                                                                |
| Loans               | loan_products (versioned), loan_accounts, schedules, repayments, collection_cases, restructures            |
| Car hire            | vehicles, rentals, inspections, fines, maintenance_blocks                                                  |
| Services            | clients, proposals, sows, projects, milestones, time_entries, change_requests                              |
| Finance             | chart_of_accounts, journals, ledger_entries (append-only), dimensions, invoices, payments, reconciliations |
| Documents           | documents, signatures                                                                                      |
| Corporate           | licences, insurance_policies, tax_deadlines, assets, reminders                                             |
| Audit               | audit_log, audit_checkpoints                                                                               |

Implementation status (starter build v1.0). Built and tested. Front: accounts, otp_codes, submissions, submission_events, consents, payment_inbox, portal_view, blocked_ranges (stands in for availability_snapshot) and holds. Main: staff, parties, customer_links, import_jobs, roles, role_levels, user_roles, sod_conflicts, approval_limits, ledger_accounts (stands in for chart_of_accounts), journals and ledger_entries. Audit: audit_log, checkpoints and the audit_head view. Not yet built: customers_front and documents (Front); kyc_records, approvals, permissions, role_permissions, record_scopes, field_groups, access_reviews, and every loan, car-hire, services, invoice, payment, and corporate table (Main). The module and action lists live in the permissions package until the permission tables are designed (ticket T-13).

## 8.4 Submission states

draft, submitted, verified, committed, imported, then approved or rejected in Main. Side states: withdrawn, expired.

## 8.5 Commitment events

| **Line** | **The customer commits when**                                  | **Then staff approve**                   |
| -------- | -------------------------------------------------------------- | ---------------------------------------- |
| Loans    | They accept the offer after complete application and documents | Underwriting approval, then disbursement |
| Car hire | The booking is confirmed and the deposit paid                  | Staff confirm and assign the vehicle     |
| Services | They accept the proposal or SOW, or pay the deposit            | Manager accepts the project              |

A committed submission is locked. Later changes are change requests that staff review. Staff can also pull an application manually for walk-in customers.

## 8.6 Import rules

1.  The importer runs in the back-office zone and connects outward. The Front side has no credentials or network path to Main.

2.  It reads committed submissions through a read-only role and registers each in import_jobs. The unique submission_id prevents duplicates.

3.  Workers claim jobs in batches with row locking that skips rows already taken, each claim carrying a lease. A crashed worker's job is reclaimed when the lease expires.

4.  Validate schema version, types, lengths, file checksums, and a malware scan. Recompute payload_hash and compare it with the committed value.

5.  Upsert idempotently on the business key. A job is marked done only if the lease ID still matches.

6.  Create the link row, write the audit event (including the commit hash), and copy documents into Main's private storage.

7.  Push a status update to the Front portal view through a narrow write role.

8.  Failures retry with back-off, then go to a dead-letter state with a reason. The customer sees a request for more information, never a raw error.

9.  A nightly job compares committed counts in Front with imported counts in Main and alerts on gaps.

## 8.7 Identity matching

- The Front issues customer_id and submission_id. Main stores the Front ID in customer_links.

- Never match on name or phone alone. When an import resembles an existing person (same ID number or phone), flag it for a staff merge review. Merges are audited.

- One link row per customer. Each business record in Main references the same main customer ID.

## 8.8 Commit payloads

**Loan**

| **Field**                                 | **Notes**                                            |
| ----------------------------------------- | ---------------------------------------------------- |
| submission_id, customer_id                | UUIDs                                                |
| product_id, product_version               | Terms the customer accepted                          |
| requested_amount, currency, tenor         | Amount in minor units                                |
| purpose, income, employer, existing_debts | Application data                                     |
| guarantors, collateral                    | Lists                                                |
| documents                                 | List of document IDs with sha256                     |
| consent_ids                               | References to the consent register                   |
| offer_id, offer_terms_hash                | The exact offer accepted                             |
| accepted_at, evidence                     | One-time code verification time, IP, user agent hash |

**Car rental**

| **Field**                            | **Notes**                    |
| ------------------------------------ | ---------------------------- |
| vehicle_class or vehicle_id          | Class booked or vehicle held |
| period, pickup_branch, return_branch | Dates and places             |
| driver_ref                           | Verified driver record       |
| extras, quoted_price                 | Priced items                 |
| deposit_amount, deposit_payment_ref  | Confirmed payment            |
| terms_version, accepted_at, evidence | Agreement accepted           |

**Software service**

| **Field**                                      | **Notes**                      |
| ---------------------------------------------- | ------------------------------ |
| service_type, description, budget_range        | Enquiry data                   |
| proposal_id, sow_id                            | Accepted documents with hashes |
| terms_version, accepted_at, signature_evidence | Acceptance proof               |
| deposit_payment_ref                            | If a deposit applies           |

## 8.9 Ledger posting templates (to confirm with the company's accountant)

| **Event**                  | **Debit**                    | **Credit**                                                                    |
| -------------------------- | ---------------------------- | ----------------------------------------------------------------------------- |
| Loan disbursed             | Loans receivable (principal) | Bank or cash; fee income for fees taken                                       |
| Loan repayment             | Bank or cash                 | Loans receivable (principal), interest income or accrued interest, fee income |
| Rental invoiced            | Receivables                  | Rental revenue                                                                |
| Deposit held               | Bank or cash                 | Customer deposits (liability)                                                 |
| Deposit released           | Customer deposits            | Bank or cash                                                                  |
| Deposit claimed for damage | Customer deposits            | Damage recovery income                                                        |
| Services invoiced          | Receivables                  | Service revenue (deferred revenue for milestones not yet earned)              |

Every entry carries the dimensions: line, branch, vehicle, project, product.

# 9. Reporting and KPIs

| **Area**       | **Measures**                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Loans          | PAR30, PAR60, PAR90, NPL ratio, provisions, write-offs, recoveries, yield, approval turnaround, disbursement volume                  |
| Car hire       | Utilization, revenue per vehicle per day, maintenance cost per vehicle, damage recovery rate, booking conversion, profit per vehicle |
| Services       | Project margin, utilization, unbilled work, burn against estimate, overdue invoices, pipeline conversion                             |
| Consolidated   | Profit and loss by line, cash position, receivables ageing, reconciliation exceptions, compliance calendar status                    |
| Funnel (Front) | Submissions by stage, drop-off, time to commit                                                                                       |

# 10. Non-functional requirements

| **ID** | **Requirement**                                                                                                                                                                                                                                 |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NF-01  | Availability target for portal and back office \[CONFIRM\]                                                                                                                                                                                      |
| NF-02  | Recovery point and recovery time objectives set from business impact \[CONFIRM\]                                                                                                                                                                |
| NF-03  | Public pages: largest contentful paint under 2.5 seconds; WCAG 2.2 AA; mobile parity                                                                                                                                                            |
| NF-04  | Structured logging, request IDs, error and latency alerts                                                                                                                                                                                       |
| NF-05  | Migrations are backward compatible so a rollback is safe; a staging environment mirrors production                                                                                                                                              |
| NF-06  | Import plan for existing paper and spreadsheet records, opening balances, and open loans and bookings                                                                                                                                           |
| NF-07  | UTC storage with branch time zones; one base currency plus a currency field per transaction                                                                                                                                                     |
| NF-08  | Security and privacy controls as defined in the Security, Privacy & Operations Plan                                                                                                                                                             |
| NF-09  | Performance budgets: public pages largest contentful paint under 2.5 seconds; back-office common screens 95th-percentile server time under 300 ms; typical database queries under 50 ms at the 95th percentile \[CONFIRM after load profiling\] |
| NF-10  | Scale-up follows the ladder in the Technology Stack & UI Design Guide: fix queries, pooling, caching of public data, replica for reports, partitioning, queues, then hot-account measures                                                       |
| NF-11  | Glassmorphism surfaces meet contrast requirements, include an in-app Reduce transparency setting, and never sit behind amounts, approvals, consent, or signatures                                                                               |
| NF-12  | Customer API versioning policy: at least two versions supported at once, with a published retirement period                                                                                                                                     |
| NF-13  | Mobile security follows the OWASP MASVS checklist \[CONFIRM scope\]                                                                                                                                                                             |

# 11. Compliance checklist (all to be confirmed locally with a lawyer)

- Lending licence or registration (in Kenya, under the Central Bank non-deposit-taking credit provider regulations of 2026), and permitted activities

- Electronic tax invoicing (eTIMS in Kenya) for rental, services, and fee invoices \[CONFIRM with the accountant\]

- KYC and AML obligations, and record retention periods

- Data protection registration, privacy notice, cross-border transfer rules, and treatment of health or sensitive data

- Disclosure of interest, fees, and total cost of credit

- Credit-bureau reporting and consumer complaints procedures

- Validity of electronic signatures and electronic records for each contract type

- Tax treatment, invoicing rules, and filing deadlines

- Vehicle licensing, insurance, and roadworthiness requirements
