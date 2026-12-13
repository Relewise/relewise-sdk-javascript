## Building from a checkout

Before building either SDK, build the shared runtime from `packages/serialization`.

```sh
npm ci
npm run build
npm test
```

Run `npm ci`, `npm run build`, `node tests/browser-bundles.cjs`, `npm run build:types` and `npm test`
from `packages/client`. To test integrations with that same client, run these from `packages/integrations`.

```sh
npm ci
npm install --no-save --ignore-scripts ../client
npm run build
node tests/shared-client.cjs
npm run build:types
npm test
```

The SDK lockfiles link to the sibling serialization directory for development. Their published
manifests pin the same exact npm version so consumers can share one copy. Keep the two pins
and the serializer version in sync when updating the lockfiles.

After building all three packages, run `npm ci` and `npm test` from `packages/client/tests/compatibility`.
These tests install local tarballs and exercise independent upgrades against released SDKs.

## Usage

The following tasks are available for `npm run`:

- `dev`: Run Rollup in watch mode to detect changes to files during development
- `gen-api`: Generate all project specific Typescript interfaces from the swagger.json definitions file (should be run before build:types)
- `gen-messagepack`: Generate the binary contracts and cross-language test fixtures using the .NET 11 SDK.
- `build`: Run Rollup to build a production release distributable
- `build:types`: Run Microsoft API Extractor to rollup a types declaration (`d.ts`) file 
- `docs`: Run TypeDoc for TSDoc generated documentation in the "*docs/*" folder
- `clean`: Remove all build artifacts

## Updating the binary contracts

Run `npm run gen-messagepack` from `packages/client` after updating the pinned Relewise.Client
version in `tools/MessagePackGenerator/MessagePackGenerator.csproj` or adding SDK operations.
Commit `../serialization/src/generated/contracts.ts` and `tests/unit-tests/messagepack.fixtures.json`. The generator
follows the request and response types used by both packages. It separates tracking contracts
so the standalone tracker can omit the other models and the response decoder.

Swagger remains the source of the public TypeScript models. Run `npm run gen-api` and `npm test`
to check property coverage. If a custom .NET formatter changes, update the matching code in
`../serialization/src/messagepack` and extend the .NET fixtures before publishing.
Rebuild the serializer after regenerating contracts or changing the codec.

## Release order

### Prepare the release

1. Complete PR review, confirm the required API contracts are deployed, and regenerate and test
   the binary contracts. Agree on each package version before tagging. Update its manifest and
   lockfile. A new client major also needs a compatible integrations peer range and clean install
   tests with the oldest supported client and the new client. For a prerelease, verify the peer
   range explicitly accepts the prerelease version. Published integrations 1.2.0 requires
   client 2.x, so customers moving to a new major must upgrade integrations first or at the same time.
2. When the runtime, generated contracts or emitted serializer files change, choose an unused
   serializer version. Update the exact dependency in both SDKs and the corresponding lockfiles.
   Keep the sibling links for development. Different versions can bundle two copies.
