import { integrations } from '../../src/serialization/generated/integrations';
import {
    ContentSearchBuilder, DataValueFactory, PopularProductsBuilder, ProblemDetailsError,
    ProductCategorySearchBuilder, ProductSearchBuilder, Recommender,
    RelewiseClient, SearchCollectionBuilder, Searcher, SerializationFormat, Tracker, UserFactory,
} from '../../src';
import { decode, encode } from '../../src/serialization/messagepack/codec';
import { RequestWriter } from '../../src/serialization/messagepack/writer';
import { search, tracking, recommendations } from '../../src/serialization/generated/contracts';

const fixtures = require('./messagepack.fixtures.json');
const modelNames: Record<string, string> = fixtures.modelNames;
const settings = { language: 'en', currency: 'DKK', displayedAtLocation: 'test', user: UserFactory.anonymous() };
const request = new ProductSearchBuilder(settings).filters(f => f.addProductIdFilter(['A', 'B'])).build();
const binary = 'application/x-msgpack';
const json = 'application/json';

function response(base64: string) {
    return new Response(Buffer.from(base64, 'base64'), { headers: { 'Content-Type': binary } });
}

afterEach(() => {
    RelewiseClient.defaultSerialization = undefined;
    RelewiseClient.defaultMessagePackOptions = undefined;
    jest.restoreAllMocks();
});

test.each<[string, number, number]>([
    ['byte', 0, 255],
    ['uint16', 0, 65535],
    ['int32', -2147483648, 2147483647],
    ['int64', Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
])('enforces the representable %s range', (type, min, max) => {
    for (const value of [min, max]) {
        expect(decode(search.contracts, type, encode(search.contracts, type, value))).toBe(value);
    }
    for (const value of [min - 1, max + 1, 0.5]) {
        expect(() => encode(search.contracts, type, value)).toThrow(TypeError);
    }
});

test('rejects overflowing pagination and cart quantities before dispatch', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}));
    await expect(new Searcher('dataset', 'key').searchProducts({ ...request, skip: 2147483648 }))
        .rejects.toThrow('Unsupported MessagePack input: integer');
    for (const quantity of [1e39, -1e39]) {
        await expect(new Tracker('dataset', 'key').trackCart({
            subtotal: { amount: 1, currency: 'DKK' },
            lineItems: [{ productId: 'A', lineTotal: 1, quantity }],
        })).rejects.toThrow('Unsupported MessagePack input: float');
        expect(decode(search.contracts, 'double', encode(search.contracts, 'double', quantity))).toBe(quantity);
    }
    expect(send).not.toHaveBeenCalled();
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

test('preserves UTF-8 strings across scratch buffer reuse', () => {
    const contracts = search.contracts;
    // Exercise both sides of the UTF-8 scratch buffer limit and reuse it for a shorter value.
    const strings = ['界'.repeat(256), '界'.repeat(257), '🌀Æ', 'a'.repeat(32), 'å'];
    expect(decode(contracts, '[]string', encode(contracts, '[]string', strings))).toEqual(strings);
});

test('resets the global override and shares it across clients', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 204 }));
    Tracker.defaultSerialization = 'json';
    expect(RelewiseClient.defaultSerialization).toBe('json');
    expect(Searcher.defaultSerialization).toBe('json');
    const tracker = new Tracker('dataset', 'key');
    Searcher.defaultSerialization = undefined;
    expect(Tracker.defaultSerialization).toBeUndefined();
    const recommender = new Recommender('dataset', 'key');
    await tracker.trackProductView({ productId: 'A', user: {} });
    await recommender.recommendPopularProducts(new PopularProductsBuilder(settings).build());
    expect(send.mock.calls[0][1]?.headers).toMatchObject({ Accept: json });
    expect(send.mock.calls[1][1]?.headers).toMatchObject({ Accept: binary });
});

