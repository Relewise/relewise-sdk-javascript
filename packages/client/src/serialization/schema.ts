export function unsupported(detail: string): never {
    throw new TypeError('Unsupported MessagePack input: ' + detail);
}

// Indexed objects retain gaps in the .NET contract. Null slots include reserved binary-only fields.
export type Field = [name: string, type: string, defaultValue?: unknown, alias?: 'channel' | 'trackingNumber'] | null;

export type EnumContract = { values: Record<string, number> };

export type UnionContract = { union: ([type: string, discriminator: string] | null)[] };

export type Contracts = Record<string, Field[] | EnumContract | UnionContract>;

export interface Registry {
    contracts: Contracts;
    operations: Record<string, [request: string, response?: string]>;
}