3. Run the [checkout checks](#building-from-a-checkout) and inspect `npm pack --dry-run` in each
   package. Include migration notes for proxies or consumers that require explicit JSON.

### First serializer publication only

An authorized npm maintainer must [create the package](https://docs.npmjs.com/cli/commands/npm-trust/)
before configuring its trusted publisher. After approval, use a disposable copy of the reviewed
`packages/serialization` directory. Choose an unused beta version there, such as `1.0.0-beta.1`,
with `npm version 1.0.0-beta.1 --no-git-tag-version --ignore-scripts`. Build and test as above.
Confirm the package name and prerelease version with `npm pack --dry-run`. From that copy only,
publish with `npm publish --access public --tag beta`. This is a public npm release.

In the package's [trusted publishing settings](https://docs.npmjs.com/trusted-publishers/), select
GitHub Actions, organization `Relewise`, repository `relewise-sdk-javascript`, workflow `publish.yml`,
no environment, and allow direct `npm publish`. Configure this when ready for the first successful
workflow publish within two days. The manual beta already exists on npm, so skip a GitHub Release
for it. Use a fresh version for the automated publication.

### GitHub Releases

Publish a separate GitHub Release for each changed package from the reviewed commit.
Several tags may point at that commit. Use the previous tag of the **same package** for release
notes. The repository has one Latest badge, so reserve it for the stable client release.

1. Publish `serialization@<version>` first when it changed. Wait for the workflow to succeed and
   verify `npm view @relewise/serialization@<version> version` before publishing either SDK.
2. Publish `integrations@<version>` before `client@<version>` when integrations adds support for a
   new client major. Otherwise either SDK can follow the serializer. Verify each workflow separately.
3. Smoke-test a clean install of the published SDKs and check `npm ls @relewise/serialization` for one copy.

Publishing a GitHub Release triggers [npm publication](../../.github/workflows/publish.yml).
Saving a draft or pushing a tag alone does not. Each tag must match the package manifest.
Mark alpha, beta and rc versions as GitHub pre-releases. They publish under the matching npm
dist-tag. Stable releases publish under `latest` for that package. Before retrying a failed
workflow, check whether the version already exists on npm.

## Development

**From the lib project**, issue the `npm link` (or `yarn link`) command:

```
npm link
```

Start Rollup in watch mode:

```
npm run dev
```

**From the app project**:

Link to the lib project using the `npm link @relewise/client` (or `yarn link @relewise/client`) command

Now, run your app via `npm start`.

## Development Cleanup

Once development completes, `unlink` both your library and test app projects.

**From the app project**, unlink the library using `npm unlink @relewise/client` (or `yarn unlink @relewise/client`) command:

**From the lib project**, issue the `npm unlink` (or `yarn unlink`) command:

```
npm unlink
```

## Testing

### Integrations

Use the dedicated JavaScript SDK sandbox dataset configured in `.github/workflows/unit-testing.yml`. Run these commands from `packages/client` with the same dataset and key:

    npm run integration-seed --DATASET_ID=... --API_KEY=... --SERVER_URL=https://sandbox-api.relewise.com/
    npm run integration-test --DATASET_ID=... --API_KEY=... --SERVER_URL=https://sandbox-api.relewise.com/

To verify OAuth client credentials locally, use an OAuth API key with product-view tracking permission:

    npm run integration-test:oauth --DATASET_ID=... --OAUTH_CLIENT_ID=... --OAUTH_CLIENT_SECRET=... --SERVER_URL=https://sandbox-api.relewise.com/

The OAuth test deliberately replaces the first API request's bearer token with an invalid token. It verifies that the client acquires a replacement, retries the complete request once, preserves the request body, and reuses the replacement for a second product-view event. It is skipped by the regular integration suite when the OAuth variables are not configured.

Seeding creates missing base fixtures and updates existing ones through the public API. Keep fixtures and tracked behavior between runs; there is no teardown. Individual facet tests also update their existing fixed-ID fixtures. The seed step waits up to five minutes for initial indexing; individual tests search directly. Recommendation assertions remain unchanged; a newly populated dataset may need time for recommendation models to become available.

The integrations package uses separate fixed IDs so its administrative actions cannot disable this catalog. CI serializes runs against the shared dataset. Avoid overlapping local and CI runs.

## Automated API contract updates

Run **Generate API Version** in GitHub Actions with a `trello-card-url`. The workflow checks out `main`, runs the client's `gen-api` script against `https://api.relewise.com/public/swagger.json`, and opens a PR only when generated models change. It increments the client minor version (for example, `2.29.0` to `2.30.0`) in both package files, builds the SDK and declarations, and runs unit tests before pushing. The Trello link is the first line of the PR description; reviewers match the Java SDK workflow. Merging the PR does not publish a release.

Unlike the Java generator's exact NuGet package input, this workflow uses the currently published Swagger contracts. It cannot select a historical API version.

Repository configuration:

- Set `SDK_UPDATE_TOKEN` to a token with contents and pull request write access to `Relewise/relewise-sdk-javascript`. Without it, the workflow uses `GITHUB_TOKEN`; repository settings must allow Actions to create pull requests. Use `SDK_UPDATE_TOKEN` when generated PRs must trigger the normal CI workflows automatically.
- Set `INTEGRATION_TESTS_DATASET_API_KEY` for the dedicated JavaScript SDK sandbox dataset. The dataset ID and server URL are hardcoded in the workflow to match `unit-testing.yml`; no dataset repository variable is required. The workflow shares CI's concurrency group and seeds persistent fixtures before integration tests. Without the key, integration tests are explicitly reported as not run.

The workflow also supports `workflow_call` for release orchestration. Pass `trello-card-url`, grant `contents: write` and `pull-requests: write`, and pass the optional secrets explicitly or use `secrets: inherit`. Cross-repository callers need `SDK_UPDATE_TOKEN` with access to the target JavaScript repository. GitHub concurrency groups are scoped to the caller repository, so cross-repository orchestration should dispatch this workflow in the JavaScript repository to share its CI dataset lock.