test('a custom client without binary contracts rejects explicit MessagePack before dispatch', async () => {
    class Extension extends RelewiseClient {
        run() { return this.request('CustomOperation', {}); }
    }
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}));
    await new Extension('dataset', 'key').run();
    expect(send.mock.calls[0][1]?.headers).toMatchObject({ 'Content-Type': json });
    await expect(new Extension('dataset', 'key', { serialization: 'messagepack' }).run()).rejects.toThrow('CustomOperation');
    expect(send).toHaveBeenCalledTimes(1);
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

test('sends braced and parenthesized GUIDs as MessagePack and rejects malformed IDs before dispatch', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    const id = '01234567-89ab-cdef-0123-456789abcdef';
    const tracker = new Tracker('dataset', 'key');
    for (const feedId of [id, ' {' + id + '} ', '(' + id + ')']) {
        await tracker.trackFeedItemPreview({ user: {}, feedId });
    }
    await expect(tracker.trackFeedItemPreview({ user: {}, feedId: '{' + id + ')' })).rejects.toThrow('GUID');
    expect(send).toHaveBeenCalledTimes(3);
    for (const [, init] of send.mock.calls) {
        expect(init?.headers).toMatchObject({ 'Content-Type': binary });
        expect(init?.body).toEqual(send.mock.calls[0][1]?.body);
    }
});

test('maps obsolete trackingNumber only when orderNumber is absent and preserves Order.channel', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    const tracker = new Tracker('dataset', 'key');
    const order = { orderNumber: 'New', user: {}, subtotal: { currency: 'DKK', amount: 0 }, lineItems: [] };
    await tracker.trackOrder(order);
    await tracker.trackOrder({ ...order, trackingNumber: 'Old' });
    expect(send.mock.calls[1][1]?.headers).toMatchObject({ 'Content-Type': binary });
    expect(send.mock.calls[1][1]?.body).toEqual(send.mock.calls[0][1]?.body);

    const type = tracking.operations.TrackOrderRequest[0];
    const data = { order: { trackingNumber: 'Old', channel: { name: 'Web' }, subChannel: 'Store' } };
    const bytes = encode(tracking.contracts, type, data);
    expect(decode(tracking.contracts, type, bytes)).toMatchObject({
        order: { orderNumber: 'Old', channel: { name: 'Web' }, subChannel: 'Store' },
    });
});

test('preserves order channel attribution and the last subChannel setter in .NET', () => {
    const bytes = (order: object) => encode(tracking.contracts, tracking.operations.TrackOrderRequest[0], { order });
    const channel = { name: 'Web', subChannel: { name: 'Sub' } };
    const user = Object.freeze({ channel: { name: 'Current' } });
    expect(() => bytes({ channel, user: {} })).toThrow('Order.channel');
    const bare = { name: 'Web' };
    expect(() => bytes({ user: {}, subChannel: 'Store', channel: bare })).toThrow('Order.channel');
    expect(bytes({ user, subChannel: 'Store', channel: bare })).toEqual(bytes({ user, channel: bare, subChannel: 'Store' }));
    expect(bytes({ channel, user })).toEqual(bytes({ user, channel }));
    expect(bytes({ user: {}, subChannel: 'Store', channel })).toEqual(bytes({ user: {}, channel }));
    expect(bytes({ user: {}, channel, subChannel: 'Store' })).not.toEqual(bytes({ user: {}, channel }));
    expect(user.channel.name).toBe('Current');
});

