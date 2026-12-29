Company Business Platform: Loans, Car Hire and Software Services

Prepared by: Beyond (richardkuthita.com) · Version 0.4 (draft for review) · Period: Whole project (Phases 0 to 9) and operations

# 1. Purpose and scope

This plan defines the security, privacy, and operational controls for the platform described in the System Architecture & Design and the Requirements & Data Specification. It applies to the public website, customer portal, back office, both databases, the importer, and all supporting services. Items marked **\[CONFIRM\]** need a decision from the company or its advisers.

# 2. Threat model

**Assets to protect, in order:** customer identity and KYC documents; the ledger and loan records; staff and admin credentials; vehicle and booking integrity; signing keys and backups; company reputation.

**Working assumption:** an attacker may know the architecture, hostnames, technology, and staff names, for example from overheard conversations or public sources. The design must hold anyway. Secrecy is a bonus layer, never the control.

| **Actor or path**                                   | **Typical attempt**                                         | **Main controls**                                                                                                                 |
| --------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Anonymous visitor                                   | Type the back-office URL, scan, brute-force                 | Zero-trust access in front of the back office; no public path to Main; rate limits                                                |
| Customer attacking another customer                 | Guess references, change IDs in requests                    | Random references, ownership checks on every query, second factor on lookups                                                      |
| Fraudster submitting bad data                       | Fake IDs, poisoned files, malicious links                   | Validation at import, file scanning, staff review, links rebuilt from stored paths                                                |
| Phishing or stolen device (owner or staff)          | Steal sessions or credentials                               | Passkeys or hardware keys, device enrolment and encryption, separate admin accounts, login alerts                                 |
| Compromised public side                             | Read pending applications; try to reach Main                | Field and file encryption, no path to Main, narrow database roles, short retention                                                |
| Insider misuse                                      | Edit records, approve own requests, browse beyond their job | Module-based access with record scopes, two-person approval, append-only ledger, audit chain, independent verifier                |
| Attack on the access gateway itself                 | Exploit a gateway vulnerability                             | Hosted zero-trust service, fast patching, app-level login behind it                                                               |
| Vulnerability in the web framework or a dependency  | Exploit a known flaw in a public app                        | Containment by zones and narrow database roles, fast patching, WAF, no server functions on the marketing site or back-office UI   |
| Stolen device, stolen token, or tampered mobile app | Replay tokens, repackage the app, automate abuse            | Short-lived tokens in secure storage, biometric and step-up checks, server-side attestation, rate limits, mobile penetration test |
| Ransomware                                          | Encrypt or delete data and backups                          | Immutable offsite backups, tested restores, least privilege                                                                       |

# 3. Zones and network rules

| **Zone**    | **Contains**                                                                                          | **Rules**                                                                          |
| ----------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Public      | Marketing site, customer portal, customer API                                                         | Internet-facing. Only the customer API reaches the Front database                  |
| Front data  | Front database, quarantine file store                                                                 | Private network; no inbound from the internet                                      |
| Back-office | Back-office UI files and Fastify API, importer, projector, ledger service, Main database, audit store | No inbound from the internet; staff enter only through the zero-trust access layer |

Rules:

- Connections between zones start from the back-office side only. The public and Front zones hold no credentials for Main.

- The access layer checks identity, MFA, device status, and policy before any request reaches the back-office app. Failed checks get a block page generated by the access service.

- The connector on the back-office side makes outbound connections only, so no inbound firewall ports are open.

- Keep a break-glass route for the access service itself, held by two owners, protected with hardware keys, and tested quarterly.

- Patch gateway and edge components within 24 to 48 hours of a critical advisory.

# 4. Authentication, authorization, and approvals

**Customers:** email or phone with a one-time code, passkeys as an option. Rate-limit and lock out repeated failures. Tracking lookups need the reference plus a second factor, return identical errors for every failure, and show minimal masked data.

**Staff:** individual accounts only (no shared passwords), MFA with passkeys or hardware keys, device enrolment, separate administrator accounts for admin work, immediate revocation on departure, and a quarterly access review.

**Sessions:** cookies are host-only with Secure, HttpOnly, SameSite=Strict, and the \_\_Host- prefix where possible. Short idle timeouts for staff. Re-authenticate before disbursement, refunds, write-offs, role changes, and ledger adjustments.

