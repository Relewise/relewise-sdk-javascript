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

Client 3.x and Integrations 2.x share the serializer. Upgrade Client before upgrading Integrations.
To migrate an app with a JSON-only proxy, set the shared default to `'json'` before constructing clients.

### Unknown MessagePack properties

Use `messagePack.unknownProperties` in the constructor to control extra fields on typed objects.
The default `'warn'` omits them and calls `console.error` once per distinct field label per request.
Use `'strict'` to reject the whole request before dispatch or `'ignore'` to omit them silently.
For writes, prefer strict mode if dropping a misspelled field could cause data loss.
Case-sensitive dictionary keys (including customer data) are preserved. JSON behavior is unchanged.

```ts
RelewiseClient.defaultMessagePackOptions = { unknownProperties: 'strict' };
const checked = new Searcher(datasetId, apiKey);
const tolerant = new Tracker(datasetId, apiKey, { messagePack: { unknownProperties: 'ignore' } });
RelewiseClient.defaultMessagePackOptions = undefined; // Restore warn for future clients.
```

Each option is resolved when the client is constructed. Local values override shared values.
Changing the shared defaults does not change existing clients or select the wire format.

The SDK never switches a MessagePack request to JSON. Unsupported operations, unsupported subtypes
and invalid binary values still fail before dispatch. MessagePack requires `TextEncoder` and, for operations that read a response
body, `TextDecoder`. Choose `'json'` explicitly if a proxy or runtime requires it. The SDK can still
read a response labeled `application/json`. OAuth token requests and JSON problem details are
independent of this setting.

Deprecated properties remain supported. For example, `trackingNumber` fills a missing
`orderNumber`. On requests where the old `channel` setter forwards to `user.channel`, the SDK
honors it when it follows `user`, matching the API's JSON property order. Prefer `user.channel`
for new code. Compact, braced and parenthesized GUIDs are sent in dashed form. These conversions
leave ordinary strings and the caller's objects unchanged.

MessagePack treats ISO timestamps without an offset as UTC in date-time fields such as `sinceUtc`.
It preserves explicit offsets and accepts a period or comma before fractional seconds. Use `Z` or
an explicit offset for consistent behavior with JSON. Calendar validation follows the JavaScript
runtime. For example, February 29 in a non-leap year can roll over to March 1 or be rejected,
depending on the browser. Ordinary string values are left unchanged.

The MessagePack serializer rejects unparseable timestamps and missing or null `Boolean` and
`Double` data values before sending the request.

For browser builds, import the clients you use from `@relewise/client`. Bundlers can then remove
unrelated MessagePack contracts. The standalone `dist/tracker.min.js` only includes tracking.
Use the matching `@relewise/integrations` release to enable binary updates and user queries.
Custom subclasses of `RelewiseClient` without a binary serializer default to JSON and reject
an explicit MessagePack setting.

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
format and request body size in bytes. Debugging leaves the wire format unchanged.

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
