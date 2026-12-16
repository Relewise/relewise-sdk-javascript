# Relewise Integrations

This is the official Relewise TS/JS SDK for updating your entities.

For usage documentation go to our [GitHub repository](https://github.com/Relewise/relewise-sdk-javascript).

## Serialization

Integrations 2.x requires `@relewise/client@^3.0.0`. Upgrade both packages together.
The SDK uses the client's `@relewise/client/serialization` entry internally.

For updates where omitting an extra property could lose data, pass `{ messagePack: { unknownProperties: 'strict' } }`
to the Integrator constructor. This rejects the whole MessagePack request before dispatch.
The default `'warn'` logs and drops extra properties. `'ignore'` drops them silently.
Set `RelewiseClient.defaultMessagePackOptions = { unknownProperties: 'strict' }` before constructing
clients to share a default. Local settings take precedence and JSON ignores both.
Custom data keys retain their original casing in every mode.

`Integrator` and `DataAccessor` use MessagePack by default. Set `RelewiseClient.defaultSerialization`
at startup or pass `serialization` in the client options to override it. Install one shared copy
of `@relewise/client` so all clients see the same default.

Webpack 4 and similar bundlers that ignore package `exports` can still load both SDKs.
Their browser-first configuration selects the standalone browser client, which embeds its own
codec. For a smaller mixed bundle, prefer the `module` entry for both SDKs or use a bundler
that supports `exports`.
