# 0001: Planning documents corrected to version 0.4

- **Release:** v1.0.6 (documents version 0.4)
- **Area:** `docs/planning`, `docs/planning-md`
- **Status:** verified (documents rendered and read back; no code involved)

## Summary

All ten planning documents were read in full, ten problems were found in them, and the fixes were applied to the Word files, re-rendered to PDF and re-extracted to Markdown. The most important finding is outside the documents' own text: lending in Kenya now sits under a new Central Bank regime, which gates the loans business line.

## Why

The code is built from these documents, so an error here becomes an error in the system. An earlier pass had only read three of the ten files and described the project as more settled than it was. Reading everything first was an explicit instruction.

## What changed

| File or folder                            | What it is                                                                                                                                                        |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/planning/*.docx`, `*.pdf`           | The ten documents, version 0.4 in the cover line and in every footer                                                                                              |
| `docs/planning-md/*.md`                   | Markdown extraction of the same, made with pandoc                                                                                                                 |
| `01-system-architecture-and-design`       | Delivery table now runs Phases 0 to 9; new section 12.1 "Regulatory and tax gates (Kenya)"; risk row for lending updated                                          |
| `02-requirements-and-data-specification`  | Requirements SH-14 (tax invoicing) and LN-14 (licence status recorded; no loan product live without it); compliance checklist; implementation-status paragraph    |
| `04-discovery-checklist-and-decision-log` | D-01 to D-13 marked "Proposed"; D-20 (jurisdiction and licence gate), D-21 (tax invoicing), D-22 (repository ownership); assumption A-09; questions C-06 and C-07 |
| `05-development-outline`                  | Licence and eTIMS rows in the long-lead table; Phase 3 compliance row                                                                                             |
| `06`, `03`                                | Session storage clarified: customer sessions in Front, staff sessions in Main                                                                                     |
| `07-kickoff-plan`                         | Tickets T-23 to T-26; T-01 acceptance says the repository is company-owned                                                                                        |

## How it works

Nothing executes. The documents are the specification. Two conventions matter to the code:

1. **Decision status.** Only D-14 (Next.js with a Fastify API) and D-18 (PWA first) were marked decided in the log. Everything else is a recommendation awaiting the owners. The code built on those recommendations is therefore provisional wherever it depends on them.
2. **No calendar dates in documents.** Periods are written as phases and weeks. The Kenyan transition window is therefore described as "six months after the regulations take effect", not as a date.

## Decisions and alternatives

- **Edit the Word files in place** (python-docx, cloning existing paragraphs and rows so styling is kept) rather than regenerate them from Markdown, which would have lost the layout. Cost: a helper module for cloning rows and paragraphs and replacing text across runs.
- **Mark D-01..D-13 "Proposed" rather than silently treating them as signed.** The alternative, leaving them blank, was what had let the earlier summary overstate the position.

## Research

- Bowmans, "Kenya non-deposit-taking credit provider regulations are here" (bowmanslaw.com), Cliffe Dekker Hofmeyr "New rules for non-deposit taking credit providers", and AllAfrica's report on new licences: together they established that the Non-Deposit Taking Credit Providers Regulations, 2026 (Legal Notice 191) replace the 2022 digital credit rules, cover non-bank lenders including buy-now-pay-later, and give existing operators six months to apply. This produced D-20, LN-14 and the loans gate in Phase 3.
- KRA eTIMS pages (kra.go.ke): eTIMS is the electronic tax invoice system with system-to-system integration. Produced SH-14, D-21 and ticket T-23. Whether it applies to this company is left to the accountant.
- Kenya is an assumption, not a fact stated in the documents (A-09, question C-01).

## Problems found and how they were solved

| Problem                                                     | Cause                                                               | Fix                                                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Handoff said decisions D-01..D-19 were made                 | Decision log column was blank for D-01..D-13                        | Marked "Proposed"; corrected in the project state notes                                            |
| Phase table in 01 ended at Phase 6                          | Stale table; its own cover and documents 05 to 08 use Phases 0 to 9 | Table rewritten to 0 to 9                                                                          |
| Backlog and brief cited "section 7.9"                       | Posting templates are in 8.9                                        | Corrected                                                                                          |
| Footers still read "Draft v0.3" after the cover was updated | Headers and footers are not body paragraphs                         | A second pass over every section's header and footer; checked by extracting text from all ten PDFs |
| A table cell wrapped as "Accounta nt"                       | Narrow column                                                       | Owner of D-21 set to "Finance"                                                                     |

## Tests and mutation checks

Not applicable to prose. Verification was visual (pages rendered to images and read) and textual (`pdftotext` over all ten PDFs showing no remaining "v0.3").

## How to verify

```
grep -n "D-20\|SH-14\|LN-14\|T-23\|A-09" docs/planning-md/*.md
for f in docs/planning/*.pdf; do pdftotext -layout "$f" - | grep -c "v0.3"; done   # expect 0 for each
```

## Known gaps and next steps

- The owners have not signed the decision log; D-01..D-13, D-16, D-17, D-19, D-20, D-21 remain open.
- Kenya and the lending licence status are unconfirmed (question C-01, C-06).
- The documents do not yet describe the Front/Main function-based sign-in design that the code later adopted; a later documents version should.
