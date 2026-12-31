// Machine-wide gate for heavy commands, for the loadgate skill (SKILL.md next to this file).
// Sessions wrap heavy work with `run`; the gate starts it at once when nothing gated is running,
// and otherwise only when its declared demand fits beside the running work and the live load allows.
//
//   node loadgate.mjs run [--as <preset>] [--cpu %] [--ram GB] [--gpu %] [--disk %] [--exclusive]
//                         [--est <min>] [--label <text>] [--priority <n>] [--pass-overs <n>|null] [--max-wait <min>]
//                         [--timeout <min>] [--until port:<n>|url:<url>|log:<text>] [--ready-timeout <min>] [--log <file>]
//                         -- <program> <arg>...  |  -- "<shell command line>"
//   node loadgate.mjs set <id>... [--as <preset>] [--cpu %] [--ram GB] [--gpu %] [--disk %] [--est <min>] [--label <text>]
//                         [--priority <n>] [--pass-overs <n>|null] [--timeout <min>] [--any]
//   node loadgate.mjs cancel <id>... [--any]
//   node loadgate.mjs status [--mine] [--json]
//   node loadgate.mjs page
//   node loadgate.mjs history [<text>] [--limit <n>] [--all]
//   node loadgate.mjs config [--set <key>=<value> ...] [--reset]
//
// State lives in $SKILLBELLE_HOME/loadgate/ (else ~/skillbelle/loadgate/). Node 18+, no dependencies.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, statSync, appendFileSync, openSync, closeSync } from 'node:fs';
import { homedir, cpus, totalmem, freemem, platform } from 'node:os';
import { join, resolve, dirname, basename, extname, delimiter } from 'node:path';
import { connect } from 'node:net';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const WIN = platform() === 'win32';
const HOME = process.env.SKILLBELLE_HOME ? resolve(process.env.SKILLBELLE_HOME) : join(homedir(), 'skillbelle');
const DIR = join(HOME, 'loadgate');
const CONFIG = join(DIR, 'config.json'), STATE = join(DIR, 'state.json'), HISTORY = join(DIR, 'history.jsonl'), LOCK = join(DIR, 'state.lock');
const RES = ['cpu', 'ram', 'gpu', 'disk'];
const TICK_MS = 2000, UNKNOWN_EST_MIN = 10, HISTORY_MAX_KB = 1024, PASS_OVERS = 3, BUSY_LIMIT_MS = 10 * 60000;
const PAGE_PORT = 47800, PAGE_IDLE_MS = 60 * 60000;
const EXIT_MAX_WAIT = 75, EXIT_SLEPT = 76, EXIT_CANCELLED = 77, EXIT_STOPPED = 124;
// When a run is stopped: at `timesEstimate` times its estimate but at least `extraMinutes` past it, or at `noEstimateMinutes`.
const STOP_AFTER = { timesEstimate: 4, extraMinutes: 10, noEstimateMinutes: 240 };

const PRESETS = {
    low: { cpu: 20, ram: 1, gpu: 0, disk: 10 },
    mid: { cpu: 40, ram: 1.5, gpu: 0, disk: 20 },
    high: { cpu: 75, ram: 2.5, gpu: 0, disk: 30 },
    gpu: { cpu: 20, ram: 2, gpu: 80, disk: 10 },
    disk: { cpu: 10, ram: 1, gpu: 0, disk: 70 },
};
// Presets of earlier versions: still accepted, no longer listed.
const OLD_PRESETS = {
    build: { cpu: 50, ram: 2, gpu: 0, disk: 30 },
    test: { cpu: 40, ram: 1.5, gpu: 0, disk: 20 },
    e2e: { cpu: 40, ram: 2.5, gpu: 30, disk: 20 },
    host: { cpu: 30, ram: 1.5, gpu: 0, disk: 20 },
    io: { cpu: 10, ram: 1, gpu: 0, disk: 70 },
    timed: { cpu: 100, ram: 2, gpu: 0, disk: 0, exclusive: true },
};

