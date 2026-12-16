---
name: update-sdk
description: Regenerate and validate Relewise JavaScript SDK models and MessagePack contracts when updating the API from Swagger. Use upgrade-dependencies for npm package upgrades.
---

# Update the SDK

## Prepare the checkout

Review the working tree and preserve unrelated changes. For a new update PR, start from a clean
checkout, fetch `origin`, switch to `main`, run `git pull --ff-only origin main` and create
a unique `chore/update-sdk-yyyyMMdd-HHmm` branch. For local work or an existing PR, stay on the
requested branch. Stop if checkout or branch creation fails.

## Regenerate both formats

Use the .NET 11 SDK. From `packages/client`, run the following commands.

```sh
npm ci
npm run gen-api
```

- Use the default production Swagger source (`https://api.relewise.com/public/swagger.json`) for published updates.
  Check for a leftover `SWAGGER_URL` override before generating.
- The generator resolves the latest stable `Relewise.Client` (`*`). Set `RelewiseClientVersion` to an exact stable
  version when targeting a specific release. Verify the resolved version in `src/serialization/generated/contracts.ts`.
- For requested local testing, use [matching local inputs](../../../packages/client/dev.guide.md#updating-the-binary-contracts).
  Keep local test schemas out of release PRs.
- If validation fails, report the mismatched fields, source and version. Resolve the mismatch at the source.
  Never bypass validation or edit generated files by hand.

## Review and validate

1. Inspect `src/models/data-contracts.ts`, including the `UtilRequiredKeys` export, the contracts in
   `src/serialization/generated/` and `tests/unit-tests/messagepack.fixtures.json`. Keep related changes together.
   Investigate unexpected changes to manifests, lockfiles or unrelated files.
2. Check new required properties and discriminator types against the public builders. Review custom formatters
   and extend interoperability fixtures when their wire format changes.
3. Run the [checkout checks](../../../packages/client/dev.guide.md#building-from-a-checkout), including
   `npm run gen-api -- --check`, generation tests, both packages, bundle budgets and packed consumer tests.
   Run [integration tests](../../../AGENTS.md#validation-policy) when configured.
4. Stop on failed checks. Report the model and builder changes, compatibility risks, any minimum client peer
   change, validation results and skipped tests. Follow the [PR guidance](../../../AGENTS.md#pr-expectations)
   for requested delivery to `main`. Commit, push or open a PR only within the authorized scope.
