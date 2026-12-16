import { UnionContract, unsupported } from '../schema';

export const assembly = ', Relewise.Client';
export const discriminatorPrefix = 'Relewise.Client.';

let utf8: TextEncoder | undefined;
const scratch = new Uint8Array(768);

// Relewise formatters can write multiple tokens per field, so the codec drives the cursor directly.
export class Writer {
    constructor(readonly unknownProperty: (field: string) => void = unsupported) {}

    private bytes = new Uint8Array(256);
    private view = new DataView(this.bytes.buffer);
    private offset = 0;

    finish() { return this.bytes.subarray(0, this.offset); }

    private reserve(size: number) {
        const start = this.offset;
        this.offset += size;
        if (this.offset > this.bytes.length) {
            const expanded = new Uint8Array(Math.max(this.offset, this.bytes.length * 2));
            expanded.set(this.bytes);
            this.bytes = expanded;
            this.view = new DataView(expanded.buffer);
        }
        return start;
    }

    byte(value: number) {
        const index = this.reserve(1);
        this.bytes[index] = value;
    }

    private uint16(value: number) {
        const index = this.reserve(2);
        this.view.setUint16(index, value);
    }

    protected uint32(value: number) {
        const index = this.reserve(4);
        this.view.setUint32(index, value);
    }

    integer(value: number, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER) {
        if (!Number.isInteger(value) || value < min || value > max) unsupported('integer');
        if (value >= -32 && value < 128) return this.byte(value);
        if (value >= -128 && value <= 255) {
            this.byte(value < 0 ? 0xd0 : 0xcc);
            this.byte(value);
        } else if (value >= -32768 && value <= 65535) {
            this.byte(value < 0 ? 0xd1 : 0xcd);
            this.uint16(value);
        } else if (value >= -2147483648 && value <= 4294967295) {
            this.byte(value < 0 ? 0xd2 : 0xce);
            this.uint32(value);
        } else {
            this.byte(value < 0 ? 0xd3 : 0xcf);
            this.uint32(Math.floor(value / 4294967296));
            this.uint32(value);
        }
    }

    float(value: number, single: boolean) {
        this.byte(single ? 0xca : 0xcb);
        const index = this.reserve(single ? 4 : 8);
        if (single) this.view.setFloat32(index, value);
        else this.view.setFloat64(index, value);
    }

    private header(size: number, fixed: number, large: number) {
        if (size < 16) this.byte(fixed | size);
        else if (size <= 65535) {
            this.byte(large);
            this.uint16(size);
        } else {
            this.byte(large + 1);
            this.uint32(size);
        }
    }

    array(size: number) { this.header(size, 0x90, 0xdc); }
    map(size: number) { this.header(size, 0x80, 0xde); }

    string(value: string) {
        if (typeof value !== 'string') unsupported('string');
        // Most identifiers and currency codes fit in fixstr. Avoid allocating a separate UTF-8 array.
        if (value.length < 32 && !/[^\x00-\x7f]/.test(value)) {
            this.byte(0xa0 | value.length);
            for (let i = 0; i < value.length; i++) this.byte(value.charCodeAt(i));
            return;
        }
        utf8 ||= new TextEncoder();
        // A UTF-16 code unit needs at most three UTF-8 bytes. Reuse space for short strings.
        let encoded: Uint8Array;
        if (value.length <= 256 && 'encodeInto' in utf8) {
            encoded = scratch.subarray(0, utf8.encodeInto(value, scratch).written);
        } else encoded = utf8.encode(value);
        const size = encoded.length;
        if (size < 32) this.byte(0xa0 | size);
        else if (size <= 255) {
            this.byte(0xd9);
            this.byte(size);
        } else this.header(size, 0xa0, 0xda);
        const index = this.reserve(size);
        this.bytes.set(encoded, index);
    }

