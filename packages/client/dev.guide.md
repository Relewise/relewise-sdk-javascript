## Building from a checkout

Build `packages/client` first. Both SDKs use its serialization code. The contract check
requires the .NET 11 SDK. Run these commands from `packages/client`.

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

```sh
SWAGGER_URL=https://localhost:5000/swagger/v1/swagger.json NODE_USE_SYSTEM_CA=1 npm run gen-api
```

A mismatch stops generation before any SDK outputs are replaced. Align the two sources and rerun.
Review and commit the Swagger models in `src/models/data-contracts.ts` (including `UtilRequiredKeys`),
the MessagePack contracts in `src/serialization/generated/` and `tests/unit-tests/messagepack.fixtures.json`.
If a custom .NET formatter changes, update `src/serialization/messagepack` and extend the
interoperability fixtures. When adding response fields, verify that older clients can still
decode the response.

## Release order

1. Confirm the API supports the generated contracts. Update the package versions and lockfiles.
   Keep the integrations development dependency at `file:../client` and set its peer range to
   start at the first compatible client version.
2. Run the [checkout checks](#building-from-a-checkout) and inspect `npm pack --dry-run` in each package.
3. Publish the client first. Verify that the published version provides `@relewise/client/serialization`
   before releasing integrations.

Publishing a [GitHub Release](../../.github/workflows/publish.yml) triggers npm publication.
Use a separate tag for each package (`client@<version>` or `integrations@<version>`) matching
its manifest. Mark alpha, beta and rc releases as pre-releases.

## Testing

Use a dedicated test dataset. Seeding can replace existing variants. The suite also records
tracking events. Data persists between runs. Set `npm_config_DATASET_ID`, `npm_config_API_KEY`
and `npm_config_SERVER_URL` in your environment for that dataset.

From `packages/client`, seed the dataset before running the tests.

```sh
npm run integration-seed
npm run integration-test
```

A new dataset may need time to generate recommendations. The
[integrations suite](../integrations/dev.guide.md#integration-tests) runs independently.

To test OAuth, also set `npm_config_OAUTH_CLIENT_ID` and `npm_config_OAUTH_CLIENT_SECRET`
with permission to track product views. Run `npm run integration-test:oauth`.
