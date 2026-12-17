const storageKey = 'relewise.debug';
const stateKey = Symbol.for('relewise.debug');

type DebugState = { enabled: boolean };
type Browser = Window & {
    [stateKey]?: DebugState;
    Relewise?: { debug?: { enable: typeof enableDebug, disable: typeof disableDebug } };
};

// Bundled applications may not expose the SDK itself, or may load several copies.
function initialize(): DebugState {
    const state = { enabled: false };

    if (typeof window === 'undefined') {
        return state;
    }

    const browser = window as Browser;

    try {
        browser.Relewise ??= {};
        browser.Relewise.debug ??= { enable: enableDebug, disable: disableDebug };

        if (browser[stateKey]) {
            return browser[stateKey];
        }

        browser[stateKey] = state;
    } catch {
        // A host can reserve or freeze its globals. The static methods still work.
    }
    try {
        state.enabled = browser.sessionStorage.getItem(storageKey) === 'true';
    } catch {
        // Storage can be blocked even in a browser.
    }
    return state;
}

export const debugState = initialize();

function setDebug(enabled: boolean, session: boolean) {
    debugState.enabled = enabled;

    if (typeof window === 'undefined') {
        return;
    }

    try {
        if (session) window.sessionStorage.setItem(storageKey, 'true');
        else window.sessionStorage.removeItem(storageKey);
    } catch {
        // Keep the in-memory setting.
    }
}

export function enableDebug(scope: 'memory' | 'session' = 'memory') {
    setDebug(true, scope === 'session');
}

export function disableDebug() {
    setDebug(false, false);
}

function snapshot(value: unknown) {
    try {
        return structuredClone(value);
    } catch {
        return value;
    }
}

export function startDebug(name: string, data: unknown, body: BodyInit, contentType: string) {
    const start = Date.now();
    const request = snapshot(data);

    return (status: number | undefined, result: unknown, failed = false) => {
        if (!debugState.enabled) return;
        try {
            const size = typeof body === 'string' && typeof TextEncoder === 'function' ? new TextEncoder().encode(body).length
                : body instanceof Uint8Array ? body.byteLength : undefined;
            const format = contentType === 'application/x-msgpack' ? 'MessagePack' : 'JSON';
            console.groupCollapsed(`Relewise | ${name} | ${status ?? 'Failed'} | ${Date.now() - start} ms`);
            try {
                console.log('Request', request);
                if (failed || result !== undefined) console.log(failed ? 'Error' : 'Response', snapshot(result));
                console.log('Serialization', format);
                if (size !== undefined) console.log('Request size', size, 'B');
            } finally {
                console.groupEnd();
            }
        } catch {
            // A missing or overridden console must never affect requests.
        }
    };
}
