import { UnsupportedContract } from '../schema';

let utf8: TextEncoder | undefined;

// Relewise formatters can write multiple tokens per field, so the codec drives the cursor directly.
export class Writer {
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

    integer(value: number) {
        if (!Number.isSafeInteger(value)) throw new Error('Expected a safe integer.');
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
        // Most identifiers and currency codes fit in fixstr. Avoid allocating a separate UTF-8 array.
        if (value.length < 32 && !/[^\x00-\x7f]/.test(value)) {
            const start = this.reserve(1 + value.length);
            this.bytes[start] = 0xa0 | value.length;
            for (let i = 0; i < value.length; i++) this.bytes[start + 1 + i] = value.charCodeAt(i);
            return;
        }
        utf8 ??= new TextEncoder();
        const encoded = utf8.encode(value);
        const size = encoded.length;
        if (size < 32) this.byte(0xa0 | size);
        else if (size <= 255) {
            this.byte(0xd9);
            this.byte(size);
        } else if (size <= 65535) {
            this.byte(0xda);
            this.uint16(size);
        } else {
            this.byte(0xdb);
            this.uint32(size);
        }
        const index = this.reserve(size);
        this.bytes.set(encoded, index);
    }

    // MessagePack-CSharp's GuidFormatter expects the dashed, 36-character form.
    guid(value: string) {
        if (value.length === 32) {
            value = value.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
        }
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
            throw new UnsupportedContract('Unsupported GUID format.');
        }
        this.string(value);
    }

    date(_value: string | Date): void {
        throw new UnsupportedContract('date');
    }
}

// Tracking contracts don't use DateTimeOffset. Keep its formatter out of tracker-only bundles.
export class WriterWithDates extends Writer {
    // MessagePack-CSharp DateTimeOffset is [wall-clock timestamp, offset in minutes].
    override date(value: string | Date) {
        const text = value instanceof Date ? value.toISOString() : value;
        const zone = /([+-])(\d\d):(\d\d)$/.exec(text);
        // Date.parse would interpret a zone-less timestamp in the caller's local time zone.
        if (!zone && !/Z$/i.test(text)) throw new UnsupportedContract('Missing time zone.');
        const minutes = zone ? (zone[1] === '-' ? -1 : 1) * (Number(zone[2]) * 60 + Number(zone[3])) : 0;
        const time = Date.parse(text) + minutes * 60000;
        if (!Number.isFinite(time)) throw new Error('Invalid date.');
        const seconds = Math.floor(time / 1000);
        const nanos = Number((/\.(\d+)/.exec(text)?.[1] ?? '').padEnd(9, '0').slice(0, 9));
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
