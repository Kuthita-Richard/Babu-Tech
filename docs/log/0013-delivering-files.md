# 0013: Delivering the zips (a process failure and its fix)

- **Release:** v1.0.8
- **Area:** how releases reach the user (no code)
- **Status:** verified (the v1.0.8 and v1.0.9 zips were attached and acknowledged)

## Summary

Several earlier replies named a zip file in text without attaching it, so the user could not download it. The file-sharing step is now part of every release.

## Why

A verified package that cannot be downloaded is not delivered. The user reported seeing "only the names but no zips".

## What changed

Every release now ends with attaching the file with the file-sharing tool, after it has been built and verified from a clean unzip. The text of a reply refers to the file by name only.

## How it works

Build the zip excluding `node_modules`, `.env`, `.git` and logs; unzip into a clean folder; run `pnpm install --frozen-lockfile`, `pnpm check` and `pnpm test:db` there; then attach.

## Decisions and alternatives

None: this was an omission, not a choice.

## Research

None needed.

## Problems found and how they were solved

| Symptom                                  | Cause                                                                                 | Fix                                                                                                                    |
| ---------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| The user saw file names and no downloads | Output files were written to the outputs folder but the sharing step was never called | Call the sharing step for every release; releases v1.0.6 and v1.0.7 were never attached, v1.0.8 was the first that was |

## Tests and mutation checks

Not applicable.

## How to verify

The user can open the attached `v1.0.9.zip` and find the single folder `platform` with `packages/`, `services/`, `db/`, `docs/` and `scripts/`.

## Known gaps and next steps

v1.0.6 and v1.0.7 contents are included in later zips; they will be re-attached on request.
