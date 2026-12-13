import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import * as esm from '../dist/index.mjs';

const require = createRequire(import.meta.url);
const fixtures = require('../../client/tests/unit-tests/messagepack.fixtures.json');

for (const [format, sdk] of [['ESM', esm], ['CommonJS', require('../dist/index.cjs')]]) {
    test(`${format} decodes .NET fixtures with the original discriminators and field names`, async () => {
        for (const [serializer, operation, bytes, expected] of [
            [sdk.searchSerializer, 'ProductSearchRequest', fixtures.response, fixtures.expected],
            [sdk.searchSerializer, 'SearchRequestCollection', fixtures.batch, fixtures.expectedBatch],
            [sdk.integrationSerializer, 'UserQuery', fixtures.users, fixtures.expectedUsers],
        ]) {
            const response = new Response(Buffer.from(bytes, 'base64'));
            assert.deepEqual(await serializer.deserialize(operation, response), expected);
        }
    });

    test(`${format} preserves case-sensitive user data in both formats`, () => {
        const view = { product: { id: 'Product-aBC' }, user: { authenticatedId: 'User-AbC' } };
        const request = { productView: view };
        const bytes = sdk.trackingSerializer.serialize('TrackProductViewRequest', request);
        const text = Buffer.from(bytes).toString('utf8');
        assert.ok(text.includes(view.product.id) && text.includes(view.user.authenticatedId));
        assert.deepEqual(JSON.parse(sdk.json.serialize('', request)), request);
    });
}
