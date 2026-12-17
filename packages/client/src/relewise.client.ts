import { json, Serializer, unsupported } from './serialization';
import version from './version';
import { debugState, disableDebug, enableDebug, startDebug } from './debug';
import { isInvalidTokenResponse } from './oauthChallenge';
import { OAuthClientCredentials, OAuthTokenProvider } from './oauthTokenProvider';

export type SerializationFormat = 'json' | 'messagepack';

export interface MessagePackOptions {
    /** Extra fields are logged and omitted by default. Strict rejects the request. */
    unknownProperties?: 'warn' | 'strict' | 'ignore';
}

export interface RelewiseClientOptions {
    /** Overrides the shared serialization default for this client. */
    serialization?: SerializationFormat;
    /** Overrides shared MessagePack settings for this client. JSON ignores these options. */
    messagePack?: MessagePackOptions;
    serverUrl?: string;
    // Node's fetch types do not consistently expose the DOM RequestCache alias.
    cache?: 'default' | 'force-cache' | 'no-cache' | 'no-store' | 'only-if-cached' | 'reload';
}

export interface RelewiseOAuthClientOptions extends RelewiseClientOptions {
    serverUrl: string;
}

export type RelewiseCredentials = string | OAuthClientCredentials;

export interface RelewiseRequestOptions {
    /** Cancels the request when the provided abort signal is triggered. */
    abortSignal?: AbortSignal;
    /** Allows the request to outlive the page, such as when tracking events during page unload or navigation. */
    keepalive?: boolean;
}

export class ProblemDetailsError extends Error {
    private _details?: HttpProblemDetails | null;

    public get details(): HttpProblemDetails | undefined | null {
        return this._details;
    }

    constructor(message: string, details?: HttpProblemDetails | null) {
        super(message);
        this._details = details;
    }
}

export interface HttpProblemDetails {
    type: string;
    title: string;
    status: number;
    traceId: string;
    detail?: string;
    errors?: Record<string, string>;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const emptyUuid = '00000000-0000-0000-0000-000000000000';

function isValidOAuthServerUrl(serverUrl: string): boolean {
    if (serverUrl !== serverUrl.trim()) return false;

    try {
        const url = new URL(serverUrl);
        return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
    } catch {
        return false;
    }
}

function selectSerializer(operation: string, format: SerializationFormat | undefined, binary: Serializer) {
    // Legacy subclasses inherit the JSON serializer unless they supply binary contracts.
    if (format === 'messagepack' && binary === json) unsupported(operation);
    return format === 'json' ? json : binary;
}

// A static data property would be shadowed on assignment through Tracker, Searcher, etc.
let defaultSerialization: SerializationFormat | undefined;
let defaultMessagePackOptions: MessagePackOptions | undefined;

export abstract class RelewiseClient {
    /** Set RelewiseClient.defaultSerialization for subsequently constructed clients. Set to undefined to restore MessagePack. */
    public static get defaultSerialization(): SerializationFormat | undefined {
        return defaultSerialization;
    }

    public static set defaultSerialization(value: SerializationFormat | undefined) {
        defaultSerialization = value;
    }

    /** Shared defaults for subsequently constructed MessagePack clients. Reset with undefined. */
    public static get defaultMessagePackOptions(): MessagePackOptions | undefined {
        return defaultMessagePackOptions;
    }

    public static set defaultMessagePackOptions(value: MessagePackOptions | undefined) {
        defaultMessagePackOptions = value;
    }

    /** Log SDK payloads to the console. 'session' keeps debugging enabled across page reloads. */
    public static enableDebug(scope: 'memory' | 'session' = 'memory'): void {
        enableDebug(scope);
    }

    /** Stop logging and clear the session setting. */
    public static disableDebug(): void {
        disableDebug();
    }

    private readonly serialization?: SerializationFormat;
    private readonly unknownProperties: MessagePackOptions['unknownProperties'];
    protected readonly messagePackSerializer: Serializer = json;
    protected readonly datasetId: string;
    protected readonly apiKey: string;
    private readonly _serverUrl: string;
    private readonly _apiKeyHeader?: string;
    private readonly _oauthTokenProvider?: OAuthTokenProvider;
    private readonly cache: RequestCache;

