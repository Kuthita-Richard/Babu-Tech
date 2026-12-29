# docs

| Folder         | What it holds                                                                                                                                                                                                                                        |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `planning/`    | The ten planning documents (Word and PDF). The requirements, architecture, security plan and decision log that the code is built from.                                                                                                               |
| `planning-md/` | The same documents as Markdown, for searching and diffing.                                                                                                                                                                                           |
| `log/`         | **The build log.** One Markdown file per meaningful change, written like a commit message that explains everything: why, what, how, what was tried and rejected, what broke and how it was found, what was researched, and how to check it yourself. |

## How to use the log

- **To understand a part of the system:** open `log/README.md`, find the entry for that part, read "How it works".
- **To debug something:** search the log for the symptom (error code, table name, function name). "Problems found" records real failures with their cause and fix, so the same mistake is recognised quickly.
- **To research a decision:** each entry lists alternatives considered and the sources read, with what each source changed.

## Rules for the log

1. Every change that is more than a typo gets an entry, in order, numbered `NNNN-short-name.md`. Create one with `pnpm log "short name"`.
2. Entries are written after the work is verified, and state only what was actually run and observed. A claim without a command that checked it does not go in. Numbers are measured, never estimated.
3. Entries are never rewritten to hide a mistake. If something was wrong, a later entry says so and points back.
4. No calendar dates. An entry names the release it shipped in (for example v1.0.9) and its place in the build order.
5. `pnpm check` runs `scripts/check-log.mjs`, which fails if numbering has a gap, an entry lacks a required section, or the index does not list an entry.
