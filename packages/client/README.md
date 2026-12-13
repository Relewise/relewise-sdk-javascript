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

If a proxy only accepts JSON, set the format to `'json'`. The SDK falls back to JSON when the
runtime lacks `TextEncoder` or when an operation expects a response body and `TextDecoder` is missing.
For operations, properties or subtypes
outside the generated binary contract, the SDK chooses JSON before sending the request.
This includes searches and batches containing content or product-category data object facets,
whose result types lack MessagePack tags in Relewise.Client 1.333.0.
Compact GUIDs are sent in dashed form over MessagePack. Other GUID formats and date-time
strings without an explicit time zone use JSON to preserve the server's parsing behavior.
Use `Z` or an explicit offset such as `+02:00` to keep date-time filters on MessagePack.
It never retries a failed request in another format. OAuth token requests and JSON problem details
are independent of this setting.

For browser builds, import the clients you use from `@relewise/client`. Bundlers can then remove
unrelated MessagePack contracts. The standalone `dist/tracker.min.js` only includes tracking.
Use the matching `@relewise/integrations` release to enable binary updates and user queries.
Custom subclasses of `RelewiseClient` use JSON unless they provide a binary serializer.

## Debugging SDK requests

Open the browser console on a page using the SDK. The shortcut works with bundled imports and
standalone scripts, including the tracker-only build.

```js
Relewise.debug.enable()          // Until this page reloads
Relewise.debug.enable('session') // Keep enabled across reloads in this tab
Relewise.debug.disable()         // Stop logging and clear the session setting
```

To inspect requests made during startup, enable session mode and reload. Expand a console group
to see the request object, decoded response or error, HTTP status, elapsed time, actual request
format and request body size in bytes. A JSON fallback appears as JSON. Debugging leaves the
wire format unchanged.

Application code can use the same controls on the exported base class.

```ts
import { RelewiseClient } from '@relewise/client';

RelewiseClient.enableDebug(); // Equivalent to enableDebug('memory')
RelewiseClient.enableDebug('session');
RelewiseClient.disableDebug();
```

Debugging is off by default. Changes apply immediately to existing and new clients. Memory mode
clears any previous session preference. Session mode saves only an enabled flag in `sessionStorage`
and falls back to memory if storage is unavailable. On a server the setting applies to all clients
sharing the same SDK instance, including concurrent users.

The debugger omits authentication headers and OAuth token exchanges. Payloads can contain
personal or business data. Check them before sharing console output.
