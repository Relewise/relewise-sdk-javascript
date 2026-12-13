import {
    ContentSearchBuilder, DataValueFactory, PopularProductsBuilder, ProblemDetailsError,
    ProductCategorySearchBuilder, ProductSearchBuilder, Recommender,
    RelewiseClient, SearchCollectionBuilder, Searcher, SerializationFormat, Tracker, UserFactory,
} from '../../src';
import { decode, encode } from '../../src/serialization/messagepack/codec';
import { WriterWithDates } from '../../src/serialization/messagepack/writer';
import { search, tracking, recommendations, integrations, modelNames } from '../../src/serialization/generated/contracts';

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

test('matches .NET JSON for fractional cart quantities without rounding double data', () => {
    const type = integrations.operations.UserQuery[1]!;
    const users = decode(integrations.contracts, type, Buffer.from(fixtures.users, 'base64'));
    expect(users).toStrictEqual(fixtures.expectedUsers);
});

test.each([
    [262144.125, 262144.12], // Halfway between two equally short decimals, .NET picks the even one.
    [-262144.125, -262144.12],
    [2 ** -96, 1.2621775e-29], // A power of two can round-trip with fewer digits on the upper side.
    [2 ** -149, 1e-45],
    [-0, -0],
])('uses the .NET round-trip decimal for float32 %s', (value, expected) => {
    const bytes = encode(search.contracts, 'float', value);
    expect(decode(search.contracts, 'float', bytes)).toBe(expected);
    expect(encode(search.contracts, 'float', expected)).toEqual(bytes);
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

test('encodes compact campaign IDs like dashed GUIDs without changing ordinary string IDs', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 204 }));
    const tracker = new Tracker('dataset', 'key');
    const campaignId = '01234567-89ab-cdef-0123-456789abcdef';
    const compact = campaignId.replace(/-/g, '');
    const click = { user: {}, displayAdId: compact, campaignId };
    await tracker.trackDisplayAdClick(click);
    await tracker.trackDisplayAdClick({ ...click, campaignId: compact });

    const body = send.mock.calls[1][1]!;
    expect(body.headers).toMatchObject({ 'Content-Type': binary });
    expect(body.body).toEqual(send.mock.calls[0][1]?.body);
    expect(decode(tracking.contracts, tracking.operations.TrackDisplayAdClickRequest[0], body.body as Uint8Array))
        .toMatchObject({ displayAdClick: { campaignId, displayAdId: compact } });
});

test('leaves other GUID formats for the JSON parser before dispatch', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    const feedId = '{01234567-89ab-cdef-0123-456789abcdef}';
    await new Tracker('dataset', 'key').trackFeedItemPreview({ user: {}, feedId });
    expect(send).toHaveBeenCalledTimes(1);
    const init = send.mock.calls[0][1]!;
    expect(init.headers).toMatchObject({ 'Content-Type': json });
    expect(JSON.parse(init.body as string).preview.feedId).toBe(feedId);
});

test('preserves zone-less filter cutoffs in JSON for searches and batches', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({}));
    const searcher = new Searcher('dataset', 'key');
    const cutoff = '2025-01-02T03:04:05';
    const viewed = new ProductSearchBuilder(settings).filters(f => f.addProductRecentlyViewedByUserFilter(cutoff)).build();
    const purchased = new ProductSearchBuilder(settings).filters(f => f.addProductRecentlyPurchasedByUserFilter(cutoff)).build();
    const batch = new SearchCollectionBuilder().addRequest(request).addRequest(purchased).build();
    await searcher.searchProducts(viewed);
    await searcher.batch(batch);
    expect(send.mock.calls.map(([, init]) => init?.body)).toEqual([JSON.stringify(viewed), JSON.stringify(batch)]);
});

test.each(['Z', '+05:30', '-08:00'])('keeps explicit time zone %s in MessagePack', async zone => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(fixtures.response));
    const cutoff = '2025-01-02T03:04:05.1234567' + zone;
    const query = new ProductSearchBuilder(settings).filters(f => f.addProductRecentlyViewedByUserFilter(cutoff)).build();
    await new Searcher('dataset', 'key').searchProducts(query);
    expect(send.mock.calls[0][1]?.headers).toMatchObject({ 'Content-Type': binary });
    const bytes = encode(search.contracts, 'date', cutoff, new WriterWithDates());
    expect(decode(search.contracts, 'date', bytes)).toBe(cutoff.replace('Z', '+00:00'));
});