test.each([
    ['ProductSearchRequest', search],
    ['Cart', tracking],
    ['PersonalBrandRecommendationRequest', recommendations],
] as const)('merges legacy %s channel updates recursively like .NET JSON', (model, registry) => {
    const type = Object.keys(modelNames).find(id => modelNames[id] === model)!;
    const tail = Object.freeze({ name: 'Tail' });
    const existing = Object.freeze({ name: 'Existing', subChannel: tail });
    const user = Object.freeze({ channel: Object.freeze({ name: 'Current', subChannel: existing }) });
    const bytes = (data: unknown) => encode(registry.contracts, type, data, new RequestWriter());
    const expected = bytes({ user: { channel: { name: 'Web', subChannel: existing } } });
    expect(bytes({ user, channel: { name: 'Web' } })).toEqual(expected);
    expect(bytes({ user, channel: { name: 'Web', subChannel: null } })).toEqual(expected);
    expect(bytes({ user, channel: { name: 'Web', subChannel: { name: 'Store' } } }))
        .toEqual(bytes({ user: { channel: { name: 'Web', subChannel: { name: 'Store', subChannel: tail } } } }));
    expect(bytes({ channel: { name: 'Web' }, user })).toEqual(bytes({ user }));
});

test('honors the legacy Channel setter in .NET property order without changing a shared user', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({}));
    const searcher = new Searcher('dataset', 'key');
    const user = Object.freeze({ channel: { name: 'Current' } });
    const channel = { name: 'Legacy', subChannel: { name: 'MixedCase' } };
    const query = { ...request, user };
    const legacy = { ...query, channel };
    await searcher.searchProducts(legacy);
    await searcher.searchProducts({ ...query, user: { channel } });
    await searcher.searchProducts({ channel, ...query });
    await searcher.searchProducts({ ...query, channel: null });
    await searcher.searchProducts(query);
    await searcher.batch(new SearchCollectionBuilder().addRequest(legacy).build());
    await searcher.batch(new SearchCollectionBuilder().addRequest({ ...query, user: { channel } }).build());
    for (const [, init] of send.mock.calls) expect(init?.headers).toMatchObject({ 'Content-Type': binary });
    const bodies = send.mock.calls.map(([, init]) => init?.body);
    expect(bodies[0]).toEqual(bodies[1]);
    expect(bodies[0]).not.toEqual(bodies[4]);
    expect(bodies[2]).toEqual(bodies[4]);
    expect(bodies[3]).toEqual(bodies[4]);
    expect(bodies[5]).toEqual(bodies[6]);
    expect(user.channel.name).toBe('Current');
});

test('encodes zone-less filter cutoffs as UTC in MessagePack for searches and batches', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({}));
    const searcher = new Searcher('dataset', 'key');
    for (const cutoff of ['2025-01-02T03:04:05', '2025-01-02T03:04:05Z']) {
        const viewed = new ProductSearchBuilder(settings).filters(f => f.addProductRecentlyViewedByUserFilter(cutoff)).build();
        const purchased = new ProductSearchBuilder(settings).filters(f => f.addProductRecentlyPurchasedByUserFilter(cutoff)).build();
        await searcher.searchProducts(viewed);
        await searcher.batch(new SearchCollectionBuilder().addRequest(request).addRequest(purchased).build());
    }
    expect(send).toHaveBeenCalledTimes(4);
    for (const [, init] of send.mock.calls) expect(init?.headers).toMatchObject({ 'Content-Type': binary });
    expect(send.mock.calls[0][1]?.body).toEqual(send.mock.calls[2][1]?.body);
    expect(send.mock.calls[1][1]?.body).toEqual(send.mock.calls[3][1]?.body);
});

function dateBytes(value: string) {
    return encode(search.contracts, 'date', value, new RequestWriter());
}

test('accepts the native calendar rollover in Node to avoid validating every timestamp twice', () => {
    // Node, Chromium and Firefox roll this date into March. WebKit can reject it instead.
    expect(dateBytes('2025-02-29T15:10:01Z')).toEqual(dateBytes('2025-03-01T15:10:01Z'));
    expect(dateBytes('2024-02-29T15:10:01Z')).not.toEqual(dateBytes('2024-03-01T15:10:01Z'));
});

