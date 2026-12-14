import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import * as esm from '../dist/esm/shared.js';
import { integrationSerializer } from '../dist/esm/serialization.js';

const require = createRequire(import.meta.url);
const fixtures = require('./unit-tests/messagepack.fixtures.json');

for (const [format, sdk, integrations] of [
    ['ESM', esm, integrationSerializer],
    ['CommonJS', require('../dist/cjs/relewise-client.js'), require('../dist/cjs/serialization.js').integrationSerializer],
]) {
    test(`${format} decodes .NET fixtures with the original discriminators and field names`, async () => {
        const search = new sdk.Searcher('dataset', 'key').messagePackSerializer;
        for (const [serializer, operation, bytes, expected] of [
            [search, 'ProductSearchRequest', fixtures.response, fixtures.expected],
            [search, 'SearchRequestCollection', fixtures.batch, fixtures.expectedBatch],
            [integrations, 'UserQuery', fixtures.users, fixtures.expectedUsers],
        ]) {
            const response = new Response(Buffer.from(bytes, 'base64'));
            assert.deepEqual(await serializer.deserialize(operation, response), expected);
        }
    });

    test(`${format} releases unexpected bodies for void requests`, async () => {
        const tracker = new sdk.Tracker('dataset', 'key').messagePackSerializer;
        for (const [serializer, operation] of [[tracker, 'TrackProductViewRequest'], [integrations, 'BatchedTrackingRequest']]) {
            let canceled = false;
            const response = new Response(new ReadableStream({ cancel() { canceled = true; } }));
            assert.equal(await serializer.deserialize(operation, response), undefined);
            assert.ok(canceled);
            assert.equal(await serializer.deserialize(operation, new Response(null, { status: 204 })), undefined);
        }
    });

    test(`${format} preserves case-sensitive user data in both formats`, async t => {
        const view = { productId: 'Product-aBC', user: { authenticatedId: 'User-AbC' } };
        const send = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
        for (const serialization of ['messagepack', 'json']) {
            await new sdk.Tracker('dataset', 'key', { serialization }).trackProductView(view);
            const body = send.mock.calls.at(-1).arguments[1].body;
            assert.equal(typeof body === 'string', serialization === 'json');
            const text = Buffer.from(body).toString('utf8');
            assert.ok(text.includes(view.productId) && text.includes(view.user.authenticatedId));
        }
    });
}
