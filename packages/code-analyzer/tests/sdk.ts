import assert from 'node:assert/strict';
import { analyze } from '../src/main';

const client = analyze('../client/tsconfig.json', '@relewise/client').entries;
for (const name of ['initialize', 'setDebug', 'snapshot', 'startDebug', 'enableDebug', 'disableDebug', 'integrationSerializer']) {
    assert.ok(!client.some(e => !e.parent && e.name === name), name);
}
for (const name of ['enableDebug', 'disableDebug']) {
    assert.ok(client.some(e => e.parent === 'RelewiseClient' && e.name === name), name);
}
const sdk = client.find(e => e.name === 'RelewiseClient' && e.properties);
const setting = sdk?.properties?.find(p => p.name === 'defaultSerialization');
assert.equal(setting?.type, 'SerializationFormat | undefined');
assert.equal(setting?.baseType, 'SerializationFormat');
assert.ok(sdk?.dependencies?.includes('SerializationFormat'));
const options = client.find(e => e.name === 'RelewiseClientOptions');
assert.equal(options?.properties?.find(p => p.name === 'serialization')?.baseType, 'SerializationFormat');

const integrations = analyze('../integrations/tsconfig.json', '@relewise/integrations').entries;
assert.ok(!integrations.some(e => e.name === 'RelewiseClient'));
const base = integrations.find(e => e.name === 'IntegrationClient' && e.isAbstract);
assert.deepEqual(base?.extends, ['RelewiseClient']);
for (const name of ['DataAccessor', 'Integrator']) {
    assert.deepEqual(integrations.find(e => e.name === name && e.extends)?.extends, ['IntegrationClient']);
}