test('matches .NET DateTimeOffset bytes for decimal separators and seven-digit fractions', () => {
    for (const separator of [',', '.']) {
        expect(dateBytes('2025-02-28T15:10:01' + separator + '001Z')).toEqual(new Uint8Array(Buffer.from('92d7ff003d090067c1d1c900', 'hex')));
    }
    expect(dateBytes('2024-02-29T15:10:01.1234567+02:00')).toEqual(new Uint8Array(Buffer.from('92d7ff1d6f32f065e09e4978', 'hex')));
    expect(dateBytes('2025-02-28T15:10:01.99999999Z')).toEqual(dateBytes('2025-02-28T15:10:02Z'));
});

// Serialize the SinceUtc parsed by the .NET client, including both directions of midpoint rounding.
test.each([
    ['0000010499', '92d7ff00000fa06776022500'],
    ['00000105', '92d7ff000011306776022500'],
    ['0000010501', '92d7ff000011306776022500'],
    ['12345645', '92d7ff1d6f2e406776022500'],
    ['12345675', '92d7ff1d6f34806776022500'],
    ['99999995', '92d6ff6776022600'],
])('matches .NET DateTimeOffset tick rounding for .%s seconds', (fraction, expected) => {
    const bytes = dateBytes('2025-01-02T03:04:05.' + fraction + 'Z');
    expect(Buffer.from(bytes).toString('hex')).toBe(expected);
});

test.each([
    ['+02', '92d6ff6776022578'],
    ['-08', '92d6ff67760225d1fe20'],
    ['+14', '92d6ff67760225cd0348'],
    ['-14', '92d6ff67760225d1fcb8'],
])('matches .NET SinceUtc for an hour-only offset of %s', (zone, expected) => {
    const cutoff = '2025-01-02T03:04:05' + zone;
    expect(Buffer.from(dateBytes(cutoff)).toString('hex')).toBe(expected);
    expect(decode(search.contracts, 'date', dateBytes(cutoff))).toBe(cutoff + ':00');
});

test('preserves exact midnight at the end of the day', () => {
    expect(dateBytes('2025-02-01T24:00:00.000Z')).toEqual(dateBytes('2025-02-02T00:00:00Z'));
    expect(dateBytes('2025-02-01T24:00+02:00')).toEqual(dateBytes('2025-02-02T00:00+02:00'));
});

test.each(['invalid', '2025-02-01T24:00:00.500Z', '2025-02-01T24:00:00,00000001+01:00',
    '2025-01-02T25:00:00Z', '2025-01-02T10:00:00+14:01', '2025-01-02T10:00:00-03:60',
    '2025-01-02T10:00:00+15', '2025-01-02T10:00:00-03:',
    '0001-01-01T00:00:00+01:00', '9999-12-31T23:59:59-01:00'])('rejects invalid cutoff %s before dispatch', async cutoff => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}));
    const query = new ProductSearchBuilder(settings).filters(f => f.addProductRecentlyViewedByUserFilter(cutoff)).build();
    await expect(new Searcher('dataset', 'key').searchProducts(query)).rejects.toThrow(RangeError);
    expect(send).not.toHaveBeenCalled();
});

test.each(['Z', '+05:30', '-08:00'])('keeps explicit time zone %s in MessagePack', async zone => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(fixtures.response));
    const cutoff = '2025-01-02T03:04:05.1234567' + zone;
    const query = new ProductSearchBuilder(settings).filters(f => f.addProductRecentlyViewedByUserFilter(cutoff)).build();
    await new Searcher('dataset', 'key').searchProducts(query);
    expect(send.mock.calls[0][1]?.headers).toMatchObject({ 'Content-Type': binary });
    const bytes = dateBytes(cutoff);
    expect(decode(search.contracts, 'date', bytes)).toBe(cutoff.replace('Z', '+00:00'));
});