// ---------- small helpers ----------
const log = msg => process.stderr.write(`loadgate: ${msg}\n`);
const die = (msg, code = 2) => { log(msg); process.exit(code); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const now = () => Date.now();
const round1 = n => Math.round(n * 10) / 10;
const fmtMin = ms => {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.round(s / 60);
    return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
};
// Local time of day, with the weekday when it isn't today.
const clock = ms => {
    const d = new Date(ms), p = n => String(n).padStart(2, '0');
    const day = d.toDateString() === new Date().toDateString() ? '' : `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} `;
    return `${day}${p(d.getHours())}:${p(d.getMinutes())}`;
};
const demandText = d => d.exclusive ? 'exclusive' : RES.map(r => `${r} ${d[r]}`).join(' ');
const alive = pid => {
    if (!pid) return false;
    try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};
// A file another program keeps open (a reader, a virus scanner), or a lock that stays taken. The caller tries again later.
class Busy extends Error {}
// A value the user gave that can't be used; the message says why.
class Invalid extends Error {}
// Runs `fn` until it works, for about a second, so a lock held meanwhile never looks stale.
const retryIO = (what, fn) => {
    for (let i = 0; ; i++) {
        try { return fn(); }
        catch (e) {
            if (i >= 50) throw Object.assign(new Busy(`can't ${what}: ${e.message}`), { corrupt: e instanceof SyntaxError });
            spinWait(20);
        }
    }
};
// Only a missing file reads as null; one that can't be read throws Busy.
const readText = file => { try { return readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const readJson = file => retryIO(`read ${file}`, () => JSON.parse(readText(file) ?? 'null'));
const writeJson = (file, data) => replaceFile(file, JSON.stringify(data, null, 2));
const replaceFile = (file, text) => {
    const tmp = `${file}.${process.pid}.tmp`;
    try { retryIO(`write ${file}`, () => { writeFileSync(tmp, text); renameSync(tmp, file); }); }
    catch (e) { try { rmSync(tmp, { force: true }); } catch { /* removed by a later run */ } throw e; }
};
// Temp files left by processes that died while writing.
function removeOldTemps() {
    for (const f of readdirSafe(DIR)) {
        const m = /\.(\d+)\.tmp$/.exec(f);
        if (m && !alive(Number(m[1]))) { try { rmSync(f, { force: true }); } catch { /* in use */ } }
    }
}
const readdirSafe = d => { try { return readdirSync(d).map(f => join(d, f)); } catch { return []; } };
function spinWait(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

// Counts only the time the machine was awake: a tick that comes far too late means it slept in between.
class AwakeClock {
    constructor() { this.start = this.last = now(); this.slept = 0; }
    // `late` is the longest gap that can be normal here: short after a timer, longer after work that may wait for the lock.
    tick(late = 10000) {
        const t = now(), gap = t - this.last;
        this.last = t;
        if (gap > late) this.slept += gap;
    }
    elapsed() { return now() - this.start - this.slept; }
}
// Time `e` has been running, or waiting, without the time its machine slept.
const elapsed = e => now() - (e.state === 'running' ? e.startedAt : e.enqueuedAt) - (e.slept ?? 0);

// ---------- args ----------
function parseArgs(argv, flags = []) {
    const opts = { set: [] }, pos = [];
    let rest = null;
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--') { rest = argv.slice(i + 1); break; }
        if (a.startsWith('--')) {
            const k = a.slice(2);
            if (flags.includes(k)) opts[k] = true;
            else if (k === 'set') opts.set.push(argv[++i]);
            else opts[k] = argv[++i];
        } else pos.push(a);
    }
    return { opts, pos, rest };
}
// The queue options given, as entry fields. Higher priority goes first; passOvers null is unlimited.
function queueOptions(opts) {
    const out = {};
    if ('priority' in opts) {
        out.priority = /^[+-]?\d+$/.test(opts.priority ?? '') ? Number(opts.priority) : NaN;
        if (!Number.isSafeInteger(out.priority)) die('--priority must be a whole number; higher goes first, negative can wait');
    }
    if ('pass-overs' in opts) {
        out.passOvers = opts['pass-overs'] === 'null' ? null : /^\d+$/.test(opts['pass-overs'] ?? '') ? Number(opts['pass-overs']) : NaN;
        if (!validPassOvers(out.passOvers)) die('--pass-overs must be a whole number from 0, or null for unlimited');
    }
    return out;
}
const validPassOvers = n => n === null || (Number.isSafeInteger(n) && n >= 0);
// A number given as an option or in a page field; NaN for anything else, an empty value too.
const toNumber = v => typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
const MINUTES = { est: 'the estimate', timeout: 'the stop limit' };
function toMinutes(value, name) {
    const n = toNumber(value);
    if (!(n > 0 && n < Infinity)) throw new Invalid(`${MINUTES[name] ?? `--${name}`} must be more than 0 minutes`);
    return n;
}
// The minutes given with --<name>, or null without it.
const minutesOption = (opts, name) => name in opts ? toMinutes(opts[name], name) : null;

// ---------- config, lock, state ----------
function detect() {
    return { cores: cpus().length, ramGB: round1(totalmem() / 2 ** 30), os: platform(), at: new Date().toISOString() };
}
function defaultConfig() {
    const hw = detect();
    return {
        capacity: { cpu: 100, ram: hw.ramGB, gpu: 100, disk: 100 },
        passOvers: PASS_OVERS,
        settleSeconds: 30,
        stopAfter: STOP_AFTER,
        keepAwake: true,
        historyMaxKB: HISTORY_MAX_KB,
        presets: PRESETS,
        detected: hw,
    };
}
function loadConfig() {
    mkdirSync(DIR, { recursive: true });
    if (!existsSync(CONFIG)) {
        const cfg = defaultConfig();
        writeJson(CONFIG, cfg);
        log(`created the machine config ${CONFIG} (${cfg.detected.cores} cores, ${cfg.detected.ramGB} GB RAM). Change it with "loadgate.mjs config --set <key>=<value>".`);
        return cfg;
    }
    const cfg = readJson(CONFIG) ?? defaultConfig();
    cfg.presets = { ...PRESETS, ...(cfg.presets ?? {}) };
    // Earlier versions wrote their presets into the config: keep only those the user changed.
    for (const n in OLD_PRESETS) if (JSON.stringify(cfg.presets[n]) === JSON.stringify(OLD_PRESETS[n])) delete cfg.presets[n];
    if (!validPassOvers(cfg.passOvers)) cfg.passOvers = PASS_OVERS;
    if (!(cfg.historyMaxKB > 0)) cfg.historyMaxKB = HISTORY_MAX_KB;
    cfg.stopAfter = { ...STOP_AFTER, ...cfg.stopAfter };
    for (const k in STOP_AFTER) if (!(cfg.stopAfter[k] > 0)) cfg.stopAfter[k] = STOP_AFTER[k];
    cfg.keepAwake ??= true;
    cfg.capacity = { ...defaultConfig().capacity, ...(cfg.capacity ?? {}) };
    return cfg;
}

// On Windows, taking the lock while its last holder's delete is still finishing fails with one of these, not EEXIST.
const LOCK_TAKEN = WIN ? ['EEXIST', 'EPERM', 'EACCES', 'EBUSY'] : ['EEXIST'];
function lock() {
    const start = now();
    // Stale once this process has seen the same lock for 10 s of its own waiting; by the file's age, every lock looks stale after a sleep.
    let seen = null, waits = 0;
    for (;;) {
        try { mkdirSync(LOCK); return; }
        catch (e) {
            if (!LOCK_TAKEN.includes(e.code)) throw e;
            try {
                const at = statSync(LOCK).mtimeMs;
                if (at !== seen) { seen = at; waits = 0; }
                else if (++waits > 400) rmSync(LOCK, { recursive: true, force: true });
            } catch { /* gone */ }
            if (now() - start > 30000) throw new Busy(`can't take ${LOCK} (${e.code})`);
            spinWait(25);
        }
    }
}
const unlock = () => { try { rmSync(LOCK, { recursive: true, force: true }); } catch { /* already gone */ } };
// Applies `fn` to the state. Throws Busy when the state can't be read or written; then nothing has changed,
// and the caller must not act on what `fn` decided.
function withState(fn) {
    lock();
    try {
        let st;
        try { st = readJson(STATE); }
        catch (e) {
            if (!e.corrupt) throw e;
            // Readable but not JSON, so waiting can't help: set it aside. Waiting requests add themselves again.
            retryIO(`move ${STATE}`, () => renameSync(STATE, `${STATE}.corrupt`));
            log(`${STATE} was damaged; moved it to ${STATE}.corrupt and started a new queue`);
        }
        st ??= { entries: [] };
        st.entries ??= [];
        const before = JSON.stringify(st);
        reap(st);
        const out = fn(st);
        if (JSON.stringify(st) !== before) writeJson(STATE, st);
        return out;
    } finally { unlock(); }
}
// For changes that must land: tries until the state is free again.
async function untilSaved(fn) {
    for (;;) {
        try { return withState(fn); }
        catch (e) { if (!(e instanceof Busy)) throw e; await sleep(TICK_MS); }
    }
}
// For work that comes round again anyway: undefined when the state is busy.
function skipBusy(fn) { try { return fn(); } catch (e) { if (!(e instanceof Busy)) throw e; } }
function readState() {
    const st = readJson(STATE) ?? { entries: [] };
    st.entries ??= [];
    reap(st);
    return st;
}
// An entry lives while its wrapper or its command does.
function reap(st) { st.entries = st.entries.filter(e => alive(e.pid) || alive(e.childPid)); }

// Highest priority first, then first come, first served. Requests queued by a version without priorities decide for
// themselves by age alone, so while one waits, negative counts as 0: else each side could wait for the other to start.
const queuedByOldVersion = e => e.priority === undefined;
function order(st) {
    const waiting = st.entries.filter(e => e.state === 'waiting');
    const lowest = waiting.some(queuedByOldVersion) ? 0 : -Infinity;
    const rank = e => Math.max(e.priority ?? 0, lowest);
    return waiting.sort((a, b) => rank(b) - rank(a) || a.enqueuedAt - b.enqueuedAt);
}
// How many requests behind `e` in the queue may start before it.
const passLimit = (e, cfg) => (e.passOvers === undefined ? cfg.passOvers : e.passOvers) ?? Infinity;
const running = st => st.entries.filter(e => e.state === 'running');

// ---------- live load ----------
function cpuTimes() {
    let idle = 0, total = 0;
    for (const c of cpus()) { for (const v of Object.values(c.times)) total += v; idle += c.times.idle; }
    return { idle, total, at: now() };
}
class CpuMeter {
    constructor() { this.samples = [cpuTimes()]; }
    tick() { this.samples.push(cpuTimes()); this.samples = this.samples.filter(s => now() - s.at < 15000); }
    // Idle % over the last ~10 s; null until there are 4 s of samples.
    idle() {
        const last = this.samples.at(-1), first = this.samples.find(s => last.at - s.at <= 10000) ?? this.samples[0];
        if (last.at - first.at < 4000) return null;
        return round1(100 * (last.idle - first.idle) / Math.max(1, last.total - first.total));
    }
}
function freeRamGB() {
    if (platform() === 'linux') {
        try {
            const m = /MemAvailable:\s+(\d+)/.exec(readFileSync('/proc/meminfo', 'utf8'));
            if (m) return round1(Number(m[1]) / 2 ** 20);
        } catch { /* fall back */ }
    }
    return round1(freemem() / 2 ** 30);
}
// GPU and disk busy % on Windows, written into the state by one shared sampler process.
const freshReadings = st => (st.readings && now() - st.readings.at < 20000) ? st.readings : null;
function ensureSampler(st) {
    if (!WIN || alive(st.sampler?.pid)) return;
    st.sampler = { pid: spawnHelper('_sample'), startedAt: now() };
}
// A background process all requests share. It starts in the home folder, so it never keeps a project folder in use.
function spawnHelper(name) {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), name], { detached: true, stdio: 'ignore', windowsHide: true, cwd: homedir() });
    child.unref();
    return child.pid;
}
async function sampler() {
    const ps = [
        "$ErrorActionPreference='SilentlyContinue'; $inv=[Globalization.CultureInfo]::InvariantCulture",
        "Get-Counter -Counter '\\GPU Engine(*)\\Utilization Percentage','\\PhysicalDisk(_Total)\\% Idle Time' -SampleInterval 3 -Continuous | ForEach-Object {",
        "  $g=@{}; $d=$null",
        "  foreach($s in $_.CounterSamples){ if($s.Path -like '*physicaldisk*'){ $d=$s.CookedValue } elseif($s.InstanceName -match 'engtype_(.+)$'){ $t=$matches[1]; $g[$t]=[double]$g[$t]+$s.CookedValue } }",
        "  $gm=0; foreach($v in $g.Values){ if($v -gt $gm){ $gm=$v } }",
        "  $db= if($d -ne $null){ 100-$d } else { -1 }",
        "  [Console]::Out.WriteLine([string]::Format($inv,'{0:0.0} {1:0.0}',[Math]::Min(100,$gm),$db)); [Console]::Out.Flush() }",
    ].join('\n');
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    let buf = '', idleSince = null;
    const stop = () => { try { child.kill(); } catch { /* gone */ } process.exit(0); };
    child.on('exit', stop);
    child.stdout.on('data', d => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const [g, k] = buf.slice(0, i).trim().split(/\s+/).map(Number);
            buf = buf.slice(i + 1);
            if (Number.isNaN(g)) continue;
            skipBusy(() => withState(st => { st.readings = { gpu: g, disk: k < 0 ? null : k, at: now() }; }));
        }
    });
    for (;;) {
        await sleep(5000);
        const st = skipBusy(readState);
        if (!st) continue;
        if (st.sampler?.pid !== process.pid) stop();
        const needed = order(st).length > 0;
        idleSince = needed ? null : (idleSince ?? now());
        if (idleSince && now() - idleSince > 60000) {
            skipBusy(() => { withState(s => { if (s.sampler?.pid === process.pid) delete s.sampler; }); stop(); });
        }
    }
}

