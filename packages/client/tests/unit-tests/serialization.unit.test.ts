import {
    ContentSearchBuilder, DataValueFactory, PopularProductsBuilder, ProblemDetailsError,
    ProductCategorySearchBuilder, ProductSearchBuilder, Recommender,
    RelewiseClient, SearchCollectionBuilder, Searcher, SerializationFormat, Tracker, UserFactory,
} from '../../src';
import { decode, encode } from '../../src/serialization/messagepack/codec';
import { operations } from '../../src/serialization/generated/contracts';

const fixtures = require('./messagepack.fixtures.json');
const settings = { language: 'en', currency: 'DKK', displayedAtLocation: 'test', user: UserFactory.anonymous() };
const request = new ProductSearchBuilder(settings).filters(f => f.addProductIdFilter(['A', 'B'])).build();
const binary = 'application/x-msgpack';
const json = 'application/json';

function response(base64: string) {
    return new Response(Buffer.from(base64, 'base64'), { headers: { 'Content-Type': binary } });
}

afterEach(() => {
    RelewiseClient.defaultSerialization = undefined;
    jest.restoreAllMocks();
});

test.each<[SerializationFormat | undefined, SerializationFormat | undefined, string]>([
    [undefined, undefined, binary],
    ['json', undefined, json],
    ['messagepack', undefined, binary],
    ['json', 'messagepack', binary],
    ['messagepack', 'json', json],
])('resolves global %s and local %s once at construction', async (globalFormat, serialization, expected) => {
    RelewiseClient.defaultSerialization = globalFormat;
    const searcher = new Searcher('dataset', 'key', { serialization });
    RelewiseClient.defaultSerialization = expected === binary ? 'json' : 'messagepack';
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(expected === binary
        ? response(fixtures.response) : Response.json(fixtures.expected));

    expect(await searcher.searchProducts(request)).toStrictEqual(fixtures.expected);
    const init = send.mock.calls[0][1]!;
    expect(init.headers).toMatchObject({ Accept: expected, 'Content-Type': expected });
    if (expected === binary) {
        expect(Buffer.from(init.body as Uint8Array).toString('base64')).toBe(fixtures.search);
    } else {
        expect(init.body).toBe(JSON.stringify(request));
    }
});

test('resets the global override and shares it across clients', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 204 }));
    RelewiseClient.defaultSerialization = 'json';
    const tracker = new Tracker('dataset', 'key');
    RelewiseClient.defaultSerialization = undefined;
    const recommender = new Recommender('dataset', 'key');
    await tracker.trackProductView({ productId: 'A', user: {} });
    await recommender.recommendPopularProducts(new PopularProductsBuilder(settings).build());
    expect(send.mock.calls[0][1]?.headers).toMatchObject({ Accept: json });
    expect(send.mock.calls[1][1]?.headers).toMatchObject({ Accept: binary });
});

test('reconstructs the .NET JSON shape of a batch, including union tags, dates and custom formatters', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(fixtures.batch));
    const batch = new SearchCollectionBuilder().addRequest(request).build();
    const searcher = new Searcher('dataset', 'key');
    expect(await searcher.batch(batch)).toStrictEqual(fixtures.expectedBatch);
    expect(send.mock.calls[0][1]?.headers).toMatchObject({ Accept: binary });
});

test('handles problem details without replaying tracking requests', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ detail: 'Invalid order' }, {
        status: 400, headers: { 'Content-Type': 'application/problem+json' },
    }));
    const tracker = new Tracker('dataset', 'key');
    const result = tracker.trackOrder({
        orderNumber: '1', user: {}, subtotal: { currency: 'DKK', amount: 99.95 },
        lineItems: [{ productId: 'A', quantity: 2, lineTotal: 99.95 }],
        data: { name: DataValueFactory.string('Blå'), ids: DataValueFactory.doubleCollection([2, 3.5]) },
    });
    await expect(result).rejects.toBeInstanceOf(ProblemDetailsError);
    await expect(result).rejects.toMatchObject({ details: { detail: 'Invalid order' } });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]?.headers).toMatchObject({ Accept: binary });
    expect(Buffer.from(send.mock.calls[0][1]?.body as Uint8Array).toString('base64')).toBe(fixtures.order);
});

test('preserves unknown request properties using JSON before dispatch', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(fixtures.expected));
    const extended = { ...request, futureSetting: true };
    await new Searcher('dataset', 'key').searchProducts(extended);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]?.body).toBe(JSON.stringify(extended));
});

test('selects JSON for facets missing a .NET result tag, including in batches', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({}));
    const searcher = new Searcher('dataset', 'key');
    const content = new ContentSearchBuilder(settings).facets(f => f.addContentDataObjectFacet('key')).build();
    const category = new ProductCategorySearchBuilder(settings).facets(f => f.addProductCategoryDataObjectFacet('key')).build();
    const batch = new SearchCollectionBuilder().addRequest(request).addRequest(content).build();
    await searcher.searchContents(content);
    await searcher.searchProductCategories(category);
    await searcher.batch(batch);
    expect(send.mock.calls.map(([, init]) => init?.body)).toEqual([content, category, batch].map(x => JSON.stringify(x)));

    const supported = new ProductSearchBuilder(settings).facets(f => f.addProductDataObjectFacet('key', 'Product')).build();
    await searcher.searchProducts(supported);
    expect(send.mock.calls[3][1]?.headers).toMatchObject({ Accept: binary });
});

test('honors explicit JSON responses and rejects corrupted binary responses without retries', async () => {
    const send = jest.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(Response.json(fixtures.expected))
        .mockResolvedValueOnce(response(fixtures.response.slice(0, -4)));
    const searcher = new Searcher('dataset', 'key');
    expect(await searcher.searchProducts(request)).toStrictEqual(fixtures.expected);
    await expect(searcher.searchProducts(request)).rejects.toThrow('Truncated');
    expect(send).toHaveBeenCalledTimes(2);
});

test('includes all operation roots, including integrations, and supports empty response bodies', async () => {
    for (const [name, result] of Object.entries(operations)) {
        expect(encode(name, {})).toBeInstanceOf(Uint8Array);
        if (result) expect(decode(result, new Uint8Array([0x90]))).toEqual({});
    }
    expect(operations.UserQuery).toBe('UserDetailsCollectionResponse');
    expect(operations.BatchedTrackingRequest).toBeNull();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null));
    expect(await new Searcher('dataset', 'key').searchProducts(request)).toBeUndefined();
});

test('handles large and signed values, arbitrary dictionary keys, and appended server fields', () => {
    const values = [-4294967297, -32769, -129, -33, -32, 127, 128, 255, 256, 65536, 4294967297];
    expect(decode('[]int', encode('[]int', values))).toEqual(values);
    for (const size of [0, 31, 32, 255, 256, 65536]) {
        const value = 'a'.repeat(size);
        expect(decode('string', encode('string', value))).toBe(value);
    }
    const data = { ['__proto__']: 'safe', constructor: 'value' };
    expect(decode('{}string', encode('{}string', data))).toStrictEqual(data);
    expect(decode('Language', new Uint8Array([0x92, 0xa2, 101, 110, 0x91, 0x80]))).toEqual({ value: 'en' });
    expect(() => decode('Language', new Uint8Array([0x90, 0xc0]))).toThrow('trailing');
});
