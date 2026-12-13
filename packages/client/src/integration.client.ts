import { integrations } from './serialization/generated/contracts';
import { messagePack } from './serialization/serializer';
import { RelewiseClient } from './relewise.client';

const serializer = /*#__PURE__*/ messagePack(integrations);

/** Base for @relewise/integrations. Storefront clients can omit these contracts. */
export abstract class RelewiseIntegrationClient extends RelewiseClient {
    protected readonly messagePackSerializer = serializer;
}
