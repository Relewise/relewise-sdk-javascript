# AGENTS.md

## Purpose
This file is the operating guide for contributors and coding agents working in `relewise-sdk-javascript`.

The repository is a multi-package TypeScript SDK. Follow this guide to keep changes scoped, verifiable, and aligned with CI.

## Repository Map
- `packages/client`: `@relewise/client` public SDK (search/recommendation/tracking clients, builders, models, factories).
- `packages/integrations`: `@relewise/integrations` package for entity update/integration flows.
- `packages/client/src/serialization`: shared JSON and MessagePack runtime and generated binary contracts for both SDKs.
- `packages/code-analyzer`: internal TypeScript analyzer used for MCP ingestion payload generation.
- `.github/workflows`: CI, publishing, dependabot auto-merge, and MCP ingestion workflows.
- `.github/dependabot.yml`: monthly grouped GitHub Actions updates.

## Repository Skills
- `upgrade-dependencies`:
  - Location: `.agents/skills/upgrade-dependencies/SKILL.md`
  - Use when asked to refresh npm package versions or prepare dependency-upgrade PRs for this repository.
  - This skill enforces clean-main preflight checks, dated chore branches, direct dependency upgrades, script-compatibility smoke checks (`packages/client` `gen-api` when relevant), per-package validation, and Trello-first PR descriptions.
- `update-sdk`:
  - Location: `.agents/skills/update-sdk/SKILL.md`
  - Use when asked to regenerate `@relewise/client` models/types from Swagger.
  - This skill enforces main-URL Swagger generation (`https://api.relewise.com/public/swagger.json`), expected-file checks, client validation commands, and Trello-first PR descriptions.

## Core Working Conventions
- Run commands from package directories; there is no root workspace `package.json`.
- Keep changes minimal and package-local.
- Public SDK APIs must use the builder pattern to handle `$type` discriminators. Callers must never be required to supply a `$type` property or know its discriminator value. Expose typed builder methods for subtype selection, and have those methods populate the correct `$type` internally.
- Do not commit secrets (dataset IDs, API keys, private URLs, credentials).
- Treat generated files as generated. In particular:
  - `packages/client/src/models/data-contracts.ts` is generated from Swagger.
  - Use `npm run gen-api` in `packages/client` when API contract regeneration is required.
  - `npm run gen-api` requires .NET 11. It validates Swagger against the latest stable Relewise.Client (`*`) or an exact stable `RelewiseClientVersion` such as `1.2.3`, then updates both formats and the fixtures. Use `SWAGGER_URL` for local tests only. Resolve any mismatch at the source without adding exceptions.
- Avoid manual edits that conflict with generation/build outputs unless the change is intentionally part of that pipeline.

## Runbook

### `packages/client` (build before integrations)
```powershell
cd packages/client
npm ci
npm run lint
npm run gen-api
npm run build
node --test tests/serialization.test.mjs
node tests/browser-bundles.cjs
npm run build:types
npm test
# Conditional (requires secrets):
npm run integration-test --DATASET_ID=... --API_KEY=... --SERVER_URL=https://api.relewise.com
```

### `packages/integrations`
```powershell
cd packages/integrations
npm ci
npm run lint
# The local development dependency links to the client built above.
npm run build
node tests/shared-client.cjs
npm run build:types
npm test
# Conditional (requires secrets):
npm run integration-test --DATASET_ID=... --API_KEY=... --SERVER_URL=https://api.relewise.com
```

### `packages/code-analyzer`
```powershell
cd packages/code-analyzer
npm ci
npm run lint
npm run codeAnalyzer -- '../client/tsconfig.json' '@relewise/client'
npm run codeAnalyzer -- '../integrations/tsconfig.json' '@relewise/integrations'
```

## Validation Policy (CI-Aligned, Pragmatic)
- For shared runtime or packaging changes, validate both SDKs. Follow the [checkout build and consumer checks](packages/client/dev.guide.md#building-from-a-checkout) to test the local packages together.
- Required for normal code changes:
  - Run `npm run lint` for each touched package and all three when changing `packages/eslint.shared.js`. Each flat config loads its package's parser. Generated files under `src/**/generated/` and the client's `src/models/data-contracts.ts` are excluded.
  - Run build and unit tests for each touched package that provides those scripts.
- Integration tests:
  - Required when behavior/API contract changes are involved and credentials are available.
  - If credentials are unavailable, explicitly report integration tests as not run.
- For dependency/tooling changes:
  - Re-run build + unit tests in all impacted packages.

## Dependency Upgrade Guidance
For dependency upgrade tasks, prefer using the `upgrade-dependencies` skill:

```text
$upgrade-dependencies
```

Core expectations from the skill:

1. Start from a clean working tree.
2. Ensure `origin` exists, fetch, switch to `main`, and fast-forward (`git pull --ff-only`).
3. Follow the skill’s discovery and card handoff, then use a dated upgrade branch with a sequence for additional same-day runs.
4. Upgrade direct `dependencies` and `devDependencies` in each target package.
5. Keep each package lockfile updated.
6. Resolve manageable compatibility fallout (types, build, test failures).
7. Run script compatibility smoke checks before first commit (for `packages/client` tooling/script changes, run `npm --prefix .\packages\client run gen-api`).
8. Run required validation (lint, build and unit tests, with integration tests when configured).
9. Delegate delivery to `$deliver-pr-with-trello` targeting `main`, unless the user limited scope.

Notes:
- Minor/patch Dependabot PRs may auto-merge via workflow. Manual chore upgrades should coexist without breaking that flow.

## SDK Update Guidance
For Swagger-driven client SDK regeneration, prefer using the `update-sdk` skill:

```text
$update-sdk
```

Use `update-sdk` when the goal is updating generated client contracts/types from the main Swagger source URL, not general npm dependency upgrades.

## PR Expectations
Each PR should include:
- Scope: which package(s) changed and why.
- Risk notes: behavior surface potentially impacted.
- Validation results by command (lint, build, tests and integration-test status).
- API generation note when relevant (`gen-api` run/not run and reason).

## Known Pitfalls
- There is no root npm workspace command surface.
- `packages/client/src/models/data-contracts.ts` is generated; avoid manual drift.
- `swagger-typescript-api` major changes can break `npm run gen-api`; dependency upgrades touching client codegen tooling must run `npm --prefix .\packages\client run gen-api` before first push.
- PowerShell-generated PR body files can corrupt Markdown symbols if encoding/escaping is mishandled; write with `Set-Content -Encoding utf8` and avoid expandable here-strings for Markdown-heavy content.
- Both SDKs keep separate lockfiles. Integrations uses the client peer for `@relewise/client/serialization`. Preserve its `file:../client` development link and refresh the integrations lockfile when client metadata changes. See the [release guide](packages/client/dev.guide.md#release-order) before changing versions or preparing a GitHub Release.
- Some `client` integration tests depend on data prepared by `integrations` integration tests.
