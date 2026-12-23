// Shared screenshot runner for every agent session (skill: screenshots, SKILL.md next to this file).
//
//   node shots.mjs <scenario.mjs> --topic <topic>[/<subfolder>] [--project <name>] [baseUrl] [--no-sheet]
//   node shots.mjs <scenario.mjs> <outDir> [baseUrl] [--no-sheet]
//
// Drives a fresh headless Edge over CDP with a throwaway profile, runs the scenario's steps and
// saves PNGs into outDir (--topic: that folder in the project's screenshots folder, see project.mjs).
// Two or more stills are also tiled into contact sheets next to the scenario file, so the agent can
// check a whole run with one image. See SKILL.md for the scenario format and the step reference.
//
// Browser lifetime (earlier per-session copies leaked headless Edge instances):
// - msedge.exe normally relaunches itself, so the spawned PID exits at once and kill() hits
//   nothing. --edge-skip-compat-layer-relaunch keeps the browser on the spawned PID.
// - --remote-debugging-port=0 + DevToolsActivePort: Edge picks a free port, so parallel sessions
//   never collide or drive each other's browser.
// - Normal end / errors: graceful Browser.close (Edge closes its whole tree), then escalate.
//   Ctrl+C, SIGTERM and SHOTS_TIMEOUT (ms, default 300000) kill it at once.
// - node hard-killed: profile dirs are named agent-shots-<ownerPid>-xxxxxx, and the next run reaps
//   the browser and profile of any owner that is no longer alive.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodePng, changedBox, gifEncoder, apngEncoder } from './anim.mjs';
import { ENCODER_PAGE, muxMp4 } from './mp4.mjs';
import { topicDir } from './project.mjs';

const args = process.argv.slice(2);
const noSheet = args.includes('--no-sheet') && args.splice(args.indexOf('--no-sheet'), 1);
const topicAt = args.indexOf('--topic'), topic = topicAt >= 0 ? args.splice(topicAt, 2)[1] : undefined;
const projectAt = args.indexOf('--project'), project = projectAt >= 0 ? args.splice(projectAt, 2)[1] : undefined;
if (topic) try { args.splice(1, 0, topicDir(topic, { project })); } catch (e) { console.error('shots:', e.message); process.exit(2); }
const [scenarioArg, outArg, baseArg] = args;
if (!scenarioArg || !outArg) {
    console.error('usage: node shots.mjs <scenario.mjs> --topic <topic> [--project <name>] | <outDir> [baseUrl] [--no-sheet]');
    process.exit(2);
}
const scenario = await import(pathToFileURL(resolve(scenarioArg)).href);
const { steps, width = 1400, height = 850, lang, lcdText } = scenario;
const base = baseArg ?? scenario.base ?? process.env.SHOTS_BASE ?? '';
// JS expression that is true once a `nav` step's page is usable (scenario.ready > SHOTS_READY > load complete).
const ready = scenario.ready ?? process.env.SHOTS_READY ?? `document.readyState === 'complete'`;
const outDir = resolve(outArg);
mkdirSync(outDir, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Force-kills every msedge.exe whose command line names one of the given profile dirs (fallback only).
const killByProfile = names => names.length && spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `$n = @(${names.map(n => `'${n}'`).join(',')}); Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $c = $_.CommandLine; $c -and ($n | Where-Object { $c.Contains($_) }) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`],
    { stdio: 'ignore', timeout: 30000, windowsHide: true });