test('company purchase filters use the .NET default and preserve an explicit variant selection', () => {
    const query = new ProductSearchBuilder(settings).filters(f => f
        .addProductRecentlyPurchasedByCompanyFilter(30, 'A')
        .addProductRecentlyPurchasedByUserCompanyFilter(30, false, { matchByVariant: true })
        .addProductRecentlyPurchasedByUserParentCompanyFilter(30, false, { matchByVariant: true })).build();
    const type = search.operations.ProductSearchRequest[0];
    const bytes = encode(search.contracts, type, query, new RequestWriter());
    expect(decode(search.contracts, type, bytes)).toMatchObject({
        filters: { items: [{ matchByVariant: false }, { matchByVariant: true }, { matchByVariant: true }] },
    });
});

test('resolves MessagePack options once per client and leaves JSON untouched', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({}));
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const query = { ...request, extra: true };
    Tracker.defaultMessagePackOptions = { unknownProperties: 'strict' };
    const checked = new Searcher('dataset', 'key', { messagePack: {} });
    const silent = new Searcher('dataset', 'key', { messagePack: { unknownProperties: 'ignore' } });
    const text = new Searcher('dataset', 'key', { serialization: 'json', messagePack: { unknownProperties: 'strict' } });
    RelewiseClient.defaultMessagePackOptions!.unknownProperties = 'ignore';
    const shared = new Searcher('dataset', 'key');
    const local = new Searcher('dataset', 'key', { messagePack: { unknownProperties: 'strict' } });
    RelewiseClient.defaultMessagePackOptions = undefined;

    await expect(checked.searchProducts(query)).rejects.toThrow('extra');
    await expect(local.searchProducts(query)).rejects.toThrow('extra');
    expect(send).not.toHaveBeenCalled();
    await silent.searchProducts(query);
    await shared.searchProducts(query);
    await text.searchProducts(query);
    expect(send.mock.calls[2][1]?.body).toBe(JSON.stringify(query));
    expect(log).not.toHaveBeenCalled();
    await new Searcher('dataset', 'key').searchProducts(query);
    expect(log).toHaveBeenCalledTimes(1);
});

test('a broken console cannot block dispatch when warning about extra properties', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => { throw new Error('log sink unavailable'); });
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    const user = { authenticatedId: 'A', extra: true };
    const tracker = new Tracker('dataset', 'key');
    await tracker.trackProductView({ productId: 'item', user });
    expect(log).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]?.headers).toMatchObject({ 'Content-Type': binary });
});

test.each([undefined, 'warn', 'ignore'] as const)('omits extra properties in %s mode without changing customer keys', async mode => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}));
    const searcher = new Searcher('dataset', 'key', { messagePack: { unknownProperties: mode } });
    const data = { Blue: DataValueFactory.string('MixedCase'), blue: DataValueFactory.string('lower') };
    const clean = { ...request, user: { data } };
    const extended = { ...clean, future: 'private value', user: { extra: null, data: {
        ...data, Blue: { ...data.Blue, privateFlag: true },
    } } };
    const batch = new SearchCollectionBuilder().addRequest(extended).addRequest(extended).build();
    const expected = new SearchCollectionBuilder().addRequest(clean).addRequest(clean).build();
    await searcher.batch(batch);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]?.body).toEqual(encode(search.contracts, search.operations.SearchRequestCollection[0], expected, new RequestWriter()));
    expect(log).toHaveBeenCalledTimes(mode === 'ignore' ? 0 : 3);
    if (mode !== 'ignore') {
        expect(log).toHaveBeenCalledWith(expect.stringContaining('DataValue.privateFlag'));
        expect(JSON.stringify(log.mock.calls)).not.toContain('private value');
    }
    expect(extended.future).toBe('private value');
});

test.each(['strict', 'warn', 'ignore'] as const)('invalid values and subtypes still fail in %s mode', async mode => {
    const send = jest.spyOn(globalThis, 'fetch');
    const searcher = new Searcher('dataset', 'key', { messagePack: { unknownProperties: mode } });
    await expect(searcher.searchProducts({ ...request, take: NaN })).rejects.toThrow();
    const invalid = { ...request, filters: { items: [{ $type: 'unknown' }] } } as unknown as typeof request;
    await expect(searcher.searchProducts(invalid)).rejects.toThrow('unknown');
    expect(send).not.toHaveBeenCalled();
});

