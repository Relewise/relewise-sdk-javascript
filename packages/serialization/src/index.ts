import { tracking, search, recommendations, integrations } from './generated/contracts';
import { messagePack, messagePackWriter } from './serializer';

export { json } from './serializer';
export type { Serializer, SerializationFormat } from './serializer';
export { unsupported } from './schema';

// Keep each registry independently removable. Tracking never needs a response reader.
export const trackingSerializer = /*#__PURE__*/ messagePackWriter(tracking);
export const searchSerializer = /*#__PURE__*/ messagePack(search);
export const recommendationSerializer = /*#__PURE__*/ messagePack(recommendations);
export const integrationSerializer = /*#__PURE__*/ messagePack(integrations);
