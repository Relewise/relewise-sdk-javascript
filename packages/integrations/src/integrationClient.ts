import { RelewiseClient } from '@relewise/client';
import { integrationSerializer } from '@relewise/client/serialization';

// The client peer owns the transport and codec, including the integration contracts.
export abstract class IntegrationClient extends RelewiseClient {
    protected readonly messagePackSerializer: RelewiseClient['messagePackSerializer'] = integrationSerializer;
}