test.each([true, null])('never switches to JSON for an unknown property set to %s', async futureSetting => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(fixtures.expected));
    const extended = { ...request, futureSetting };
    await expect(new Searcher('dataset', 'key', { messagePack: { unknownProperties: 'strict' } }).searchProducts(extended)).rejects.toThrow('futureSetting');
    RelewiseClient.defaultSerialization = 'messagepack';
    await expect(new Searcher('dataset', 'key', { messagePack: { unknownProperties: 'strict' } }).searchProducts(extended)).rejects.toThrow('futureSetting');
    await new Searcher('dataset', 'key', { serialization: 'json' }).searchProducts(extended);
    RelewiseClient.defaultSerialization = 'json';
    await expect(new Searcher('dataset', 'key', { serialization: 'messagepack', messagePack: { unknownProperties: 'strict' } }).searchProducts(extended)).rejects.toThrow('futureSetting');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]?.headers).toMatchObject({ 'Content-Type': json });
    expect(send.mock.calls[0][1]?.body).toBe(JSON.stringify(extended));
});

test.each(['Double', 'Boolean'] as const)('rejects an absent %s payload instead of sending nil or inventing a value', async type => {
    const send = jest.spyOn(globalThis, 'fetch');
    for (const value of [undefined, null]) {
        const user = { data: { number: { type, value, isCollection: false } } };
        await expect(new Searcher('dataset', 'key').searchProducts({ ...request, user })).rejects.toThrow(type + '.value');
    }
    expect(send).not.toHaveBeenCalled();
});

test.each([
    ['Boolean', 'false'],
    ['Boolean', 0],
    ['BooleanList', [true, 'false']],
    ['BooleanList', { $values: [null] }],
    ['BooleanList', false],
    ['BooleanList', {}],
    ['DoubleList', 0],
    ['StringList', ''],
    ['StringList', { $values: 'abc' }],
    ['ObjectList', { $values: null }],
    ['String', { sku: 'A' }],
    ['StringList', [{ sku: 'A' }]],
    ['StringList', { $values: [{ sku: 'A' }] }],
    ['Object', false],
    ['Object', { data: false }],
    ['Object', { data: [] }],
    ['ObjectList', [false]],
    ['ObjectList', { $values: [false] }],
    ['ObjectList', { $values: [[]] }],
    ['Double', 'not a number'],
    ['Double', Infinity],
    ['DoubleList', [NaN]],
    ['Money', { currency: { value: 'DKK' } }],
    ['Money', { currency: { value: 'DKK' }, amount: null }],
    ['Money', { currency: { value: 'DKK' }, amount: [12] }],
    ['Money', { currency: { value: 'DKK' }, amount: Infinity }],
    ['Money', { currency: { value: 'DKK' }, amount: 1e32 }],
    ['MultiCurrency', { values: [{ currency: { value: 'DKK' }, amount: [12] }] }],
    ['DoubleList', { $values: [0, 'abc'] }],
] as const)('rejects malformed %s values before dispatch', async (type, value) => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    const user = { data: { field: { type, value, isCollection: type.endsWith('List') } } };
    const tracker = new Tracker('dataset', 'key');
    await expect(tracker.trackProductView({ productId: 'A', user })).rejects.toThrow('Unsupported MessagePack input');
    expect(send).not.toHaveBeenCalled();
});

test('applies the same decimal validation to line totals and money', () => {
    const bytes = (lineTotal: unknown) => encode(tracking.contracts, tracking.operations.TrackOrderRequest[0],
        { order: { lineItems: [{ lineTotal }] } });
    expect(() => bytes([12])).toThrow('decimal');
    expect(() => bytes(2 ** 96)).toThrow('decimal');
    expect(() => bytes(2 ** 96 - 2 ** 43)).not.toThrow();
});

