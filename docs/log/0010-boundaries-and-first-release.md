# 0010: Boundary checker, first documentation, first release (v1.0.6)

- **Release:** v1.0.6
- **Area:** `boundaries.json`, `scripts/check-boundaries.mjs`, `README.md`, `CHANGELOG.md`
- **Status:** verified from a clean unzip

## Summary

Architecture rules became data that a script enforces, the first README and changelog were written, and the first package was built and verified from a clean copy.

## Why

"Pure packages stay pure" and "money code cannot reach the audit store" are only true if something fails when they are broken.

## What changed

| File                           | What it is                                                                                                                                                                                                        |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `boundaries.json`              | For each package: which workspace packages it may import; a `pure` list of packages that may not import `pg`, `fastify`, `next`, `react`, `node:fs`, `node:child_process`, `node:http(s)`, `node:net`, `node:dns` |
| `scripts/check-boundaries.mjs` | Scans `packages/*/src` import lines (and later `services/*/src`) and fails with the offending file                                                                                                                |
| `README.md`, `CHANGELOG.md`    | What exists, how to run it, what is not built                                                                                                                                                                     |

## How it works

The script reads import specifiers with a regular expression (no parser, no dependency) and compares them with the rules. A package missing from `boundaries.json` is itself an error, so adding a package forces a decision about what it may import. The rules file is the architecture document that cannot be out of date.

## Decisions and alternatives

Own script instead of dependency-cruiser: about 60 lines, no install, and the rules read like a table. Cost: it understands only static import lines.

## Research

None needed.

## Problems found and how they were solved

| Symptom                                                            | Cause                                                                                                                                 | Fix                                                                                                                                                                                                  |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| README listed test counts for `chain` and `policy` that were wrong | I had read **cumulative** totals from successive runs as if they were per-package, and typed numbers from memory instead of measuring | Measured each package separately (kernel 31, chain 28, policy 35; database 13, 17, 15, 17) and corrected the table. Rule adopted: numbers in documents come only from a command run for that purpose |
| The checker passed even when it should fail?                       | Not a failure, but proven: a planted `import pg` in `policy` and an import of `@co/ledger` from `policy` each made it exit 1          | Both negative checks were run before trusting the checker                                                                                                                                            |

## Tests and mutation checks

The checker has no test file; it was verified by planting violations (above). The release was verified by unzipping to a clean folder, installing with the frozen lockfile, and running `pnpm check` and `pnpm test:db` there.

## How to verify

```
node scripts/check-boundaries.mjs    # "boundaries ok (...)"
```

## Known gaps and next steps

The checker does not understand dynamic `import()` with a variable, and does not yet check `apps/*`.
