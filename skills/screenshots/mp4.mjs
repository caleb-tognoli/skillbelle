// MP4 video for the `record` step of shots.mjs (SKILL.md next to this file). No dependencies.
//
// The browser's own H.264 encoder (WebCodecs) compresses the frames in a second tab running
// ENCODER_PAGE; muxMp4 wraps its output in a plain MP4 that Windows' Photos and Media Player,
// browsers and chat apps play. Frames keep their real capture times (variable frame rate), so
// encoding a recording is much faster than playing it back.

// The encoder tab's page. init(w, h, bitrate) -> codec or null; add(pngBase64, timestampUs, keyFrame)
// -> chunks so far; finish() -> { chunks, desc }. Chunks are { data (base64), ts, key }; desc is the
// avcC record (base64).
export const ENCODER_PAGE = `<!doctype html><meta charset="utf-8"><script>
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
let enc, ctx, out = [], desc = null, err = null;
window.init = async (w, h, bitrate) => {
    for (const codec of ['avc1.640033', 'avc1.4d0033', 'avc1.42e033', 'avc1.640028', 'avc1.42e01f']) {
        const cfg = { codec, width: w, height: h, bitrate, framerate: 30, latencyMode: 'quality', avc: { format: 'avc' } };
        if (!(await VideoEncoder.isConfigSupported(cfg).catch(() => ({}))).supported) continue;
        enc = new VideoEncoder({
            output: (c, meta) => {
                const d = meta?.decoderConfig?.description;
                if (d) desc = b64(ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d));
                const u = new Uint8Array(c.byteLength); c.copyTo(u);
                out.push({ data: b64(u), ts: c.timestamp, key: c.type === 'key' });
            },
            error: e => { err = String(e); },
        });
        enc.configure(cfg);
        ctx = new OffscreenCanvas(w, h).getContext('2d');
        return codec;
    }
    return null;
};
window.add = async (png, ts, key) => {
    if (err) throw new Error(err);
    const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))], { type: 'image/png' }));
    ctx.drawImage(bmp, 0, 0); bmp.close();
    const f = new VideoFrame(ctx.canvas, { timestamp: ts });
    enc.encode(f, { keyFrame: key }); f.close();
    while (enc.encodeQueueSize > 4) await new Promise(r => enc.addEventListener('dequeue', r, { once: true }));
    return out.splice(0);
};
window.finish = async () => { await enc.flush(); enc.close(); if (err) throw new Error(err); return { chunks: out.splice(0), desc }; };
</script>`;

const u32 = (...ns) => { const b = Buffer.alloc(4 * ns.length); ns.forEach((n, i) => b.writeUInt32BE(n, 4 * i)); return b; };
const u16 = (...ns) => { const b = Buffer.alloc(2 * ns.length); ns.forEach((n, i) => b.writeUInt16BE(n, 2 * i)); return b; };
const box = (type, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([u32(8 + body.length), Buffer.from(type, 'latin1'), body]); };
const full = (type, version, flags, ...parts) => box(type, u32(((version << 24) | flags) >>> 0), ...parts);
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

// One H.264 track, timescale 1 ms, all samples in one chunk; moov after mdat.
// samples: [{ data: Buffer (length-prefixed NAL units), dur: ms, key: bool }]
export function muxMp4({ width, height, avcC, samples }) {
    const total = samples.reduce((s, x) => s + x.dur, 0);
    const ftyp = box('ftyp', Buffer.from('isom', 'latin1'), u32(0x200), Buffer.from('isomiso2avc1mp41', 'latin1'));
    const mdat = box('mdat', ...samples.map(s => s.data));
    const stts = [];
    for (const s of samples) { const last = stts.at(-1); if (last && last[1] === s.dur) last[0]++; else stts.push([1, s.dur]); }
    const keys = samples.flatMap((s, i) => s.key ? [i + 1] : []);
    const avc1 = box('avc1', Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(width, height), u32(0x480000, 0x480000, 0), u16(1),
        Buffer.alloc(32), u16(0x18, 0xffff), box('avcC', avcC));
    const stbl = box('stbl',
        full('stsd', 0, 0, u32(1), avc1),
        full('stts', 0, 0, u32(stts.length, ...stts.flat())),
        full('stss', 0, 0, u32(keys.length, ...keys)),
        full('stsc', 0, 0, u32(1, 1, samples.length, 1)),
        full('stsz', 0, 0, u32(0, samples.length, ...samples.map(s => s.data.length))),
        full('stco', 0, 0, u32(1, ftyp.length + 8)));
    const minf = box('minf', full('vmhd', 0, 1, Buffer.alloc(8)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))), stbl);
    const mdia = box('mdia',
        full('mdhd', 0, 0, u32(0, 0, 1000, total), u16(0x55c4, 0)),
        full('hdlr', 0, 0, u32(0), Buffer.from('vide', 'latin1'), Buffer.alloc(12), Buffer.from('VideoHandler\0', 'latin1')),
        minf);
    const tkhd = full('tkhd', 0, 3, u32(0, 0, 1, 0, total), Buffer.alloc(8), u16(0, 0, 0, 0), MATRIX, u32(width * 0x10000, height * 0x10000));
    const mvhd = full('mvhd', 0, 0, u32(0, 0, 1000, total, 0x10000), u16(0x100, 0), u32(0, 0), MATRIX, Buffer.alloc(24), u32(2));
    return Buffer.concat([ftyp, mdat, box('moov', mvhd, box('trak', tkhd, mdia))]);
}
