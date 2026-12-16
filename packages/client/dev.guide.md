## Building from a checkout

Build `packages/client` first. It owns the codec and generated contracts for both SDKs.
The main entry and `@relewise/client/serialization` share a codec chunk in each module format.
Only the integrations package needs the second entry. Keep the standalone browser scripts self-contained.
The small `serialization/package.json` forwards older resolvers that ignore `exports` to the same
CommonJS and ES module files. Include it when testing a packed client.

Run these commands from `packages/client`.

```sh
npm ci
npm run lint
npm run gen-api -- --check
node --test tests/generation.test.cjs
npm run build
npm run build:types
npm test
node --test tests/serialization.test.mjs
node tests/browser-bundles.cjs
```

From `packages/integrations`, use the sibling client linked by the development dependency.

```sh
npm ci
npm run lint
npm run build
node tests/shared-client.cjs
npm run build:types
npm test
```

From `packages/client/tests/compatibility`, run `npm ci` and `npm test`. These tests install the
two packed SDKs in independent projects. They exercise strict peer resolution, published exports,
TypeScript consumers, browser and server bundles, and verify that the codec is included once.

From `packages/code-analyzer`, run `npm ci`, `npm run lint` and `npm test` to verify the SDK documentation model.

## Testing in a local app

Run `npm link` and `npm run dev` in the SDK package to rebuild on changes. In your app, run
`npm link @relewise/client` or `npm link @relewise/integrations` and start the app as usual.
Afterward, run `npm unlink --no-save <package-name>` in the app and `npm unlink -g <package-name>`
to remove the global link. Restore the app's dependencies with its usual install command.

## Updating the binary contracts

Run `npm run gen-api` from `packages/client` when updating the SDK or adding operations.
It defaults to the production Swagger URL and latest stable Relewise.Client (`*`). Set
`RelewiseClientVersion` to a stable version such as `1.2.3` for an exact match.
`npm run gen-api -- --check` uses .NET 11 and the recorded NuGet version to verify binary contracts
and fixtures without contacting Swagger. CI runs this check on every PR.

For local testing with a trusted development certificate, use the API's live Swagger endpoint.
The local `/public/swagger.json` is a static snapshot and can be stale.

```sh
SWAGGER_URL=https://localhost:5000/swagger/v1/swagger.json NODE_USE_SYSTEM_CA=1 npm run gen-api
```

A mismatch stops generation before any SDK outputs are replaced. Align the two sources and rerun.
Review and commit the Swagger models in `src/models/data-contracts.ts` (including `UtilRequiredKeys`),
the MessagePack contracts in `src/serialization/generated/` and `tests/unit-tests/messagepack.fixtures.json`.
The generator follows operations in both packages and isolates tracking so the standalone tracker
can omit other models and the response decoder. If a custom .NET formatter changes, update
`src/serialization/messagepack` and extend the .NET fixtures. Rebuild and run `npm test` to check coverage.

### Adding response fields

Older readers can skip an appended field if it occupies one complete MessagePack value.
The current .NET `DataValueFormatter` writes two consecutive values, a tag and its payload.
This also affects new fields containing dictionaries or objects with populated `DataValue`
entries. Without a schema, a tag looks like an ordinary integer and a reader can lose its
place in the response. See the `futureMap` and `futureData` fixtures.

For new fields like this, coordinate a versioned API contract or wrap the new field in a
single skippable value such as a binary envelope. Keep existing wire layouts unchanged.
Regenerate both SDK contracts and verify the response with an older client before rollout.

## Release order

1. Complete PR review, confirm the required API contracts are deployed, and regenerate and test
   binary contracts. Integrations 2.0.0 requires Client ^3.0.0.
2. Update the manifests and both lockfiles. Keep `file:../client` for local development.
   The published peer range must start at the first client that provides all required contracts.
   Refresh the integrations lockfile after a client version change with
   `npm --prefix packages/integrations install --package-lock-only --ignore-scripts` from the repository root.