    constructor(datasetId: string, apiKey: string, options?: RelewiseClientOptions);
    constructor(datasetId: string, credentials: OAuthClientCredentials, options: RelewiseOAuthClientOptions);
    constructor(datasetId: string, credentials: RelewiseCredentials, options?: RelewiseClientOptions) {
        if (!datasetId) throw new Error('Dataset id cannot be null or empty.');

        this.datasetId = datasetId;
        this.serialization = options?.serialization ?? defaultSerialization;
        this.unknownProperties = options?.messagePack?.unknownProperties || defaultMessagePackOptions?.unknownProperties;
        this.apiKey = typeof credentials === 'string' ? credentials : '';

        if (typeof credentials === 'string') {
            if (!credentials) throw new Error('API Key secret cannot be null or empty.');
            this._apiKeyHeader = `APIKey ${credentials}`;
        }
        else {
            if (credentials.type !== 'oauth') throw new Error('Unsupported authentication type.');
            if (!uuidPattern.test(datasetId) || datasetId.toLowerCase() === emptyUuid) throw new Error('Dataset id must be a valid non-empty UUID when using OAuth.');
            if (!options?.serverUrl || !isValidOAuthServerUrl(options.serverUrl)) throw new Error('Server URL must be a valid HTTPS URL without credentials, query, or fragment when using OAuth.');
            this._oauthTokenProvider = new OAuthTokenProvider(credentials.clientId, credentials.clientSecret);
        }

        this._serverUrl = options?.serverUrl || 'https://api.relewise.com';
        this.cache = options?.cache || 'no-cache';
    }

    public get serverUrl(): string {
        return this._serverUrl;
    }

    protected async request<TRequest, TResponse>(
        name: string,
        data: TRequest,
        options?: RelewiseRequestOptions,
    ): Promise<TResponse | undefined> {
        const serializer = selectSerializer(name, this.serialization, this.messagePackSerializer);
        const body = serializer.serialize(name, data, this.unknownProperties);
        const { contentType } = serializer;
        const debug = debugState.enabled && startDebug(name, data, body, contentType);

        const datasetUrl = this._serverUrl.replace(/\/?$/, '/') + this.datasetId;
        const requestUrl = datasetUrl + '/v1/' + name;
        const signal = options?.abortSignal;

        // A token refresh must resend the same bytes with the new authorization header.
        const send = (authorization: string) => globalThis.fetch(requestUrl, {
            method: 'POST',
            headers: {
                Authorization: authorization,
                'Content-Type': contentType,
                Accept: contentType,
                'X-Relewise-Version': version.tag,
            },
            body,
            signal,
            keepalive: options?.keepalive,
            cache: this.cache,
        });

        const oauth = this._oauthTokenProvider;
        let response: Response | undefined;
        try {
            if (oauth) {
                const tokenEndpoint = datasetUrl + '/oauth/token';
                let token = await oauth.getToken(tokenEndpoint, undefined, signal);
                response = await send(`Bearer ${token.accessToken}`);

                if (isInvalidTokenResponse(response)) {
                    token = await oauth.getToken(tokenEndpoint, token.accessToken, signal);
                    response = await send(`Bearer ${token.accessToken}`);
                }
            }
            else {
                response = await send(this._apiKeyHeader!);
            }
        } catch (err) {
            if (debug) debug(response?.status, 'Request failed', true);
            this.handleRequestError(err);
        }

        if (!response.ok) {
            // Even binary requests can receive JSON problem details or an empty error body.
            const problem: HttpProblemDetails | null = await response.json().catch(() => null);
            const details = problem?.detail ? `Details: ${problem.detail}\n` : '';
            const message = `Error when calling the Relewise API.\n\nTitle: ${response.statusText}\nStatus: ${response.status}\n`;
            const hint = 'Read more in the details property if there is error response or look in the network tab.';
            if (debug) debug(response.status, problem ?? 'HTTP error', true);
            throw new ProblemDetailsError(message + details + '\n' + hint, problem);
        }

        try {
            const result = await serializer.deserialize<TResponse>(name, response);
            if (debug) debug(response.status, result);
            return result;
        } catch (err) {
            if (debug) debug(response.status, 'Could not decode response', true);
            throw err;
        }
    }

    private handleRequestError(err: unknown): never {
        if (err instanceof ProblemDetailsError || err instanceof DOMException) throw err;

        let extraInfo: string;
        let possibleCause: string | null = null;

        if (err instanceof Error) {
            extraInfo = `\nOriginal error: ${err.name} - ${err.message}`;
            if ((err as any).code) {
                extraInfo += `\nCode: ${(err as any).code}`;
            }

            const message = err.message.toLowerCase();

            if (message.includes('failed to fetch')) {
                possibleCause = 'Network outage, incorrect server URL or CORS issue.';
            }
            else if (message.includes('401') || message.includes('unauthorized')) {
                possibleCause = 'Missing, expired or incorrect credentials.';
            }
            else if (message.includes('403') || message.includes('forbidden')) {
                possibleCause = 'No access to this dataset.';
            }
            else if (message.includes('404') || message.includes('not found')) {
                possibleCause = 'Incorrect dataset ID or endpoint.';
            }
        }
        else {
            extraInfo = `\nNon-Error thrown: ${JSON.stringify(err)}`;
        }

        const errorMessage =
            'Network error or preflight request failed.\n' +
            (possibleCause ? `Possible cause: ${possibleCause}\n` : '') +
            'Check your credentials, Dataset ID and server URL. Check the browser console for CORS issues.' +
            extraInfo;

        console.error(errorMessage);
        throw new Error(errorMessage);
    }
}
