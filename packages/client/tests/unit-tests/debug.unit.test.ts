import { ProblemDetailsError, ProductSearchBuilder, RelewiseClient, Searcher, Tracker, UserFactory } from '../../src';

const fixtures = require('./messagepack.fixtures.json');
const request = new ProductSearchBuilder({
    language: 'en', currency: 'DKK', displayedAtLocation: 'test', user: UserFactory.anonymous(),
}).build();

function capture() {
    const group = jest.spyOn(console, 'groupCollapsed').mockImplementation(() => {});
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const end = jest.spyOn(console, 'groupEnd').mockImplementation(() => {});
    return { group, log, end };
}

afterEach(() => {
    RelewiseClient.disableDebug();
    jest.restoreAllMocks();
});

test('logs decoded objects and actual MessagePack size for existing clients only while enabled', async () => {
    const { group, log, end } = capture();
    const send = jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        new Response(Buffer.from(fixtures.response, 'base64'), { headers: { 'Content-Type': 'application/x-msgpack' } }));
    const searcher = new Searcher('dataset', 'private-key');
    await searcher.searchProducts(request);
    expect(group).not.toHaveBeenCalled();
    RelewiseClient.enableDebug();
    const result = await searcher.searchProducts(request);
    RelewiseClient.disableDebug();
    await searcher.searchProducts(request);

    expect(result).toStrictEqual(fixtures.expected);
    expect(group).toHaveBeenCalledTimes(1);
    expect(group).toHaveBeenCalledWith(expect.stringMatching(/^Relewise \| ProductSearchRequest \| 200 \| \d+ ms$/));
    expect(log).toHaveBeenCalledWith('Request', request);
    expect(log).toHaveBeenCalledWith('Response', fixtures.expected);
    expect(log).toHaveBeenCalledWith('Serialization', 'MessagePack');
    expect(log).toHaveBeenCalledWith('Request size', (send.mock.calls[1][1]!.body as Uint8Array).byteLength, 'B');
    expect(end).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain('private-key');
});

test('reports explicit JSON and UTF-8 bytes for an empty tracking response', async () => {
    const { log } = capture();
    const send = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    RelewiseClient.enableDebug('session');
    const tracker = new Tracker('dataset', 'key', { serialization: 'json' });
    await tracker.trackFeedItemPreview({ user: { temporaryId: 'Blå 🌍' }, feedId: '{01234567-89ab-cdef-0123-456789abcdef}' });
    const body = send.mock.calls[0][1]!.body as string;
    expect(log).toHaveBeenCalledWith('Serialization', 'JSON');
    expect(log).toHaveBeenCalledWith('Request size', Buffer.byteLength(body), 'B');
    expect(log.mock.calls.some(([label]) => label === 'Response')).toBe(false);
});

test('does not log OAuth credentials or token exchanges, and preserves API errors', async () => {
    const { group, log } = capture();
    const id = '01234567-89ab-cdef-0123-456789abcdef';
    const send = jest.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(Response.json({ access_token: 'secret-token', token_type: 'Bearer', expires_in: 3600 }))
        .mockResolvedValueOnce(Response.json({ detail: 'Invalid input' }, { status: 400 }));
    const searcher = new Searcher(id, { type: 'oauth', clientId: id, clientSecret: 'secret-key' },
        { serverUrl: 'https://example.com', serialization: 'json' });
    RelewiseClient.enableDebug();
    await expect(searcher.searchProducts(request)).rejects.toBeInstanceOf(ProblemDetailsError);
    expect(send).toHaveBeenCalledTimes(2);
    expect(group).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('Error', { detail: 'Invalid input' });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret-token|secret-key|Basic |Bearer /);
});

test('disabling debug suppresses pending requests and a broken console cannot break a request', async () => {
    const { group, log, end } = capture();
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(fixtures.expected));
    const searcher = new Searcher('dataset', 'key', { serialization: 'json' });
    RelewiseClient.enableDebug();
    const pending = searcher.searchProducts(request);
    RelewiseClient.disableDebug();
    await pending;
    expect(group).not.toHaveBeenCalled();
    RelewiseClient.enableDebug('memory');
    log.mockImplementation(() => { throw new Error('Console unavailable'); });
    await expect(searcher.searchProducts(request)).resolves.toStrictEqual(fixtures.expected);
    expect(end).toHaveBeenCalledTimes(1);
});

describe('browser debug shortcut', () => {
    const storage = new Map<string, string>();
    type Browser = {
        Relewise?: { debug: { enable: typeof RelewiseClient.enableDebug, disable: typeof RelewiseClient.disableDebug } };
        sessionStorage: Partial<Storage>;
    };

    function loadPage(blocked = false) {
        const browser: Browser = {
            get sessionStorage() {
                if (blocked) throw new Error('Storage unavailable');
                return {
                    getItem: (key: string) => storage.get(key) ?? null,
                    setItem: (key: string, value: string) => storage.set(key, value),
                    removeItem: (key: string) => storage.delete(key),
                };
            },
        };
        Object.defineProperty(globalThis, 'window', { value: browser, configurable: true });
        return browser;
    }

    function loadSDK() {
        let sdk!: typeof import('../../src/debug');
        jest.isolateModules(() => { sdk = require('../../src/debug'); });
        return sdk;
    }

    afterEach(() => {
        Reflect.deleteProperty(globalThis, 'window');
        storage.clear();
    });

    test('shares one flag between bundles and persists only session mode across reloads', () => {
        const page = loadPage();
        const first = loadSDK();
        expect(first.debugState.enabled).toBe(false);
        page.Relewise!.debug.enable('session');
        expect(first.debugState.enabled).toBe(true);
        expect(loadSDK().debugState).toBe(first.debugState);
        expect([...storage]).toEqual([['relewise.debug', 'true']]);

        const reloaded = loadPage();
        const second = loadSDK();
        expect(second.debugState.enabled).toBe(true);
        second.enableDebug();
        expect(storage.size).toBe(0);
        expect(second.debugState.enabled).toBe(true);
        reloaded.Relewise!.debug.enable('session');
        reloaded.Relewise!.debug.disable();
        expect(second.debugState.enabled).toBe(false);
        expect(storage.size).toBe(0);
    });

    test('falls back to memory when access to sessionStorage throws', () => {
        const page = loadPage(true);
        const sdk = loadSDK();
        page.Relewise!.debug.enable('session');
        expect(sdk.debugState.enabled).toBe(true);
        sdk.disableDebug();
        expect(sdk.debugState.enabled).toBe(false);
    });
});