// Reap orphans of earlier hard-killed runs (cheap: PowerShell only runs when a dead owner's profile exists).
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const orphans = readdirSync(tmpdir()).filter(d => { const m = /^agent-shots-(\d+)-/.exec(d); return m && !alive(+m[1]); });
if (orphans.length) {
    killByProfile(orphans);
    for (const d of orphans) try { rmSync(join(tmpdir(), d), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { }
}

const EDGE = process.env.SHOTS_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = mkdtempSync(join(tmpdir(), `agent-shots-${process.pid}-`));
const edge = spawn(EDGE, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    ...(lang ? [`--lang=${lang}`, `--accept-lang=${lang}`] : ['--lang=en-US', '--accept-lang=en-US']),
    // Greyscale text unless the scenario asks for ClearType: its red/blue glyph fringes are noise in a
    // scaled or shared image, and font icons get them while SVG paths don't, so before/after pairs differ.
    ...(lcdText === true ? [] : ['--disable-lcd-text']),
    '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--ignore-certificate-errors',
    `--window-size=${width},${height}`, '--edge-skip-compat-layer-relaunch', 'about:blank'], { stdio: 'ignore' });
const edgeExited = new Promise(r => edge.once('exit', r));
let closing = false; // set once we stop Edge; an exit before that means Edge left our PID after all
const isUp = () => edge.exitCode === null && edge.signalCode === null;
let port;

let cleanedUp = false;
// Synchronous last resort (exit / signal / timeout): instant kill. The browser's children notice it
// is gone and exit on their own; whatever is left of the profile is reaped by the next run.
const cleanupSync = () => {
    if (cleanedUp) return; cleanedUp = true;
    const escaped = !isUp() && !closing;
    closing = true;
    try { edge.kill(); } catch { }
    if (escaped) killByProfile([basename(profile)]);
    try { rmSync(profile, { recursive: true, force: true }); } catch { }
};
// Normal end and errors: graceful Browser.close, wait for the browser PID to exit, only then escalate.
const cleanup = async () => {
    if (cleanedUp) return;
    const escaped = !isUp() && !closing;
    closing = true;
    if (!escaped) {
        try {
            const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3000) })).json();
            const bws = new WebSocket(webSocketDebuggerUrl);
            await new Promise((res, rej) => { bws.addEventListener('open', res); bws.addEventListener('error', rej); setTimeout(rej, 3000); });
            bws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
        } catch { }
        await Promise.race([edgeExited, sleep(10000)]);
        if (isUp()) { try { edge.kill(); } catch { } await Promise.race([edgeExited, sleep(3000)]); }
    }
    if (escaped || isUp()) killByProfile([basename(profile)]);
    cleanedUp = true;
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 15, retryDelay: 200 }); } catch { }
};
process.on('exit', cleanupSync);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, () => { cleanupSync(); process.exit(130); });
const timeoutMs = +(process.env.SHOTS_TIMEOUT ?? 300000);
setTimeout(() => { console.error(`shots: timed out after ${timeoutMs} ms`); cleanupSync(); process.exit(124); }, timeoutMs).unref();

