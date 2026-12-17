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

function unknownPropertyHandler(operation: string, mode: MessagePackOptions['unknownProperties']) {
    // A batch can repeat the same field. Report it once per request.
    let reported: Set<string> | undefined;
    return (field: string) => {
        if (mode === 'ignore') return;
        if (mode !== 'warn') unsupported(field);

        reported ||= new Set();
        if (reported.has(field)) return;
        reported.add(field);

        try {
            console.error('MessagePack omitted unknown property in ' + operation + ': ' + field);
        } catch {
            // A missing or throwing console must not turn a warning into a failed request.
        }
    };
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

            const writer = new WriterType(unknownPropertyHandler(operation, mode));
            return encode(contracts, request, data, writer);
        },
        deserialize: discardResponse,
    };
}

export function messagePack(registry: Registry): Serializer {
    const serializer = messagePackWriter(registry, RequestWriter);
    serializer.deserialize = function <T>(operation: string, response: Response) {
        const type = registry.operations[operation][1];
        if (!type || response.status === 204) {
            return discardResponse(operation, response);
        }

        const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        if (contentType === json.contentType) {
            return json.deserialize<T>(operation, response);
        }

        return response.arrayBuffer().then(buffer => {
            if (!buffer.byteLength) return undefined;
            return decode<T>(registry.contracts, type, new Uint8Array(buffer));
        });
    };
    return serializer;
}
