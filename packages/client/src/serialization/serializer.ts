import { Registry, unsupported } from './schema';
import { decode, encode } from './messagepack/codec';
import { Writer, RequestWriter } from './messagepack/writer';

export type SerializationFormat = 'json' | 'messagepack';

export interface Serializer {
    readonly contentType: string;
    serialize(operation: string, data: unknown): NonNullable<RequestInit['body']>;
    deserialize<T>(operation: string, response: Response): Promise<T | undefined>;
}

export const json: Serializer = {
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

// Tracking only writes requests. Keep the binary reader out of tracking-only builds.
export function messagePackWriter({ contracts, operations }: Registry, WriterType = Writer): Serializer {
    return {
        contentType: 'application/x-msgpack',
        serialize(operation, data) {
            if (!Array.isArray(operations[operation])) unsupported(operation);
            const [request, response] = operations[operation];
            if (typeof TextEncoder !== 'function') unsupported('missing TextEncoder');
            if (response && typeof TextDecoder !== 'function') unsupported('missing TextDecoder');
            return encode(contracts, request, data, new WriterType());
        },
        deserialize() { return Promise.resolve(undefined); },
    };
}

export function messagePack(registry: Registry): Serializer {
    const serializer = messagePackWriter(registry, RequestWriter);
    serializer.deserialize = async function <T>(operation: string, response: Response) {
        const type = registry.operations[operation][1];
        if (!type || response.status === 204) return undefined;
        if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === json.contentType) {
            return json.deserialize<T>(operation, response);
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        return bytes.length ? decode<T>(registry.contracts, type, bytes) : undefined;
    };
    return serializer;
}
