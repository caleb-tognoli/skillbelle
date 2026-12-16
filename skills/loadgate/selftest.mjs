// Self-test for loadgate.mjs: how the queue survives a state file that other programs hold, damage or leave behind,
// and who goes first (priorities, pass-over limits, `set`).
//   node <loadgate skill folder>/selftest.mjs [<other loadgate.mjs to test>]
// Uses its own temporary SKILLBELLE_HOME, so the real queue isn't touched. Takes about two minutes; exit code 0 when all pass.
// The tests that hold a file open need Windows, where an open file blocks its replacement; elsewhere they're skipped.
import { spawn, spawnSync } from 'node:child_process';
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
    const entries = () => JSON.parse(readFileSync(state, 'utf8')).entries;
    return {
        dir, state, entries,
        id: label => entries().find(e => e.label === label).id,
        // Runs another loadgate command to its end, as session `session` when given.
        gate(args, session) {
            const r = spawnSync(process.execPath, [GATE, ...args], { env: session ? { ...env, LOADGATE_SESSION: session } : env, encoding: 'utf8' });
            return { code: r.status, out: r.stdout + r.stderr };
        },
        // Queues `label` and waits until it is in the state, so the order of arrival is certain.
        async queue(label, ms, opts = [], cpu = 90) {
            const r = this.run(label, ms, 0, [...opts, '--cpu', String(cpu)]);
            await until(`${label} queued`, () => entries().some(e => e.label === label));
            return r;
        },
        // The labels in the order they started, from the history of finished runs.
        order: () => readFileSync(join(dir, 'history.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).map(h => [h.label, Date.parse(h.at)]).sort((a, b) => a[1] - b[1]).map(x => x[0]).join(' '),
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
    async 'priority: highest first, then by arrival, negatives last'(m) {
        const runs = [await m.queue('a', 5000), await m.queue('low', 0, ['--priority', '-5']), await m.queue('b', 0), await m.queue('c', 0), await m.queue('high', 0, ['--priority', '7'])];
        for (const r of runs) check(await r.exit === 0, `died: ${r.err}`);
        check(m.order() === 'a high b c low', `ran as: ${m.order()}`);
    },
    async 'pass-overs: a used-up limit holds back those behind, not higher priority; null never does'(m) {
        const a = await m.queue('a', 35000, [], 50);
        await until('a started', a.started);
        const big = await m.queue('big', 0, ['--pass-overs', '1'], 90);
        const s1 = await m.queue('s1', 0, [], 10);
        check(await s1.exit === 0, `s1 died: ${s1.err}`);
        const s2 = await m.queue('s2', 0, [], 10);
        await sleep(7000);
        check(!s2.started(), 's2 passed over a used-up limit');
        const high = await m.queue('high', 0, ['--priority', '1'], 10);
        check(await high.exit === 0 && m.entries().some(e => e.label === 'a') && !big.started(), 'higher priority was held back');
        check(m.entries().find(e => e.label === 'big').passedOver === 1, 'higher priority was counted');
        const set = m.gate(['set', m.id('big'), '--pass-overs', 'null']);
        check(set.code === 0 && set.out.includes('1/unlimited'), set.out);
        check(await s2.exit === 0 && !big.started(), 's2 did not pass after null');
        check(await big.exit === 0 && await a.exit === 0, 'a or big died');
    },
    async 'set: re-ranks own waiting requests only'(m) {
        const a = await m.queue('a', 12000), b = await m.queue('b', 0), c = await m.queue('c', 0);
        await until('a started', a.started);
        const other = m.gate(['set', m.id('c'), '--priority', '3'], 'someone-else');
        check(other.code === 2 && /another session/.test(other.out), other.out);
        check(/already running/.test(m.gate(['set', m.id('a'), '--priority', '3']).out), 'a running request was changed');
        check(m.gate(['set', m.id('c'), '--priority', '3', '--any'], 'someone-else').code === 0, '--any was refused');
        for (const r of [a, b, c]) check(await r.exit === 0, `died: ${r.err}`);
        check(m.order() === 'a c b', `ran as: ${m.order()}`);
    },
    async 'requests of an older version: no negative priority waits behind them for good'(m) {
        const a = await m.queue('a', 5000);
        await until('a started', a.started);
        const low = await m.queue('low', 0, ['--priority', '-5']);
        // An old wrapper never starts here: it stands for one that waits for the oldest request to go first.
        const st = JSON.parse(readFileSync(m.state, 'utf8')), { priority, passOvers, ...old } = st.entries.find(e => e.label === 'low');
        st.entries.push({ ...old, id: 'old', label: 'old', pid: process.pid, urgent: false, enqueuedAt: Date.now() });
        writeFileSync(m.state, JSON.stringify(st));
        check(await low.exit === 0, `low died: ${low.err}`);
        check(m.entries().some(e => e.label === 'old'), 'the old request was lost; run again');
    },
    async 'bad queue options are refused'(m) {
        for (const [args, text] of [[['--urgent'], '--priority <n>'], [['--priority', '1.5'], 'whole number'], [['--pass-overs', '-1'], 'or null'], [['--priority'], 'whole number']]) {
            const r = m.gate(['run', ...args, '--', process.execPath, '-e', '0']);
            check(r.code === 2 && r.out.includes(text), `${args.join(' ')}: ${r.code} ${r.out}`);
        }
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