let ws;
const shots = [], stills = [];
try {
    // Edge writes the port it picked into <profile>/DevToolsActivePort.
    for (let i = 0; i < 150 && !port; i++) {
        await sleep(200);
        if (!isUp()) throw new Error(`Edge exited during startup (code ${edge.exitCode})`);
        try { port = +readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0] || undefined; } catch { }
    }
    if (!port) throw new Error('Edge did not open a DevTools port');
    let target;
    for (let i = 0; i < 50 && !target; i++) {
        try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch { }
        if (!target) await sleep(200);
    }
    if (!target) throw new Error(`Edge did not expose a page on port ${port}`);

    // A CDP session on one page: send(method, params) and evaluate(async function body).
    const connect = async url => {
        const sock = new WebSocket(url);
        await new Promise((res, rej) => { sock.addEventListener('open', res); sock.addEventListener('error', rej); });
        let id = 0; const pending = new Map();
        sock.addEventListener('message', e => {
            const m = JSON.parse(e.data);
            if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
            // Never let a dialog (alert/confirm/beforeunload) block the run.
            else if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
        });
        const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); sock.send(JSON.stringify({ id: i, method, params })); });
        const evaluate = async expr => {
            const m = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
            if (m.result?.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails.exception?.description ?? m.result.exceptionDetails));
            return m.result?.result?.value;
        };
        return { sock, send, evaluate };
    };
    const main = await connect(target.webSocketDebuggerUrl);
    const { send, evaluate } = main;
    ws = main.sock;
    const waitUntil = async (expr, timeout = 10000, ev = evaluate) => {
        const end = Date.now() + timeout;
        while (Date.now() < end) { if (await ev(`return !!(${expr});`).catch(() => false)) return true; await sleep(150); }
        return false;
    };
    const save = async (name, clip) => {
        const m = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}), captureBeyondViewport: false });
        if (!m.result?.data) throw new Error(`screenshot failed: ${name}`);
        const file = keep(name + '.png', Buffer.from(m.result.data, 'base64'));
        stills.push(file);
        return file;
    };
    const keep = (fileName, data) => {
        const file = join(outDir, fileName);
        writeFileSync(file, data);
        shots.push(file);
        return file;
    };
    // A screenshot clip: a selector (the union of every visible match, plus pad) or an {x,y,width,height} rect.
    const clipOf = async (clip, pad = 8, scale = 1) => typeof clip === 'string'
        ? await evaluate(`const rs = [...document.querySelectorAll(${JSON.stringify(clip)})].map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
            if (!rs.length) return null; const p = ${pad};
            const l = Math.max(0, Math.min(...rs.map(r => r.left)) - p), t = Math.max(0, Math.min(...rs.map(r => r.top)) - p);
            const rr = Math.min(innerWidth, Math.max(...rs.map(r => r.right)) + p), b = Math.min(innerHeight, Math.max(...rs.map(r => r.bottom)) + p);
            return { x: l, y: t, width: rr - l, height: b - t, scale: ${scale} };`)
        : { ...clip, scale };
    let playbackRate = 1; // set by the playbackRate step; `record` uses it to give frames their real-time delays
    let recordings = 0;

    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.enable');
    if (lang) { await send('Network.enable'); await send('Network.setExtraHTTPHeaders', { headers: { 'Accept-Language': lang } }); }

    // Finds the centre of the first visible element matching a selector (and, optionally, containing text,
    // or with `exact` whose whole text is that text, ignoring case and runs of whitespace).
    const centreOf = (selector, text, exact) => evaluate(`
        const els = [...document.querySelectorAll(${JSON.stringify(selector)})]
            .filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })
            .filter(el => ${!text ? 'true'
                : exact ? `el.innerText.replace(/\\s+/g, ' ').trim().toLowerCase() === ${JSON.stringify(String(text).replace(/\s+/g, ' ').trim().toLowerCase())}`
                : `el.innerText.trim().toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`});
        if (!els.length) return null;
        els[0].scrollIntoView({ block: 'nearest' });
        const r = els[0].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
    const mouse = async (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
    const clickAt = async at => {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
        await mouse('mousePressed', at.x, at.y); await mouse('mouseReleased', at.x, at.y);
    };

    // `record`: shoots frames until `duration` ms have passed, or else until its `do` steps (run once the
    // first frame is taken) have finished plus `tail` ms. Frames go to disk as they come, so recordings
    // can run for minutes. Then it saves the animation in each asked `format` (gif, mp4, apng) and
    // <name>-sheet.png (its distinct frames tiled, each with its time).
    const FORMATS = { gif: '.gif', mp4: '.mp4', apng: '.png' };
    const record = async step => {
        const name = step.record, every = step.every ?? 50, max = step.maxFrames ?? 3000;
        const duration = step.duration ?? (step.do ? undefined : 2000);
        const formats = [step.format ?? 'gif'].flat();
        const bad = formats.filter(f => !FORMATS[f]);
        if (bad.length) throw new Error(`unknown record format: ${bad.join(', ')} (use gif, mp4 or apng)`);
        const clip = step.clip ? await clipOf(step.clip, step.pad, step.scale ?? 1)
            : { ...await evaluate(`return { x: 0, y: 0, width: innerWidth, height: innerHeight };`), scale: step.scale ?? 1 };
        if (!clip) throw new Error(`not found: ${step.clip}`);
        const dir = join(profile, `record-${++recordings}`);
        mkdirSync(dir);
        const frames = []; let doing, doneAt, failed = false;
        const t0 = Date.now();
        while (frames.length < max) {
            const el = Date.now() - t0;
            if (failed || (duration !== undefined ? el >= duration : doneAt !== undefined && el >= doneAt + (step.tail ?? 1000))) break;
            const a = Date.now();
            const m = await send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: false, optimizeForSpeed: true });
            if (!m.result?.data) throw new Error(`screenshot failed: ${name} frame ${frames.length + 1}`);
            writeFileSync(join(dir, `${frames.length}.png`), Buffer.from(m.result.data, 'base64'));
            frames.push({ t: (a + Date.now()) / 2 - t0 });
            if (step.do && !doing) {
                doing = (async () => { for (const s of [step.do].flat()) await runStep(s); })();
                doing.then(() => { doneAt = Date.now() - t0; }, () => { failed = true; }); // the failure itself is thrown by `await doing` below
            }
            if (Date.now() < a + every) await sleep(a + every - Date.now());
        }
        const tEnd = Date.now() - t0;
        if (frames.length >= max) console.error(`shots: ${name} stopped at ${max} frames (maxFrames)`);
        await doing;

        // Keep the frames that differ from the one before; times (ms from the first frame) at the app's real speed.
        const scale = playbackRate / (step.speed ?? 1);
        const kept = [], encoders = {}; let prev;
        for (let i = 0; i < frames.length; i++) {
            const { w, h, px } = decodePng(readFileSync(join(dir, `${i}.png`)));
            if (!prev) {
                if (formats.includes('gif')) encoders.gif = gifEncoder(w, h);
                if (formats.includes('apng')) encoders.apng = apngEncoder(w, h);
            }
            const box = prev ? changedBox(prev, px, w, h) : { x: 0, y: 0, w, h };
            if (!box) continue;
            for (const e of Object.values(encoders)) e.add(px, prev, box);
            kept.push(i); prev = px;
        }
        const times = kept.map(i => (frames[i].t - frames[0].t) * scale);
        const lastDelay = Math.max(500, (tEnd - frames[kept.at(-1)].t) * scale);
        const delays = times.map((t, n) => n + 1 < times.length ? times[n + 1] - t : lastDelay);
        const about = `(${kept.length} distinct of ${frames.length} frames, plays ${span(times.at(-1) + lastDelay)})`;
        for (const f of formats) {
            const data = f === 'mp4' ? await encodeMp4(dir, kept, times, lastDelay) : encoders[f].finish(delays, step.loop === true);
            console.log('shot', basename(keep(name + FORMATS[f], data)), about);
        }
        if (step.sheet !== false) console.log('shot', basename(await sheet(name, dir, frames, kept)));
        rmSync(dir, { recursive: true, force: true });
        await sleep(step.wait ?? 300);
    };
    const span = ms => ms < 10000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
    // Opens a second tab on a page, runs fn(tab) and closes it again (the recorded page stays in front).
    const withTab = async (url, ready, fn, size) => {
        const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
        const tab = await connect(t.webSocketDebuggerUrl);
        try {
            if (size) await tab.send('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false });
            await tab.send('Page.navigate', { url });
            if (!await waitUntil(`document.readyState === 'complete' && (${ready})`, 15000, tab.evaluate)) throw new Error(`page did not load: ${url}`);
            return await fn(tab);
        } finally {
            try { tab.sock.close(); } catch { }
            await fetch(`http://127.0.0.1:${port}/json/close/${t.id}`).catch(() => { });
            await send('Page.bringToFront');
        }
    };
    // H.264 through the browser's own encoder (mp4.mjs), at the frames' real times; even sizes, as H.264 needs.
    const encodeMp4 = async (dir, kept, times, lastDelay) => {
        const first = readFileSync(join(dir, '0.png'));
        const w = first.readUInt32BE(16) & ~1, h = first.readUInt32BE(20) & ~1;
        writeFileSync(join(dir, 'encode.html'), ENCODER_PAGE);
        return withTab(pathToFileURL(join(dir, 'encode.html')).href, `typeof window.init === 'function'`, async tab => {
            if (!await tab.evaluate(`return await window.init(${w}, ${h}, ${Math.max(1e6, Math.round(w * h * 4))});`))
                throw new Error('this browser has no H.264 video encoder; record as gif instead');
            const chunks = []; let lastKey = -Infinity;
            for (let n = 0; n < kept.length; n++) {
                const key = times[n] - lastKey >= 2000; // a keyframe every 2 s keeps seeking quick
                if (key) lastKey = times[n];
                const png = readFileSync(join(dir, `${kept[n]}.png`)).toString('base64');
                chunks.push(...await tab.evaluate(`return await window.add(${JSON.stringify(png)}, ${Math.round(times[n] * 1000)}, ${key});`));
            }
            const end = await tab.evaluate(`return await window.finish();`);
            chunks.push(...end.chunks);
            if (chunks.length !== kept.length || chunks.some((c, n) => n && c.ts <= chunks[n - 1].ts)) throw new Error(`unexpected video encoder output for ${kept.length} frames`);
            const ms = times.map(Math.round);
            return muxMp4({
                width: w, height: h, avcC: Buffer.from(end.desc, 'base64'),
                samples: chunks.map((c, n) => ({ data: Buffer.from(c.data, 'base64'), key: c.key, dur: n + 1 < ms.length ? Math.max(1, ms[n + 1] - ms[n]) : Math.round(lastDelay) })),
            });
        });
    };
    // Tiles a recording's distinct frames (at most 24, evenly picked) into one image, rendered in a second tab.
    const sheet = async (name, dir, frames, kept) => {
        const MAX = 24, pick = kept.length <= MAX ? kept : Array.from({ length: MAX }, (_, i) => kept[Math.round(i * (kept.length - 1) / (MAX - 1))]);
        const first = readFileSync(join(dir, '0.png'));
        const w = first.readUInt32BE(16), h = first.readUInt32BE(20);
        const tw = Math.min(w, 480), th = Math.round(h * tw / w), cols = Math.max(1, Math.min(pick.length, Math.floor(1600 / (tw + 16))));
        const at = i => span((frames[i].t - frames[0].t) * playbackRate);
        const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
        writeFileSync(join(dir, 'sheet.html'), `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; background: #fff; }
  #sheet { display: inline-block; padding: 14px; background: #f4f4f5; font: 14px/1.35 'Segoe UI', system-ui, sans-serif; color: #27272a; }
  h1 { font-size: 14px; margin: 0 0 12px; font-weight: 600; } h1 span { font-weight: 400; color: #52525b; }
  .grid { display: grid; grid-template-columns: repeat(${cols}, ${tw}px); gap: 14px 16px; }
  figure { margin: 0; } figcaption { margin-bottom: 4px; font-size: 13px; color: #52525b; } figcaption b { color: #27272a; }
  img { display: block; box-shadow: 0 0 0 1px #d4d4d8; }
</style><div id="sheet"><h1>${esc(name)} <span>· ${kept.length} distinct of ${frames.length} frames over ${at(frames.length - 1)}${pick.length < kept.length ? `, ${pick.length} shown` : ''}${playbackRate !== 1 ? ` · times at normal speed (recorded at ×${playbackRate})` : ''}</span></h1>
<div class="grid">${pick.map(i => `<figure><figcaption><b>#${kept.indexOf(i) + 1}</b> · ${at(i)}</figcaption><img src="${i}.png" width="${tw}"></figure>`).join('')}</div></div>`);
        return withTab(pathToFileURL(join(dir, 'sheet.html')).href, `[...document.images].every(i => i.complete && i.naturalWidth)`, async tab => {
            const clip = await tab.evaluate(`const r = document.getElementById('sheet').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height, scale: 1 };`);
            const m = await tab.send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true });
            if (!m.result?.data) throw new Error(`screenshot failed: ${name}-sheet`);
            return keep(name + '-sheet.png', Buffer.from(m.result.data, 'base64'));
        }, { width: cols * (tw + 16) + 60, height: Math.ceil(pick.length / cols) * (th + 40) + 120 });
    };

    // Tiles the run's stills into contact sheets at most SIDE px wide and high, so one image shows many.
    const contactSheets = async () => {
        const SIDE = 1560, GAP = 12, LABEL = 22, half = (SIDE - 3 * GAP) / 2, sheets = [];
        let page, x = GAP, y = GAP, rowH = 0;
        for (const file of [...new Set(stills)]) {
            const b = readFileSync(file), w0 = b.readUInt32BE(16), h0 = b.readUInt32BE(20);
            const k = Math.min(1, half / w0, (SIDE - 2 * GAP - LABEL) / h0), w = Math.round(w0 * k), h = Math.round(h0 * k) + LABEL;
            if (x > GAP && x + w + GAP > SIDE) { x = GAP; y += rowH + GAP; rowH = 0; }
            if (!page || y + h + GAP > SIDE) { sheets.push(page = { tiles: [], w: 0, h: 0 }); x = GAP; y = GAP; rowH = 0; }
            page.tiles.push({ file, x, y, w });
            x += Math.max(w, 160) + GAP; rowH = Math.max(rowH, h);
            page.w = Math.max(page.w, x); page.h = Math.max(page.h, y + rowH + GAP);
        }
        const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
        for (const [i, s] of sheets.entries()) {
            const html = join(profile, `contact-${i}.html`);
            writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>body { margin: 0; background: #e4e4e7; font: 600 13px/${LABEL}px 'Segoe UI', system-ui, sans-serif; color: #18181b; }
  div { position: absolute; white-space: nowrap; } img { display: block; }</style>${s.tiles.map(t => `<div style="left:${t.x}px;top:${t.y}px">${esc(basename(t.file, '.png'))}<img src="${pathToFileURL(t.file).href}" width="${t.w}"></div>`).join('')}`);
            const out = join(dirname(resolve(scenarioArg)), `${basename(scenarioArg).replace(/\.\w+$/, '')}-sheet${sheets.length > 1 ? `-${i + 1}` : ''}.png`);
            await withTab(pathToFileURL(html).href, `[...document.images].every(i => i.complete && i.naturalWidth)`, async tab => {
                const m = await tab.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: s.w, height: s.h, scale: 1 } });
                if (!m.result?.data) throw new Error('screenshot failed: contact sheet');
                writeFileSync(out, Buffer.from(m.result.data, 'base64'));
            }, { width: s.w, height: s.h });
            console.log(`sheet ${out} (${s.tiles.length} shots)`);
        }
    };

    const runStep = async step => {
        if (step.nav) {
            await send('Page.navigate', { url: /^[a-z]+:/i.test(step.nav) ? step.nav : base + step.nav });
            if (!await waitUntil(step.ready ?? ready, step.timeout ?? 30000)) console.error('shots: page not ready after', step.timeout ?? 30000, 'ms:', step.nav);
            await sleep(step.settle ?? 1500);
        } else if (step.url) {
            await send('Page.navigate', { url: step.url });
            await sleep(step.settle ?? 1500);
        } else if (step.click) {
            const at = await centreOf(step.click, step.text, step.exact);
            if (!at) throw new Error(`not found: ${step.click} ${step.text ?? ''}`);
            await clickAt(at);
            await sleep(step.wait ?? 600);
        } else if (step.fill) {
            // Sets an input's value the way frameworks notice (native setter + input/change + blur). The value is never logged.
            const ok = await evaluate(`
                const el = [...document.querySelectorAll(${JSON.stringify(step.fill)})].find(e => e.getBoundingClientRect().width > 0) ?? document.querySelector(${JSON.stringify(step.fill)});
                if (!el) return false;
                el.focus();
                const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
                Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(String(step.value ?? ''))});
                el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
                el.blur(); return true;`);
            if (!ok) throw new Error(`not found: ${step.fill}`);
            await sleep(step.wait ?? 300);
        } else if (step.type !== undefined) {
            // Types into the focused element like a keyboard would (click/focus it first).
            await send('Input.insertText', { text: String(step.type) });
            await sleep(step.wait ?? 300);
        } else if (step.drag) {
            // From window.__start to window.__end (set by an earlier eval), in steps; shoot mid-way if asked.
            const { s, e } = await evaluate(`return { s: window.__start, e: window.__end };`);
            await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: s.x, y: s.y });
            await mouse('mousePressed', s.x, s.y);
            const n = step.steps ?? 20;
            for (let i = 1; i <= n; i++) {
                const x = s.x + (e.x - s.x) * i / n, y = s.y + (e.y - s.y) * i / n;
                await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
                await sleep(40);
            }
            await sleep(500);
            if (step.midShot) console.log('shot', basename(await save(step.midShot)));
            if (!step.hold) await mouse('mouseReleased', e.x, e.y);
            await sleep(step.wait ?? 1200);
        } else if (step.release) {
            const { e } = await evaluate(`return { e: window.__end };`);
            await mouse('mouseReleased', e.x, e.y);
            await sleep(step.wait ?? 600);
        } else if (step.playbackRate) {
            await send('Animation.enable');
            await send('Animation.setPlaybackRate', { playbackRate: step.playbackRate });
            playbackRate = step.playbackRate;
        } else if (step.colorScheme) {
            // Emulates the OS/browser colour scheme ('dark' | 'light') for prefers-color-scheme; stays until changed.
            await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: step.colorScheme }] });
            await sleep(step.wait ?? 100);
        } else if (step.clickBurst) {
            // Clicks, then shoots `count` frames `every` ms apart (named <clickBurst>-1..n).
            const at = await centreOf(step.target, step.text, step.exact);
            if (!at) throw new Error(`not found: ${step.target} ${step.text ?? ''}`);
            const clip = step.clip ? { ...step.clip, scale: step.scale ?? 1 } : undefined;
            await clickAt(at);
            const t0 = Date.now();
            for (let i = 1; i <= step.count; i++) {
                const due = t0 + (i - 1) * step.every;
                if (Date.now() < due) await sleep(due - Date.now());
                await save(`${step.clickBurst}-${i}`, clip);
                console.log('frame', i, Date.now() - t0, 'ms');
            }
            await sleep(step.wait ?? 600);
        } else if (step.waitFor) {
            if (!await waitUntil(`document.querySelector(${JSON.stringify(step.waitFor)})`, step.timeout ?? 7500)) throw new Error(`never appeared: ${step.waitFor}`);
            await sleep(step.wait ?? 400);
        } else if (step.until) {
            // Waits for a JS condition (e.g. a modal closed, a row's text changed) instead of a fixed sleep.
            if (!await waitUntil(step.until, step.timeout ?? 15000)) throw new Error(`condition never true: ${step.until}`);
            await sleep(step.wait ?? 300);
        } else if (step.key) {
            const codes = { Escape: 27, F6: 117, Tab: 9, Enter: 13, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Backspace: 8, Delete: 46, Space: 32 };
            const text = { Enter: '\r', Space: ' ' }[step.key]; // Enter needs text "\r" to activate buttons
            const modifiers = (step.alt ? 1 : 0) | (step.ctrl ? 2 : 0) | (step.shift ? 8 : 0);
            const key = step.key === 'Space' ? ' ' : step.key;
            await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: step.key, windowsVirtualKeyCode: codes[step.key] ?? 0, modifiers, ...(text ? { text } : {}) });
            await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: step.key, windowsVirtualKeyCode: codes[step.key] ?? 0, modifiers });
            await sleep(step.wait ?? 400);
        } else if (step.hover) {
            const at = await centreOf(step.hover, step.text, step.exact);
            if (at) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
            await sleep(step.wait ?? 300);
        } else if (step.eval) {
            const v = await evaluate(step.eval);
            if (v !== undefined) console.log(step.label ?? 'eval', JSON.stringify(v));
            await sleep(step.wait ?? 300);
        } else if (step.shot) {
            const clip = step.clip ? await clipOf(step.clip, step.pad) : undefined;
            console.log('shot', basename(await save(step.shot, clip)));
        } else if (step.record) {
            await record(step);
        } else if (step.wait) {
            await sleep(step.wait);
        } else {
            throw new Error(`unknown step: ${JSON.stringify(step)}`);
        }
    };
    for (const step of steps) await runStep(step);

    const empty = shots.filter(f => statSync(f).size === 0);
    if (empty.length) throw new Error(`empty screenshot(s): ${empty.join(', ')}`);
    if (!noSheet && new Set(stills).size > 1) await contactSheets().catch(e => console.error('shots: no contact sheet:', e.message));
    console.log(`shots: ${shots.length} file(s) in ${outDir}`);
} finally {
    try { ws?.close(); } catch { }
    await cleanup();
}
// Exit explicitly: a lingering socket or timer must never keep node (and so the run) alive.
process.exit(process.exitCode ?? 0);
