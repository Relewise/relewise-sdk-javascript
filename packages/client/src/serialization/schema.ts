// Signals that the original request must be sent as JSON before any network call.
export class UnsupportedContract extends Error {}

// Indexed objects retain gaps in the .NET contract. Empty names are binary-only fields.
export type Field = [name: string, type: string, defaultValue?: unknown] | null;
export type EnumContract = { values: Record<string, number> };
export type UnionContract = { union: Record<number, [type: string, discriminator: string]> };
export type Contracts = Record<string, Field[] | EnumContract | UnionContract>;
export interface Registry {
    contracts: Contracts;
    operations: Record<string, [request: string, response?: string]>;
}
