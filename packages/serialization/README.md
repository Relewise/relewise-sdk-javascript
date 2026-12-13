# Relewise serialization

`@relewise/client` and `@relewise/integrations` install this package automatically. Configure
serialization on your SDK clients. Applications do not need to import this package.

Both SDKs use the same encoder, decoder and generated MessagePack contracts. Each client
imports a separate serializer so browser bundlers can omit unrelated operations. Standalone
browser scripts include everything they need.

The package contains no credentials, network transport or global configuration.
The [development guide](https://github.com/Relewise/relewise-sdk-javascript/blob/main/packages/client/dev.guide.md)
describes local builds, contract generation and release order.
