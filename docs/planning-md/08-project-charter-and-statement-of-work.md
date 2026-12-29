Company Business Platform: Loans, Car Hire and Software Services

Prepared by: Beyond (richardkuthita.com) · Version 0.4 (draft for review) · Period: Phases 0 to 8

# 1. Status and purpose

This is a working template that sets out what will be built, how it will be accepted, who is responsible for what, and how changes and payments are handled. Fields in \[brackets\] are completed with the company. It is not legal advice. The company's legal adviser must review and complete it, especially sections 11 to 19, before anyone signs.

# 2. Parties and contacts

| **Role**                                                  | **Name**                          | **Contact** |
| --------------------------------------------------------- | --------------------------------- | ----------- |
| Company (client)                                          | \[Company name and registration\] | \[ \]       |
| Company sponsor (final decisions and approvals)           | \[ \]                             | \[ \]       |
| Single point of contact (answers within two working days) | \[ \]                             | \[ \]       |
| Developer and technical lead                              | Beyond (richardkuthita.com)       | \[ \]       |
| Legal adviser                                             | \[ \]                             | \[ \]       |
| Accountant                                                | \[ \]                             | \[ \]       |

# 3. Background and objectives

The company runs three lines of business: loans, car hire, and software development services. It needs one platform that gives customers a website, a portal, and later an optional mobile app, and gives owners and staff a secure back office with one set of books.

**Objectives**

1.  Let customers find the company, verify themselves, request services, and follow progress online.

2.  Give staff one back office for approvals, operations, finance, and corporate paperwork, with access limited by job role.

3.  Keep one ledger across all three lines, reconciled to bank and provider statements.

4.  Protect customer and company data with a security-first design and independent testing.

5.  Deliver in phases so that the first business line goes live early.

**Success measures (targets to be agreed in Phase 0) \[CONFIRM\]**

| **Objective**    | **Measure**                                                                     | **Target** |
| ---------------- | ------------------------------------------------------------------------------- | ---------- |
| Less re-keying   | Share of online submissions imported without manual rework                      | \[ \]%     |
| Faster month-end | Working days to close the books                                                 | \[ \]      |
| Online reach     | Share of bookings, applications, and enquiries started online                   | \[ \]%     |
| Security         | Anonymous-access tests pass; high and critical penetration-test findings closed | 100%       |
| Reliability      | Availability of portal and back office                                          | \[ \]%     |

# 4. Scope of work

## 4.1 In scope

| **Phase**                                 | **Deliverables**                                                                                                                                                   | **Described in**         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| 0\. Discovery and design                  | Discovery sessions, process maps, role and approval matrices, compliance checklist, clickable prototype, signed decision log, baselined backlog                    | Documents 04, 09         |
| 1\. Foundation                            | Identity, zero-trust access, permission engine, ledger, payments framework, documents, notifications, audit trail, Front-to-Main link, customer API, design system | Documents 01, 02, 03, 06 |
| 2\. First business line                   | Website pages, customer portal, installable PWA, and back-office tools for the first line (car hire by default)                                                    | Documents 02, 05         |
| 3\. Loans                                 | Lending lifecycle from application to collections, with reporting                                                                                                  | Document 02              |
| 4\. Software services                     | Enquiries, proposals, statements of work, projects, invoicing, client portal                                                                                       | Document 02              |
| 5\. Corporate records, reporting, finance | Compliance calendar, consolidated reports, reconciliation and period close, configuration admin                                                                    | Document 02              |
| 6\. Hardening and readiness               | Security testing support, recovery drill, performance and accessibility checks, training, runbooks, data migration rehearsals                                      | Documents 03, 05         |
| 7 and 8. Cutover and hypercare            | Go-live, parallel run for the books, hypercare, handover                                                                                                           | Document 05              |

## 4.2 Optional: Phase 9

The customer mobile app (Expo) on the same customer API. It is priced and scheduled separately after the loans pilot.

## 4.3 Out of scope unless added through change control

- Licences, registrations, and regulatory approvals

- Content creation: photography, copywriting, legal text, and translations

- Hosting, provider, SMS, payment, store, and licence fees, which the company pays directly

- A staff field mobile app

- Integration with systems or providers not named in the decision log

- Entering or cleaning historical records, beyond the migration loaders and rehearsals described in the development outline

- Legal, tax, and accounting advice

- Marketing, search-engine campaigns, and ongoing content updates

# 5. Deliverables and acceptance

Each phase ends at a gate. The gate checklists are in the Kickoff Plan and the Development Outline.