test('encodes wrapped and plain Boolean lists identically and preserves missing lists', () => {
    const bytes = (value: unknown) => encode(tracking.contracts, 'DataValue', { type: 'BooleanList', value });
    expect(bytes([false, true])).toEqual(bytes({ $values: [false, true] }));
    expect(bytes([])).toEqual(bytes({ $values: [] }));
    expect(bytes(undefined)).toEqual(bytes(null));
    expect(bytes([])).not.toEqual(bytes(null));
});

test('rejects unknown fields in custom MessagePack formats without dispatching a request', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}));
    const searcher = new Searcher('dataset', 'key', { messagePack: { unknownProperties: 'strict' } });
    const money = { amount: 10, currency: { value: 'DKK' } };
    const price = { type: 'Money' as const, value: money, isCollection: false };
    const list = DataValueFactory.stringCollection(['Blue']);
    const cases = [
        ['DataValue.extra', { ...price, extra: null }],
        ['Money.extra', { ...price, value: { ...money, extra: true } }],
        ['Currency.extra', { ...price, value: { ...money, currency: { value: 'DKK', extra: false } } }],
        ['StringList.extra', { ...list, value: { ...list.value, extra: 0 } }],
    ] as const;
    for (const [field, item] of cases) {
        const user = { ...settings.user, data: { nested: DataValueFactory.object({ item }) } };
        const query = new ProductSearchBuilder({ ...settings, user }).build();
        await expect(searcher.searchProducts(query)).rejects.toThrow(field);
        const batch = new SearchCollectionBuilder().addRequest(request).addRequest(query).build();
        await expect(searcher.batch(batch)).rejects.toThrow(field);
    }
    expect(send).not.toHaveBeenCalled();
});

test('keeps all DataValue factories on MessagePack and treats date-like strings as plain text', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(fixtures.response));
    const text = '2025-02-29T15:10:01,001';
    const data = {
        text: { ...DataValueFactory.string(text), extra: undefined },
        number: DataValueFactory.number(1.5),
        boolean: DataValueFactory.boolean(true),
        strings: DataValueFactory.stringCollection(['Blue']),
        numbers: DataValueFactory.doubleCollection([1.5]),
        booleans: DataValueFactory.booleanCollection([false]),
        prices: DataValueFactory.multiCurrency([{ amount: 10, currency: 'DKK' }]),
        name: DataValueFactory.multilingual([{ value: 'Blå', language: 'da' }]),
        names: DataValueFactory.multilingualCollection([{ values: ['Blå'], language: 'da' }]),
        nested: DataValueFactory.object({ text: DataValueFactory.string('nested') }),
        objects: DataValueFactory.objectCollection([{ text: DataValueFactory.string('items') }]),
    };
    const query = new ProductSearchBuilder({ ...settings, user: { ...settings.user, data } }).build();
    await new Searcher('dataset', 'key').searchProducts(query);
    const init = send.mock.calls[0][1]!;
    expect(init.headers).toMatchObject({ 'Content-Type': binary });
    expect(decode(search.contracts, search.operations.ProductSearchRequest[0], init.body as Uint8Array))
        .toMatchObject({ user: { data: {
            text: { value: text }, prices: { value: { values: [{ amount: 10 }] } },
            boolean: { value: true }, booleans: { value: { $values: [false] } },
        } } });
});

test('omits undefined extensions without forcing JSON', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(fixtures.response));
    const extended = { ...request, futureSetting: undefined };
    await new Searcher('dataset', 'key').searchProducts(extended);
    expect(Buffer.from(send.mock.calls[0][1]?.body as Uint8Array).toString('base64')).toBe(fixtures.search);
});

