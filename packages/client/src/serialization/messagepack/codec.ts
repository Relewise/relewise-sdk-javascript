import { contracts } from '../generated/contracts';
import type { EnumContract, Field, UnionContract } from '../schema';
import { Reader } from './reader';
import { Writer } from './writer';

// DataValueFormatter writes the tag and the payload consecutively, without an array header.
const dataTypes: Record<string, string> = {
    String: 'string', Double: 'double', Boolean: 'bool', Multilingual: 'Multilingual',
    Money: 'Money', MultiCurrency: 'MultiCurrency', StringList: '[]string',
    DoubleList: '[]double', BooleanList: '[]bool', MultilingualCollection: 'MultilingualCollection',
    Object: 'DataObject', ObjectList: '[]DataObject',
};
const dataTags = (contracts.DataValueDataValueTypes as EnumContract).values;
const assembly = ', Relewise.Client';

export class UnsupportedContract extends Error {}

export function encode(type: string, value: unknown) {
    const writer = new Writer();
    write(writer, type, value, 0);
    return writer.finish();
}

const unionTags = new WeakMap<UnionContract, Map<string, number>>();
const fieldNames = new WeakMap<Field[], Set<string>>();

function write(writer: Writer, type: string, value: any, depth: number): void {
    if (depth > 100) throw new Error('MessagePack nesting limit exceeded.');
    if (value == null) return writer.byte(0xc0);
    switch (type) {
        case 'string':
        case 'guid': return writer.string(value);
        case 'bool': return writer.byte(value ? 0xc3 : 0xc2);
        case 'int': return writer.integer(value);
        case 'double':
        case 'float': return writer.float(value, type === 'float');
        case 'decimal': return writer.string(String(value));
        case 'date': return writer.date(value);
        case 'Money':
            writer.array(2);
            writer.string(String(value.amount));
            return writer.string(value.currency.value);
        case 'DataValue': {
            const tag = dataTags[value.type];
            if (typeof tag !== 'number' || !dataTypes[value.type]) throw new UnsupportedContract('Unknown DataValue.');
            writer.integer(tag);
            return write(writer, dataTypes[value.type], value.value?.$values ?? value.value, depth + 1);
        }
    }
    if (type.startsWith('[]')) {
        const itemType = type.slice(2);
        writer.array(value.length);
        for (const item of value) write(writer, itemType, item, depth + 1);
        return;
    }
    if (type.startsWith('{}')) {
        const itemType = type.slice(2);
        const keys = Object.keys(value).filter(key => value[key] !== undefined);
        writer.map(keys.length);
        for (const key of keys) {
            writer.string(key);
            write(writer, itemType, value[key], depth + 1);
        }
        return;
    }

    const contract = contracts[type];
    if (!contract) throw new UnsupportedContract(type);
    if (Array.isArray(contract)) {
        // Preserve fields introduced by newer clients or deprecated JSON-only aliases.
        let names = fieldNames.get(contract);
        if (!names) {
            names = new Set(['$type', ...contract.map(field => field[1])]);
            fieldNames.set(contract, names);
        }
        for (const key of Object.keys(value)) {
            if (value[key] != null && !names.has(key)) throw new UnsupportedContract(type + '.' + key);
        }
        writer.array(contract.length ? contract[contract.length - 1][0] + 1 : 0);
        let slot = 0;
        for (const [index, name, fieldType, defaultValue] of contract) {
            while (slot < index) {
                writer.byte(0xc0);
                slot++;
            }
            write(writer, fieldType, value[name] ?? defaultValue, depth + 1);
            slot++;
        }
    } else if ('union' in contract) {
        let tags = unionTags.get(contract);
        if (!tags) {
            tags = new Map(Object.entries(contract.union).map(([key, [, name]]) => [name + assembly, Number(key)]));
            unionTags.set(contract, tags);
        }
        const tag = tags.get(value.$type);
        if (tag === undefined) throw new UnsupportedContract(type);
        writer.array(2);
        writer.integer(tag);
        write(writer, contract.union[tag][0], value, depth + 1);
    } else {
        const tag = typeof value === 'number' ? value : contract.values[value];
        if (typeof tag !== 'number') throw new UnsupportedContract(type);
        writer.integer(tag);
    }
}

