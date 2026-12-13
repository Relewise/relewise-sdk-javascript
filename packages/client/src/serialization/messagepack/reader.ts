let utf8: TextDecoder | undefined;

export class Reader {
    private readonly view: DataView;
    private offset = 0;

    constructor(private readonly bytes: Uint8Array) {
        this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }

    finish() {
        if (this.offset !== this.bytes.length) throw new Error('Unexpected trailing MessagePack data.');
    }

    private take(size: number) {
        const start = this.offset;
        this.offset += size;
        if (this.offset > this.bytes.length) throw new Error('Truncated MessagePack data.');
        return start;
    }

    private byte() { return this.bytes[this.take(1)]; }
    private uint16() { return this.view.getUint16(this.take(2)); }
    private uint32() { return this.view.getUint32(this.take(4)); }

    nil() {
        if (this.bytes[this.offset] !== 0xc0) return false;
        this.offset++;
        return true;
    }

    private header(tag: number, fixed: number, large: number) {
        if ((tag & 0xf0) === fixed) return tag & 15;
        if (tag === large) return this.uint16();
        if (tag === large + 1) return this.uint32();
        throw new Error('Unexpected MessagePack container.');
    }

    array() { return this.header(this.byte(), 0x90, 0xdc); }
    map() { return this.header(this.byte(), 0x80, 0xde); }

    string() {
        const tag = this.byte();
        let size: number;
        if ((tag & 0xe0) === 0xa0) size = tag & 31;
        else if (tag === 0xd9) size = this.byte();
        else if (tag === 0xda) size = this.uint16();
        else if (tag === 0xdb) size = this.uint32();
        else throw new Error('Expected a MessagePack string.');
        const start = this.take(size);
        if (size < 32) {
            let text = '';
            for (let i = start; i < this.offset; i++) {
                const c = this.bytes[i];
                if (c >= 128) break;
                text += String.fromCharCode(c);
            }
            if (text.length === size) return text;
        }
        utf8 ??= new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
        return utf8.decode(this.bytes.subarray(start, this.offset));
    }

    bool() {
        const tag = this.byte();
        if (tag !== 0xc2 && tag !== 0xc3) throw new Error('Expected a MessagePack boolean.');
        return tag === 0xc3;
    }

    number() {
        const tag = this.byte();
        if (tag < 128) return tag;
        if (tag >= 224) return tag - 256;
        switch (tag) {
            case 0xca: return this.view.getFloat32(this.take(4));
            case 0xcb: return this.view.getFloat64(this.take(8));
            case 0xcc: return this.byte();
            case 0xcd: return this.uint16();
            case 0xce: return this.uint32();
            case 0xcf: return this.uint32() * 4294967296 + this.uint32();
            case 0xd0: return this.view.getInt8(this.take(1));
            case 0xd1: return this.view.getInt16(this.take(2));
            case 0xd2: return this.view.getInt32(this.take(4));
            case 0xd3: return this.view.getInt32(this.take(4)) * 4294967296 + this.uint32();
            default: throw new Error('Expected a MessagePack number.');
        }
    }

    date() {
        if (this.array() !== 2) throw new Error('Expected a DateTimeOffset.');
        const tag = this.byte();
        const length = tag === 0xd6 ? 4 : tag === 0xd7 ? 8 : tag === 0xc7 ? this.byte() : 0;
        if (![4, 8, 12].includes(length) || this.byte() !== 255) throw new Error('Invalid timestamp.');
        const first = length > 4 ? this.uint32() : 0;
        const nanos = length === 8 ? first >>> 2 : first;
        const high = length === 12 ? this.view.getInt32(this.take(4)) : first & 3;
        const seconds = high * 4294967296 + this.uint32();
        const minutes = this.number();
        const offset = Math.abs(minutes);
        const iso = new Date(seconds * 1000).toISOString().split('.')[0];
        const fraction = String(nanos).padStart(9, '0').slice(0, 7).replace(/0+$/, '');
        const hours = String(Math.floor(offset / 60)).padStart(2, '0');
        return iso + (fraction ? '.' + fraction : '') + (minutes < 0 ? '-' : '+') + hours + ':' + String(offset % 60).padStart(2, '0');
    }

    // Unknown slots can appear when a newer server appends properties.
    skip(depth = 0) {
        if (depth > 100) throw new Error('MessagePack nesting limit exceeded.');
        const tag = this.bytes[this.offset];
        if (this.nil()) return;
        if (tag === 0xc2 || tag === 0xc3) return void this.bool();
        if ((tag & 0xe0) === 0xa0 || (tag >= 0xd9 && tag <= 0xdb)) return void this.string();
        if ((tag & 0xe0) === 0x80 || (tag >= 0xdc && tag <= 0xdf)) {
            const count = (tag & 0xf0) === 0x80 || tag >= 0xde ? 2 * this.map() : this.array();
            for (let i = 0; i < count; i++) this.skip(depth + 1);
        } else if (tag >= 0xc4 && tag <= 0xc9) {
            this.byte();
            const format = (tag - 0xc4) % 3;
            const size = format === 0 ? this.byte() : format === 1 ? this.uint16() : this.uint32();
            this.take(size + (tag >= 0xc7 ? 1 : 0));
        } else if (tag >= 0xd4 && tag <= 0xd8) {
            this.take(2 + (1 << (tag - 0xd4)));
        } else this.number();
    }
}
