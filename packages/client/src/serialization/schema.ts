// Indexed objects retain gaps in the .NET contract. Empty names are binary-only fields.
export type Field = [index: number, name: string, type: string, defaultValue?: unknown];
export type EnumContract = { values: Record<string, number> };
export type UnionContract = { union: Record<number, [type: string, discriminator: string]> };
export type Contracts = Record<string, Field[] | EnumContract | UnionContract>;
export type Operations = Record<string, string | null>; // null denotes a void response
