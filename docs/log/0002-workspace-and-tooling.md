# 0002: Workspace and tooling

- **Release:** v1.0.6
- **Area:** repository root: `package.json`, `tsconfig.json`, `vitest*.ts`, `pnpm-workspace.yaml`
- **Status:** verified

## Summary

A pnpm workspace of `packages/*`, `services/*` and `apps/*`, strict TypeScript that Node runs directly (no build step), Vitest with two configurations (unit and database), and Prettier. Everything is written fresh; nothing is carried over from the earlier starter.

## Why

The instruction was to start new work in a separate folder, treating any earlier code as never having existed, with research before implementation and as little tooling as is honest (fast loading, easy debugging).

## What changed

| File                  | What it is                                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`        | Scripts: `check` (format, typecheck, unit tests, boundaries, log check), `test`, `test:db`, `format`                                                                      |
| `tsconfig.json`       | One root config: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `allowImportingTsExtensions`, `noEmit` |
| `vitest.config.ts`    | Unit tests; excludes `*.db.test.ts`                                                                                                                                       |
| `vitest.db.config.ts` | Database tests; `fileParallelism: false`; loads `.env` with `process.loadEnvFile`                                                                                         |
| `.prettierrc.json`    | Single quotes, width 110, trailing commas                                                                                                                                 |

## How it works

- Packages export their TypeScript source directly (`"exports": {".": "./src/index.ts"}`). Node 22.22 and later strips types on the fly, so a service starts with `node src/server.ts`.
- `erasableSyntaxOnly` makes the compiler refuse anything Node's type stripping cannot run: enums, namespaces, and constructor parameter properties. This is why classes in this codebase declare fields and assign them in the constructor.
- Imports of local files carry the `.ts` extension, a requirement of running TypeScript directly.
- Database tests are run one file at a time because every database suite creates and drops its own throwaway database and some use cluster-wide roles.

## Decisions and alternatives

- **Run TypeScript directly vs compile with tsc/tsx/esbuild.** Direct running removes a build step and a dependency. Cost: the syntax restrictions above, and Next.js apps (later) still compile their own code.
- **One root tsconfig vs a config per package.** One root config type-checks everything in a single fast pass; `include` lists each package's `src` and `test`.
- **Own boundary checker vs dependency-cruiser.** See entry 0010.

## Research

Node.js documentation, "Modules: TypeScript" (nodejs.org, v22.23.5): type stripping is on by default from Node 22.22. Constraints recorded: type-only imports must use the `type` keyword, local imports need the extension, enums and namespaces are unsupported, `tsconfig` paths are ignored, and TypeScript inside `node_modules` is refused. The last point was checked rather than assumed: pnpm links workspace packages by symlink, Node resolves the real path (`packages/x/src`), which is not under `node_modules`, so workspace TypeScript runs. Confirmed by the first service starting.

## Problems found and how they were solved

None of consequence at this stage. One tooling note: `process.loadEnvFile` throws if `.env` is missing, so the database config wraps it in try/catch and falls back to the real environment.

## Tests and mutation checks

None specific; the workspace is exercised by every later entry.

## How to verify

```
node -v                 # 22.22 or later
pnpm install
pnpm typecheck && pnpm test
```

## Known gaps and next steps

No CI, Docker or deployment files yet.
