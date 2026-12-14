import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { RelewiseClient, Tracker } from '@relewise/client';
import { DataAccessor, Integrator } from '@relewise/integrations';

const require = createRequire(import.meta.url);
const client = require('@relewise/client');
const integrations = require('@relewise/integrations');
const [clientFormat, integrationFormat, shared] = process.argv.slice(2);
assert.equal(client.Tracker, Tracker);
assert.equal(client.RelewiseClient, RelewiseClient);
assert.equal(integrations.Integrator, Integrator);
assert.equal(new Integrator('dataset', 'key') instanceof RelewiseClient, shared === 'shared');
if (shared === 'shared') {
    const subpath = '@relewise/client/serialization';
    const { integrationSerializer } = await import(subpath);
    assert.equal(integrationSerializer, require(subpath).integrationSerializer);
    assert.equal(new Integrator('dataset', 'key').messagePackSerializer, integrationSerializer);
    assert.equal('integrationSerializer' in client, false);
}

const formats = [];
globalThis.fetch = async (_, { headers, body }) => {
    const format = headers['Content-Type'];
    assert.equal(typeof body === 'string', format === 'application/json');
    formats.push(format);
    return new Response(null, { status: 204 });
};

await new Tracker('dataset', 'key').trackProductView({ productId: 'item', user: {} });
await new DataAccessor('dataset', 'key').queryUsers({ criteria: [] });
client.RelewiseClient.defaultSerialization = 'json';
await new DataAccessor('dataset', 'key').queryUsers({ criteria: [] });
await new integrations.DataAccessor('dataset', 'key', { serialization: 'messagepack' }).queryUsers({ criteria: [] });
assert.deepEqual(formats, [clientFormat, integrationFormat, 'application/json', integrationFormat]);
console.log(process.version, 'require/import and transport passed');
