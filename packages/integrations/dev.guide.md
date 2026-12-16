## Developing integrations

Build the sibling client and its declarations first. The shared guide covers
[builds and packed consumer tests](../client/dev.guide.md#building-from-a-checkout),
[local app development](../client/dev.guide.md#testing-in-a-local-app) and
[release order](../client/dev.guide.md#release-order).

## Integration tests

From `packages/integrations`, use the dedicated SDK sandbox or a local test server.

```sh
npm run integration-test --DATASET_ID=... --API_KEY=... --SERVER_URL=https://sandbox-api.relewise.com/
```

Integration fixtures use fixed `integrations-` IDs and remain between runs. Updates create missing entities and update existing ones. Administrative actions target only these fixtures. Only the delete test creates a uniquely named disposable product. Avoid overlapping local and CI runs on the shared dataset.
