import type { MessagePackOptions } from '../relewise.client';
import { Registry, unsupported } from './schema';
import { decode, encode } from './messagepack/codec';
import { Writer, RequestWriter } from './messagepack/writer';

export interface Serializer {
    readonly contentType: string;
    serialize(operation: string, data: unknown, mode?: MessagePackOptions['unknownProperties']): NonNullable<RequestInit['body']>;
    deserialize<T>(operation: string, response: Response): Promise<T | undefined>;
}

export const json: Serializer = {
    contentType: 'application/json',
    serialize: (_, data) => JSON.stringify(data),
    deserialize(_, response) {
        return response.json().catch(() => undefined);
    },
};

// A proxy may return a payload even for a successful void operation. Release the fetch
// connection without trying to decode the body or failing an already accepted write.
async function discardResponse(_: string, response: Response): Promise<undefined> {
    try {
        if (response.body?.cancel) {
            await response.body.cancel();
        }
        else if (response.body) {
            await response.arrayBuffer();
        }
    } catch {
        // The stream may have already closed.
    }
}

// Tracking only writes requests. Keep the binary reader out of tracking-only builds.
export function messagePackWriter({ contracts, operations }: Registry, WriterType = Writer): Serializer {
    return {
        contentType: 'application/x-msgpack',
        serialize(operation, data, mode = 'warn') {
            const contract = operations[operation];
            if (!Array.isArray(contract)) unsupported(operation);
            const [request, response] = contract;
            if (typeof TextEncoder !== 'function') unsupported('missing TextEncoder');
            if (response && typeof TextDecoder !== 'function') unsupported('missing TextDecoder');
            // Keep diagnostics scoped to a request. Repeated entries in a batch can share a field.
            let reported: Set<string> | undefined;
            return encode(contracts, request, data, new WriterType(field => {
                if (mode === 'ignore') return;
                if (mode !== 'warn') unsupported(field);
                reported ||= new Set();
                if (!reported.has(field)) {
                    reported.add(field);
                    try {
                        console.error('MessagePack omitted unknown property in ' + operation + ': ' + field);
                    } catch {
                        // A missing or throwing console must not turn a warning into a failed request.
                    }
                }
            }));
        },
        deserialize: discardResponse,
    };
}

export function messagePack(registry: Registry): Serializer {
    const serializer = messagePackWriter(registry, RequestWriter);
    serializer.deserialize = function <T>(operation: string, response: Response) {
        const type = registry.operations[operation][1];
        if (!type || response.status === 204) return discardResponse(operation, response);
        if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === json.contentType) {
            return json.deserialize<T>(operation, response);
        }
        return response.arrayBuffer().then(buffer =>
            buffer.byteLength ? decode<T>(registry.contracts, type, new Uint8Array(buffer)) : undefined);
    };
    return serializer;
}
