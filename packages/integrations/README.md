# Relewise Integrations

This is the official Relewise TS/JS SDK for updating your entities.

For usage documentation go to our [GitHub repository](https://github.com/Relewise/relewise-sdk-javascript).

## Serialization

Integrations 2.x requires `@relewise/client@^3.0.0`. Upgrade both packages together.
`Integrator` and `DataAccessor` use MessagePack by default. Install one copy of
`@relewise/client` to share defaults across both packages. See the
[client serialization guide](https://github.com/Relewise/relewise-sdk-javascript/blob/main/packages/client/README.md#serialization)
for JSON overrides, handling unknown properties and debugging.

For writes, the default logs and omits unknown properties on typed objects. To reject the
entire request before sending it, pass `{ messagePack: { unknownProperties: 'strict' } }`
to the `Integrator` constructor. Custom data keys retain their original casing.

Webpack 4 and similar bundlers that ignore package `exports` can still load both SDKs.
Their browser-first configuration selects the standalone browser client, which embeds its own
codec. For a smaller mixed bundle, prefer the `module` entry for both SDKs or use a bundler
that supports `exports`.
