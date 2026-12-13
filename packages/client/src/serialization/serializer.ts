import { Registry, UnsupportedContract } from './schema';
import { decode, encode } from './messagepack/codec';
import { Writer, WriterWithDates } from './messagepack/writer';

export type SerializationFormat = 'json' | 'messagepack';

export interface Serializer {
    readonly contentType: string;
    serialize(operation: string, data: unknown): BodyInit;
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
export function messagePackWriter({ contracts, operations }: Registry, RequestWriter = Writer): Serializer {
    return {
        contentType: 'application/x-msgpack',
        serialize(operation, data) {
            if (!Object.prototype.hasOwnProperty.call(operations, operation)) throw new UnsupportedContract(operation);
            const [request, response] = operations[operation];
            if (typeof TextEncoder !== 'function' || (response && typeof TextDecoder !== 'function')) {
                throw new UnsupportedContract(operation);
            }
            return encode(contracts, request, data, new RequestWriter());
        },
        async deserialize() { return undefined; },
    };
}

export function messagePack(registry: Registry): Serializer {
    const serializer = messagePackWriter(registry, WriterWithDates);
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