## 4.1 Module-based staff access

Staff permissions follow the module, level, and record-scope model defined in the Requirements & Data Specification, section 7. Security rules for it:

- **Server-side enforcement.** Every back-office API call checks the permission and applies the row filter. Menus and buttons are hidden for convenience only. Database row-level security with default deny backs up the sensitive tables.

- **Least privilege by default.** A new user has no access until roles are assigned. Roles carry start and end dates and a scope (branch, business line).

- **No superuser bypass.** Emergency access is break-glass: it needs a second approver, expires within hours, and every action is logged and reviewed afterwards.

- **No lock-out.** At least two owner-level approvers exist for access changes, and a documented recovery procedure is tested.

- **Access administration is separate.** The access administrator manages users and roles but cannot approve loans or post ledger entries. Role and permission changes need two-person approval.

- **Separation of duties.** The system refuses role combinations listed as conflicts, for example creating and approving the same disbursement, or adjusting and verifying the ledger.

- **Field masking.** KYC documents, ID numbers, and staff data stay masked unless the role carries the matching field group, and each reveal is logged.

- **Reviews.** A quarterly report lists every user, role, scope, and last use. Owners sign off or remove access.

## 4.2 Two-person approval (thresholds to be set by the company) \[CONFIRM\]

| **Action**                          | **Maker**            | **Checker**                            |
| ----------------------------------- | -------------------- | -------------------------------------- |
| Loan disbursement                   | Loan officer         | Manager or finance                     |
| Ledger adjustment                   | Accountant           | Owner or finance manager               |
| Refund or deposit claim above limit | Branch staff         | Manager                                |
| Write-off or restructure            | Collections officer  | Manager and owner above a higher limit |
| Role or permission change           | Access administrator | Owner                                  |
| Product, rate, or pricing change    | Administrator        | Owner                                  |

# 5. Database and service access matrix

| **Component**             | **Database** | **Permissions**                                                                                                    |
| ------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------ |
| Public website            | None         | No database access                                                                                                 |
| Customer portal           | None         | No database access. Calls the customer API                                                                         |
| Customer API              | Front        | Application role: reads and writes its own tables with ownership checks. No schema changes. Never connects to Main |
| Importer                  | Front        | Read-only on submissions and documents. Main: insert and upsert on import and customer tables only                 |
| Projector                 | Front        | Write on portal_view and availability_snapshot only                                                                |
| Back-office API (Fastify) | Main         | Application role with no schema changes. Ledger tables insert-only                                                 |
| Ledger posting service    | Main         | Insert on journals and ledger entries only                                                                         |
| Audit writer              | Audit store  | Insert only. The independent verifier has select only                                                              |
| Migrations                | Both         | A separate role used only by the deployment pipeline                                                               |
| Administrators            | Both         | No standing access. Break-glass access is approved, time-limited, and logged                                       |

Rules that must never be broken:

- No database is reachable from the internet, and no browser ever talks to a database directly.

- No permissive read or write policies for anonymous or public keys. Row-level security, where used, is default-deny, and every policy is written deliberately.

- Service keys exist only on servers, never in client code or public environment variables.

- Each module reaches another module's data only through its API or events.

# 6. Data protection and privacy

**Classification**

| **Class**    | **Examples**                                                                    | **Handling**                                      |
| ------------ | ------------------------------------------------------------------------------- | ------------------------------------------------- |
| Public       | Marketing content, listings                                                     | No restriction                                    |
| Internal     | Operational reports without personal data                                       | Staff only                                        |
| Confidential | Customer contact details, bookings, invoices                                    | Access controlled, encrypted at rest              |
| Restricted   | ID documents, KYC data, loan data, health or sensitive notes, credentials, keys | Strong encryption, minimal access, access logging |

**Controls**

- Collect the minimum. Warn customers not to put sensitive details in free-text boxes, and do not provide boxes that invite them unless needed.

- Record consent per purpose with the notice version, and honour withdrawal.

- Encrypt in transit with TLS and at rest. Encrypt ID numbers at field level. Encrypt uploads to a public key whose private key only the back office holds, so a breach of the public side cannot read documents.

- Publish a privacy notice that matches what is actually collected, including job applicants if any, processors used, retention, and cross-border transfers.

