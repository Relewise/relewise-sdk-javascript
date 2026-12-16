## Developing integrations

Build the sibling client and its declarations first. The shared guide covers
[builds and packed consumer tests](../client/dev.guide.md#building-from-a-checkout),
[local app development](../client/dev.guide.md#testing-in-a-local-app) and
[release order](../client/dev.guide.md#release-order).

## Integration tests

Use a dedicated test dataset. These tests create, update and delete entities, and some data
remains after the run. They run independently of the client tests.

Set `npm_config_DATASET_ID`, `npm_config_API_KEY` and `npm_config_SERVER_URL` in your environment
for the test dataset. From `packages/integrations`, run `npm run integration-test`.