    // MessagePack-CSharp's GuidFormatter expects the dashed, 36-character form.
    guid(value: string) {
        value = value.trim();
        if (/^(\{.*\}|\(.*\))$/.test(value) && value.length === 38) value = value.slice(1, -1);
        if (value.length === 32) {
            value = value.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
        }
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
            unsupported('GUID');
        }
        this.string(value);
    }

    date(_value: string | Date): void {
        unsupported('date');
    }

    union(_contract: UnionContract, _type: string): string {
        return unsupported('union');
    }
}

function fractionalTicks(fraction: string) {
    if (fraction.length <= 7) return Number(fraction.padEnd(7, '0'));

    // Match .NET's digit-by-digit fraction parsing before rounding to the nearest even tick.
    // Parsing the whole fraction as a JS number can land on the other side of a midpoint.
    let seconds = 0;
    let place = 0.1;
    for (const digit of fraction) {
        seconds += Number(digit) * place;
        place *= 0.1;
    }
    const ticks = seconds * 1e7;
    return ticks % 1 === 0.5 ? Math.round(ticks / 2) * 2 : Math.round(ticks);
}

const unionTags = new WeakMap<UnionContract, Map<string, number>>();

// Tracking contracts use neither unions nor DateTimeOffset. Omit both from tracker-only bundles.
export class RequestWriter extends Writer {
    override union(contract: UnionContract, type: string) {
        let tags = unionTags.get(contract);
        if (!tags) {
            tags = new Map();
            for (const [tag, subtype] of contract.union.entries()) {
                if (subtype) tags.set(discriminatorPrefix + subtype[1] + assembly, tag);
            }
            unionTags.set(contract, tags);
        }
        const tag = tags.get(type);
        if (tag === undefined) unsupported(type || '$type');
        this.array(2);
        this.integer(tag);
        return contract.union[tag]![0];
    }

    // MessagePack-CSharp DateTimeOffset is [wall-clock timestamp, offset in minutes].
    override date(value: string | Date) {
        const text = value instanceof Date ? value.toISOString() : value;
        const parts = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d)(?::(\d\d)(?:[.,](\d+))?)?)?(?:Z|([+-]\d\d)(?::?([0-5]\d))?)?$/i.exec(text);
        if (!parts) throw new RangeError('Expected an ISO date or timestamp.');
        const [, day, clock = '00:00', second = '00', fraction = '', hours, offset = '00'] = parts;
        const minutes = hours ? Number(hours) * 60 + (hours[0] === '-' ? -1 : 1) * Number(offset) : 0;

        // Encode wall time independently of the host time zone. The offset is a separate field.
        const time = Date.parse(day + 'T' + clock + ':' + second + 'Z');
        // DateTimeOffset has 100 ns ticks. Rounding can carry into the next second.
        const ticks = fractionalTicks(fraction);
        const seconds = time / 1000 + Math.floor(ticks / 1e7);
        const nanos = ticks % 1e7 * 100;
        const utc = seconds - minutes * 60;
        // Both the wall time and the UTC instant must fit in years 1 through 9999.
        // Date.parse only sees whole seconds. Hour 24 is valid exclusively at exact midnight.
        if (!Number.isFinite(time) || (clock === '24:00' && /[1-9]/.test(fraction)) || Math.abs(minutes) > 840 ||
            Math.min(seconds, utc) < -62135596800 || Math.max(seconds, utc) >= 253402300800) {
            throw new RangeError('Invalid date, time or UTC offset.');
        }
        this.array(2);
        if (seconds >= 0 && seconds < 4294967296 && nanos === 0) {
            this.byte(0xd6);
            this.byte(0xff);
        } else if (seconds >= 0 && seconds < 17179869184) {
            this.byte(0xd7);
            this.byte(0xff);
            this.uint32(nanos * 4 + Math.floor(seconds / 4294967296));
        } else {
            this.byte(0xc7);
            this.byte(12);
            this.byte(0xff);
            this.uint32(nanos);
            this.uint32(Math.floor(seconds / 4294967296));
        }
        this.uint32(seconds);
        this.integer(minutes);
    }
}
