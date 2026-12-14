## Usage

Build the sibling client and its declarations first. Follow the [checkout and compatibility checks](../client/dev.guide.md#building-from-a-checkout)
to test integrations with the local client and check that incompatible older peers are rejected.

The following tasks are available for `npm run`:

- `dev`: Run Rollup in watch mode to detect changes to files during development
- `build`: Run Rollup to build a production release distributable
- `build:types`: Run Microsoft API Extractor to rollup a types declaration (`d.ts`) file 
- `docs`: Run TypeDoc for TSDoc generated documentation in the "*docs/*" folder
- `clean`: Remove all build artifacts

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

Link to the lib project using the `npm link @relewise/integrations` (or `yarn link @relewise/integrations`) command

Now, run your app via `npm start`.

## Development Cleanup

Once development completes, `unlink` both your library and test app projects.

**From the app project**, unlink the library using `npm unlink @relewise/integrations` (or `yarn unlink @relewise/integrations`) command:

**From the lib project**, issue the `npm unlink` (or `yarn unlink`) command:

```
npm unlink
```

## Publishing

Follow the [shared release procedure](../client/dev.guide.md#release-order) for version selection, npm setup and GitHub Releases.

## Testing

### Integrations

To run integrations tests, run the following command with parameters.

DATASET_ID - This is the Relewise Dataset Id

API_KEY - This is the Relewise API Key

SERVER_URL - This is an optional parameter for changing the API url. e.g. https://localhost:5000 for development


    npm run integration-test --DATASET_ID=... --API_KEY=... --SERVER_URL=https://api.relewise.com
Integration fixtures use fixed `integrations-` IDs and remain between runs. Updates create missing entities and update existing ones. Administrative actions target only these fixtures. Only the delete test creates a uniquely named disposable product. CI uses the dedicated JavaScript SDK sandbox dataset and the repository API-key secret configured in `.github/workflows/unit-testing.yml`; avoid overlapping local and CI runs.
