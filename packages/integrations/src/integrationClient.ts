import * as sdk from '@relewise/client';

// Older 2.x peers provide JSON transport through RelewiseClient.
export const IntegrationClient: typeof sdk.RelewiseClient =
    (sdk as typeof sdk & { RelewiseIntegrationClient?: typeof sdk.RelewiseClient }).RelewiseIntegrationClient ?? sdk.RelewiseClient;