3. Run the [checkout checks](#building-from-a-checkout) and inspect `npm pack --dry-run` in each
   package. Include migration notes for JSON-only proxies and coordinated upgrades.
4. Publish `client@<version>` first. Verify the npm version and the `@relewise/client/serialization`
   import before publishing `integrations@<version>`. The integrations workflow builds against
   the published client matching the checkout. The serialization entry ships inside the client.
5. Use separate GitHub Releases. Both tags can point at the reviewed commit. Generate notes
   against each package's previous tag and reserve the repository's Latest badge for the stable
   client. Smoke-test both packages together and check `npm ls @relewise/client` for one copy.

Publishing a GitHub Release triggers [npm publication](../../.github/workflows/publish.yml).
Saving a draft or pushing a tag alone does not. Each tag must match the package manifest.
Mark alpha, beta and rc versions as GitHub pre-releases. They publish under the matching npm
dist-tag. Stable releases publish under `latest` for that package. Before retrying a failed
workflow, check whether the version already exists on npm.

## Testing

### Client integration tests

Use the dedicated JavaScript SDK sandbox dataset configured in `.github/workflows/unit-testing.yml`. Run these commands from `packages/client` with the same dataset and key:

    npm run integration-seed --DATASET_ID=... --API_KEY=... --SERVER_URL=https://sandbox-api.relewise.com/
    npm run integration-test --DATASET_ID=... --API_KEY=... --SERVER_URL=https://sandbox-api.relewise.com/

To verify OAuth client credentials locally, use an OAuth API key with product-view tracking permission:

    npm run integration-test:oauth --DATASET_ID=... --OAUTH_CLIENT_ID=... --OAUTH_CLIENT_SECRET=... --SERVER_URL=https://sandbox-api.relewise.com/

The OAuth test deliberately replaces the first API request's bearer token with an invalid token. It verifies that the client acquires a replacement, retries the complete request once, preserves the request body, and reuses the replacement for a second product-view event. It is skipped by the regular integration suite when the OAuth variables are not configured.

Seeding creates missing base fixtures and updates existing ones through the public API. Keep fixtures and tracked behavior between runs; there is no teardown. Individual facet tests also update their existing fixed-ID fixtures. The seed step waits up to five minutes for initial indexing; individual tests search directly. Recommendation assertions remain unchanged; a newly populated dataset may need time for recommendation models to become available.

[Integrations tests](../integrations/dev.guide.md#integration-tests) use separate IDs. CI serializes runs against the shared dataset. Avoid overlapping local and CI runs.

## Automated API contract updates

Run **Generate API Version** with a `trello-card-url` and an exact stable `api-version`.
The API repository passes both. The workflow waits for the specified NuGet release, runs
`npm run gen-api` against production Swagger and stops if the two sources disagree.
For generated changes beyond version metadata, it bumps the client minor version, refreshes
both lockfiles, builds, tests and opens a PR. Merging does not publish a release.

Repository configuration:

- Set `SDK_UPDATE_TOKEN` to a token with contents and pull request write access to `Relewise/relewise-sdk-javascript`. Without it, the workflow uses `GITHUB_TOKEN`; repository settings must allow Actions to create pull requests. Use `SDK_UPDATE_TOKEN` when generated PRs must trigger the normal CI workflows automatically.
- Set `INTEGRATION_TESTS_DATASET_API_KEY` for the dedicated JavaScript SDK sandbox dataset. The dataset ID and server URL are hardcoded in the workflow to match `unit-testing.yml`; no dataset repository variable is required. The workflow shares CI's concurrency group and seeds persistent fixtures before integration tests. Without the key, integration tests are explicitly reported as not run.

The workflow also supports `workflow_call` for release orchestration. Pass `api-version` and `trello-card-url`, grant `contents: write` and `pull-requests: write`, and pass the optional secrets explicitly or use `secrets: inherit`. Cross-repository callers need `SDK_UPDATE_TOKEN` with access to the target JavaScript repository. GitHub concurrency groups are scoped to the caller repository, so cross-repository orchestration should dispatch this workflow in the JavaScript repository to share its CI dataset lock.
