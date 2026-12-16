---
name: upgrade-dependencies
description: Audit or upgrade direct npm dependencies in the Relewise JavaScript SDK and validate affected packages. Use update-sdk for Swagger contract updates.
---

# Upgrade dependencies

## Discover eligible updates

1. Inspect the working tree and preserve unrelated changes. Respect the requested scope. For an inventory
   or audit, report available upgrades and exclusions without editing files, installing packages or creating a PR.
2. From the repository root, list tracked manifests with `git ls-files 'packages/**/package.json'`.
   Inspect each manifest and its lockfile. Skip manifests without dependencies, including the serialization entry.
3. Compare direct registry dependencies and dev dependencies against stable releases using
   `npm view <package> versions --json`. For `npm outdated --json`, exit code 1 can indicate available updates.
   Check the output for errors. Stop if discovery fails or there are no eligible changes.

## Preserve compatibility

- Preserve comparator ranges such as `>=1.1.6 <2.0.0`, local file links and peer dependencies.
  Report recommended minimum bumps separately.
- Keep `swagger-typescript-api` unchanged unless explicitly requested. Major upgrades can require
  changes to generation scripts and templates.
- Preserve the integrations package's `file:../client` development link and `@relewise/client` peer range.
- Keep `packages/client/tests/compatibility` independent. Keep the older TypeScript compiler pinned.
  Use `--save-exact` for updates in that directory and verify both compiler versions still pass.

## Apply requested upgrades

For a new PR, start from a clean checkout, fetch `origin`, switch to `main`, and run
`git pull --ff-only origin main`. Create a unique `chore/upgrade-dependencies-yyyyMMdd` branch,
adding a sequence suffix for additional runs that day. For local work or an existing PR, stay on
the requested branch. Verify the branch and stop if checkout fails or unrelated edits overlap.

Run `npm ci` in each affected package. Use `npm install <package>@latest` for eligible stable updates
and let npm refresh the lockfile. Recheck `npm outdated` and review manifest and lockfile diffs.
Fix compatibility issues caused by the upgrades. Discuss broader refactors or behavior changes before proceeding.

## Validate before committing

- For client tooling or script changes, run `npm run gen-api` from `packages/client` before the first commit.
  Investigate failures. Compare generated files with their pre-check state and exclude unrelated regeneration
  changes without discarding existing work.
- Follow the [checkout checks](../../../packages/client/dev.guide.md#building-from-a-checkout) for each affected
  package. For serializer or bundler changes, build both SDKs and run packed consumer tests. Refresh the
  integrations lockfile when client metadata changes. Follow the
  [integration test policy](../../../AGENTS.md#validation-policy).
- Stop on failed checks. Report old and new versions by manifest, skipped dependencies and reasons,
  compatibility fixes, validation results and skipped tests. Follow the
  [PR guidance](../../../AGENTS.md#pr-expectations) for requested delivery to `main`.
  Commit, push or open a PR only within the authorized scope.
