# Relewise Integrations

This is the official Relewise TS/JS SDK for updating your entities.

For usage documentation go to our [GitHub repository](https://github.com/Relewise/relewise-sdk-javascript).

## Serialization

Install a matching version of `@relewise/client` alongside `@relewise/integrations`.
The SDK uses the client's `@relewise/client/serialization` entry internally. Older clients
through 2.30.0 lack that entry point. Upgrade both packages together.

`Integrator` and `DataAccessor` use MessagePack by default. Set `RelewiseClient.defaultSerialization`
at startup or pass `serialization` in the client options to override it. Install one shared copy
of `@relewise/client` so all clients see the same default.

Webpack 4 and similar bundlers that ignore package `exports` can still load both SDKs.
Their browser-first configuration selects the standalone browser client, which embeds its own
codec. For a smaller mixed bundle, prefer the `module` entry for both SDKs or use a bundler
that supports `exports`.
