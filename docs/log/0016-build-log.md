# 0016: The build log itself

- **Release:** v1.0.10
- **Area:** `docs/README.md`, `docs/log/`, `scripts/new-log.mjs`, `scripts/check-log.mjs`
- **Status:** verified (the checker was tested against four planted faults)

## Summary

A numbered log of every meaningful change, written in prose like an extensively explained commit message, plus a script that creates the next entry and a checker that keeps the log honest. Entries 0001 to 0015 backfill everything built so far.

## Why

The instruction was to keep markdown logs of everything done, in the way git history records commits, but explained fully enough for understanding, debugging and research. Git shows what changed; it does not record why a design was chosen, what was tried and rejected, what broke and how it was found, or what was researched.

## What changed

| File                    | What it is                                                                                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/README.md`        | What each docs folder holds, how to use the log, the rules for writing entries                                                                                                                                      |
| `docs/log/TEMPLATE.md`  | Ten required sections: Summary, Why, What changed, How it works, Decisions and alternatives, Research, Problems found and how they were solved, Tests and mutation checks, How to verify, Known gaps and next steps |
| `docs/log/README.md`    | The index                                                                                                                                                                                                           |
| `scripts/new-log.mjs`   | `pnpm log "short name"` creates the next numbered entry from the template                                                                                                                                           |
| `scripts/check-log.mjs` | Part of `pnpm check`: numbering without gaps, required sections, Release and Status lines, listed in the index, no calendar dates                                                                                   |

## How it works

- Entries are numbered `NNNN-short-name.md`. They name the **release** they first shipped in instead of a date (the project rule is no calendar dates in documents).
- Entries are written after the work is verified, and say only what was run and observed. Numbers in an entry come from commands run for that purpose.
- A mistake is never rewritten out of the log; a later entry corrects it and points back. Entry 0010 records a real example: test counts that had been typed from memory.
- The checker reads the files as plain text, so it needs no dependency and cannot be out of date with the template (the required headings are the template's headings).

## Decisions and alternatives

- **Prose files in the repository** rather than relying on commit messages: the repository did not exist as a git history yet, and prose can carry tables, reproduction steps and research notes that a commit message cannot.
- **Backfill 0001 to 0015 from the work actually done**, including its mistakes, rather than starting the log fresh: debugging value comes from the failures.

## Research

None needed.

## Problems found and how they were solved

| Symptom                                                                     | Cause                                                                            | Fix                                                                                               |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| In the checker's own negative test, the numbering-gap case printed `exit=0` | `echo "exit=$?"` reported the status of `head` in a pipeline, not of the checker | The checker did exit 1 (its messages appeared); the test pipeline was misleading, not the checker |

## Tests and mutation checks

Planted faults, each making `node scripts/check-log.mjs` exit 1: a missing required section; a calendar date in the text; an entry not listed in the index; a numbering gap (a renamed file). After restoring: `log ok`.

## How to verify

```
node scripts/check-log.mjs      # "log ok (N entries)"
pnpm log "an example"           # creates the next entry from the template (then delete it)
```

## Known gaps and next steps

The checker cannot judge whether an entry is accurate or complete; that rests on the rules in `docs/README.md`.
