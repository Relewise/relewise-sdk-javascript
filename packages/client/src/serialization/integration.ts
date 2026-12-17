import { messagePack } from './serializer';
import { integrations } from './generated/integrations';

// Entry point for @relewise/integrations. Storefront clients never import these operations.
export const integrationSerializer = /*#__PURE__*/ messagePack(integrations);
