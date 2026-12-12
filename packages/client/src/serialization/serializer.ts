import { hasResponses, operations } from './generated/contracts';
import { decode, encode, UnsupportedContract } from './messagepack/codec';

export type SerializationFormat = 'json' | 'messagepack';

export interface Serializer {
    readonly contentType: string;
    serialize(operation: string, data: unknown): BodyInit;
    deserialize<T>(operation: string, response: Response): Promise<T | undefined>;
}

const json: Serializer = {
    contentType: 'application/json',
    serialize: (_, data) => JSON.stringify(data),
    async deserialize(_, response) {
        try {
            return await response.json();
        } catch {
            return undefined;
        }
    },
};

const messagePack: Serializer = {
    contentType: 'application/x-msgpack',
    serialize(operation, data) {
        if (!Object.prototype.hasOwnProperty.call(operations, operation)) throw new UnsupportedContract(operation);
        return encode(operation, data);
    },
    async deserialize<T>(operation: string, response: Response) {
        if (!hasResponses) return undefined;
        const type = operations[operation];
        if (!type || response.status === 204) return undefined;
        if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === json.contentType) {
            return json.deserialize<T>(operation, response);
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        return bytes.length ? decode<T>(type, bytes) : undefined;
    },
};

export function getSerializer(format: SerializationFormat) {
    return format === 'json' ? json : messagePack;
}

export function prepareRequest(serializer: Serializer, operation: string, data: unknown) {
    try {
        return { serializer, body: serializer.serialize(operation, data) };
    } catch (error) {
        // An extended client may use operations or fields outside the pinned binary contract.
        // Choose JSON before dispatch. Never replay a request after sending it.
        if (!(error instanceof UnsupportedContract)) throw error;
        return { serializer: json, body: json.serialize(operation, data) };
    }
}
