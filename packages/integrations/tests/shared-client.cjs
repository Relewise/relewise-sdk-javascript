const assert = require('node:assert/strict');
const { RelewiseClient, DataValueFactory } = require('@relewise/client');
const { Integrator, DataAccessor, ProductUpdateBuilder } = require('../dist/cjs/relewise-client.js');

async function checkSharedClient() {
    const formats = [];
    globalThis.fetch = async (_, { headers }) => {
        formats.push(headers['Content-Type']);
        return new Response(null, { status: 204 });
    };

    RelewiseClient.defaultSerialization = 'json';
    const json = new Integrator('dataset', 'key');
    const local = new DataAccessor('dataset', 'key', { serialization: 'messagepack' });
    RelewiseClient.defaultSerialization = undefined;
    const defaults = new Integrator('dataset', 'key');
    const update = new ProductUpdateBuilder({ id: 'A', productUpdateKind: 'UpdateAndAppend' })
        .data({ Tags: DataValueFactory.stringCollection(['blue', 'green']) }).build();
    await json.updateProduct(update);
    await local.queryUsers({ criteria: [] });
    await defaults.batch([update]);
    assert.deepEqual(formats, ['application/json', 'application/x-msgpack', 'application/x-msgpack']);
}

checkSharedClient().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
