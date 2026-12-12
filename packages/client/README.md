# Relewise JS SDK

This is the official Relewise TS/JS SDK for integrating with our API.

For usage documentation go to our [GitHub repository](https://github.com/Relewise/relewise-sdk-javascript).

## Serialization

The SDK uses MessagePack by default. Builders, request types and response objects work the same with JSON.
Set the shared default during application startup, or pass an override when constructing a client.

```ts
import { RelewiseClient, Searcher, Tracker } from '@relewise/client';

RelewiseClient.defaultSerialization = 'json';
const searcher = new Searcher(datasetId, apiKey);
const tracker = new Tracker(datasetId, apiKey, { serialization: 'messagepack' });
RelewiseClient.defaultSerialization = undefined;
```

Each client keeps the format it selected at construction. The local option takes precedence over
the default shared by clients using the same copy of the package. In a multi-tenant server, use
the local option for tenant-specific settings. Resetting the shared default affects future clients.

If a proxy only accepts JSON, set the format to `'json'`. For operations, properties or subtypes
outside the generated binary contract, the SDK chooses JSON before sending the request.
This includes searches and batches containing content or product-category data object facets,
whose result types lack MessagePack tags in Relewise.Client 1.333.0.
It never retries a failed request in another format. OAuth token requests and JSON problem details
are independent of this setting.
