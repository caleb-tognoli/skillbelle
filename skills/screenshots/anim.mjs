// Animation encoders for the `record` step of shots.mjs (SKILL.md next to this file). No dependencies.
//
// decodePng(buf) turns a browser screenshot into RGBA pixels; changedBox(prev, px, w, h) finds the
// rectangle that changed between two frames (null if none). The encoders take only the frames that
// changed, each with that rectangle, so a small animation in a big clip stays small on disk:
//   const enc = gifEncoder(w, h);           // or apngEncoder(w, h)
//   enc.add(px, prev, box);                 // for each changed frame (prev undefined for the first)
//   const file = enc.finish(delays, loop);  // delays: ms each frame shows; loop: repeat forever, else play once
import { inflateSync, deflateSync } from 'node:zlib';

const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
const u32 = (...ns) => { const b = Buffer.alloc(4 * ns.length); ns.forEach((n, i) => b.writeUInt32BE(n, 4 * i)); return b; };

// Decodes an 8-bit, non-interlaced greyscale/RGB(A) PNG (what the browser's screenshots are) to RGBA.
export function decodePng(buf) {
    if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
    let w, h, depth, type, interlace; const idat = [];
    for (let p = 8; p < buf.length;) {
        const len = buf.readUInt32BE(p), t = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
        if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; type = d[9]; interlace = d[12]; }
        else if (t === 'IDAT') idat.push(d);
        else if (t === 'IEND') break;
        p += 12 + len;
    }
    const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[type];
    if (depth !== 8 || interlace || !ch) throw new Error(`unsupported PNG (depth ${depth}, colour type ${type}, interlace ${interlace})`);
    const raw = inflateSync(Buffer.concat(idat)), stride = w * ch, img = Buffer.alloc(h * stride);
    for (let y = 0, p = 0; y < h; y++) {
        const f = raw[p++], row = y * stride, up = row - stride;
        for (let x = 0; x < stride; x++, p++) {
            const a = x >= ch ? img[row + x - ch] : 0, b = y ? img[up + x] : 0, c = y && x >= ch ? img[up + x - ch] : 0;
            img[row + x] = raw[p] + (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? paeth(a, b, c) : 0);
        }
    }
    if (ch === 4) return { w, h, px: img };
    const px = Buffer.alloc(w * h * 4);
    for (let i = 0, j = 0; i < img.length; i += ch, j += 4) {
        if (ch >= 3) { px[j] = img[i]; px[j + 1] = img[i + 1]; px[j + 2] = img[i + 2]; } else px[j] = px[j + 1] = px[j + 2] = img[i];
        px[j + 3] = ch === 2 ? img[i + 1] : 255;
    }
    return { w, h, px };
}

// The smallest rectangle where two RGBA images of width w and height h differ, or null if identical.
export function changedBox(a, b, w, h) {
    const rowSame = y => a.compare(b, y * w * 4, (y + 1) * w * 4, y * w * 4, (y + 1) * w * 4) === 0;
    let top = 0; while (top < h && rowSame(top)) top++;
    if (top === h) return null;
    let bottom = h - 1; while (rowSame(bottom)) bottom--;
    let left = w, right = 0;
    for (let y = top; y <= bottom; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) { if (x < left) left = x; if (x > right) right = x; }
    }
    return { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

// ---- APNG -------------------------------------------------------------------------------------

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = buf => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type, data) => {
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    return Buffer.concat([u32(data.length), td, u32(crc32(td))]);
};

// zlib image data for one rectangle of an RGBA image: each row gets the filter with the smallest sum.
function encodeRegion(px, imgW, box) {
    const stride = box.w * 4, out = Buffer.alloc(box.h * (stride + 1)), cand = [0, 1, 2, 3, 4].map(() => Buffer.alloc(stride));
    for (let y = 0; y < box.h; y++) {
        const row = ((box.y + y) * imgW + box.x) * 4, up = row - imgW * 4;
        let best = 0, bestSum = Infinity;
        for (let f = 0; f < 5; f++) {
            let sum = 0;
            for (let x = 0; x < stride; x++) {
                const v = px[row + x], a = x >= 4 ? px[row + x - 4] : 0, b = y ? px[up + x] : 0, c = y && x >= 4 ? px[up + x - 4] : 0;
                const r = (v - (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? paeth(a, b, c) : 0)) & 0xff;
                cand[f][x] = r; sum += r < 128 ? r : 256 - r;
            }
            if (sum < bestSum) { bestSum = sum; best = f; }
        }
        out[y * (stride + 1)] = best; cand[best].copy(out, y * (stride + 1) + 1);
    }
    return deflateSync(out);
}

