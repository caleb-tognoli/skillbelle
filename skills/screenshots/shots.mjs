// Shared screenshot runner for every agent session (skill: screenshots, SKILL.md next to this file).
//
//   node shots.mjs <scenario.mjs> <outDir> [baseUrl]
//
// Drives a fresh headless Edge over CDP with a throwaway profile, runs the scenario's steps and
// saves PNGs into outDir. See SKILL.md for the scenario format and the step reference.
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
import { join, basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [scenarioArg, outArg, baseArg] = process.argv.slice(2);
if (!scenarioArg || !outArg) {
    console.error('usage: node shots.mjs <scenario.mjs> <outDir> [baseUrl]');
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
const shots = [];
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

    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    let id = 0; const pending = new Map();
    ws.addEventListener('message', e => {
        const m = JSON.parse(e.data);
        if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
        // Never let a dialog (alert/confirm/beforeunload) block the run.
        else if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
    });
    const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const evaluate = async expr => {
        const m = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
        if (m.result?.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails.exception?.description ?? m.result.exceptionDetails));
        return m.result?.result?.value;
    };
    const waitUntil = async (expr, timeout = 10000) => {
        const end = Date.now() + timeout;
        while (Date.now() < end) { if (await evaluate(`return !!(${expr});`).catch(() => false)) return true; await sleep(150); }
        return false;
    };
    const save = async (name, clip) => {
        const m = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}), captureBeyondViewport: false });
        if (!m.result?.data) throw new Error(`screenshot failed: ${name}`);
        const file = join(outDir, name + '.png');
        writeFileSync(file, Buffer.from(m.result.data, 'base64'));
        shots.push(file);
        return file;
    };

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

    for (const step of steps) {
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
            if (step.midShot) console.log('shot', await save(step.midShot));
            if (!step.hold) await mouse('mouseReleased', e.x, e.y);
            await sleep(step.wait ?? 1200);
        } else if (step.release) {
            const { e } = await evaluate(`return { e: window.__end };`);
            await mouse('mouseReleased', e.x, e.y);
            await sleep(step.wait ?? 600);
        } else if (step.playbackRate) {
            await send('Animation.enable');
            await send('Animation.setPlaybackRate', { playbackRate: step.playbackRate });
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
            const clip = step.clip ? (typeof step.clip === 'string'
                // The union of every visible match (a comma list unites several things).
                ? await evaluate(`const rs = [...document.querySelectorAll(${JSON.stringify(step.clip)})].map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
                    if (!rs.length) return null; const p = ${step.pad ?? 8};
                    const l = Math.max(0, Math.min(...rs.map(r => r.left)) - p), t = Math.max(0, Math.min(...rs.map(r => r.top)) - p);
                    const rr = Math.min(innerWidth, Math.max(...rs.map(r => r.right)) + p), b = Math.min(innerHeight, Math.max(...rs.map(r => r.bottom)) + p);
                    return { x: l, y: t, width: rr - l, height: b - t, scale: 1 };`)
                : { ...step.clip, scale: 1 }) : undefined;
            console.log('shot', await save(step.shot, clip));
        } else if (step.wait) {
            await sleep(step.wait);
        } else {
            throw new Error(`unknown step: ${JSON.stringify(step)}`);
        }
    }

    const empty = shots.filter(f => statSync(f).size === 0);
    if (empty.length) throw new Error(`empty screenshot(s): ${empty.join(', ')}`);
    console.log(`shots: ${shots.length} file(s) in ${outDir}`);
} finally {
    try { ws?.close(); } catch { }
    await cleanup();
}
// Exit explicitly: a lingering socket or timer must never keep node (and so the run) alive.
process.exit(process.exitCode ?? 0);
