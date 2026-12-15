// Self-test for loadgate.mjs: how the queue survives a state file that other programs hold, damage or leave behind.
//   node <loadgate skill folder>/selftest.mjs [<other loadgate.mjs to test>]
// Uses its own temporary SKILLBELLE_HOME, so the real queue isn't touched. Takes about a minute; exit code 0 when all pass.
// The tests that hold a file open need Windows, where an open file blocks its replacement; elsewhere they're skipped.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, platform } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const GATE = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'loadgate.mjs'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, fn, ms = 20000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(100)) { try { if (fn()) return; } catch { /* not yet */ } }
    throw new Error(`timed out: ${what}`);
};
const check = (ok, what) => { if (!ok) throw new Error(what); };

// A scratch machine: its own queue, with no settle time.
function machine() {
    const home = mkdtempSync(join(tmpdir(), 'loadgate-test-')), dir = join(home, 'loadgate');
    mkdirSync(dir);
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ settleSeconds: 0 }));
    const state = join(dir, 'state.json'), env = { ...process.env, SKILLBELLE_HOME: home };
    delete env.LOADGATE_HELD;
    const started = [];
    return {
        dir, state,
        path: name => join(home, name),
        labels: () => JSON.parse(readFileSync(state, 'utf8')).entries.map(e => `${e.label} ${e.state}`).sort().join(', '),
        // Gated command that writes `<label>.started`, prints "up" after 5 s, runs for `ms` and exits with `code`. Takes most of the CPU, so two never overlap.
        run(label, ms, code = 0, opts = []) {
            const js = `require('fs').writeFileSync(${JSON.stringify(join(home, `${label}.started`))}, ''); setTimeout(() => console.log('up'), 5000); setTimeout(() => process.exit(${code}), ${ms})`;
            const child = spawn(process.execPath, [GATE, 'run', '--cpu', '90', '--ram', '0.1', '--est', '1', '--label', label, ...opts, '--', process.execPath, '-e', js], { env, stdio: ['ignore', 'ignore', 'pipe'] });
            const r = { err: '', started: () => existsSync(join(home, `${label}.started`)) };
            child.stderr.on('data', d => { r.err += d; });
            r.exit = new Promise(done => child.on('exit', done));
            started.push(child);
            return r;
        },
        clean() { for (const c of started) c.kill(); rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); },
    };
}
// Opens `file` the way a scanner may: `share` Read lets others read it but not replace it, None blocks both.
async function hold(file, share) {
    const ps = `$f=$null; while(-not $f){ try { $f=[IO.File]::Open('${file.replace(/'/g, "''")}','Open','Read','${share}') } catch { Start-Sleep -Milliseconds 5 } }; 'held'; [void][Console]::In.ReadLine(); $f.Close()`;
    const child = spawn('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    await new Promise(r => child.stdout.once('data', r));
    return () => new Promise(r => { child.on('exit', r); child.stdin.end('\n'); });
}

const tests = {
    async 'state held during a write: the waiting request stays and starts only once its start is saved'(m) {
        const a = m.run('a', 9000, 3);
        await until('a started', a.started);
        const b = m.run('b', 100);
        await until('b queued', () => m.labels() === 'a running, b waiting');
        const release = await hold(m.state, 'Read');
        check(await a.exit === 3, 'a lost its exit code');
        await sleep(6000);
        check(!b.started(), 'b started although its start was not saved');
        await release();
        check(await b.exit === 0, `b died: ${b.err}`);
        check(b.started(), 'b never ran');
        check(readFileSync(join(m.dir, 'history.jsonl'), 'utf8').trim().split('\n').length === 2, 'a finished run was not recorded');
        check(!readdirSync(m.dir).some(f => f.endsWith('.tmp')), 'a temp file was left behind');
    },
    async 'state held during a read: the queue is kept'(m) {
        const a = m.run('a', 14000);
        await until('a started', a.started);
        const b = m.run('b', 100);
        await until('b queued', () => m.labels() === 'a running, b waiting');
        const release = await hold(m.state, 'None');
        const c = m.run('c', 100);
        await sleep(5000);
        await release();
        await until('a, b and c in the queue', () => m.labels() === 'a running, b waiting, c waiting', 8000);
        check(!b.started() && !c.started(), 'a waiting request started beside a');
        for (const [n, r] of Object.entries({ a, b, c })) check(await r.exit === 0, `${n} died: ${r.err}`);
    },
    async 'state held while a host gets ready: its slot is released afterwards'(m) {
        const h = m.run('h', 20000, 0, ['--until', 'log:up', '--log', m.path('h.log')]);
        await until('h started', () => m.labels() === 'h running');
        const release = await hold(m.state, 'Read');
        check(!readFileSync(m.path('h.log'), 'utf8').includes('up'), 'the file was held too late to test anything; run again');
        await sleep(8000);
        await release();
        check(await h.exit === 0, `h died: ${h.err}`);
        check(m.labels() === '', `the slot is still held: ${m.labels()}`);
        await sleep(12000);   // the host ends by itself
    },
    async 'damaged state: set aside, and waiting requests queue again'(m) {
        const a = m.run('a', 8000);
        await until('a started', a.started);
        const b = m.run('b', 100);
        await until('b queued', () => m.labels() === 'a running, b waiting');
        writeFileSync(m.state, '{"entries": [');
        check(await b.exit === 0, `b died: ${b.err}`);
        check(existsSync(`${m.state}.corrupt`), 'the damaged file was not kept');
        check(await a.exit === 0, `a died: ${a.err}`);
    },
    async 'temp files of dead processes are removed, those of live ones kept'(m) {
        const gone = spawn(process.execPath, ['-e', '0']);
        await new Promise(r => gone.on('exit', r));
        const dead = `${m.state}.${gone.pid}.tmp`, live = `${m.state}.${process.pid}.tmp`;
        writeFileSync(dead, ''); writeFileSync(live, '');
        check(await m.run('a', 0).exit === 0, 'a died');
        check(!existsSync(dead), 'the dead one is still there');
        check(existsSync(live), 'the live one was removed');
    },
};

let failed = 0;
for (const [name, test] of Object.entries(tests)) {
    if (platform() !== 'win32' && name.startsWith('state held')) { console.log(`skip  ${name}`); continue; }
    const m = machine();
    try { await Promise.race([test(m), sleep(60000).then(() => { throw new Error('not done after 60 s'); })]); console.log(`ok    ${name}`); }
    catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.message.trim().replace(/\n/g, '\n      ')}`); }
    finally { try { m.clean(); } catch { /* a failed test's command still runs there */ } }
}
process.exit(failed ? 1 : 0);