- Keep a register of processors (hosting, email, SMS, payments, access service) with agreements in place.

- Handle children's data and any health data under stricter rules **\[CONFIRM\]**.

**Retention (periods to be set with the company's lawyer) \[CONFIRM\]**

| **Data**                           | **Period**                     | **Action at end**      |
| ---------------------------------- | ------------------------------ | ---------------------- |
| Abandoned or rejected applications | \[CONFIRM\]                    | Purge from Front       |
| Uploaded documents not imported    | \[CONFIRM\]                    | Purge                  |
| Loan and KYC records               | Regulatory minimum \[CONFIRM\] | Archive then delete    |
| Financial and tax records          | Statutory minimum \[CONFIRM\]  | Archive then delete    |
| E-signature audit trails           | Same as the signed document    | Archive then delete    |
| Marketing leads                    | \[CONFIRM\]                    | Purge unless converted |

**Data subject requests:** a documented workflow for access, correction, deletion, and export, with identity verification, deadlines, and a log. Because Front and Main are separate, the workflow covers both and the audit store.

**Breach procedure:** contain, assess scope, preserve evidence, notify the company's lead and legal adviser, notify the regulator and affected people within the statutory deadline **\[CONFIRM\]**, then review and fix the cause.

# 7. Cryptography and audit integrity

**Goal:** make tampering with the ledger and audit records detectable, and give independent proof of what was committed and approved.

1.  **Hash chain.** Each ledger and audit entry stores prev_hash and entry_hash, computed over a canonical serialization of its fields (amounts, accounts, actor, timestamp, reference). Posted rows are never updated.

2.  **Signed checkpoints.** At least daily, compute a Merkle root over the new entries and sign it with a key held in a KMS or HSM, never on an application server.

3.  **External anchors.** Send each checkpoint to a trusted timestamp authority or a public timestamping service, store a copy in an offsite object-locked bucket, and email it to a second party such as an owner. Anchoring is what stops a person with write access from quietly rebuilding the chain.

4.  **Independent verifier.** A nightly job, run separately from whoever administers the database, re-verifies the chain against the anchors and alerts on any mismatch, including a truncated tail.

5.  **Signatures on decisions.** Approvers sign each decision with their own key, so approval evidence does not rest on a hash alone.

6.  **Document fingerprints.** Hash every signed agreement and ID scan and record the hash in the ledger or audit chain.

7.  **Keyed hashes for personal data.** Where identity must be proven without storing raw values in the chain, use an HMAC, not a plain hash.

8.  **Commitment evidence.** At commit, store the payload hash, offer or terms hash, time, one-time-code verification, IP, and user agent hash.

9.  **Key management.** Separate keys for signing, encryption, and anchoring. Defined rotation, backup, and recovery. No key in source control.

What this does not do: it proves integrity and time, not truth. A fraudulent but properly recorded transaction still looks valid. That is why approvals and daily reconciliation against bank and provider statements remain essential.

# 8. Payments and external integrations

- Treat a provider callback as a hint. Verify it with the provider's status query before posting.

- Check the callback's source and any shared secret, store the raw payload, and process idempotently using the provider's transaction ID and your own idempotency key.

- Never store card numbers. Use the provider's hosted fields or redirect.

- Reconcile daily: application state, provider state, and bank statements. Alert on duplicates, stuck pending payments, and payments with no matching record.

- Keep provider credentials in a secrets manager, rotate them, and restrict them to the minimum API permissions.

# 9. File and input handling

- Uploads land in a private quarantine bucket with no public read and no listing. Access is through short-lived signed URLs created by the server.

- Allow-list file types and sizes, scan for malware, and strip metadata where appropriate.

- Never render applicant-supplied links, HTML, or filenames raw in staff screens. Rebuild links from stored paths, and validate that any URL begins with the expected storage origin.

- Validate every request on the server with a schema: types, lengths, formats, and allowed values for facilities, services, and products.

- Add spam protection and rate limits on every public form and lookup endpoint.

# 10. Web and framework hardening

## 10.1 Common controls

- Security headers on every response: Content-Security-Policy, Strict-Transport-Security, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, and clickjacking protection.

- CSRF protection on all state-changing requests, including between subdomains.

- Dependency scanning and secret scanning in CI, with builds failing on serious findings.

- Random references from a cryptographically secure generator, never sequential or from a general-purpose random function.

- Error messages that reveal nothing about internals.

## 10.2 Next.js rules

1.  The portal has no database access. All data comes from the customer API through one server-only client layer, and only that layer reads environment variables.

2.  Every server action and route handler is a public endpoint. Each checks identity and permission and validates input. Page-level authentication does not cover them.

3.  The proxy (formerly middleware) is never the only authorization.

4.  The marketing site and the back-office UI are static exports with no server functions.

5.  Keep allowed origins for server actions narrow, and set CSP and other headers in the configuration.

6.  Never cache user-specific data. Authenticated pages are dynamic.

7.  CI fails if the marketing site, portal, back-office UI, or mobile app imports any database package, or if the back-office UI contains server code.

8.  No secrets in NEXT_PUBLIC\_ variables.

9.  Long-running work runs in the worker, not in request handlers.

## 10.3 Fastify rules

1.  Every route has a schema for body, params, query, and headers. Unknown fields are rejected.

2.  One plugin per domain module, with permission hooks that check module, action, record scope, and fields. The domain layer repeats the check.

3.  Helmet for headers, a rate limiter (strict on login, lookups, and approvals), and CSRF protection for cookie sessions. CORS is off because the UI and API share one origin.

4.  Cookies are Secure, HttpOnly, SameSite=Strict, with the \_\_Host- prefix where possible. Sessions are stored server-side: customer sessions in the Front database, staff sessions in Main.

5.  Trust proxy is configured correctly behind the gateway. Body size limits and request timeouts are set.

6.  One central error handler with no stack traces. Structured logs with request IDs and redaction.

7.  Do not use the Express compatibility plugin, which has had a security advisory.

8.  Keep Fastify and every plugin on the latest patch release.

## 10.4 Framework vulnerabilities and patching

Next.js and React have had a critical remote-code-execution flaw in server function handling and several authorization bypasses in middleware or proxy logic. Other frameworks have had comparable issues, so the defence is containment plus speed:

- A compromise of the public portal reaches only the Front database. It has no network path to Main.

- The back office has no Next.js server and is unreachable without passing the gateway.

- Critical advisories for Next.js, React, Fastify, plugins, the database driver, and (once the app exists) Expo, React Native, and their native modules are applied within 24 to 48 hours. Other updates are reviewed weekly.

- Versions are pinned, automated update pull requests run the full test suite, and a staging smoke test precedes each release.

- A WAF rule set sits in front of the public apps, and one named person watches the advisories.

## 10.5 Deployment security

- The portal holds no database code. It calls the customer API, and the Front database stays on a private network reachable only from the customer API and the worker. No IP allow-listing of serverless functions is needed.

- Main is never exposed to serverless hosting. The customer API, back-office API, UI files, and worker run in containers on a private network.

- Self-hosted Next.js instances share one Server Functions encryption key, use deployment identifiers to avoid version skew, and never share a cache for private responses.

- The APIs and the worker keep small in-process connection pools. The worker, queue, and migrations use direct connections.

## 10.6 Mobile channel

1.  **Authentication.** OAuth 2.0 with PKCE through the system browser. Short-lived access tokens and rotating refresh tokens, kept only in the platform's secure storage. Biometric unlock, step-up authentication before payments and changes to payout or contact details, an idle timeout, and remote logout.

2.  **Integrity.** Play Integrity and App Attest verdicts are verified on the server with a fresh nonce for sensitive actions. A rooted or jailbroken device raises a risk signal. It is not an automatic block.

3.  **Transport.** TLS everywhere. Use certificate pinning only with a backup pin and a rotation plan agreed before release.

4.  **No secrets in the app.** Every endpoint validates the caller on the server. Hiding a screen is not authorization.

5.  **Permissions.** Camera for document capture only. No photo library, contacts, location, or call-log access.

6.  **Push messages** carry no sensitive details. The customer opens the app to see them.

7.  **Versioning.** The customer API supports older app versions for a defined period and can force an update below a minimum version.

8.  **Assurance.** OWASP MASVS is the checklist. The app is in the penetration test scope and the patch policy.

# 11. Logging, monitoring, and alerting

- Log structured events with request IDs: logins and failures, permission denials, approvals, imports, payment events, and administrative actions.

- Mask personal data in logs. Never log secrets, full phone numbers, or message bodies.

- Alerts: repeated login failures, access from new devices or places, imports in dead-letter, reconciliation gaps, audit verification failures, backup failures, spikes in 4xx or 5xx errors, expiring certificates and domains.

- Keep audit logs separate from operational logs, with their own retention.

# 12. Backup and recovery

- Follow 3-2-1: three copies, two media types, one offsite. Add an immutable copy that attackers cannot delete.

- Use point-in-time recovery for both databases, with continuous log archiving.

- Set recovery point and recovery time objectives from the business impact of downtime and data loss **\[CONFIRM\]**.

- Test restores on a schedule, at least quarterly, and record the results. An untested backup is not a backup.

- Keep a written recovery runbook, including how to rebuild the access layer and rotate keys.

# 13. Testing and assurance

**Automated tests that must pass before each release**

- A public or anonymous credential cannot read any table or file listing in either database.

- A customer cannot read another customer's records by changing an ID or reference.

- Every role, action, and scope combination behaves as the permission matrix says, including denials, separation-of-duties conflicts, row-scope limits, field masking, and export limits.

- Tracking lookups are rate-limited and return uniform errors.

- Import rejects oversized, malformed, and malicious payloads, and is idempotent when a job is replayed.

- Ledger tables reject updates and deletes.

- The hash chain verifier detects a modified row and a truncated tail.

- Security headers are present on all routes.

**Authorized penetration test**

| **Item**              | **Content**                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Written authorization | Signed by the company owner before any testing                                                                           |
| Scope                 | Named hostnames, environments (staging first), test accounts, and the mobile app once it exists                          |
| Out of scope          | Production data deletion, denial of service, third-party providers, social engineering of staff unless explicitly agreed |
| Rules of engagement   | Test windows, contact person, stop conditions, data handling, no real customer data                                      |
| Timing                | Before launch and after major changes                                                                                    |
| Reporting             | Findings with severity, evidence, and fix recommendations; retest after fixes                                            |

Testing without written consent is unauthorized access, even between friends.

# 14. Incident response

| **Step**          | **Action**                                                                       |
| ----------------- | -------------------------------------------------------------------------------- |
| Detect and triage | Confirm the alert; classify severity; open an incident record                    |
| Contain           | Revoke sessions and keys, isolate affected components, block at the access layer |
| Preserve          | Snapshot logs and affected data; protect the audit chain                         |
| Assess            | Determine what data and which customers are affected                             |
| Notify            | Owners, legal adviser, regulator, and affected people as required \[CONFIRM\]    |
| Recover           | Restore from verified backups; rotate credentials and keys                       |
| Review            | Blameless postmortem and fix list within one week                                |

# 15. Pre-launch checklist

☐ No permissive public database policies; public-key access tests pass

☐ All buckets private; signed URLs only; no listing

☐ No secrets in the repository or client bundles; secret scanning enabled

☐ Staff MFA enforced; no shared accounts; admin accounts separate

☐ Zero-trust access live; break-glass tested

☐ Module-based roles, record scopes, and separation-of-duties rules configured and tested

☐ Two-person approvals configured with thresholds

☐ Ledger insert-only enforced; verifier and anchors running

☐ Rate limits, spam protection, and security headers verified

☐ Framework and dependency versions at or above the latest security releases, advisory alerts on, and a patch drill completed

☐ Mobile app (when it launches): tokens in secure storage, attestation checks, store declarations complete, and mobile penetration test findings closed

☐ Privacy notice, consent capture, and retention jobs live

☐ Backups restored successfully in a drill

☐ Authorized penetration test completed and findings closed

☐ Incident contacts and runbooks distributed

# 16. Lessons from the existing UNSHUR project review

A review of a previous project surfaced patterns this platform must not repeat:

- Permissive row-level policies combined with a public client key exposed every record to anyone.

- A public file bucket that could be listed and downloaded exposed uploaded CVs and documents.

- A single shared admin password sent in the URL, with no rate limit, and a hidden admin path as the only obscurity.

- Booking references from a general-purpose random generator, no lookup rate limit, and the name returned from the reference alone.

- Applicant-supplied links rendered directly in the admin screen.

- No input validation, spam protection, or security headers.

- A privacy policy that did not match what the forms collected.

- Tests that checked the admin login but not the real exposure.