| **Gate**             | **Acceptance criteria**                                                                                                                         | **Accepted by**                                   |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Phase 0              | Decision log signed, backlog baselined, role and approval matrices reviewed, compliance checklist received, long-lead items submitted           | Sponsor                                           |
| Foundation (Phase 1) | All gate items in the Kickoff Plan, including attack tests, permission-matrix tests, ledger invariants, round-trip import, backup restore drill | Sponsor and technical lead                        |
| First line pilot     | User acceptance testing signed by the process owner, reconciliation clean, training done, rollback plan written                                 | Sponsor, process owner, accountant                |
| Loans pilot          | As above, plus the legal adviser's compliance sign-off                                                                                          | Sponsor, process owner, accountant, legal adviser |
| Services             | As for the first line                                                                                                                           | Sponsor, process owner, accountant                |
| Phase 5              | Accountant sign-off on reports, period close, and posting templates                                                                             | Accountant and sponsor                            |
| Full go-live         | Penetration-test findings closed, recovery drill passed, migration reconciled, go and no-go met                                                 | Sponsor                                           |
| Hypercare exit       | Stable operations, backlog agreed, runbooks accepted                                                                                            | Sponsor                                           |

# 6. Period and milestones

No calendar dates are fixed in this charter. The period runs from the start of Phase 0 and is expressed in weeks.

| **Phase**                                 | **Small team (weeks)** | **Solo developer (weeks)** |
| ----------------------------------------- | ---------------------- | -------------------------- |
| 0\. Discovery and design                  | 2 to 4                 | 3 to 5                     |
| 1\. Foundation                            | 6 to 10                | 10 to 16                   |
| 2\. First business line                   | 6 to 10                | 10 to 16                   |
| 3\. Loans                                 | 8 to 14                | 14 to 22                   |
| 4\. Software services                     | 4 to 8                 | 6 to 12                    |
| 5\. Corporate records, reporting, finance | 3 to 6                 | 6 to 10                    |
| 6\. Hardening and readiness               | 4 to 6                 | 6 to 8                     |
| 7\. Cutover and go-live                   | 2 to 3                 | 2 to 4                     |
| 8\. Hypercare                             | 2 to 4                 | 2 to 4                     |

The selected scenario is: \[small team / solo\]. Phases overlap where the plan allows it, so the calendar period is shorter than the sum. The period is re-baselined at the end of Phase 0 and carries a contingency of 15 to 25 percent. Delays caused by company dependencies (section 7), such as late decisions, provider onboarding, or access, extend the period by the same amount.

# 7. Responsibilities

| **Area**                    | **Company**                                                   | **Developer**                                   |
| --------------------------- | ------------------------------------------------------------- | ----------------------------------------------- |
| Decisions and approvals     | Sponsor decides within an agreed time and signs gates         | Prepares options and recommendations            |
| Process knowledge and rules | Process owners explain rules and exceptions, and attend demos | Records rules, builds, and tests them           |
| Accounts and access         | Opens and owns all accounts with MFA                          | Uses time-bound access, and hands it back       |
| Content                     | Supplies photos, copy, legal text, and vehicle details        | Builds the pages and templates                  |
| Legal and licences          | Obtains licences and legal review                             | Flags requirements the design depends on        |
| Accounting                  | Accountant defines accounts, tax treatment, and sign-off      | Implements posting templates and reports        |
| Testing                     | Takes part in user acceptance testing and training            | Tests, fixes, and supports acceptance           |
| Security                    | Authorizes testing in writing and acts on findings            | Builds controls, runs tests, and fixes findings |
| Data migration              | Cleans and validates source data                              | Builds loaders and rehearsals, and reconciles   |
| Costs                       | Pays hosting, providers, tools, and fees directly             | Advises on plans and monitors usage             |
| Operations after go-live    | Staff run the business on the platform                        | Supports under section 16                       |

# 8. Assumptions and dependencies

- The assumptions register in the Discovery Checklist & Decision Log applies, including modest volumes and one company with common ownership.

- The company provides a single point of contact who answers within two working days.

- Payment, SMS, credit-bureau, and licence onboarding happens on the timelines the providers give.

- The company's hosting plan supports private networking for the APIs, worker, and databases.

- Decisions D-01 to D-19 are made during Phase 0 and recorded in the log.

- Real customer data is never placed in development or staging.

# 9. Change control

1.  Anyone raises a change request on the change request form (document 09).

2.  The developer assesses the effect on scope, period, cost, and risk, and replies within \[ \] working days.

3.  The sponsor approves, defers, or rejects it in writing.

4.  Approved changes update the backlog, the decision log, and the period before work starts.

5.  Work outside the agreed scope is not started without approval. Small adjustments within a sprint's capacity may be accepted without a formal request \[CONFIRM\].