test.each([true, null])('preserves an unknown property set to %s using JSON before dispatch', async futureSetting => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(fixtures.expected));
    const extended = { ...request, futureSetting };
    await new Searcher('dataset', 'key').searchProducts(extended);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]?.headers).toMatchObject({ 'Content-Type': json });
    expect(send.mock.calls[0][1]?.body).toBe(JSON.stringify(extended));
});

test('omits undefined extensions without forcing JSON', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(fixtures.response));
    const extended = { ...request, futureSetting: undefined };
    await new Searcher('dataset', 'key').searchProducts(extended);
    expect(Buffer.from(send.mock.calls[0][1]?.body as Uint8Array).toString('base64')).toBe(fixtures.search);
});

test.each(['TextEncoder', 'TextDecoder'] as const)('imports and uses JSON when %s is unavailable', async missing => {
    const send = jest.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(Response.json(fixtures.expected))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const original = Object.getOwnPropertyDescriptor(globalThis, missing)!;
    try {
        Reflect.deleteProperty(globalThis, missing);
        let sdk!: typeof import('../../src');
        jest.isolateModules(() => { sdk = require('../../src'); });
        const query = new sdk.ProductSearchBuilder(settings).build();
        const result = await new sdk.Searcher('dataset', 'key').searchProducts(query);
        expect(result).toStrictEqual(fixtures.expected);
        expect(send.mock.calls[0][1]?.headers).toMatchObject({ Accept: json, 'Content-Type': json });
        expect(send.mock.calls[0][1]?.body).toBe(JSON.stringify(query));

        await new sdk.Tracker('dataset', 'key').trackProductView({ productId: 'A', user: {} });
        expect(send.mock.calls[1][1]?.headers).toMatchObject({ 'Content-Type': missing === 'TextEncoder' ? json : binary });
        expect(send).toHaveBeenCalledTimes(2);
    } finally {
        Object.defineProperty(globalThis, missing, original);
    }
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
    for (const { contracts, operations } of [search, tracking, recommendations, integrations]) {
        for (const [name, [request, result]] of Object.entries(operations)) {
            expect(modelNames[request]).toBe(name);
            expect(encode(contracts, request, {})).toBeInstanceOf(Uint8Array);
            if (result) expect(decode(contracts, result, new Uint8Array([0x90]))).toEqual({});
        }
    }
    expect(modelNames[integrations.operations.UserQuery[1]!]).toBe('UserDetailsCollectionResponse');
    expect(integrations.operations.BatchedTrackingRequest).toHaveLength(1);
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null));
    expect(await new Searcher('dataset', 'key').searchProducts(request)).toBeUndefined();
});

test('handles large and signed values, arbitrary dictionary keys, and appended server fields', () => {
    const { contracts } = search;
    const language = Object.keys(modelNames).find(id => modelNames[id] === 'Language')!;
    const values = [-4294967297, -32769, -129, -33, -32, 127, 128, 255, 256, 65536, 4294967297];
    expect(decode(contracts, '[]int', encode(contracts, '[]int', values))).toEqual(values);
    for (const size of [0, 31, 32, 255, 256, 65536]) {
        const value = 'a'.repeat(size);
        expect(decode(contracts, 'string', encode(contracts, 'string', value))).toBe(value);
    }
    const data = { ['__proto__']: 'safe', constructor: 'value' };
    expect(decode(contracts, '{}string', encode(contracts, '{}string', data))).toStrictEqual(data);
    expect(decode(contracts, language, new Uint8Array([0x92, 0xa2, 101, 110, 0x91, 0x80]))).toEqual({ value: 'en' });
    expect(() => decode(contracts, language, new Uint8Array([0x90, 0xc0]))).toThrow('trailing');
});

test('keeps short ASCII, multibyte and invalid strings compatible with the .NET wire format', () => {
    const { contracts } = tracking;
    for (const value of ['a\0\x7f', 'Blå 🌍', '\ufeff', 'a'.repeat(29) + 'ø', 'ø'.repeat(16)]) {
        const bytes = encode(contracts, 'string', value);
        const length = Buffer.byteLength(value);
        expect(bytes[0]).toBe(length < 32 ? 0xa0 | length : 0xd9);
        expect(decode(contracts, 'string', bytes)).toBe(value);
    }
    expect(() => decode(contracts, 'string', new Uint8Array([0xa2, 65, 0xff]))).toThrow();
});