// ---------- keeping the machine awake ----------
// One shared process holds off idle sleep while anything gated runs or waits. It lives in the state as `awake`:
// its pid, when it last reported, and `hold`: starting, held, battery or unavailable.
const keeperLives = st => alive(st.awake?.pid) && now() - st.awake.at < 90000;
const keepAwakeOn = () => skipBusy(() => readJson(CONFIG))?.keepAwake !== false;
function ensureKeeper(st) {
    if (keeperLives(st) || !keepAwakeOn()) return;
    st.awake = { pid: spawnHelper('_awake'), at: now(), hold: 'starting' };
}
// Windows: a power request, as SetThreadExecutionState makes but with a name in "powercfg /requests". It ends with its process,
// and the process ends when its stdin closes, so nothing is left when the keeper dies.
const WIN_HOLD = `
$ErrorActionPreference='Stop'
Add-Type -Namespace Loadgate -Name Power -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct Reason { public uint Version; public uint Flags; public string Text; }
[StructLayout(LayoutKind.Sequential)] public struct Status { public byte Ac, Battery, Percent, Saver; public uint Life, Full; }
[DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern IntPtr PowerCreateRequest(ref Reason r);
[DllImport("kernel32.dll", SetLastError=true)] public static extern bool PowerSetRequest(IntPtr h, int type);
[DllImport("kernel32.dll", SetLastError=true)] public static extern bool PowerClearRequest(IntPtr h, int type);
[DllImport("kernel32.dll")] public static extern bool GetSystemPowerStatus(out Status s);
'@
$r=New-Object Loadgate.Power+Reason; $r.Flags=1; $r.Text='loadgate: gated work is running or waiting'
$h=[Loadgate.Power]::PowerCreateRequest([ref]$r)
$s=New-Object Loadgate.Power+Status
$end=[Console]::OpenStandardInput().ReadAsync((New-Object byte[] 1),0,1)
$held=$null
do {
  [void][Loadgate.Power]::GetSystemPowerStatus([ref]$s)
  $want=$s.Ac -ne 0
  if($want -ne $held){
    if($want){ if(-not [Loadgate.Power]::PowerSetRequest($h,1)){ exit 1 } } elseif($held){ [void][Loadgate.Power]::PowerClearRequest($h,1) }
    $held=$want
    [Console]::Out.WriteLine($(if($held){'held'}else{'battery'})); [Console]::Out.Flush()
  }
} until($end.Wait(5000))`;
// Elsewhere: a command that holds while it runs, and ends when the keeper does.
const UNIX_HOLD = platform() === 'darwin' ? ['caffeinate', '-i', '-w', String(process.pid)]
    : ['systemd-inhibit', '--what=idle', '--who=loadgate', '--why=gated work is running or waiting', '--mode=block', 'cat'];