# 10. Acceptance and sign-off

- Each sprint ends with a demo of working software to the process owners.

- Gates use the acceptance criteria in section 5 and written test results.

- Defects are classed as critical, high, medium, or low. Critical and high defects block acceptance. Medium and low defects are scheduled.

- The company accepts or lists defects within \[ \] working days of delivery. If there is no response, the developer escalates to the sponsor \[CONFIRM how silence is treated\].

# 11. Fees and payment schedule \[to be agreed\]

Payments are linked to gates, not to time spent. Amounts and percentages are agreed with the sponsor.

| **Milestone**    | **Deliverable**                           | **Share** | **Amount** | **Due**       |
| ---------------- | ----------------------------------------- | --------- | ---------- | ------------- |
| Signing          | Charter signed, Phase 0 starts            | \[ \]%    | \[ \]      | On signing    |
| Phase 0 gate     | Signed decision log and baselined backlog | \[ \]%    | \[ \]      | On acceptance |
| Foundation gate  | Phase 1 accepted                          | \[ \]%    | \[ \]      | On acceptance |
| First line pilot | First business line live                  | \[ \]%    | \[ \]      | On acceptance |
| Loans pilot      | Loans live                                | \[ \]%    | \[ \]      | On acceptance |
| Services live    | Software services live                    | \[ \]%    | \[ \]      | On acceptance |
| Full go-live     | Full go-live accepted                     | \[ \]%    | \[ \]      | On acceptance |
| Hypercare exit   | Handover complete                         | \[ \]%    | \[ \]      | On acceptance |

Hourly or daily rate for approved change requests: \[ \]. Optional Phase 9 and any maintenance retainer are priced separately.

# 12. Ownership, licences, and intellectual property \[legal review\]

Suggested starting positions:

- The company owns the delivered custom code, designs, documents, and data once the relevant payment is made. The repository belongs to the company from day one.

- The developer keeps general know-how and any pre-existing tools or libraries, and grants the company a licence to use them as part of the system.

- Open-source and third-party components stay under their own licences. A list of components is delivered with each release.

- The company owns its domains, hosting accounts, and provider accounts.

# 13. Confidentiality and data protection \[legal review\]

- Company and customer information is confidential.

- The company is the data controller and the developer acts as processor where personal data is handled \[CONFIRM\].

- Developer access to production is limited, logged, and time-bound. Personal data is kept out of development and staging.

- Breaches are reported to the sponsor immediately, and handled under the incident procedure in the Security Plan.

- At the end of the engagement, access is removed and any copies of company data are returned or deleted.

# 14. Security testing authorization

The company authorizes independent penetration testing only through a written scope and rules of engagement, as set out in the Security Plan. No one tests the platform or the company's systems without that written authorization. Findings are reported to the sponsor and the technical lead.

# 15. Hosting, accounts, and costs

The company opens and owns all accounts, with MFA, and pays the providers directly. The developer is given the minimum access needed for the current phase, and it is removed at handover. Monthly cost estimates are prepared in Phase 0 and reviewed at each gate.

# 16. Warranty, support, and maintenance \[to be agreed\]

| **Item**                                    | **Term**                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------ |
| Warranty                                    | Defects in delivered work are fixed free of charge for \[ \] days after each go-live |
| Critical issue (service down, data at risk) | Response within \[ \] hours                                                          |
| High issue                                  | Response within \[ \] business hours                                                 |
| Medium and low issues                       | Scheduled in the next release                                                        |
| Maintenance retainer (optional)             | \[ \] per month, covering patches, monitoring, and a set number of hours             |

Exclusions: changes by third-party providers, misuse, unauthorized changes to the system, and requests outside the agreed scope.

# 17. Handover

At the end of hypercare, the company receives:

- all repositories and infrastructure as code

- architecture documents and decision records

- runbooks (incident, recovery, keys, access, importer, reconciliation, month-end)

- user guides and recorded training

- credentials transferred through the company's password manager

- the list of third-party components

- test and penetration-test reports

- an access review confirming that the developer's access is removed or formally extended

# 18. Termination \[legal review\]

Notice period: \[ \]. On termination, the company pays for accepted work and work in progress at the agreed rate, and the developer delivers the repositories, documents, and runbooks within \[ \] working days.

# 19. Legal terms \[to be completed by the legal adviser\]

Liability, indemnities, governing law, dispute resolution, force majeure, and notices.

# 20. Sign-off

| **Name** | **Role**                 | **Signature** | **Date** |
| -------- | ------------------------ | ------------- | -------- |
|          | Company sponsor          |               |          |
|          | Developer (Beyond)       |               |          |
|          | Legal adviser (reviewed) |               |          |
