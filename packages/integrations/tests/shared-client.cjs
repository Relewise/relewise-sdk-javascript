const assert = require('node:assert/strict');
const { RelewiseClient, DataValueFactory } = require('@relewise/client');
const { Integrator, DataAccessor, ProductUpdateBuilder } = require('../dist/cjs/relewise-client.js');

async function checkSharedClient() {
    const formats = [];
    globalThis.fetch = async (_, { headers }) => {
        formats.push(headers['Content-Type']);
        return new Response(null, { status: 204 });
    };

    Integrator.defaultSerialization = 'json';
    assert.equal(RelewiseClient.defaultSerialization, 'json');
    const json = new Integrator('dataset', 'key');
    const local = new DataAccessor('dataset', 'key', { serialization: 'messagepack' });
    DataAccessor.defaultSerialization = undefined;
    assert.equal(Integrator.defaultSerialization, undefined);
    const defaults = new Integrator('dataset', 'key');
    const update = new ProductUpdateBuilder({ id: 'A', productUpdateKind: 'UpdateAndAppend' })
        .data({ Tags: DataValueFactory.stringCollection(['blue', 'green']) }).build();
    await json.updateProduct(update);
    await local.queryUsers({ criteria: [] });
    await defaults.batch([update]);
    // The .NET binary reader would copy this legacy order channel onto the user.
    const order = { $type: 'Relewise.Client.DataTypes.Order, Relewise.Client', channel: { name: 'Web' }, user: {} };
    await assert.rejects(defaults.batch([order]), /Order\.channel/);
    assert.deepEqual(formats, ['application/json', 'application/x-msgpack', 'application/x-msgpack']);
    DataAccessor.defaultMessagePackOptions = { unknownProperties: 'strict' };
    assert.equal(RelewiseClient.defaultMessagePackOptions.unknownProperties, 'strict');
    const strict = new Integrator('dataset', 'key');
    const extra = { ...update, unrecognized: true };
    await assert.rejects(strict.updateProduct(extra), /unrecognized/);
    assert.equal(formats.length, 3);
    await new Integrator('dataset', 'key', { messagePack: { unknownProperties: 'ignore' } }).updateProduct(extra);
    RelewiseClient.defaultMessagePackOptions = undefined;
    assert.deepEqual(formats.slice(3), ['application/x-msgpack']);
}

checkSharedClient().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
