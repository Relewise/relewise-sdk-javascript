import type { Channel } from '../../models/data-contracts';
import { Contracts, Field, unsupported } from '../schema';
import { Reader } from './reader';
import { assembly, discriminatorPrefix, Writer } from './writer';

// DataValueFormatter writes the tag and payload consecutively. Declaration order is the wire
// tag, checked against every generated .NET enum value in messagepackContracts.unit.test.ts.
const dataTypes: Record<string, string> = {
    String: 'string', Double: 'double', Boolean: 'bool', Multilingual: 'Multilingual',
    Money: 'Money', MultiCurrency: 'MultiCurrency', StringList: '[]string',
    DoubleList: '[]double', BooleanList: '[]bool', MultilingualCollection: 'MultilingualCollection',
    Object: 'DataObject', ObjectList: '[]DataObject',
};

const dataNames = Object.keys(dataTypes);

export function encode(contracts: Contracts, type: string, value: unknown, writer = new Writer()) {
    write(contracts, writer, type, value, 0);
    return writer.finish();
}

const fieldNames = new WeakMap<Field[], Set<string>>();

function decimal(value: number) {
    // .NET decimal has a 96-bit coefficient. Reject overflow and coercion (e.g. [12] to "12").
    if (!Number.isFinite(value) || Math.abs(value) >= 2 ** 96) unsupported('decimal');
    return String(value);
}

// Apply the same policy to extra properties on fixed-layout custom formatters.
function checkFields(writer: Writer, value: Record<string, unknown>, type: string, names: string[]) {
    if (typeof value !== 'object' || !value || Array.isArray(value)) unsupported(type);
    for (const key of Object.keys(value)) {
        if (key !== '$type' && !names.includes(key) && value[key] !== undefined) {
            writer.unknownProperty(type + '.' + key);
        }
    }
}

// Newtonsoft populates the existing channel recursively, ignoring nulls at every level.
// Copy the overlapping nodes so a shared User keeps its original attribution.
function mergeChannel(current: Channel | null | undefined, incoming: Channel, depth: number): Channel {
    if (!current) return incoming;
    if (depth > 100) unsupported('nesting depth');
    return {
        ...current, ...incoming,
        name: incoming.name ?? current.name,
        subChannel: incoming.subChannel == null ? current.subChannel
            : mergeChannel(current.subChannel, incoming.subChannel, depth + 1),
    };
}

