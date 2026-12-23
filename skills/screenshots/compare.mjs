// Before/after composer for the screenshots skill (SKILL.md next to this file).
//
//   node compare.mjs <before.png> <after.png> <out.png> [--before-note "…"] [--after-note "…"]
//   node compare.mjs <beforeDir> <afterDir> <outDir> [--notes notes.json]
//   Instead of an output path, --topic <topic> [--project <name>] writes into that topic folder (project.mjs).
//
// Puts each before/after pair into ONE image: two labelled columns (BEFORE | AFTER) split by a
// divider line, with an optional one-line note on each side saying what to look at. In folder mode
// the pairs are the PNGs with the same file name in both folders, and notes.json maps a name
// (without .png) to { "before": "…", "after": "…" }; either side may be left out.
//
// The sheet is an HTML page rendered by shots.mjs, so the browser lifetime and cleanup rules are
// the runner's own. Existing outputs are never overwritten.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { topicDir } from './project.mjs';

const fail = msg => { console.error('compare:', msg); process.exit(2); };
const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); if (v === undefined) fail(`${name} needs a value`); return v; };
const beforeNote = opt('--before-note'), afterNote = opt('--after-note'), notesFile = opt('--notes'), topic = opt('--topic'), project = opt('--project');
const topicPath = () => { try { return topicDir(topic, { project }); } catch (e) { fail(e.message); } };
if (topic) args.splice(2, 0, statSync(resolve(args[0] ?? '.')).isDirectory() ? topicPath() : join(topicPath(), basename(args[1] ?? '')));
const [beforeArg, afterArg, outArg] = args;
if (!beforeArg || !afterArg || !outArg || args.length > 3) {
    console.error('usage: node compare.mjs <before.png> <after.png> <out.png> [--before-note "…"] [--after-note "…"]\n' +
        '       node compare.mjs <beforeDir> <afterDir> <outDir> [--notes notes.json]');
    process.exit(2);
}

// Width and height from the PNG header.
const size = file => {
    const b = readFileSync(file);
    if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47) fail(`not a PNG: ${file}`);
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
};

const pairs = [];
let outDir;
if (statSync(resolve(beforeArg)).isDirectory()) {
    const bDir = resolve(beforeArg), aDir = resolve(afterArg);
    if (!existsSync(aDir) || !statSync(aDir).isDirectory()) fail(`not a folder: ${aDir}`);
    if (beforeNote || afterNote) fail('in folder mode, give notes with --notes notes.json');
    const notes = notesFile ? JSON.parse(readFileSync(resolve(notesFile), 'utf8')) : {};
    const pngs = d => readdirSync(d).filter(f => f.toLowerCase().endsWith('.png'));
    const bs = pngs(bDir), as = new Set(pngs(aDir));
    for (const f of bs.filter(f => !as.has(f))) console.error('compare: no after for', f);
    for (const f of [...as].filter(f => !bs.includes(f))) console.error('compare: no before for', f);
    for (const f of bs.filter(f => as.has(f)).sort()) {
        const name = f.slice(0, -4);
        pairs.push({ name, before: join(bDir, f), after: join(aDir, f), notes: notes[name] ?? {} });
    }
    for (const k of Object.keys(notes)) if (!pairs.some(p => p.name === k)) console.error('compare: note for unknown shot', k);
    outDir = resolve(outArg);
} else {
    if (notesFile) fail('--notes is for folder mode; use --before-note / --after-note');
    if (!outArg.toLowerCase().endsWith('.png')) fail('the output must be a .png file');
    pairs.push({ name: basename(outArg).slice(0, -4), before: resolve(beforeArg), after: resolve(afterArg), notes: { before: beforeNote, after: afterNote } });
    outDir = dirname(resolve(outArg));
}
if (!pairs.length) fail('no before/after pairs found');
const taken = pairs.filter(p => existsSync(join(outDir, p.name + '.png')));
if (taken.length) fail(`already exists (pick a new name, never overwrite): ${taken.map(p => join(outDir, p.name + '.png')).join(', ')}`);
for (const p of pairs) for (const side of ['before', 'after']) {
    if (p.notes[side] && p.notes[side].length > 80) console.error(`compare: ${p.name} ${side} note is ${p.notes[side].length} chars; keep notes to a few words`);
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const MIN_COL = 320, PAD = 14, DIVIDER = 4;
const colW = w => Math.max(w, MIN_COL);
const side = (label, cls, img, w, note) => `
  <section style="width:${colW(w)}px">
    <header><b class="${cls}">${label}</b>${note ? `<span>${esc(note)}</span>` : ''}</header>
    <img src="${img}" width="${w}">
  </section>`;
const css = `
  body { margin: 0; background: #fff; }
  #sheet { display: inline-flex; background: #f4f4f5; font: 14px/1.35 'Segoe UI', system-ui, sans-serif; color: #27272a; }
  section { padding: ${PAD}px; }
  header { display: flex; gap: 10px; align-items: baseline; margin-bottom: 10px; }
  b { flex: none; padding: 3px 10px; border-radius: 4px; color: #fff; font-size: 13px; letter-spacing: .08em; }
  b.before { background: #b45309; } b.after { background: #15803d; }
  img { display: block; box-shadow: 0 0 0 1px #d4d4d8; }
  .divider { flex: none; width: ${DIVIDER}px; background: #27272a; }`;

const work = mkdtempSync(join(tmpdir(), 'shots-compare-'));
let status = 1;
try {
    let width = 0, height = 0;
    const steps = pairs.map((p, i) => {
        const b = size(p.before), a = size(p.after);
        copyFileSync(p.before, join(work, `${i}-before.png`));
        copyFileSync(p.after, join(work, `${i}-after.png`));
        writeFileSync(join(work, `${i}.html`), `<!doctype html><meta charset="utf-8"><style>${css}</style>
<div id="sheet">${side('BEFORE', 'before', `${i}-before.png`, b.w, p.notes.before)}
  <div class="divider"></div>${side('AFTER', 'after', `${i}-after.png`, a.w, p.notes.after)}
</div>`);
        width = Math.max(width, colW(b.w) + colW(a.w) + 4 * PAD + DIVIDER + 16);
        height = Math.max(height, Math.max(b.h, a.h) + 2 * PAD + 300); // room for the label row and wrapped notes
        return [
            { nav: pathToFileURL(join(work, `${i}.html`)).href, ready: `[...document.images].every(i => i.complete && i.naturalWidth)`, settle: 100 },
            { shot: p.name, clip: '#sheet', pad: 0 },
        ];
    }).flat();
    const scenario = join(work, 'scenario.mjs');
    writeFileSync(scenario, `export const width = ${width}, height = ${height};\nexport const steps = ${JSON.stringify(steps)};\n`);
    mkdirSync(outDir, { recursive: true });
    const shots = join(dirname(fileURLToPath(import.meta.url)), 'shots.mjs');
    status = spawnSync(process.execPath, [shots, scenario, outDir, '--no-sheet'], { stdio: 'inherit' }).status ?? 1;
} finally {
    rmSync(work, { recursive: true, force: true });
}
process.exit(status);
