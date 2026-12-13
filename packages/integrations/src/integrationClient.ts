import { RelewiseClient } from '@relewise/client';
import { integrations } from '../../client/src/serialization/generated/contracts';
import { messagePack } from '../../client/src/serialization/serializer';

// Compile only the integration contracts into this package. The peer owns the shared
// configuration and transport. Older 2.x clients ignore this hook and keep sending JSON.
const serializer = /*#__PURE__*/ messagePack(integrations);
export const IntegrationClient: typeof RelewiseClient = class extends RelewiseClient {
    protected readonly messagePackSerializer = serializer;
};