function write(contracts: Contracts, writer: Writer, type: string, value: any, depth: number): void {
    if (depth > 100) unsupported('nesting depth');
    if (value == null) return writer.byte(0xc0);
    switch (type) {
    case 'string': return writer.string(value);
    case 'guid': return writer.guid(value);
    case 'bool':
        if (typeof value !== 'boolean') unsupported(type);
        return writer.byte(value ? 0xc3 : 0xc2);
    case 'byte': return writer.integer(value, 0, 255);
    case 'uint16': return writer.integer(value, 0, 65535);
    case 'int32': return writer.integer(value, -2147483648, 2147483647);
    case 'int64': return writer.integer(value);
    case 'double':
    case 'float':
        if (!Number.isFinite(value) || (type === 'float' && !Number.isFinite(Math.fround(value)))) unsupported(type);
        return writer.float(value, type === 'float');
    case 'decimal': return writer.string(decimal(value));
    case 'date': return writer.date(value);
    case 'Money':
        checkFields(writer, value, type, ['amount', 'currency']);
        checkFields(writer, value.currency, 'Currency', ['value']);
        writer.array(2);
        writer.string(decimal(value.amount));
        return writer.string(value.currency.value);
    case 'DataValue': {
        checkFields(writer, value, type, ['type', 'value', 'isCollection']);
        const tag = dataNames.indexOf(value.type);
        if (tag < 0) unsupported('DataValue.type');
        const payload = dataTypes[value.type];
        let data = value.value;
        // DataValueFormatter reads these two scalars directly and cannot read nil.
        if (data == null && (payload === 'bool' || payload === 'double')) unsupported(value.type + '.value');
        if (payload.startsWith('[]') && data != null && !Array.isArray(data)) {
            checkFields(writer, data, value.type, ['$values']);
            data = data.$values;
            if (!Array.isArray(data)) unsupported(value.type + '.value');
        }
        writer.integer(tag);
        return write(contracts, writer, payload, data, depth + 1);
    }
    }
    if (type.startsWith('[]')) {
        if (!Array.isArray(value)) unsupported(type);
        const itemType = type.slice(2);
        writer.array(value.length);
        for (const item of value) {
            if (item == null && (itemType === 'bool' || itemType === 'double')) unsupported(itemType);
            write(contracts, writer, itemType, item, depth + 1);
        }
        return;
    }
    if (type.startsWith('{}')) {
        if (typeof value !== 'object' || Array.isArray(value)) unsupported(type);
        const itemType = type.slice(2);
        const keys = Object.keys(value).filter(key => value[key] !== undefined);
        writer.map(keys.length);
        for (const key of keys) {
            writer.string(key);
            write(contracts, writer, itemType, value[key], depth + 1);
        }
        return;
    }

    const contract = contracts[type];
    if (!contract) unsupported(type);
    if (Array.isArray(contract)) {
        if (typeof value !== 'object' || Array.isArray(value)) unsupported(type);
        let names = fieldNames.get(contract);
        if (!names) {
            names = new Set(['$type']);
            for (const field of contract) {
                if (!field) continue;
                names.add(field[0]);
                if (field[3]) names.add(field[3]);
            }
            fieldNames.set(contract, names);
        }
        const keys = Object.keys(value);
        for (const key of keys) {
            if (!names.has(key) && value[key] !== undefined) writer.unknownProperty(key);
        }
        // The binary order is always User, Channel, SubChannel. With legacy JSON setters a
        // preceding channel can be absent on User, or gain its subChannel only on first access.
        // Neither can be represented faithfully by writing a separate copy to User.
        if (type === 'Order' && value.channel) {
            const index = keys.indexOf('channel');
            const earlierSub = value.subChannel != null && keys.indexOf('subChannel') < index;
            if (value.user && !value.user.channel && (index < keys.indexOf('user') || (earlierSub && !value.channel.subChannel))) {
                unsupported('Order.channel');
            }
            if (earlierSub && value.channel.subChannel) value = { ...value, subChannel: undefined };
        }
        writer.array(contract.length);
        for (const field of contract) {
            if (!field) {
                writer.byte(0xc0);
                continue;
            }
            const alias = field[3];
            let item = value[field[0]];
            if (alias === 'trackingNumber' && item == null) item = value.trackingNumber;
            // Newtonsoft ignores nulls and the old Channel setter only sees an already populated User.
            if (alias === 'channel' && item && value.channel != null && keys.indexOf('user') < keys.indexOf('channel')) {
                item = { ...item, channel: mergeChannel(item.channel, value.channel, depth + 2) };
            }
            write(contracts, writer, field[1], item ?? field[2], depth + 1);
        }
    } else if ('union' in contract) {
        write(contracts, writer, writer.union(contract, value.$type), value, depth + 1);
    } else {
        const tag = typeof value === 'string' ? contract.values[value] : value;
        if (typeof tag !== 'number') unsupported('enum ' + value);
        writer.integer(tag);
    }
}

export function decode<T>(contracts: Contracts, type: string, bytes: Uint8Array): T {
    const reader = new Reader(bytes);
    const result = read(contracts, reader, type, 0);
    reader.finish();
    return result as T;
}

// Match the shortest decimal that .NET writes for a Single. At most nine significant
// digits are needed to round-trip through float32, with halfway ties going to even.
function jsonFloat(value: number) {
    if (!Number.isFinite(value) || value === 0) return value;
    const magnitude = Math.abs(value);
    let exponent = Math.floor(Math.log10(magnitude));
    for (let digits = 1; digits <= 9; digits++, exponent--) {
        const scaled = exponent < 0 ? magnitude * 10 ** -exponent : magnitude / 10 ** exponent;
        const nearest = scaled % 1 === 0.5 ? Math.round(scaled / 2) * 2 : Math.round(scaled);
        const candidate = Number(nearest + 'e' + exponent);
        if (Math.fround(candidate) === magnitude) return value < 0 ? -candidate : candidate;
        // Powers of two have a wider rounding interval on the upper side.
        if (nearest < scaled && Number.isInteger(Math.log2(magnitude))) {
            const upper = Number((nearest + 1) + 'e' + exponent);
            if (Math.fround(upper) === magnitude) return value < 0 ? -upper : upper;
        }
    }
    return value;
}