export function apngEncoder(w, h) {
    const frames = [];
    return {
        add(px, prev, box) { frames.push({ box, data: encodeRegion(px, w, box) }); },
        finish(delays, loop) {
            let seq = 0;
            const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
                chunk('IHDR', Buffer.concat([u32(w, h), Buffer.from([8, 6, 0, 0, 0])])),
                chunk('acTL', u32(frames.length, loop ? 0 : 1))];
            frames.forEach(({ box, data }, n) => {
                const delay = Math.max(10, Math.min(65535, Math.round(delays[n])));
                // fcTL: sequence, size, offset, delay (ms/1000), dispose none, blend source (the rectangle replaces what was there).
                parts.push(chunk('fcTL', Buffer.concat([u32(seq++, box.w, box.h, box.x, box.y), Buffer.from([delay >> 8, delay & 0xff, 0x03, 0xe8, 0, 0])])));
                parts.push(n === 0 ? chunk('IDAT', data) : chunk('fdAT', Buffer.concat([u32(seq++), data])));
            });
            parts.push(chunk('IEND', Buffer.alloc(0)));
            return Buffer.concat(parts);
        },
    };
}

// ---- GIF --------------------------------------------------------------------------------------

// Median cut: at most k colours for a Map of 0xRRGGBB -> pixel count. Splits the box with the widest
// channel range at its pixel-weighted median, so rare but distinct colours (error text) keep their own entry.
function medianCut(counts, k) {
    const make = cols => {
        let range = -1, ch = 0;
        if (cols.length > 1) for (const s of [16, 8, 0]) {
            let lo = 255, hi = 0;
            for (const [c] of cols) { const v = (c >> s) & 255; if (v < lo) lo = v; if (v > hi) hi = v; }
            if (hi - lo > range) { range = hi - lo; ch = s; }
        }
        return { cols, range, ch };
    };
    const boxes = [make([...counts])];
    while (boxes.length < k) {
        let bi = -1; boxes.forEach((b, i) => { if (b.range > 0 && (bi < 0 || b.range > boxes[bi].range)) bi = i; });
        if (bi < 0) break;
        const { cols, ch } = boxes[bi];
        cols.sort((p, q) => ((p[0] >> ch) & 255) - ((q[0] >> ch) & 255));
        const total = cols.reduce((s, p) => s + p[1], 0);
        // Cut where the halves' pixel counts are closest; a dominant colour (a white background) then gets a box of its own.
        let acc = 0, cut = 1, bestD = Infinity;
        for (let i = 1; i < cols.length; i++) { acc += cols[i - 1][1]; const d = Math.abs(2 * acc - total); if (d < bestD) { bestD = d; cut = i; } }
        boxes.splice(bi, 1, make(cols.slice(0, cut)), make(cols.slice(cut)));
    }
    return boxes.map(({ cols }) => {
        let r = 0, g = 0, b = 0, n = 0;
        for (const [c, m] of cols) { r += (c >> 16) * m; g += ((c >> 8) & 255) * m; b += (c & 255) * m; n += m; }
        return (Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(b / n);
    });
}

const LZW_TABLE = new Int16Array(4096 * 256);
// GIF's variable-width LZW over palette indexes, as sub-block-ready bytes.
function lzw(idx, minCode) {
    const out = []; let cur = 0, shift = 0;
    const clear = 1 << minCode, eoi = clear + 1;
    let size = minCode + 1, next = eoi + 1;
    const table = LZW_TABLE.fill(-1);
    const emit = code => { cur |= code << shift; shift += size; while (shift >= 8) { out.push(cur & 255); cur >>>= 8; shift -= 8; } };
    emit(clear);
    let ib = idx[0];
    for (let i = 1; i < idx.length; i++) {
        const k = idx[i], key = (ib << 8) | k, code = table[key];
        if (code >= 0) { ib = code; continue; }
        emit(ib);
        if (next === 4096) { emit(clear); next = eoi + 1; size = minCode + 1; table.fill(-1); }
        else { if (next >= (1 << size)) size++; table[key] = next++; }
        ib = k;
    }
    emit(ib); emit(eoi);
    if (shift > 0) out.push(cur & 255);
    return Buffer.from(out);
}

// Each frame gets its own palette (exact when the changed area has at most 255 colours), and pixels
// that didn't change are transparent, so the frame before shows through.
export function gifEncoder(w, h) {
    const frames = [];
    return {
        add(px, prev, box) {
            const n = box.w * box.h, rgb = new Int32Array(n), counts = new Map();
            let clear = false;
            for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) {
                const i = ((box.y + y) * w + box.x + x) * 4, j = y * box.w + x;
                if (prev && px[i] === prev[i] && px[i + 1] === prev[i + 1] && px[i + 2] === prev[i + 2]) { rgb[j] = -1; clear = true; continue; }
                const c = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2];
                rgb[j] = c; counts.set(c, (counts.get(c) ?? 0) + 1);
            }
            const room = clear ? 255 : 256, exact = counts.size <= room;
            const palette = exact ? [...counts.keys()] : medianCut(counts, room);
            const index = new Map();
            if (exact) palette.forEach((c, k) => index.set(c, k));
            else for (const c of counts.keys()) {
                let best = 0, bestD = Infinity;
                palette.forEach((p, k) => {
                    const dr = (c >> 16) - (p >> 16), dg = ((c >> 8) & 255) - ((p >> 8) & 255), db = (c & 255) - (p & 255), d = dr * dr + dg * dg + db * db;
                    if (d < bestD) { bestD = d; best = k; }
                });
                index.set(c, best);
            }
            const trans = clear ? palette.length : -1, idx = new Uint8Array(n);
            for (let j = 0; j < n; j++) idx[j] = rgb[j] < 0 ? trans : index.get(rgb[j]);
            let bits = 1; while ((1 << bits) < palette.length + (clear ? 1 : 0)) bits++;
            const table = Buffer.alloc(3 << bits);
            palette.forEach((c, k) => { table[3 * k] = c >> 16; table[3 * k + 1] = (c >> 8) & 255; table[3 * k + 2] = c & 255; });
            const minCode = Math.max(2, bits);
            frames.push({ box, table, bits, trans, minCode, data: lzw(idx, minCode) });
        },
        finish(delays, loop) {
            const u16 = (...ns) => { const b = Buffer.alloc(2 * ns.length); ns.forEach((v, i) => b.writeUInt16LE(v, 2 * i)); return b; };
            const parts = [Buffer.from('GIF89a', 'latin1'), u16(w, h), Buffer.from([0, 0, 0])];
            if (loop) parts.push(Buffer.from([0x21, 0xff, 0x0b]), Buffer.from('NETSCAPE2.0', 'latin1'), Buffer.from([3, 1, 0, 0, 0]));
            let ms = 0, cs = 0;
            frames.forEach((f, n) => {
                // Delays are in 1/100 s; round the running total so rounding errors don't add up. Under 2 browsers use 10.
                ms += delays[n]; const d = Math.min(65535, Math.max(2, Math.round(ms / 10) - cs)); cs += d;
                parts.push(Buffer.from([0x21, 0xf9, 4, (1 << 2) | (f.trans >= 0 ? 1 : 0)]), u16(d), Buffer.from([Math.max(0, f.trans), 0]));
                parts.push(Buffer.from([0x2c]), u16(f.box.x, f.box.y, f.box.w, f.box.h), Buffer.from([0x80 | (f.bits - 1)]), f.table, Buffer.from([f.minCode]));
                for (let p = 0; p < f.data.length; p += 255) { const s = f.data.subarray(p, p + 255); parts.push(Buffer.from([s.length]), s); }
                parts.push(Buffer.from([0]));
            });
            parts.push(Buffer.from([0x3b]));
            return Buffer.concat(parts);
        },
    };
}