export function decode<T>(type: string, bytes: Uint8Array): T {
    const reader = new Reader(bytes);
    const result = read(reader, type, 0);
    reader.finish();
    return result as T;
}

function read(reader: Reader, type: string, depth: number): unknown {
    if (depth > 100) throw new Error('MessagePack nesting limit exceeded.');
    if (reader.nil()) return null;
    switch (type) {
        case 'string':
        case 'guid': return reader.string();
        case 'bool': return reader.bool();
        case 'int':
        case 'double':
        case 'float': return reader.number();
        case 'decimal': return Number(reader.string());
        case 'date': return reader.date();
        case 'Money':
            if (reader.array() !== 2) throw new Error('Invalid Money.');
            return { amount: Number(reader.string()), currency: { value: reader.string() } };
        case 'DataValue': return readDataValue(reader, depth);
    }
    if (type.startsWith('[]')) {
        const count = reader.array();
        const items: unknown[] = [];
        const itemType = type.slice(2);
        for (let i = 0; i < count; i++) items.push(read(reader, itemType, depth + 1));
        return items;
    }
    if (type.startsWith('{}')) {
        const count = reader.map();
        const itemType = type.slice(2);
        const entries: [string, unknown][] = [];
        for (let i = 0; i < count; i++) entries.push([reader.string(), read(reader, itemType, depth + 1)]);
        return Object.fromEntries(entries);
    }
    if (type.startsWith('pair:')) {
        if (reader.array() !== 2) throw new Error('Invalid key/value pair.');
        return { key: reader.string(), value: read(reader, type.slice(5), depth + 1) };
    }

    const contract = contracts[type];
    if (Array.isArray(contract)) {
        const count = reader.array();
        const result: Record<string, unknown> = {};
        let field = 0;
        for (let i = 0; i < count; i++) {
            if (contract[field]?.[0] !== i) {
                reader.skip();
                continue;
            }
            const [, name, fieldType] = contract[field++];
            const value = read(reader, fieldType, depth + 1);
            if (name && value != null) result[name] = value;
        }
        return result;
    }
    if ('union' in contract) {
        if (reader.array() !== 2) throw new Error('Invalid ' + type + ' union.');
        const subtype = contract.union[reader.number()];
        if (!subtype) throw new Error('Unknown ' + type + ' union tag.');
        return { $type: subtype[1] + assembly, ...read(reader, subtype[0], depth + 1) as object };
    }
    const tag = reader.number();
    return Object.keys(contract.values).find(name => contract.values[name] === tag) ?? tag;
}

function readDataValue(reader: Reader, depth: number) {
    const tag = reader.number();
    const type = Object.keys(dataTags).find(name => dataTags[name] === tag);
    if (!type || !dataTypes[type]) throw new Error('Unsupported DataValue tag ' + tag);
    const payload = dataTypes[type];
    const list = payload.startsWith('[]');
    const result = { type, isCollection: list || type === 'MultilingualCollection' };
    const value = read(reader, payload, depth + 1);
    if (value == null) return result;
    // Match Newtonsoft TypeNameHandling.Auto for the object-typed Value property.
    if (list) {
        const item = type === 'ObjectList' ? 'Relewise.Client.DataTypes.DataObject' + assembly
            : 'System.' + type.slice(0, -4) + ', System.Private.CoreLib';
        const $type = 'System.Collections.Generic.List`1[[' + item + ']], System.Private.CoreLib';
        return { ...result, value: { $type, $values: value } };
    }
    if (typeof value === 'object') {
        return { ...result, value: { $type: 'Relewise.Client.DataTypes.' + payload + assembly, ...value } };
    }
    return { ...result, value };
}
