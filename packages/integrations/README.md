# Relewise Integrations

This is the official Relewise TS/JS SDK for updating your entities.

For usage documentation go to our [GitHub repository](https://github.com/Relewise/relewise-sdk-javascript).

## Serialization

With a MessagePack-enabled `@relewise/client` peer, `Integrator` and `DataAccessor` use MessagePack
by default. Set `RelewiseClient.defaultSerialization` at startup or pass `serialization` in the
client options to override it. Older 2.x peers continue using JSON. Install one shared copy
of `@relewise/client` so all clients see the same default.