function read(contracts: Contracts, reader: Reader, type: string, depth: number): unknown {
    if (depth > 100) throw new Error('MessagePack nesting limit exceeded.');
    if (reader.nil()) return null;
    switch (type) {
    case 'string':
    case 'guid': return reader.string();
    case 'bool': return reader.bool();
    case 'byte':
    case 'uint16':
    case 'int32':
    case 'int64':
    case 'double': return reader.number();
    case 'float': return jsonFloat(reader.number());
    case 'decimal': return Number(reader.string());
    case 'date': return reader.date();
    case 'Money':
        if (reader.array() !== 2) throw new Error('Invalid Money.');
        return { amount: Number(reader.string()), currency: { value: reader.string() } };
    case 'DataValue': return readDataValue(contracts, reader, depth);
    }
    if (type.startsWith('[]')) {
        const count = reader.array();
        const items: unknown[] = [];
        const itemType = type.slice(2);
        for (let i = 0; i < count; i++) items.push(read(contracts, reader, itemType, depth + 1));
        return items;
    }
    if (type.startsWith('{}')) {
        const count = reader.map();
        const itemType = type.slice(2);
        const result: Record<string, unknown> = {};
        for (let i = 0; i < count; i++) {
            const key = reader.string();
            const value = read(contracts, reader, itemType, depth + 1);
            // Preserve a literal __proto__ key without invoking the inherited setter.
            if (key === '__proto__') Object.defineProperty(result, key, { value, enumerable: true, writable: true, configurable: true });
            else result[key] = value;
        }
        return result;
    }
    if (type.startsWith('pair:')) {
        if (reader.array() !== 2) throw new Error('Invalid key/value pair.');
        return { key: reader.string(), value: read(contracts, reader, type.slice(5), depth + 1) };
    }

    const contract = contracts[type];
    if (Array.isArray(contract)) {
        const count = reader.array();
        const result: Record<string, unknown> = {};
        for (let i = 0; i < count; i++) {
            if (reader.nil()) continue;
            const field = contract[i];
            if (!field) {
                reader.skip();
                continue;
            }
            const value = read(contracts, reader, field[1], depth + 1);
            if (field[0]) result[field[0]] = value;
        }
        return result;
    }
    if ('union' in contract) {
        if (reader.array() !== 2) throw new Error('Invalid ' + type + ' union.');
        const subtype = contract.union[reader.number()];
        if (!subtype) throw new Error('Unknown ' + type + ' union tag.');
        return { $type: discriminatorPrefix + subtype[1] + assembly, ...read(contracts, reader, subtype[0], depth + 1) as object };
    }
    const tag = reader.number();
    return Object.keys(contract.values).find(name => contract.values[name] === tag) ?? tag;
}

function readDataValue(contracts: Contracts, reader: Reader, depth: number) {
    const tag = reader.number();
    const type = dataNames[tag];
    if (!type) throw new Error('Unsupported DataValue tag ' + tag);
    const payload = dataTypes[type];
    const list = payload.startsWith('[]');
    const isCollection = list || type === 'MultilingualCollection';
    let value = read(contracts, reader, payload, depth + 1);
    if (value == null) return { type, isCollection };
    // Match Newtonsoft TypeNameHandling.Auto for the object-typed Value property.
    if (list) {
        const item = type === 'ObjectList' ? 'Relewise.Client.DataTypes.DataObject' + assembly
            : 'System.' + type.slice(0, -4) + ', System.Private.CoreLib';
        const $type = 'System.Collections.Generic.List`1[[' + item + ']], System.Private.CoreLib';
        value = { $type, $values: value };
    } else if (typeof value === 'object') {
        value = { $type: 'Relewise.Client.DataTypes.' + payload + assembly, ...value };
    }
    return { type, isCollection, value };
}