function onMains() {
    if (platform() === 'darwin') return !/'Battery Power'/.test(spawnSync('pmset', ['-g', 'batt'], { encoding: 'utf8' }).stdout ?? '');
    const read = (dir, f) => { try { return readFileSync(join(dir, f), 'utf8').trim(); } catch { return ''; } };
    const supplies = readdirSafe('/sys/class/power_supply');
    const mains = supplies.filter(d => read(d, 'type') === 'Mains');
    return mains.length ? mains.some(d => read(d, 'online') === '1') : !supplies.some(d => read(d, 'status') === 'Discharging');
}
async function keeper() {
    let hold = 'starting', holder = null, saved = null, savedAt = 0, idleSince = null;
    const letGo = () => { const h = holder; holder = null; if (h) { h.stdin.end(); if (!WIN) h.kill(); } };
    const stop = () => { letGo(); process.exit(0); };
    const start = (file, args) => {
        const h = holder = spawn(file, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
        // A holder that worked and died is started again, with a new keeper; one that never worked isn't.
        const ended = () => { if (holder !== h) return; if (WIN && hold !== 'starting') process.exit(1); holder = null; hold = 'unavailable'; };
        h.on('error', ended); h.on('exit', ended); h.stdin.on('error', () => { /* it has ended */ });
        return h;
    };
    if (WIN) start('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_HOLD]).stdout.on('data', d => { hold = String(d).trim().split(/\s+/).at(-1); });
    for (;;) {
        if (!WIN && hold !== 'unavailable') {
            const want = onMains();
            if (want && !holder) start(UNIX_HOLD[0], UNIX_HOLD.slice(1));
            if (!want) letGo();
            hold = want ? 'held' : 'battery';
        }
        await sleep(TICK_MS);
        const st = skipBusy(readState);
        if (!st) continue;
        if (st.awake?.pid !== process.pid) stop();
        idleSince = st.entries.length ? null : (idleSince ?? now());
        // A minute's grace: the session that ran the last job may be about to queue the next.
        if ((idleSince && now() - idleSince > 60000) || !keepAwakeOn()) {
            skipBusy(() => { withState(s => { if (s.awake?.pid === process.pid) delete s.awake; }); stop(); });
        } else if (hold !== saved || now() - savedAt > 30000) {
            skipBusy(() => { withState(s => { if (s.awake?.pid === process.pid) Object.assign(s.awake, { hold, at: now() }); }); saved = hold; savedAt = now(); });
        }
    }
}
function awakeText(st, cfg) {
    if (!cfg.keepAwake) return 'not kept awake (keepAwake is off in the config)';
    if (!keeperLives(st)) return 'not kept awake';
    return { held: 'kept awake', battery: 'not kept awake (on battery)', unavailable: 'not kept awake (no way to do it found here)' }[st.awake.hold] ?? 'about to be kept awake';
}

// ---------- what a request declares ----------
const resourceName = r => r === 'disk' ? 'disk' : r.toUpperCase();
// The figures of preset `name`, or null if there is none.
function presetFigures(name, cfg) {
    const p = { ...OLD_PRESETS[name], ...cfg.presets[name] };
    return Object.keys(p).length ? p : null;
}
// The demand `given` as options or page fields: all figures of preset `as`, if given, and over them the single ones,
// capped to the machine.
function givenDemand(given, cfg) {
    const preset = 'as' in given ? presetFigures(given.as, cfg) : {};
    if (!preset) throw new Invalid(`unknown preset "${given.as}"; known: ${Object.keys(cfg.presets).join(', ')}`);
    const out = { ...preset };
    for (const r of RES) {
        if (r in given) out[r] = toNumber(given[r]);
        else if (!('as' in given)) continue;
        if (!(out[r] >= 0)) throw new Invalid(`${resourceName(r)} must be a number from 0`);
        out[r] = Math.min(out[r], cfg.capacity[r]);
    }
    return out;
}
// The label of a request: the one given, or its command when that is empty.
const labelText = (label, command) => [label ?? '', command].map(t => t.replace(/\s+/g, ' ').trim().slice(0, 60)).find(Boolean) ?? '';
// The preset, and the figures that differ from it.
function presetText(e, cfg) {
    const p = !e.demand.exclusive && presetFigures(e.preset, cfg);
    return [e.preset, ...(p ? RES.filter(r => e.demand[r] !== Math.min(p[r], cfg.capacity[r])).map(r => `${r} ${e.demand[r]}`) : [])].join(', ');
}
const estText = e => e.est == null ? 'no estimate' : `est ${e.est}m from ${e.estSource === 'caller' ? '--est' : e.estSource}`;

// ---------- admission ----------
// An amount of a resource as text; `named` adds its name.
const amount = (r, n, named) => `${round1(n)}${r === 'ram' ? ' GB' : '%'}${named ? ` ${resourceName(r)}` : ''}`;
// Why `e` can't join the running work now, or null if it can. `live` holds the current readings.
// "Unreserved" is what running work has not declared; "idle now" and "free now" are measured. `brief` leaves these out.
function blocker(e, st, cfg, live, brief) {
    const needs = (need, have) => `needs ${need}${brief ? '' : `, ${have}`}`;
    const run = running(st);
    if (run.length === 0) return null;
    if (run.some(r => r.demand.exclusive)) return 'an exclusive run is in progress';
    if (e.demand.exclusive) return 'exclusive, waits for running work';
    for (const r of RES) {
        const used = run.reduce((s, x) => s + (x.demand[r] ?? 0), 0);
        if (used + e.demand[r] > cfg.capacity[r] + 1e-9) return needs(amount(r, e.demand[r], true), `${amount(r, Math.max(0, cfg.capacity[r] - used))} unreserved`);
    }
    const lastStart = Math.max(...run.map(x => x.startedAt));
    const settle = cfg.settleSeconds * 1000 - (now() - lastStart);
    if (settle > 0) return `next check in ${fmtMin(settle)}`;
    const rd = live.readings, busy = (r, idle) => needs(`${amount(r, e.demand[r] / 2, true)} idle`, `${amount(r, idle)} idle now`);
    if (live.ram < e.demand.ram) return needs(`${amount('ram', e.demand.ram, true)} free`, `${amount('ram', live.ram)} free now`);
    if (e.demand.cpu > 0) {
        if (live.cpuIdle == null) return 'measuring CPU load';
        if (live.cpuIdle < e.demand.cpu / 2) return busy('cpu', live.cpuIdle);
    }
    if (rd && e.demand.gpu > 0 && 100 - rd.gpu < e.demand.gpu / 2) return busy('gpu', 100 - rd.gpu);
    if (rd && rd.disk != null && e.demand.disk > 0 && 100 - rd.disk < e.demand.disk / 2) return busy('disk', 100 - rd.disk);
    return null;
}
// Whether `e`, started at `t`, would end before a request with forecast `f` starts, even when it takes half as long again as
// estimated. The extra minute covers the settle time, and keeps a row of tiny runs from holding back a request that is due.
// Requests queued by a version without this rule (no `fillsGaps`) decide for themselves and never use it.
const endsBefore = (e, t, f) => e.fillsGaps && e.est != null && !f.unknown && t + (e.est * 1.5 + 1) * 60000 <= f.at;
// Why waiting entry `e` doesn't start now (its own fit, or the queue rules), or null if it can.
function waitReason(e, st, cfg, live, brief) {
    const queue = order(st), idx = queue.indexOf(e);
    if (running(st).length === 0) return idx === 0 ? null : `"${queue[0].label}" is about to start first`;
    const own = blocker(e, st, cfg, live, brief);
    if (own) return own;
    const fc = forecast(st, cfg), blocked = [];
    // The blocked request ahead that holds `w` back: its pass-overs are used up, and `w` wouldn't end in time.
    const heldBy = w => blocked.find(b => b.passedOver >= passLimit(b, cfg) && !endsBefore(w, now(), fc.get(b.id)));
    for (const ahead of queue.slice(0, idx)) {
        if (!blocker(ahead, st, cfg, live) && !heldBy(ahead)) return `"${ahead.label}" is next`;
        blocked.push(ahead);
    }
    const holder = heldBy(e);
    return holder ? `"${holder.label}" must start first` : null;
}
// Decide under the lock whether `id` starts now. Returns { start, reason, position }.
function decide(st, id, cfg, live) {
    const queue = order(st), idx = queue.findIndex(e => e.id === id);
    const reason = waitReason(queue[idx], st, cfg, live);
    if (reason) return { start: false, position: idx + 1, reason };
    const fc = forecast(st, cfg);
    for (const ahead of queue.slice(0, idx)) if (!endsBefore(queue[idx], now(), fc.get(ahead.id))) ahead.passedOver += 1;
    return { start: true };
}

// ---------- estimates ----------
// `project` is the repository, the same for all its worktrees; `top` this checkout; `dir` the folder inside it ('' at its root).
function projectRoot(cwd) {
    const r = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8' });
    const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
    const prefix = spawnSync('git', ['rev-parse', '--show-prefix'], { cwd, encoding: 'utf8' });
    const common = r.status === 0 ? r.stdout.trim() : null;
    return {
        project: common ? dirname(common).replace(/\\/g, '/') : cwd.replace(/\\/g, '/'),
        top: top.status === 0 ? top.stdout.trim().replace(/\\/g, '/') : cwd.replace(/\\/g, '/'),
        dir: prefix.status === 0 ? prefix.stdout.trim().replace(/\/$/, '') : '',
    };
}
// The agent session this process belongs to, or null when the agent doesn't expose one.
const SESSION = process.env.LOADGATE_SESSION || process.env.CLAUDE_CODE_SESSION_ID || process.env.CODEX_THREAD_ID || null;
// Tells this session's entries from the others; with no session id, those queued without one from this checkout.
function ownership() {
    if (SESSION) return e => e.session === SESSION;
    const top = projectRoot(process.cwd()).top.toLowerCase();
    return e => !e.session && `${e.cwd.toLowerCase()}/`.startsWith(`${top}/`);
}
const commandKey = (cmd, top) => cmd.replace(/\\/g, '/').split(top).join('<root>').replace(/\s+/g, ' ').trim();
function readHistory() {
    return retryIO(`read ${HISTORY}`, () => readText(HISTORY) ?? '').split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
// Appends a run, and prunes the file once it passes the cap. Never throws: a lost record must not change the run's exit code.
function addHistory(run, maxKB) {
    try {
        lock();
        try {
            retryIO(`write ${HISTORY}`, () => appendFileSync(HISTORY, JSON.stringify(run) + '\n'));
            if (statSync(HISTORY).size > maxKB * 1024) pruneHistory(maxKB * 1024 / 2);
        } finally { unlock(); }
    } catch (e) { log(`could not record the run: ${e.message}`); }
}
// Keeps the newest runs that fit in `maxBytes`, with at most 10 successful and 10 failed ones per command and folder,
// so commands that run often don't push out the estimates of rare ones.
function pruneHistory(maxBytes) {
    const seen = new Map(), kept = [];
    let bytes = 0;
    for (const h of readHistory().reverse()) {
        const k = JSON.stringify([h.project, h.dir, h.key, h.exit === 0]), n = seen.get(k) ?? 0;
        if (n >= 10) continue;
        const line = JSON.stringify(h) + '\n';
        bytes += Buffer.byteLength(line);
        if (bytes > maxBytes) break;
        seen.set(k, n + 1);
        kept.push(line);
    }
    replaceFile(HISTORY, kept.reverse().join(''));
}
// The median of this command's last runs and how many it took, or null. Only runs from the same folder count:
// `dotnet test` in another one is other work. Runs recorded without a folder match none.
function historyEstimate(project, dir, key) {
    const runs = readHistory().filter(h => h.project === project && h.dir === dir && h.key === key && h.exit !== EXIT_STOPPED && !h.cancelled);   // a run cut short says nothing
    const ok = runs.filter(h => h.exit === 0);
    const pick = (ok.length ? ok : runs).slice(-5).map(h => h.minutes).sort((a, b) => a - b);
    return pick.length ? { est: Math.max(0.1, round1(pick[Math.floor(pick.length / 2)])), runs: pick.length } : null;
}
// Minutes after which a run with this estimate is stopped.
const stopAfter = (est, { stopAfter: s }) => est == null ? s.noEstimateMinutes : round1(Math.max(est * s.timesEstimate, est + s.extraMinutes));
// Whether the limit of `e` comes from its estimate. The derived limit is kept beside it, as an older loadgate may set only
// `timeout`; an entry queued without that has the limit its estimate gives.
const limitDerived = (e, cfg) => e.timeout === (e.derivedTimeout === undefined ? stopAfter(e.est, cfg) : e.derivedTimeout);
// When running `e` is stopped; NaN for one of an older version, which has no limit.
const stopsAt = e => e.startedAt + (e.slept ?? 0) + e.timeout * 60000;
// Expected start and end per entry, from declared demand and estimates only (live load and pass-overs ignored).
// Each request is placed after those ahead of it in the queue, or before them where it ends in time.
// `unknown` and `endUnknown` mark times that rest on a missing estimate.
function forecast(st, cfg) {
    const t0 = now(), out = new Map();
    const active = [], place = (e, f) => { out.set(e.id, f); active.push({ ...f, demand: e.demand }); };
    for (const e of running(st)) place(e, { at: e.startedAt, unknown: false, end: Math.max(t0 + 60000, e.startedAt + (e.slept ?? 0) + (e.est ?? UNKNOWN_EST_MIN) * 60000), endUnknown: e.est == null });
    for (const w of order(st)) {
        let t = t0, unknown = false;
        for (;;) {
            const live = active.filter(a => a.end > t && !endsBefore(w, t, a));
            const fits = live.length === 0 || (!w.demand.exclusive && !live.some(a => a.demand.exclusive) &&
                RES.every(r => live.reduce((s, a) => s + (a.demand[r] ?? 0), 0) + w.demand[r] <= cfg.capacity[r] + 1e-9));
            if (fits) break;
            const next = Math.min(...live.map(a => a.end));
            unknown ||= live.some(a => a.endUnknown && a.end === next);
            t = next;
        }
        place(w, { at: t, unknown, end: t + (w.est ?? UNKNOWN_EST_MIN) * 60000, endUnknown: unknown || w.est == null });
    }
    return out;
}

// ---------- run ----------
function killTree(pid, sig = 'SIGTERM') {
    if (!pid) return;
    if (WIN) spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true });
    else { try { process.kill(-pid, sig); } catch { try { process.kill(pid, sig); } catch { /* gone */ } } }
}
function onStopSignal(fn) {
    for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) { try { process.on(s, fn); } catch { /* unsupported */ } }
}
// The words after "--": a single one is a shell command line, several are a program and its exact arguments.
// `text` is what the queue and the history show.
function parseCommand(words) {
    if (words.length === 1) return { text: words[0], start: opts => spawn(words[0], { ...opts, shell: true }) };
    const text = words.map(a => /^[^\s"'&|<>^()%;`$]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`).join(' ');
    const [name, ...args] = words;
    if (!WIN) return { text, start: opts => spawn(words.map(a => `'${a.replace(/'/g, `'\\''`)}'`).join(' '), { ...opts, shell: true }) };
    const file = findProgram(name);
    if (file && /\.(exe|com)$/i.test(file)) return { text, start: opts => spawn(file, args, opts) };
    // Batch files and cmd builtins need cmd.
    if (words.some(a => /[\r\n]/.test(a))) die(`cmd can't pass an argument with a line break to "${name}"; put the command in a script file`);
    const line = [file ?? name, ...args].map(quoteForCmd).join(' ');
    return { text, start: opts => spawn(line, { ...opts, shell: true }) };
}
// Where cmd would find `name`, or null (a builtin, or not found).
function findProgram(name) {
    const exts = (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
    const names = exts.some(x => x.toLowerCase() === extname(name).toLowerCase()) ? [name] : exts.map(x => name + x);
    const dirs = /[\\/:]/.test(name) ? ['.'] : [...(process.env.NoDefaultCurrentDirectoryInExePath == null ? ['.'] : []), ...(process.env.PATH ?? '').split(delimiter).filter(Boolean)];
    for (const d of dirs) for (const n of names) { const f = resolve(d.replace(/"/g, ''), n); if (existsSync(f)) return f; }
    return null;
}
// Keeps every character inside quotes as cmd counts them, so it also survives a batch file's %*.
function quoteForCmd(a) {
    if (/^[^\s"&|<>^()%,;=]+$/.test(a)) return a;
    return `"${a.replace(/(\\*)"/g, '$1$1""').replace(/(\\*)%/g, '$1$1"^%"').replace(/\\+$/, '$&$&')}"`;
}

// Whether request `id` still has its slot. Programs a gated run left behind keep its LOADGATE_HELD after that.
async function holdsSlot(id) {
    for (;;) {
        const st = skipBusy(readState);
        if (st) return running(st).some(e => e.id === id);
        await sleep(TICK_MS);
    }
}
// A run inside a gated run: no second wait, and the outer run's slot and entry stay as they are.
function runNested(opts, words, startCommand, outer, label) {
    const ignored = ['as', ...RES, 'exclusive', 'priority', 'pass-overs', 'max-wait', ...(opts.until ? [] : ['est'])].filter(o => o in opts);
    log(`"${label}" starts at once, inside gated run ${outer}${ignored.length ? `; ignored there: ${ignored.map(o => `--${o}`).join(', ')}` : ''}`);
    const clock = new AwakeClock(), est = minutesOption(opts, 'est');
    const timeout = (opts.until ? minutesOption(opts, 'ready-timeout') : null) ?? minutesOption(opts, 'timeout') ?? (opts.until ? stopAfter(est, loadConfig()) : Infinity);
    let childPid = null;
    const job = {
        id: randomBytes(3).toString('hex'), label, clock, env: process.env, limit: () => timeout,
        started(pid) { childPid = pid; },
        over() { clock.tick(); return clock.elapsed() > timeout * 60000 ? EXIT_STOPPED : 0; },
        nested: true, finish: exit => exit, leave() {}, async release() {}, failed() {},
    };
    if (timeout < Infinity) onStopSignal(() => { killTree(childPid); process.exit(130); });
    if (opts.until) return runUntil(opts, words, job);
    supervise(startCommand({ stdio: 'inherit', detached: !WIN && timeout < Infinity }), job);
}
// Waits for `child` and exits as it did, or stops it once the job is over its limit or cancelled.
function supervise(child, job) {
    job.started(child.pid);
    let stopping = 0;   // the exit code of a job being stopped
    const end = exit => process.exit(job.finish(exit));
    child.on('error', err => { log(`could not start: ${err.message}`); job.leave(); process.exit(127); });
    child.on('exit', (code, sig) => end(stopping || (code ?? (sig ? 1 : 0))));
    setInterval(() => {
        if (stopping || !(stopping = job.over())) return;
        log(stopping === EXIT_CANCELLED ? job.cancelText() : `stopping "${job.label}": it ran for ${fmtMin(job.clock.elapsed())}, its limit is ${job.limit()}m. If it was healthy, run it again with a higher --timeout`);
        killTree(child.pid);
        setTimeout(() => { killTree(child.pid, 'SIGKILL'); end(stopping); }, 10000);
    }, TICK_MS);
}

async function cmdRun(argv) {
    const { opts, rest } = parseArgs(argv, ['exclusive']);
    if ('urgent' in opts) die('--urgent is gone; use --priority <n> (default 0, higher goes first)');
    const { priority = 0, passOvers } = queueOptions(opts);
    if (!rest || rest.length === 0) die('run needs a command after "--"');
    const { text: command, start: startCommand } = parseCommand(rest);

    const label = labelText(opts.label, command);
    if (opts.until && !/^(port|url|log):./.test(opts.until)) die('--until takes port:<n>, url:<url> or log:<text>');
    const outer = process.env.LOADGATE_HELD;
    if (outer && await holdsSlot(outer)) return runNested(opts, rest, startCommand, outer, label);

    const cfg = loadConfig();
    const presetName = opts.as ?? 'mid';
    const demand = givenDemand({ ...opts, as: presetName }, cfg);
    if (opts.exclusive) demand.exclusive = true;

    const cwd = process.cwd();
    const { project, top, dir } = projectRoot(cwd);
    const key = commandKey(command, top) + (opts.until ? ` [until ${opts.until}]` : '');
    // Earlier runs know better than a guess: --est counts only for a command with no history.
    const guess = minutesOption(opts, 'est'), past = skipBusy(() => historyEstimate(project, dir, key)) ?? null;
    const est = past?.est ?? guess ?? null, estSource = past ? 'history' : guess != null ? 'caller' : 'unknown';
    const unusedGuess = guess != null && guess !== est ? guess : null;
    const pastText = past && `est ${est}m from ${past.runs} earlier run${past.runs > 1 ? 's' : ''}${unusedGuess != null ? ` (--est ${guess} not used)` : ''}`;
    const limit = (opts.until ? minutesOption(opts, 'ready-timeout') : null) ?? minutesOption(opts, 'timeout');
    const timeout = limit ?? stopAfter(est, cfg);
    const maxWait = opts['max-wait'] != null ? Number(opts['max-wait']) * 60000 : null;

    const id = randomBytes(3).toString('hex');
    const enqueuedAt = now();
    const entry = { id, pid: process.pid, childPid: null, session: SESSION, cwd: cwd.replace(/\\/g, '/'), project, label, command, key, preset: demand.exclusive ? 'exclusive' : presetName, demand, est, estSource, priority, passOvers: passOvers === undefined ? cfg.passOvers : passOvers, timeout, derivedTimeout: limit == null ? timeout : null, enqueuedAt, slept: 0, passedOver: 0, fillsGaps: true, cancellable: true, state: 'waiting' };
    removeOldTemps();

    let childPid = null, cancelled = null;
    const cancelText = () => `"${entry.label}" was cancelled by ${cancelled === 'user' ? "the user; don't run it again unless they ask" : 'its own session'}`;
    const declared = (between = '') => `"${entry.label}"${between} [${demandText(entry.demand)}; ${entry.estSource === 'history' ? pastText : estText(entry)}]`;
    // `set` and the page change the entry in the state; `entry` follows it.
    const follow = own => {
        const before = declared();
        for (const k of EDITABLE) if (own && k in own) entry[k] = own[k];
        if (declared() !== before) log(`changed to ${declared()}`);
    };
    const remove = st => { const own = st.entries.find(e => e.id === id); st.entries = st.entries.filter(e => e.id !== id); return own; };
    const leave = () => follow(skipBusy(() => withState(remove)));   // if it fails, the entry goes once this process has ended
    onStopSignal(() => { if (childPid) killTree(childPid); try { leave(); } catch { /* best effort */ } process.exit(130); });

    const meter = new CpuMeter(), waiting = new AwakeClock();
    let lastReport = '', lastReportAt = 0, busySince = null;
    for (;;) {
        meter.tick();
        const attempt = () => withState(st => {
            if (!st.entries.some(e => e.id === id)) st.entries.push({ ...entry });   // a copy: a failed write must leave `entry` waiting
            const own = st.entries.find(e => e.id === id);
            if (own.cancelled) { remove(st); return { own, cancelled: own.cancelled }; }
            own.slept = waiting.slept;
            ensureKeeper(st);
            const live = { ram: freeRamGB(), cpuIdle: meter.idle(), readings: freshReadings(st) };
            const d = { own, ...decide(st, id, cfg, live) };
            if (d.start) {
                own.state = 'running'; own.startedAt = now(); own.slept = 0;
            } else {
                if (running(st).length > 0) ensureSampler(st);
                d.eta = forecast(st, cfg).get(id);
                d.ahead = order(st).findIndex(e => e.id === id);
            }
            return d;
        });
        let res;
        try { res = attempt(); busySince = null; }
        catch (e) {
            if (!(e instanceof Busy)) throw e;
            busySince ??= now();
            if (now() - busySince > BUSY_LIMIT_MS) die(`gave up after ${fmtMin(now() - busySince)}: ${e.message}`, 1);
            res = { start: false, reason: `${e.message}; trying again` };
        }
        follow(res.own);
        if (res.cancelled) { cancelled = res.cancelled; log(cancelText()); process.exit(EXIT_CANCELLED); }
        if (res.start) break;
        waiting.tick(60000);
        if (maxWait != null && waiting.elapsed() > maxWait) { leave(); log(`gave up after waiting ${fmtMin(waiting.elapsed())} (--max-wait): ${res.reason}`); process.exit(EXIT_MAX_WAIT); }
        const report = `${res.position}|${res.reason.replace(/[\d.]+/g, '#')}`;
        if (report !== lastReport || now() - lastReportAt > 10 * 60000) {
            const eta = res.eta ? `, start in ~${fmtMin(res.eta.at - now())}${res.eta.unknown ? '+' : ''}` : '';
            log(`${lastReport ? 'still waiting' : `queued ${declared()}`}: ${res.position ? `position ${res.position}${eta}; ` : ''}${res.reason}`);
            lastReport = report; lastReportAt = now();
        }
        await sleep(TICK_MS);
        const slept = waiting.slept;
        waiting.tick();
        if (waiting.slept > slept) busySince = null;
    }
    const clock = new AwakeClock(), waited = waiting.elapsed();
    log(`started ${declared(waited > 3000 ? ` after waiting ${fmtMin(waited)}` : '')}`);

    const record = (exit, extra = {}) => addHistory({ at: new Date().toISOString(), project, dir, key, label: entry.label, preset: presetText(entry, cfg), est: entry.est, estSource: entry.estSource, ...(entry.estBefore != null && entry.estBefore !== entry.est ? { estBefore: entry.estBefore } : {}), ...(unusedGuess != null ? { guess } : {}), minutes: round1(clock.elapsed() / 60000), waited: round1(waited / 60000), exit, ...(cancelled ? { cancelled: true } : {}), ...(clock.slept ? { slept: round1(clock.slept / 60000) } : {}), ...extra }, cfg.historyMaxKB);
    const job = {
        id, get label() { return entry.label; }, clock, env: { ...process.env, LOADGATE_HELD: id }, limit: () => entry.timeout, leave, cancelText,
        started(pid) { childPid = pid; untilSaved(st => { const me = st.entries.find(e => e.id === id); if (me) me.childPid = pid; }); },
        // Called every tick: keeps the entry and the keeper up to date, and returns the exit code to stop with once the run is
        // cancelled or past its limit; 0 while it may go on.
        over() {
            clock.tick();
            const st = skipBusy(readState), me = st?.entries.find(e => e.id === id);
            follow(me);
            cancelled = me?.cancelled ?? null;
            if (me && (me.slept !== clock.slept || (!keeperLives(st) && keepAwakeOn()))) {
                skipBusy(() => withState(s => { const e = s.entries.find(x => x.id === id); if (e) e.slept = clock.slept; ensureKeeper(s); }));
            }
            clock.tick(60000);
            return cancelled ? EXIT_CANCELLED : clock.elapsed() > entry.timeout * 60000 ? EXIT_STOPPED : 0;
        },
        finish(exit) {
            clock.tick();
            const spoiled = clock.slept > 0 && entry.demand.exclusive;
            if (spoiled && exit === 0) exit = EXIT_SLEPT;
            leave(); record(exit);
            if (clock.slept) log(`the machine slept for ${fmtMin(clock.slept)} during "${entry.label}"${spoiled ? '; its measurements are worthless, run it again' : ', not counted in its time'}`);
            log(`done "${entry.label}" in ${fmtMin(clock.elapsed())}, exit ${exit}`);
            return exit;
        },
        async release(kind) { follow(await untilSaved(remove)); record(0, { until: kind }); },
        failed(exit, kind) { leave(); record(exit, { until: kind }); },
    };
    if (opts.until) return runUntil(opts, rest, job);
    supervise(startCommand({ stdio: 'inherit', env: job.env, detached: !WIN }), job);
}

// Windows only: a detached process has no console, so each console program under it would open a window and write there
// instead of to the log. This stays as the host's detached parent and gives it one hidden console to share.
function hostParent(words) {
    const child = parseCommand(words).start({ stdio: 'inherit', windowsHide: true });
    child.on('error', err => die(`could not start: ${err.message}`, 127));
    child.on('exit', code => process.exit(code ?? 1));
}

// A host: hold the slot only until it's ready, then leave it running and exit.
async function runUntil(opts, words, job) {
    const [, kind, target] = /^(port|url|log):(.+)$/s.exec(opts.until);
    const logFile = resolve(opts.log ?? join(DIR, 'hosts', `${job.id}.log`));
    mkdirSync(dirname(logFile), { recursive: true });
    for (const f of readdirSafe(join(DIR, 'hosts'))) { try { if (now() - statSync(f).mtimeMs > 7 * 86400000) rmSync(f); } catch { /* in use */ } }
    const fd = openSync(logFile, 'a');
    const spawnOpts = { detached: true, stdio: ['ignore', fd, fd], env: job.env };
    const child = WIN ? spawn(process.execPath, [fileURLToPath(import.meta.url), '_host', ...words], spawnOpts) : parseCommand(words).start(spawnOpts);
    closeSync(fd);
    job.started(child.pid);
    let exited = null;
    child.on('exit', code => { exited = code ?? 1; });
    child.on('error', err => { log(`could not start: ${err.message}`); exited = 127; });
    const tail = () => { try { return readFileSync(logFile, 'utf8').split(/\r?\n/).slice(-15).join('\n'); } catch { return ''; } };
    const ready = async () => {
        if (kind === 'log') { try { return readFileSync(logFile, 'utf8').includes(target); } catch { return false; } }
        if (kind === 'port') return new Promise(r => { const s = connect(Number(target), '127.0.0.1'); s.once('connect', () => { s.destroy(); r(true); }); s.once('error', () => r(false)); s.setTimeout(1500, () => { s.destroy(); r(false); }); });
        try { const res = await fetch(target, { signal: AbortSignal.timeout(3000) }); return res.status < 500; } catch { return false; }
    };
    for (;;) {
        if (exited != null) { job.failed(exited, kind); log(`host exited with ${exited} before it was ready; last lines of ${logFile}:\n${tail()}`); process.exit(exited || 1); }
        if (await ready()) break;
        const over = job.over();
        if (over === EXIT_CANCELLED) { killTree(child.pid); job.failed(over, kind); log(job.cancelText()); process.exit(over); }
        if (over) { killTree(child.pid); job.failed(1, kind); log(`host not ready after ${fmtMin(job.clock.elapsed())}; stopped it. Last lines of ${logFile}:\n${tail()}`); process.exit(1); }
        await sleep(1000);
    }
    child.unref();
    const took = fmtMin(job.clock.elapsed());
    await job.release(kind);   // the host lives on, so its entry would keep the slot
    log(`"${job.label}" is ready after ${took}; ${job.nested ? '' : 'slot released, '}host keeps running as pid ${child.pid}, log ${logFile}`);
    process.exit(0);
}

// ---------- set, cancel, status, history, config ----------
// The fields `set` and the page may change.
const EDITABLE = ['label', 'preset', 'demand', 'est', 'estSource', 'estBefore', 'timeout', 'derivedTimeout', 'priority', 'passOvers'];
// What the options or page fields in `given` change about a request's declared values and its stop limit.
function declaredChange(given, cfg) {
    const out = {};
    if (['as', ...RES].some(k => k in given)) out.figures = givenDemand(given, cfg);
    if (out.figures?.exclusive) throw new Invalid(`preset "${given.as}" is exclusive, and a queued request can't become that`);
    if ('as' in given) out.preset = given.as;
    for (const k of ['est', 'timeout']) if (k in given) out[k] = toMinutes(given[k], k);
    if ('label' in given) out.label = String(given.label ?? '');
    return out;
}
function applyChange(e, { figures, label, est, ...rest }, cfg) {
    if (figures) e.demand = { ...e.demand, ...figures };
    if (label !== undefined) e.label = labelText(label, e.command);
    if (est !== undefined) {
        const derived = limitDerived(e, cfg), limit = stopAfter(est, cfg);
        if (e.estBefore === undefined) e.estBefore = e.est;
        e.est = est; e.estSource = 'set';
        // Work that already runs never gets less time than it was given.
        if (derived) e.timeout = e.derivedTimeout = e.state === 'running' ? Math.max(e.timeout, limit) : limit;
    }
    if ('timeout' in rest) e.derivedTimeout = null;
    Object.assign(e, rest);
}
// Applies `change` to requests `ids`, each of which rereads its entry on its next tick, and returns them as `found`; or
// returns an `error`, with nothing changed. Another session's requests need `any`.
function changeRequests(st, ids, change, isMine, any, cfg) {
    const found = ids.map(id => st.entries.find(e => e.id === id));
    for (const [i, e] of found.entries()) {
        if (!e) return { error: `no request ${ids[i]} in the queue` };
        if (('priority' in change || 'passOvers' in change) && e.state !== 'waiting') return { error: `"${e.label}" is already running; its priority and pass-overs can't change any more` };
        if (!any && !isMine(e)) return { error: `"${e.label}" was queued by another session; only with --any, when the user asks for it` };
        if (queuedByOldVersion(e) || ('timeout' in change && e.timeout === undefined) || (change.cancelled && !e.cancellable)) return { error: `"${e.label}" was queued by an older loadgate and can't be ${change.cancelled ? 'cancelled' : 'changed'}` };
        if (change.figures && e.demand.exclusive) return { error: `"${e.label}" is exclusive, so it has no preset or figures to change` };
    }
    for (const e of found) {
        if (change.cancelled) e.cancelled = isMine(e) ? 'session' : 'user';
        else applyChange(e, change, cfg);
    }
    return { found };
}
function cmdSet(argv) {
    const { opts, pos } = parseArgs(argv, ['any', 'exclusive']);
    if (opts.exclusive) die("--exclusive can't be changed once a request is queued");
    const unknown = Object.keys(opts).find(k => !['set', 'any', 'as', ...RES, 'est', 'label', 'priority', 'pass-overs', 'timeout'].includes(k));
    if (unknown) die(`set has no option --${unknown}`);
    const cfg = loadConfig(), isMine = ownership();
    const change = { ...queueOptions(opts), ...declaredChange(opts, cfg) };
    if (!pos.length || !Object.keys(change).length) die('usage: set <id>... [--as <preset>] [--cpu <%>] [--ram <GB>] [--gpu <%>] [--disk <%>] [--est <min>] [--label <text>] [--priority <n>] [--pass-overs <n>|null] [--timeout <min>] [--any]');
    const out = withState(st => {
        const { found, error } = changeRequests(st, pos, change, isMine, opts.any, cfg);
        if (error) return { error };
        const queue = order(st);
        return { lines: found.map(e => `${e.id} "${e.label}" [${demandText(e.demand)}; ${estText(e)}]: ${e.state === 'running' ? `running${e.timeout ? `, stops at ${clock(stopsAt(e))}` : ''}` : `#${queue.indexOf(e) + 1} of ${queue.length}, priority ${e.priority}, ${passedText(e, cfg)}${'timeout' in change || 'est' in change ? `, stopped ${e.timeout}m after its start` : ''}`}`) };
    });
    if (out.error) die(`${out.error}; nothing changed`);
    console.log(out.lines.join('\n'));
}
// Waiting requests leave the queue and running ones are stopped, within a few seconds.
function cmdCancel(argv) {
    const { opts, pos } = parseArgs(argv, ['any']);
    if (!pos.length) die('usage: cancel <id>... [--any]');
    const isMine = ownership();
    const out = withState(st => {
        const { found, error } = changeRequests(st, pos, { cancelled: true }, isMine, opts.any);
        return error ? { error } : { lines: found.map(e => `${e.id} "${e.label}": ${e.state === 'running' ? 'being stopped' : 'cancelled'}`) };
    });
    if (out.error) die(`${out.error}; nothing changed`);
    console.log(out.lines.join('\n'));
}
const passedText = (e, cfg) => `passed over ${e.passedOver}/${Number.isFinite(passLimit(e, cfg)) ? passLimit(e, cfg) : 'unlimited'}`;
const typeText = (e, cfg) => `${presetText(e, cfg)}${e.priority ? `, priority ${e.priority}` : ''}`;
async function cmdStatus(argv) {
    const { opts } = parseArgs(argv, ['mine', 'json']);
    const cfg = loadConfig();
    const meter = new CpuMeter(); await sleep(1000); meter.tick();
    const st = readState();
    const s0 = meter.samples[0], s1 = meter.samples.at(-1);
    const cpuBusy = round1(100 - 100 * (s1.idle - s0.idle) / Math.max(1, s1.total - s0.total));
    const rd = freshReadings(st);
    const live = { cpuBusy, ramFree: freeRamGB(), gpuBusy: rd?.gpu ?? null, diskBusy: rd?.disk ?? null };
    const isMine = ownership();
    const entries = opts.mine ? st.entries.filter(isMine) : st.entries;
    const fc = forecast(st, cfg);
    const queue = order(st);
    const liveLoad = { ram: live.ramFree, cpuIdle: round1(100 - cpuBusy), readings: rd };
    if (opts.json) {
        console.log(JSON.stringify({ capacity: cfg.capacity, live, awake: keeperLives(st) ? st.awake.hold : null, entries: entries.map(e => ({ ...e, mine: isMine(e), position: e.state === 'waiting' ? queue.indexOf(e) + 1 : null, startIn: e.state === 'waiting' ? round1((fc.get(e.id).at - now()) / 60000) : null, endIn: round1((fc.get(e.id).end - now()) / 60000), waitingFor: e.state === 'waiting' ? waitReason(e, st, cfg, liveLoad) : null })) }, null, 2));
        return;
    }
    const used = r => round1(running(st).reduce((s, x) => s + (x.demand[r] ?? 0), 0));
    const capacityLine = `capacity ${RES.map(r => `${r} ${used(r)}/${cfg.capacity[r]}`).join(', ')} | live cpu ${cpuBusy}% busy, ram ${live.ramFree} GB free${rd ? `, gpu ${rd.gpu}%, disk ${rd.disk ?? '?'}%` : ''} | ${awakeText(st, cfg)}`;
    const where = e => basename(e.cwd);
    const mark = e => isMine(e) ? '> ' : '  ';
    const startText = e => { const f = fc.get(e.id); return `start ~${clock(f.at)}${f.unknown ? '+' : ''} (in ${fmtMin(f.at - now())})`; };
    const endText = e => {
        const stop = e.state === 'running' && e.timeout ? `, stops at ${clock(stopsAt(e))}` : '';
        if (e.state === 'running' && e.est == null) return `end unknown${stop}`;
        const f = fc.get(e.id), over = e.state === 'running' ? elapsed(e) - e.est * 60000 : 0;
        return (over > 0 ? `${fmtMin(over)} over its estimate` : `done ~${clock(f.end)}${f.endUnknown ? '+' : ''}`) + stop;
    };
    const whose = SESSION ? 'this session' : 'this folder';
    const own = [...running(st), ...queue].filter(isMine);
    const ownText = e => `"${e.label}" ${e.state === 'running' ? 'running' : `#${queue.indexOf(e) + 1} of ${queue.length}, ${startText(e)}`}, ${endText(e)}`;
    console.log(capacityLine);
    for (const e of entries.filter(x => x.state === 'running')) {
        console.log(`${mark(e)}running  ${e.id} "${e.label}" [${presetText(e, cfg)}] ${fmtMin(elapsed(e))} of ~${e.est ?? '?'}m (${e.estSource}), ${endText(e)} in ${where(e)}`);
    }
    for (const e of queue.filter(x => entries.includes(x))) {
        const why = waitReason(e, st, cfg, liveLoad);
        console.log(`${mark(e)}waiting  ${e.id} #${queue.indexOf(e) + 1} "${e.label}" [${typeText(e, cfg)}] waited ${fmtMin(elapsed(e))}, ${startText(e)}, ${endText(e)}, ${passedText(e, cfg)}${why ? `; ${why}` : ''} in ${where(e)}`);
    }
    if (!entries.length) { console.log(opts.mine ? `nothing gated from ${whose}` : 'nothing gated is running or waiting'); return; }
    console.log(`from ${whose}${own.length ? ' (marked >)' : ''}: ${own.map(ownText).join('; ') || 'nothing'}`);
}

// ---------- live page ----------
// One shared process serves page.html, and the queue as JSON, to browsers on this machine only, and applies the changes
// made there. It lives in the state as `page`: its pid, port and code version. It ends once replaced there, or an hour
// after a page last asked for data.
const PAGE_FILE = join(dirname(fileURLToPath(import.meta.url)), 'page.html');
const pageCode = () => [fileURLToPath(import.meta.url), PAGE_FILE].map(f => `${f}@${statSync(f).mtimeMs}`).join('|');
async function cmdPage() {
    loadConfig();
    const code = pageCode(), t0 = now();
    let dead = null;
    while (now() - t0 < 30000) {
        const { pid, port } = await untilSaved(st => {
            const p = st.page;
            if (!p || p.code !== code || p.pid === dead || !alive(p.pid)) st.page = { pid: spawnHelper('_page'), code };
            return st.page;
        });
        if (port) {
            const url = `http://127.0.0.1:${port}/`;
            // A pid can be reused, so the process itself has to answer.
            const answer = await fetch(`${url}pid`, { signal: AbortSignal.timeout(5000) }).then(r => r.text()).catch(() => null);
            if (answer === String(pid)) {
                const st = readState();
                console.log(url);
                console.log(`${running(st).length} running, ${order(st).length} waiting`);
                return;
            }
            dead = pid;
        }
        await sleep(200);
    }
    die('the page did not start', 1);
}
async function pageServer() {
    const html = readFileSync(PAGE_FILE), meter = new CpuMeter(), past = { size: -1, rows: [] };
    let idle = 0, port = null;
    const server = createServer((req, res) => {
        const send = (status, type, body) => {
            res.writeHead(status, {
                'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
                'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:",
            });
            res.end(body);
        };
        // Only these host names, so a web site that points its own name at this machine can't read the queue.
        if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) return send(403, 'text/plain', 'forbidden');
        if (req.method === 'POST' && req.url === '/change') {
            // Only from the page itself: another web site open in the browser can send requests here too.
            if (req.headers.origin !== `http://${req.headers.host}` || req.headers['content-type'] !== 'application/json') return send(403, 'text/plain', 'forbidden');
            let body = '';
            req.setEncoding('utf8');
            req.on('data', d => { if ((body += d).length > 10000) req.destroy(); });
            req.on('end', () => {
                idle = 0;
                try { const error = pageChange(JSON.parse(body)); send(error ? 409 : 200, 'text/plain', error ?? 'ok'); }
                catch (e) { send(e instanceof Busy ? 503 : 400, 'text/plain', e.message); }
            });
            return;
        }
        if (req.method !== 'GET') return send(405, 'text/plain', 'only GET');
        const [path, query] = req.url.split('?');
        if (path === '/pid') return send(200, 'text/plain', String(process.pid));
        if (!['/', '/data', '/history'].includes(path)) return send(404, 'text/plain', 'not found');
        idle = 0;
        if (path === '/') return send(200, 'text/html', html);
        try { send(200, 'application/json', JSON.stringify(path === '/data' ? pageData(meter) : pageHistory(past, Number(new URLSearchParams(query).get('limit'))))); }
        catch (e) { send(503, 'text/plain', e.message); }
    });
    const listen = p => new Promise((ok, fail) => {
        server.once('error', fail);
        server.listen(p, '127.0.0.1', () => { server.off('error', fail); ok(server.address().port); });
    });
    // The same port each time keeps an open page and a bookmark working; a server being replaced frees it within a tick or two.
    for (const t0 = now(); !port;) {
        try { port = await listen(PAGE_PORT); }
        catch (e) { if (e.code === 'EADDRINUSE' && now() - t0 < 5000) await sleep(300); else port = await listen(0); }
    }
    await untilSaved(st => { if (st.page?.pid === process.pid) st.page.port = port; });
    for (;;) {
        await sleep(TICK_MS);
        meter.tick();
        const st = skipBusy(readState);
        if (st && st.page?.pid !== process.pid) process.exit(0);
        // Counted in ticks, so time asleep doesn't end it.
        if ((idle += TICK_MS) > PAGE_IDLE_MS) skipBusy(() => { withState(s => { if (s.page?.pid === process.pid) delete s.page; }); process.exit(0); });
    }
}
// Applies a change made on the page, by the user, so to any session's request. Returns what is wrong with it, or null.
function pageChange({ id, running: shownRunning, cancel, priority, passOvers, ...given }) {
    if (priority !== undefined && !Number.isSafeInteger(priority)) return 'the priority must be a whole number';
    if (passOvers !== undefined && !validPassOvers(passOvers)) return 'pass-overs must be a whole number from 0, or empty for unlimited';
    const cfg = loadConfig();
    let change = { cancelled: true };
    if (!cancel) {
        try { change = { ...(priority !== undefined && { priority }), ...(passOvers !== undefined && { passOvers }), ...declaredChange(given, cfg) }; }
        catch (e) { if (e instanceof Invalid) return e.message; throw e; }
    }
    if (!Object.keys(change).length) return 'nothing to change';
    return withState(st => {
        // Stopping running work is confirmed on the page first, so it must have been shown as running.
        const e = st.entries.find(x => x.id === id);
        if (cancel && e?.state === 'running' && !shownRunning) return `"${e.label}" has just started; nothing was cancelled`;
        return changeRequests(st, [id], change, () => false, true, cfg).error ?? null;
    });
}
const historySize = () => statSync(HISTORY, { throwIfNoEntry: false })?.size ?? 0;
// The newest `limit` finished runs for the page, and how many there are; no commands. `past` keeps them all until the file changes.
function pageHistory(past, limit) {
    const size = historySize();
    if (size !== past.size) {
        past.rows = readHistory().reverse().map(h => ({
            at: Date.parse(h.at), label: h.label, minutes: h.minutes, est: h.est ?? null, waited: h.waited, exit: h.exit,
            stopped: h.exit === EXIT_STOPPED, cancelled: !!h.cancelled, folder: [basename(h.project), h.dir].filter(Boolean).join('/'),
        }));
        past.size = size;
    }
    return { total: past.rows.length, runs: past.rows.slice(0, limit) };
}
// What the page shows of the queue; no commands or session ids. `historySize` tells the page when to ask for the finished runs again.
function pageData(meter) {
    const cfg = loadConfig(), st = readState(), fc = forecast(st, cfg), queue = order(st), rd = freshReadings(st);
    const cpuIdle = meter.idle(), ram = freeRamGB(), totalRam = round1(totalmem() / 2 ** 30), live = { ram, cpuIdle, readings: rd };
    const inUse = { cpu: cpuIdle == null ? null : round1(100 - cpuIdle), ram: round1(totalRam - ram), gpu: rd?.gpu ?? null, disk: rd?.disk ?? null };
    return {
        now: now(), awake: awakeText(st, cfg), historySize: historySize(),
        presets: Object.fromEntries(Object.entries(cfg.presets).filter(([, p]) => !p.exclusive).map(([name, p]) => [name, Object.fromEntries(RES.map(r => [r, Math.min(p[r], cfg.capacity[r])]))])),
        load: RES.map(r => ({
            name: r, capacity: cfg.capacity[r], declared: round1(running(st).reduce((s, e) => s + (e.demand[r] ?? 0), 0)),
            inUse: inUse[r], total: r === 'ram' ? totalRam : 100,
        })),
        entries: [...running(st), ...queue].map(e => {
            const f = fc.get(e.id), run = e.state === 'running';
            return {
                id: e.id, label: e.label, running: run, type: typeText(e, cfg), demand: demandText(e.demand), folder: basename(e.cwd),
                elapsed: elapsed(e), est: e.est ?? null, start: f.at, startUnknown: f.unknown, end: f.end, endUnknown: f.endUnknown,
                priority: e.priority ?? 0, passOvers: e.passOvers ?? null, passedOver: e.passedOver ?? 0, timeout: e.timeout ?? null, cancelled: !!e.cancelled,
                exclusive: !!e.demand.exclusive, as: e.preset, ...Object.fromEntries(RES.map(r => [r, e.demand[r]])),
                ...(run ? { stops: e.timeout ? stopsAt(e) : null } : { position: queue.indexOf(e) + 1, why: waitReason(e, st, cfg, live, true), passed: passedText(e, cfg) }),
            };
        }),
    };
}

function cmdHistory(argv) {
    const { opts, pos } = parseArgs(argv, ['all']);
    const limit = Number(opts.limit ?? 10);
    let rows = readHistory();
    if (!opts.all) { const { project } = projectRoot(process.cwd()); rows = rows.filter(h => h.project === project); }
    const text = pos.join(' ').toLowerCase();
    if (text) rows = rows.filter(h => `${h.label} ${h.key} ${h.dir ?? ''}`.toLowerCase().includes(text));
    rows = rows.slice(-limit);
    if (!rows.length) { console.log('no matching runs'); return; }
    for (const h of rows) console.log(`${h.at.slice(0, 16).replace('T', ' ')} "${h.label}" [${h.preset}] ${h.minutes}m (est ${h.est ?? '-'}m${h.estSource ? ` from ${h.estSource}` : ''}${h.estBefore != null ? `, was ${h.estBefore}m` : ''}${h.guess != null ? `, guessed ${h.guess}m` : ''}), waited ${h.waited}m, exit ${h.exit}${h.cancelled ? ' (cancelled)' : h.exit === EXIT_STOPPED ? ' (stopped)' : ''}${h.slept ? `, slept ${h.slept}m` : ''}${h.until ? `, until ${h.until}` : ''}${h.dir ? `, in ${h.dir}` : ''}`);
}

function cmdConfig(argv) {
    const { opts } = parseArgs(argv, ['reset']);
    if (opts.reset) { rmSync(CONFIG, { force: true }); }
    const cfg = loadConfig();
    for (const kv of opts.set) {
        const m = /^([\w.]+)=(.+)$/.exec(kv ?? '');
        if (!m) die(`--set takes <key>=<value>, e.g. capacity.ram=12 or presets.high.ram=4`);
        const path = m[1].split('.'), val = isNaN(Number(m[2])) ? (m[2] === 'true' ? true : m[2] === 'false' ? false : m[2] === 'null' ? null : m[2]) : Number(m[2]);
        let o = cfg;
        for (const p of path.slice(0, -1)) o = o[p] ??= {};
        o[path.at(-1)] = val;
    }
    if (opts.set.length) writeJson(CONFIG, cfg);
    console.log(CONFIG);
    console.log(JSON.stringify({ capacity: cfg.capacity, passOvers: cfg.passOvers, settleSeconds: cfg.settleSeconds, stopAfter: cfg.stopAfter, keepAwake: cfg.keepAwake, historyMaxKB: cfg.historyMaxKB, presets: cfg.presets, detected: cfg.detected }, null, 2));
}

// ---------- main ----------
const [cmd, ...args] = process.argv.slice(2);
try {
    if (cmd === 'run') await cmdRun(args);
    else if (cmd === 'set') cmdSet(args);
    else if (cmd === 'cancel') cmdCancel(args);
    else if (cmd === 'status') await cmdStatus(args);
    else if (cmd === 'page') await cmdPage();
    else if (cmd === 'history') cmdHistory(args);
    else if (cmd === 'config') cmdConfig(args);
    else if (cmd === '_sample') await sampler();
    else if (cmd === '_awake') await keeper();
    else if (cmd === '_page') await pageServer();
    else if (cmd === '_host') hostParent(args);
    else die('usage: loadgate.mjs run|set|cancel|status|page|history|config (see the header of this file)');
} catch (e) { die(e instanceof Busy || e instanceof Invalid ? e.message : e.stack ?? String(e), e instanceof Invalid ? 2 : 1); }
