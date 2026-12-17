# AGENTS.md

## Purpose
This file is the operating guide for contributors and coding agents working in `relewise-sdk-javascript`.

The repository is a multi-package TypeScript SDK. Follow this guide to keep changes scoped, verifiable, and aligned with CI.

## Repository Map
- `packages/client`: `@relewise/client` public SDK (search/recommendation/tracking clients, builders, models, factories).
- `packages/integrations`: `@relewise/integrations` package for entity update/integration flows.
- `packages/client/src/serialization`: shared JSON and MessagePack runtime and generated binary contracts for both SDKs.
- `packages/code-analyzer`: TypeScript analyzer for the SDK documentation model.
- `.github/workflows`: CI, publishing, dependency updates and documentation workflows.
- `.github/dependabot.yml`: monthly grouped GitHub Actions updates.

## Repository Skills
- Use [upgrade-dependencies](.agents/skills/upgrade-dependencies/SKILL.md) to audit or refresh npm dependencies.
- Use [update-sdk](.agents/skills/update-sdk/SKILL.md) to regenerate the client models, binary contracts and fixtures from Swagger and the .NET client.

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

Follow the [checkout guide](packages/client/dev.guide.md#building-from-a-checkout) for package commands.
Build the client and declarations before integrations. Use `npm run gen-api -- --check` for verification
and `npm run gen-api` for intentional contract updates.

For the code analyzer, also run these commands from `packages/code-analyzer` when checking generated documentation.

```sh
npm run codeAnalyzer -- '../client/tsconfig.json' '@relewise/client'
npm run codeAnalyzer -- '../integrations/tsconfig.json' '@relewise/integrations'
```

## Validation Policy
- For shared runtime or packaging changes, validate both SDKs. Follow the [checkout build and consumer checks](packages/client/dev.guide.md#building-from-a-checkout) to test the local packages together.
- Required for normal code changes:
  - Run `npm run lint` for each touched package and all three when changing `packages/eslint.shared.js`. Each flat config loads its package's parser. Generated files under `src/**/generated/` and the client's `src/models/data-contracts.ts` are excluded.
  - Run build and unit tests for each touched package that provides those scripts.
- Integration tests:
  - Required when behavior/API contract changes are involved and credentials are available.
  - Use a dedicated test dataset. Run `npm run integration-seed` before the [client tests](packages/client/dev.guide.md#testing). The [integrations tests](packages/integrations/dev.guide.md#integration-tests) run independently.
  - If credentials are unavailable, explicitly report integration tests as not run.
- For dependency/tooling changes:
  - Re-run build + unit tests in all impacted packages.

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
