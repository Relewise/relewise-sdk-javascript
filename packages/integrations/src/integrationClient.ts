import { RelewiseClient } from '@relewise/client';
import { integrationSerializer } from '@relewise/serialization';

// The peer owns configuration and transport. Older 2.x clients ignore the hook and keep sending JSON.
export const IntegrationClient: typeof RelewiseClient = class extends RelewiseClient {
    protected readonly messagePackSerializer = integrationSerializer;
};