test.each(['TextEncoder', 'TextDecoder'] as const)('requires %s only for operations using it', async missing => {
    const send = jest.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(Response.json(fixtures.expected))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const original = Object.getOwnPropertyDescriptor(globalThis, missing)!;
    try {
        Reflect.deleteProperty(globalThis, missing);
        let sdk!: typeof import('../../src');
        jest.isolateModules(() => { sdk = require('../../src'); });
        const query = new sdk.ProductSearchBuilder(settings).build();
        await expect(new sdk.Searcher('dataset', 'key').searchProducts(query)).rejects.toThrow(missing);
        const result = await new sdk.Searcher('dataset', 'key', { serialization: 'json' }).searchProducts(query);
        expect(result).toStrictEqual(fixtures.expected);
        expect(send.mock.calls[0][1]?.headers).toMatchObject({ Accept: json, 'Content-Type': json });
        expect(send.mock.calls[0][1]?.body).toBe(JSON.stringify(query));

        const tracking = new sdk.Tracker('dataset', 'key').trackProductView({ productId: 'A', user: {} });
        if (missing === 'TextEncoder') {
            await expect(tracking).rejects.toThrow(missing);
            expect(send).toHaveBeenCalledTimes(1);
        } else {
            await tracking;
            expect(send.mock.calls[1][1]?.headers).toMatchObject({ 'Content-Type': binary });
        }
    } finally {
        Object.defineProperty(globalThis, missing, original);
    }
});

test('sends data object facets as MessagePack, including in batches', async () => {
    const send = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({}));
    const searcher = new Searcher('dataset', 'key');
    const content = new ContentSearchBuilder(settings).facets(f => f.addContentDataObjectFacet('key')).build();
    const category = new ProductCategorySearchBuilder(settings).facets(f => f.addProductCategoryDataObjectFacet('key')).build();
    const batch = new SearchCollectionBuilder().addRequest(request).addRequest(content).build();
    await searcher.searchContents(content);
    await searcher.searchProductCategories(category);
    await searcher.batch(batch);
    const supported = new ProductSearchBuilder(settings).facets(f => f.addProductDataObjectFacet('key', 'Product')).build();
    await searcher.searchProducts(supported);
    expect(send).toHaveBeenCalledTimes(4);
    for (const [, init] of send.mock.calls) expect(init?.headers).toMatchObject({ Accept: binary });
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
    expect(decode(contracts, '[]int64', encode(contracts, '[]int64', values))).toEqual(values);
    for (const size of [0, 31, 32, 255, 256, 65536]) {
        const value = 'a'.repeat(size);
        expect(decode(contracts, 'string', encode(contracts, 'string', value))).toBe(value);
    }
    const data = { ['__proto__']: 'safe', constructor: 'value' };
    expect(decode(contracts, '{}string', encode(contracts, '{}string', data))).toStrictEqual(data);
    expect(decode(contracts, language, new Uint8Array([0x92, 0xa2, 101, 110, 0x91, 0x80]))).toEqual({ value: 'en' });
    expect(() => decode(contracts, language, new Uint8Array([0x90, 0xc0]))).toThrow('trailing');
});

test('skips appended .NET dictionaries only when each entry occupies a single MessagePack value', () => {
    const language = Object.keys(modelNames).find(id => modelNames[id] === 'Language')!;
    const map = Buffer.from(fixtures.futureMap, 'base64');
    const data = Buffer.from(fixtures.futureData, 'base64');
    expect(decode(search.contracts, language, map)).toEqual({ value: 'en' });
    // DataValueFormatter writes the tag and payload without an enclosing array. A generic
    // reader sees a complete integer map followed by an unrelated string. Never guess.
    expect(() => decode(search.contracts, language, data)).toThrow('trailing');
    expect(decode({ extended: [['value', 'string'], ['data', '{}DataValue']] }, 'extended', data))
        .toEqual({ value: 'en', data: { key: { type: 'String', isCollection: false, value: 'value' } } });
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
