// Self-test for loadgate.mjs: how the queue survives a state file that other programs hold, damage or leave behind,
// who goes first (priorities, pass-over limits, short jobs passing blocked ones, `set`), corrected figures, estimates and labels, cancelling, presets, estimates from history, runs inside gated runs, the stop limit, machine sleep, and the live page.
//   node <loadgate skill folder>/selftest.mjs [<other loadgate.mjs to test> [<text in the names of the tests to run>]]
// Uses its own temporary SKILLBELLE_HOME, so the real queue isn't touched. Takes about five minutes; exit code 0 when all pass.
// The tests that hold a file open need Windows, where an open file blocks its replacement; elsewhere they're skipped.
import { spawn, spawnSync } from 'node:child_process';
import { createServer, connect } from 'node:net';
import { get, request } from 'node:http';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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

const WIN = platform() === 'win32';
const listens = port => new Promise(r => { const s = connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); r(true); }); s.once('error', () => r(false)); });
const freePort = () => new Promise(r => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const lives = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
// Freezes a process for `ms`: to it, and to its clock, that looks like the machine sleeping.
async function freeze(pid, ms) {
    if (!WIN) { process.kill(pid, 'SIGSTOP'); await sleep(ms); process.kill(pid, 'SIGCONT'); return; }
    const ps = `Add-Type -Namespace T -Name P -MemberDefinition '[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h); [DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr h);'; $h=(Get-Process -Id ${pid}).Handle; [void][T.P]::NtSuspendProcess($h); Start-Sleep -Milliseconds ${ms}; [void][T.P]::NtResumeProcess($h)`;
    await new Promise(r => spawn('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'ignore', windowsHide: true }).on('exit', r));
}

// A scratch machine: its own queue, with no settle time.
function machine() {
    const home = mkdtempSync(join(tmpdir(), 'loadgate-test-')), dir = join(home, 'loadgate');
    mkdirSync(dir);
    writeFileSync(join(dir, 'config.json'), JSON.stringify({ settleSeconds: 0, keepAwake: false }));
    const state = join(dir, 'state.json'), env = { ...process.env, SKILLBELLE_HOME: home };
    delete env.LOADGATE_HELD;
    const started = [];
    const entries = () => JSON.parse(readFileSync(state, 'utf8')).entries;
    return {
        dir, state, entries, env,
        // Runs `label`, which starts a host inside it with a nested `--until`, then goes on for `ms`. The host is ready after
        // a second, or never, or exits with 3 ("ready", "never", "exits").
        async nest(label, host, ms = 0, opts = []) {
            const port = await freePort(), file = name => join(home, `${label}.${name}`);
            writeFileSync(file('host.cjs'), `require('fs').writeFileSync(${JSON.stringify(file('pid'))}, String(process.pid)); console.log('host up');
                ${host === 'exits' ? 'setTimeout(() => process.exit(3), 500);' : `setTimeout(() => ${host === 'ready' ? `require('net').createServer().listen(${port}, '127.0.0.1')` : '0'}, 1000); setTimeout(() => {}, 120000);`}`);
            writeFileSync(file('job.cjs'), `const t0 = Date.now(), r = require('child_process').spawnSync(process.execPath, ${JSON.stringify([GATE, 'run', '--as', 'low', '--est', '1', '--until', `port:${port}`, '--log', file('log'), ...opts, '--'])}.concat(process.execPath, ${JSON.stringify(file('host.cjs'))}), { stdio: 'inherit' });
                require('fs').writeFileSync(${JSON.stringify(file('done'))}, JSON.stringify({ code: r.status, ms: Date.now() - t0 })); setTimeout(() => process.exit(0), ${ms});`);
            const child = spawn(process.execPath, [GATE, 'run', '--cpu', '90', '--ram', '0.1', '--est', '1', '--label', label, '--', process.execPath, file('job.cjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
            const r = { err: '', port, log: file('log'), pid: () => Number(readFileSync(file('pid'), 'utf8')), done: () => JSON.parse(readFileSync(file('done'), 'utf8')) };
            child.stderr.on('data', d => { r.err += d; });
            child.stdout.resume();
            // "close" comes once nothing holds the output any more, so an inherited handle in the host would delay it.
            r.closed = new Promise(done => child.on('close', done));
            started.push(child, { kill() { try { process.kill(r.pid()); } catch { /* ended */ } } });
            return r;
        },
        id: label => entries().find(e => e.label === label).id,
        // Runs another loadgate command to its end, as session `session` when given.
        gate(args, session, cwd) {
            const r = spawnSync(process.execPath, [GATE, ...args], { cwd, env: session ? { ...env, LOADGATE_SESSION: session } : env, encoding: 'utf8' });
            return { code: r.status, out: r.stdout + r.stderr };
        },
        // Queues `label` and waits until it is in the state, so the order of arrival is certain.
        async queue(label, ms, opts = [], cpu = 90, noEst = false) {
            const r = this.run(label, ms, 0, [...opts, '--cpu', String(cpu)], noEst);
            await until(`${label} queued`, () => entries().some(e => e.label === label));
            return r;
        },
        // As `queue`, but demands only declared GPU load, so what else runs on this machine can't hold it back.
        gpu(label, ms, gpu, opts = [], noEst = false) { return this.queue(label, ms, [...opts, '--gpu', String(gpu), '--disk', '0'], 0, noEst); },
        entry: label => entries().find(e => e.label === label),
        // The labels in the order they started, from the history of finished runs.
        order: () => readFileSync(join(dir, 'history.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).map(h => [h.label, Date.parse(h.at)]).sort((a, b) => a[1] - b[1]).map(x => x[0]).join(' '),
        history: () => readFileSync(join(dir, 'history.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)),
        path: name => join(home, name),
        labels: () => JSON.parse(readFileSync(state, 'utf8')).entries.map(e => `${e.label} ${e.state}`).sort().join(', '),
        end: label => writeFileSync(join(home, `${label}.end`), ''),
        // Gated command that writes `<label>.started`, prints "up" after 5 s, runs for `ms` (null: until `end`) and exits with `code`. Takes most of the CPU, so two never overlap.
        run(label, ms, code = 0, opts = [], noEst = false) {
            const js = `require('fs').writeFileSync(${JSON.stringify(join(home, `${label}.started`))}, ''); setTimeout(() => console.log('up'), 5000); ${ms === null ? `setInterval(() => { if (require('fs').existsSync(${JSON.stringify(join(home, `${label}.end`))})) process.exit(${code}); }, 100)` : `setTimeout(() => process.exit(${code}), ${ms})`}`;
            const child = spawn(process.execPath, [GATE, 'run', '--cpu', '90', '--ram', '0.1', ...(noEst ? [] : ['--est', '1']), '--label', label, ...opts, '--', process.execPath, '-e', js], { env, stdio: ['ignore', 'ignore', 'pipe'] });
            const r = { err: '', pid: child.pid, started: () => existsSync(join(home, `${label}.started`)) };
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
        const runs = [await m.queue('a', null), await m.queue('low', 0, ['--priority', '-5']), await m.queue('b', 0), await m.queue('c', 0), await m.queue('high', 0, ['--priority', '7'])];
        m.end('a');
        for (const r of runs) check(await r.exit === 0, `died: ${r.err}`);
        check(m.order() === 'a high b c low', `ran as: ${m.order()}`);
    },
    async 'pass-overs: a used-up limit holds back those behind, not higher priority; null never does'(m) {
        const a = await m.queue('a', null, [], 50);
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
        m.end('a');
        check(await big.exit === 0 && await a.exit === 0, 'a or big died');
    },
    async 'short jobs: pass a blocked one when they end before it can start, without a pass-over'(m) {
        const queue = (...args) => m.gpu(...args);
        const a = await queue('a', null, 50, ['--est', '10']);
        await until('a started', a.started);
        const b = await queue('b', null, 45, ['--est', '3']);
        await until('b started', b.started);
        const big = await queue('big', 0, 90, ['--pass-overs', '1', '--priority', '5']);
        const startIn = label => JSON.parse(m.gate(['status', '--json']).out).entries.find(e => e.label === label).startIn;
        const passed = () => m.entries().find(e => e.label === 'big').passedOver, before = startIn('big');
        check(before > 9 && before <= 10, `big starts in ${before}`);
        const short = await queue('short', null, 1, ['--est', '1']);
        await until('short started', short.started);
        check(passed() === 0, 'a short job used a pass-over');
        check(Math.abs(startIn('big') - before) <= 0.5, `big was pushed back: ${before}, then ${startIn('big')}`);
        const long = await queue('long', null, 1, ['--est', '7']);
        await until('long started', long.started);
        check(passed() === 1, 'a long job used no pass-over');
        const long2 = await queue('long2', 0, 1, ['--est', '7']), none = await queue('none', 0, 1, [], true);
        const later = await queue('later', 0, 20, ['--est', '1']);   // fits once b has ended, and still ends before big starts
        const last = await queue('last', 0, 1, ['--est', '1', '--priority', '-5']);
        check(await last.exit === 0 && passed() === 1, `a short job was held back once the pass-overs were used up: ${last.err}`);
        check(!long2.started() && !none.started(), 'a long job, or one without an estimate, passed a used-up limit');
        check(startIn('later') > 1.5 && startIn('later') <= 3 && startIn('long2') > 9, `shown starts: later ${startIn('later')}, long2 ${startIn('long2')}`);
        for (const n of ['short', 'long', 'b', 'a']) m.end(n);
        for (const [n, r] of Object.entries({ a, b, big, short, long, long2, none, later })) check(await r.exit === 0, `${n} died: ${r.err}`);
    },
    async 'short jobs: wait when the start of the blocked one rests on a missing estimate'(m) {
        const a = await m.queue('a', null, [], 50, true);
        await until('a started', a.started);
        const big = await m.queue('big', 0, ['--pass-overs', '0'], 90), short = await m.queue('short', 0, ['--est', '1'], 1);
        await sleep(7000);
        check(!short.started(), 'it passed on a guessed start');
        m.end('a');
        check(await a.exit === 0 && await big.exit === 0 && await short.exit === 0, 'one died');
        check(m.order() === 'a big short', `ran as: ${m.order()}`);
    },
    async 'set: re-ranks own waiting requests only'(m) {
        const a = await m.queue('a', null), b = await m.queue('b', 0), c = await m.queue('c', 0);
        await until('a started', a.started);
        const other = m.gate(['set', m.id('c'), '--priority', '3'], 'someone-else');
        check(other.code === 2 && /another session/.test(other.out), other.out);
        check(/already running/.test(m.gate(['set', m.id('a'), '--priority', '3']).out), 'a running request was changed');
        check(m.gate(['set', m.id('c'), '--priority', '3', '--any'], 'someone-else').code === 0, '--any was refused');
        m.end('a');
        for (const r of [a, b, c]) check(await r.exit === 0, `died: ${r.err}`);
        check(m.order() === 'a c b', `ran as: ${m.order()}`);
    },
    async 'set figures: a waiting request starts once its own, or that of running work, is lowered'(m) {
        const a = await m.gpu('a', null, 60);
        await until('a started', a.started);
        const b = await m.gpu('b', null, 50), c = await m.gpu('c', 0, 80);
        await sleep(5000);
        check(!b.started() && !c.started(), 'one started beside a');
        const own = m.gate(['set', m.id('b'), '--gpu', '5']);
        check(own.code === 0 && own.out.includes('gpu 5 disk 0'), own.out);
        await until('b started', b.started);
        check(!c.started(), 'c started beside a');
        check(m.gate(['set', m.id('a'), '--gpu', '10']).code === 0, 'a running request was refused');
        check(await c.exit === 0 && m.labels() === 'a running, b running', `c: ${c.err}, left: ${m.labels()}`);
        m.end('a'); m.end('b');
        check(await a.exit === 0 && await b.exit === 0, 'a or b died');
    },
    async 'set figures: a raised one holds its request back, which keeps its place'(m) {
        const a = await m.gpu('a', null, 60);
        await until('a started', a.started);
        const b = await m.gpu('b', 0, 50), c = await m.gpu('c', 0, 80);
        const raised = m.gate(['set', m.id('b'), '--gpu', '90', '--label', 'b2']);
        check(raised.code === 0 && raised.out.includes('"b2"') && raised.out.includes('#1 of 2'), raised.out);
        check(m.gate(['set', m.id('a'), '--gpu', '40']).code === 0, 'a was not lowered');
        await sleep(6000);
        check(!b.started() && !c.started(), 'b started on its old figure, or c passed the machine\'s capacity');
        check(m.gate(['set', m.id('a'), '--gpu', '100']).code === 0, 'a was not raised');
        await sleep(3000);
        check(m.labels() === 'a running, b2 waiting, c waiting', `raising a running figure changed: ${m.labels()}`);
        m.end('a');
        for (const r of [a, b, c]) check(await r.exit === 0, `died: ${r.err}`);
        check(m.order() === 'a b2 c', `ran as: ${m.order()}`);
    },
    async 'set figures: a preset with an override, the capacity, and what is refused'(m) {
        writeFileSync(join(m.dir, 'config.json'), JSON.stringify({ settleSeconds: 0, keepAwake: false, capacity: { ram: 8 } }));
        const a = await m.gpu('a', null, 90);
        await until('a started', a.started);
        await m.gpu('b', 0, 90); await m.gpu('c', 0, 90); await m.gpu('x', 0, 90, ['--exclusive']);
        const [ia, b, c, x] = ['a', 'b', 'c', 'x'].map(m.id), demand = label => { const { cpu, ram, gpu, disk } = m.entry(label).demand; return [cpu, ram, gpu, disk].join(); };
        check(m.gate(['set', b, '--as', 'high', '--gpu', '95']).code === 0 && demand('b') === '75,2.5,95,30' && m.entry('b').preset === 'high', demand('b'));
        check(m.gate(['status']).out.includes('"b" [high, gpu 95]'), `status: ${m.gate(['status']).out}`);
        check(m.gate(['set', b, '--gpu', '0']).code === 0 && demand('b') === '75,2.5,0,30', `a single figure: ${demand('b')}`);
        check(m.gate(['set', b, c, '--ram', '999', '--gpu', '300']).code === 0 && demand('b') === '75,8,100,30' && demand('c') === '0,8,100,0', `over the capacity: ${demand('b')} ${demand('c')}`);
        const before = JSON.stringify(m.entries().map(({ slept, ...e }) => e));
        for (const [args, text, session] of [[[b, '--gpu', 'x'], 'GPU must be a number from 0'], [[b, '--cpu', '-1'], 'CPU must be'], [[b, '--ram', ''], 'RAM must be'], [[b, '--disk'], 'disk must be'],
            [[b, '--as', 'none'], 'unknown preset "none"; known: low'], [[b, '--as', 'timed'], 'is exclusive'], [[b, '--exclusive'], "can't be changed"], [[b, '--est', '0'], 'the estimate must be more than 0 minutes'],
            [[b, '--gpuu', '5'], 'no option --gpuu'], [[b], 'usage'], [[b, x, '--gpu', '5'], '"x" is exclusive'], [[x, '--as', 'low'], '"x" is exclusive'], [[ia, '--gpu', '5', '--priority', '1'], 'already running'],
            [[b, 'gone', '--gpu', '5'], 'no request gone'], [[b, '--gpu', '5'], 'another session', 'someone-else']]) {
            const r = m.gate(['set', ...args], session);
            check(r.code === 2 && r.out.includes(text), `${args.join(' ')}: ${r.code} ${r.out}`);
        }
        check(JSON.stringify(m.entries().map(({ slept, ...e }) => e)) === before, 'a refused change was applied');
        check(m.gate(['set', b, '--gpu', '5', '--any'], 'someone-else').code === 0 && m.entry('b').demand.gpu === 5, '--any was refused');
        check(m.gate(['set', x, '--est', '4', '--label', ' x  y ']).code === 0 && m.entry('x y').est === 4, 'an exclusive request kept its estimate or label');
        check(m.gate(['set', x, '--label', '']).code === 0 && m.entries().find(e => e.id === x).label.length === 60, 'an empty label is not the command');
        const bad = m.gate(['run', '--gpu', 'x', '--', process.execPath, '-e', '0']);
        check(bad.code === 2 && bad.out.includes('GPU must be a number from 0'), `run: ${bad.out}`);
    },
    async 'set --est: moves the forecast, and the stop limit unless it was given; running work never gets less'(m) {
        const a = await m.gpu('a', null, 90, ['--est', '10']);
        await until('a started', a.started);
        await m.gpu('b', 0, 90, ['--est', '5']); await m.gpu('c', 0, 90, ['--est', '5', '--timeout', '7']); await m.gpu('n', 0, 90, [], true);
        const set = (label, ...args) => { const r = m.gate(['set', m.id(label), ...args]); check(r.code === 0, r.out); return r.out; };
        const limits = () => ['a', 'b', 'c', 'n'].map(l => m.entry(l).timeout).join();
        const startIn = label => JSON.parse(m.gate(['status', '--json']).out).entries.find(e => e.label === label).startIn;
        check(limits() === '40,20,7,240' && startIn('b') > 8, `at first: ${limits()}, b in ${startIn('b')}`);
        check(/est 10m from set.*stopped 40m after/.test(set('b', '--est', '10')), 'set does not show the estimate and the limit');
        set('c', '--est', '10'); set('n', '--est', '1'); set('a', '--est', '3');
        check(limits() === '40,40,7,11', `after set: ${limits()}`);
        check(startIn('b') > 1.5 && startIn('b') <= 3 && Math.abs(startIn('c') - startIn('b') - 10) < 0.3, `starts: b ${startIn('b')}, c ${startIn('c')}`);
        set('a', '--est', '20'); set('b', '--timeout', '9'); set('b', '--est', '30');
        check(limits() === '80,9,7,11' && m.entry('b').estSource === 'set', `later: ${limits()}`);
        check(/\(set\)/.test(m.gate(['status']).out), 'status does not say where the estimate is from');
        set('b', '--est', '2', '--timeout', '6');
        check(m.entry('b').timeout === 6, 'the given limit lost against the estimate');
    },
    async 'set --label and --est: in the log lines and the history, and later estimates ignore them'(m) {
        const a = await m.gpu('a', null, 90);
        await until('a started', a.started);
        const b = await m.gpu('b', 0, 90, ['--est', '20']);
        check(m.gate(['set', m.id('b'), '--label', 'b2', '--est', '2', '--gpu', '50']).code === 0, 'b was refused');
        await until('b says so', () => /changed to "b2" \[cpu 0 ram 0.1 gpu 50 disk 0; est 2m from set\]/.test(b.err));
        check(m.gate(['set', m.id('a'), '--label', 'a2']).code === 0, 'a was refused');
        m.end('a');
        check(await a.exit === 0 && await b.exit === 0, `a: ${a.err} b: ${b.err}`);
        check(/done "a2"/.test(a.err), `a: ${a.err}`);
        check(/started "b2".* \[cpu 0 ram 0.1 gpu 50 disk 0; est 2m from set\]/.test(b.err) && /done "b2"/.test(b.err) && b.err.match(/changed to/g).length === 1, `b: ${b.err}`);
        const h = m.history().find(x => x.label === 'b2');
        check(h.est === 2 && h.estSource === 'set' && h.estBefore === 20 && h.guess === undefined && h.preset === 'mid, cpu 0, ram 0.1, gpu 50, disk 0', `recorded: ${JSON.stringify(h)}`);
        check(m.gate(['history', '--all']).out.includes('est 2m from set, was 20m'), m.gate(['history', '--all']).out);
        const again = m.run('b', 0);
        check(await again.exit === 0 && /est 0\.1m from 1 earlier run/.test(again.err), `later: ${again.err}`);
    },
    async 'set: changes requests of the version before it had figures'(m) {
        const a = await m.gpu('a', null, 90);
        await until('a started', a.started);
        await m.gpu('b', 0, 90);
        // Entries as that version wrote them, held by this process.
        const st = JSON.parse(readFileSync(m.state, 'utf8')), { derivedTimeout, ...old } = st.entries.find(e => e.label === 'b');
        st.entries.push({ ...old, id: 'old1', label: 'old1', pid: process.pid, est: 5, timeout: 20 }, { ...old, id: 'old2', label: 'old2', pid: process.pid, est: 5, timeout: 7 });
        writeFileSync(m.state, JSON.stringify(st));
        const r = m.gate(['set', 'old1', 'old2', '--as', 'low', '--gpu', '3', '--est', '10', '--label', 'new']);
        check(r.code === 0, r.out);
        const [e1, e2] = ['old1', 'old2'].map(id => m.entries().find(e => e.id === id));
        check(e1 && e2, 'the old requests were lost; run again');
        check(e1.demand.gpu === 3 && e1.demand.cpu === 20 && e1.est === 10 && e1.label === 'new' && e1.timeout === 40 && e2.timeout === 7, JSON.stringify([e1, e2]));
        check(m.gate(['status']).out.includes('"new" [low, gpu 3]'), m.gate(['status']).out);
    },
    async 'cancel: drops a waiting request, stops a running one with its tree, and says who did it'(m) {
        const a = await m.queue('a', null), b = await m.queue('b', 0), c = await m.queue('c', 0);
        await until('a started', a.started);
        const other = m.gate(['cancel', m.id('b'), m.id('c')], 'someone-else');
        check(other.code === 2 && /another session/.test(other.out), other.out);
        check(m.gate(['cancel', m.id('b'), '--any'], 'someone-else').code === 0, '--any was refused');
        check(await b.exit === 77 && /by the user; don't run it again/.test(b.err) && !b.started(), `b: ${b.err}`);
        const child = m.entries().find(e => e.label === 'a').childPid;
        check(m.gate(['cancel', m.id('a')]).code === 0, 'cancelling an own running request was refused');
        check(await a.exit === 77 && /by its own session/.test(a.err) && !lives(child), `a: ${a.err}`);
        check(await c.exit === 0, `c died: ${c.err}`);
        check(m.history().map(h => `${h.label} ${h.exit} ${!!h.cancelled}`).join() === 'a 77 true,c 0 false', JSON.stringify(m.history()));
        const h = m.run('h', 60000, 0, ['--until', 'log:never', '--log', m.path('h.log')]);
        await until('h started', h.started);
        const host = m.entries().find(e => e.label === 'h').childPid;
        check(m.gate(['cancel', m.id('h')]).code === 0 && await h.exit === 77 && !lives(host), `h: ${h.err}`);
        check(m.labels() === '', `left in the queue: ${m.labels()}`);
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
    async 'nested --until: returns once the host is ready, and leaves it and the outer slot alone'(m) {
        const a = await m.nest('a', 'ready', 4000);
        await until('the nested run returned', () => a.done(), 15000);
        check(a.done().code === 0, `it returned ${a.done().code}: ${a.err}`);
        check(await listens(a.port), 'the host is gone');
        check(m.labels() === 'a running', `the outer entry changed: ${m.labels()}`);
        check(readFileSync(a.log, 'utf8').includes('host up'), 'the host does not log to --log');
        check(/ignored there: --as/.test(a.err), `nothing said about --as: ${a.err}`);
        check(await a.closed === 0, `a died: ${a.err}`);
    },
    async 'nested --until: the outer run ends while the host lives, and the host has no slot to pass on'(m) {
        const a = await m.nest('a', 'ready');
        await until('a running', () => m.labels() === 'a running');
        const id = m.id('a'), t0 = Date.now();
        check(await Promise.race([a.closed, sleep(20000)]) === 0, `a did not end: ${a.err}`);
        check(Date.now() - t0 < 20000 && await listens(a.port) && lives(a.pid()), 'the host is gone');
        check(m.labels() === '', `the slot is still held: ${m.labels()}`);
        const b = m.run('b', 8000);
        await until('b started', b.started);
        const late = spawnSync(process.execPath, [GATE, 'run', '--cpu', '90', '--max-wait', '0.05', '--', process.execPath, '-e', '0'], { env: { ...m.env, LOADGATE_HELD: id }, encoding: 'utf8' });
        check(late.status === 75, `work started by the host skipped the queue: ${late.status} ${late.stderr}`);
        check(await b.exit === 0, `b died: ${b.err}`);
    },
    async 'nested --until: a host that is never ready is stopped'(m) {
        const a = await m.nest('a', 'never', 0, ['--ready-timeout', '0.1']);
        check(await a.closed === 0, `a died: ${a.err}`);
        check(a.done().code === 1 && a.done().ms < 20000 && /not ready/.test(a.err), `returned ${a.done().code} after ${a.done().ms} ms: ${a.err}`);
        check(!lives(a.pid()), 'the host still runs');
    },
    async 'nested --until: a host that exits early fails the run with its code'(m) {
        const a = await m.nest('a', 'exits');
        check(await a.closed === 0, `a died: ${a.err}`);
        check(a.done().code === 3 && /before it was ready/.test(a.err), `returned ${a.done().code}: ${a.err}`);
    },
    async 'stop limit: a run past it is stopped with its tree and the queue goes on; set moves it'(m) {
        const a = m.run('a', 50000, 0, ['--timeout', '0.1']);
        await until('a started', a.started);
        const b = await m.queue('b', 9000, ['--timeout', '0.1']);
        check(m.gate(['set', m.id('b'), '--timeout', '5']).code === 0, 'set --timeout was refused for a waiting run');
        check(await a.exit === 124 && /stopping "a"/.test(a.err), `a: ${a.err}`);
        await until('b started', b.started);
        check(m.entries().find(e => e.label === 'b').timeout === 5, 'the new limit was lost');
        const set = m.gate(['set', m.id('b'), '--timeout', '6']);
        check(set.code === 0 && /stops at/.test(set.out), set.out);
        check(await b.exit === 0, `b died: ${b.err}`);
        check(m.history().find(h => h.label === 'a').exit === 124, 'the stop was not recorded');
    },
    async 'stop limit: defaults from the estimate'(m) {
        const limits = [['3', 13], ['15', 60], [null, 240]];
        for (const [i, [est, want]] of limits.entries()) {
            const r = m.run(`e${i}`, 3000, 0, est ? ['--est', est] : [], !est);
            await until(`e${i} running`, () => m.entries().some(e => e.label === `e${i}`));
            const got = m.entries().find(e => e.label === `e${i}`).timeout;
            check(got === want, `est ${est}: ${got}`);
            await r.exit;
        }
    },
    async 'sleep: not counted for waits and runs, and a timed run fails with 76'(m) {
        const a = m.run('a', 22000, 0, ['--exclusive', '--timeout', '0.5']);
        await until('a started', a.started);
        const b = await m.queue('b', 0, ['--max-wait', '0.4']);
        await Promise.all([freeze(a.pid, 14000), freeze(b.pid, 14000)]);
        check(await a.exit === 76 && /measurements are worthless/.test(a.err), `a: ${a.err}`);
        check(await b.exit === 0, `b counted the sleep: ${b.err}`);
        const h = m.history().find(x => x.label === 'a');
        check(h.slept >= 0.2 && h.minutes < 0.25, `recorded: ${JSON.stringify(h)}`);
    },
    async 'a lock left behind is removed after a while, not at first sight'(m) {
        mkdirSync(join(m.dir, 'state.lock'));
        utimesSync(join(m.dir, 'state.lock'), 1, 1);
        const a = m.run('a', 0);
        await sleep(4000);
        check(!a.started(), 'an old-looking lock was removed at once');
        check(await a.exit === 0, `a died: ${a.err}`);
    },
    async 'keep awake: one keeper while work runs, again after it dies, none when switched off'(m) {
        writeFileSync(join(m.dir, 'config.json'), JSON.stringify({ settleSeconds: 0 }));
        const awake = () => JSON.parse(readFileSync(m.state, 'utf8')).awake, settled = () => /^(held|battery|unavailable)$/.test(awake().hold);
        const a = m.run('a', 35000), b = m.run('b', 0);
        await until('a hold', settled);
        console.log(`      (here: ${awake().hold})`);
        check(/kept awake/.test(m.gate(['status']).out), 'status does not say it');
        const { pid } = awake();
        process.kill(pid);
        await until('a new keeper', () => awake().pid !== pid && settled());
        const second = awake().pid;
        writeFileSync(join(m.dir, 'config.json'), JSON.stringify({ settleSeconds: 0, keepAwake: false }));
        await until('the keeper gone', () => !awake() && !lives(second));
        check(await a.exit === 0 && await b.exit === 0, `died: ${a.err} ${b.err}`);
        check(!awake(), 'a keeper was started although it is off');
    },
    async 'presets: mid by default, old names still work, unchanged old ones leave the config'(m) {
        const old = { cpu: 50, ram: 2, gpu: 0, disk: 30 };
        writeFileSync(join(m.dir, 'config.json'), JSON.stringify({ settleSeconds: 0, keepAwake: false, capacity: { ram: 64 }, presets: { build: old, test: { ...old, cpu: 33 } } }));
        const js = `const e = JSON.parse(require('fs').readFileSync(${JSON.stringify(m.state)}, 'utf8')).entries[0]; console.log(e.preset, e.demand.cpu, e.demand.ram)`;
        for (const [args, text] of [[[], 'mid 40 1.5'], [['--as', 'high'], 'high 75 2.5'], [['--as', 'build'], 'build 50 2'], [['--as', 'test'], 'test 33 2'], [['--as', 'timed'], 'exclusive 100 2'], [['--as', 'low', '--exclusive'], 'exclusive 20 1']]) {
            const r = m.gate(['run', ...args, '--', process.execPath, '-e', js]);
            check(r.code === 0 && r.out.includes(text), `${args.join(' ')}: ${r.code} ${r.out}`);
        }
        const r = m.gate(['run', '--as', 'none', '--', process.execPath, '-e', '0']);
        check(r.code === 2 && /known: .*low, mid, high, gpu, disk/.test(r.out) && !r.out.includes('build'), r.out);
        const { presets } = JSON.parse(m.gate(['config']).out.replace(/^[^{]*/, ''));
        check(!presets.build && presets.test.cpu === 33, `config: ${JSON.stringify(presets)}`);
    },
    async 'estimates: from the same folder of the project, in any worktree'(m) {
        const repo = m.path('repo'), tree = m.path('tree');
        for (const d of ['a', 'b']) { mkdirSync(join(repo, d), { recursive: true }); writeFileSync(join(repo, d, 'f'), ''); }
        for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 't'], ['worktree', 'add', '-q', tree]]) {
            const g = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
            check(g.status === 0, `git ${args[0]}: ${g.stderr}`);
        }
        const js = `console.log('from ' + JSON.parse(require('fs').readFileSync(${JSON.stringify(m.state)}, 'utf8')).entries[0].estSource)`;
        for (const [cwd, source] of [[join(repo, 'a'), 'unknown'], [join(repo, 'a'), 'history'], [join(repo, 'b'), 'unknown'], [repo, 'unknown'], [join(tree, 'a'), 'history'], [tree, 'history']]) {
            const r = m.gate(['run', '--', process.execPath, '-e', js], null, cwd);
            check(r.code === 0 && r.out.includes(`from ${source}`), `${cwd}, expected ${source}: ${r.code} ${r.out}`);
        }
        check(m.gate(['history', '--all']).out.includes(', in a'), 'history does not show the folder');
        // A guess counts only without history, and the start line and the record say which estimate was used.
        const guessed = m.gate(['run', '--est', '7', '--', process.execPath, '-e', js], null, join(repo, 'b'));
        check(guessed.out.includes('from history') && /est [\d.]+m from 1 earlier run \(--est 7 not used\)/.test(guessed.out), `a guess beside history: ${guessed.out}`);
        const first = m.gate(['run', '--est', '7', '--', process.execPath, '-e', js + '; 1'], null, join(repo, 'b'));
        check(first.out.includes('from caller') && first.out.includes('est 7m from --est'), `a guess without history: ${first.out}`);
        const [h1, h2] = m.history().slice(-2);
        check(h1.estSource === 'history' && h1.guess === 7 && h2.estSource === 'caller' && h2.est === 7 && h2.guess === undefined, `records: ${JSON.stringify([h1, h2])}`);
        check(/from history, guessed 7m/.test(m.gate(['history', '--all']).out), 'history does not show the guess');
    },
    async 'page: serves the live queue to this machine only, one server at a time'(m) {
        const ask = (url, headers = {}) => new Promise((ok, fail) => get(url, { headers }, r => { let body = ''; r.on('data', d => { body += d; }); r.on('end', () => ok({ code: r.statusCode, body })); }).on('error', fail));
        const open = () => { const r = m.gate(['page']); check(r.code === 0, r.out); return /http:\/\/127\.0\.0\.1:\d+\//.exec(r.out)[0]; };
        const server = () => JSON.parse(readFileSync(m.state, 'utf8')).page.pid;
        const a = m.run('a', null);
        await until('a started', a.started);
        await m.queue('b', 100);
        const url = open(), pid = server();
        check((await ask(url)).body.includes('<title>Loadgate</title>'), 'no page');
        const { body } = await ask(`${url}data`), shown = () => ask(`${url}data`).then(r => JSON.parse(r.body));
        check(JSON.parse(body).entries.map(e => `${e.label} ${e.running}`).join() === 'a true,b false', body);
        check(!body.includes('setTimeout'), 'the page data holds a command');
        check(JSON.parse(body).entries[1].why === 'needs 90% CPU' && m.gate(['status']).out.includes('needs 90% CPU, 10% unreserved'), `wait reasons: ${body}`);
        check((await ask(`${url}data`, { Host: 'example.com' })).code === 403, 'another host name was served');
        check(open() === url && server() === pid, 'a second page started another server');
        m.end('a');
        for (const t0 = Date.now(); (await shown()).entries.length; await sleep(300)) check(Date.now() - t0 < 30000, 'finished runs stay on the page');
        const past = async limit => { const { total, runs } = JSON.parse((await ask(`${url}history?limit=${limit}`)).body); return `${runs.map(r => r.label).join()} of ${total}`; };
        check(await past(50) === 'b,a of 2' && await past(1) === 'b of 2', `the finished runs: ${await past(50)}; ${await past(1)}`);
        process.kill(pid);
        await until('the server ended', () => !lives(pid));
        const next = open(), nextPid = server();
        check((await ask(`${next}pid`)).body === String(nextPid), 'no new server after the old one died');
        const st = JSON.parse(readFileSync(m.state, 'utf8'));
        delete st.page;
        writeFileSync(m.state, JSON.stringify(st));
        await until('a server no longer in the state ends', () => !lives(nextPid));
    },
    async 'page: changes and cancels requests, for the page itself only'(m) {
        const a = await m.queue('a', null), b = await m.queue('b', 0), c = await m.queue('c', 0);
        await until('a started', a.started);
        const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(m.gate(['page']).out)[0], server = JSON.parse(readFileSync(m.state, 'utf8')).page.pid;
        const post = (body, headers = {}) => new Promise((ok, fail) => {
            const req = request(`${url}change`, { method: 'POST', headers: { Origin: url.slice(0, -1), 'Content-Type': 'application/json', ...headers } }, r => { let text = ''; r.on('data', d => { text += d; }); r.on('end', () => ok(`${r.statusCode} ${text}`)); });
            req.on('error', fail);
            req.end(JSON.stringify(body));
        });
        const ids = { a: m.id('a'), b: m.id('b'), c: m.id('c') }, entry = label => m.entries().find(e => e.label === label);
        for (const headers of [{ Origin: 'http://example.com' }, { Origin: 'null' }, { 'Content-Type': 'text/plain' }]) check(/^403/.test(await post({ id: ids.b, cancel: true }, headers)), `accepted: ${JSON.stringify(headers)}`);
        for (const [body, text] of [[{ id: ids.c, priority: 1.5 }, 'whole number'], [{ id: ids.c, passOvers: -1 }, 'whole number'], [{ id: ids.c, timeout: 0 }, 'more than 0'], [{ id: ids.c }, 'nothing to change'],
            [{ id: 'gone', priority: 1 }, 'no request'], [{ id: ids.a, priority: 1 }, 'already running'], [{ id: ids.a, running: false, cancel: true }, 'just started']]) {
            const r = await post(body);
            check(r.startsWith('409') && r.includes(text), `${JSON.stringify(body)}: ${r}`);
        }
        check(/^400/.test(await post(null)), 'an empty change was accepted');
        check(!entry('b').cancelled && !entry('a').cancelled && entry('c').priority === 0, 'a refused change was applied');
        check(await post({ id: ids.c, priority: 2, passOvers: null, timeout: 7 }) === '200 ok', 'a change was refused');
        check(entry('c').priority === 2 && entry('c').passOvers === null && entry('c').timeout === 7, JSON.stringify(entry('c')));
        check(await post({ id: ids.b, running: false, cancel: true }) === '200 ok' && await b.exit === 77 && /by the user/.test(b.err), `b: ${b.err}`);
        check(await post({ id: ids.a, running: true, cancel: true }) === '200 ok' && await a.exit === 77, `a: ${a.err}`);
        check(await c.exit === 0, `c died: ${c.err}`);
        process.kill(server);
        await until('the server ended', () => !lives(server));
    },
    async 'page: changes figures, estimate and label, with the checks of set'(m) {
        const a = await m.gpu('a', null, 60, ['--est', '10']);
        await until('a started', a.started);
        const b = await m.gpu('b', null, 50), x = await m.gpu('x', 0, 0, ['--exclusive']);
        const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(m.gate(['page']).out)[0], server = JSON.parse(readFileSync(m.state, 'utf8')).page.pid;
        const data = () => fetch(`${url}data`).then(r => r.json()), shown = async id => (await data()).entries.find(e => e.id === id);
        const post = body => new Promise((ok, fail) => {
            const req = request(`${url}change`, { method: 'POST', headers: { Origin: url.slice(0, -1), 'Content-Type': 'application/json' } }, r => { let text = ''; r.on('data', d => { text += d; }); r.on('end', () => ok(`${r.statusCode} ${text}`)); });
            req.on('error', fail);
            req.end(JSON.stringify(body));
        });
        const ids = { a: m.id('a'), b: m.id('b'), x: m.id('x') }, before = JSON.stringify(m.entry('b').demand);
        for (const [body, text] of [[{ id: ids.b, gpu: null }, 'GPU must be a number from 0'], [{ id: ids.b, cpu: '?' }, 'CPU must be'], [{ id: ids.b, est: null }, 'the estimate must be more than 0 minutes'], [{ id: ids.b, as: 'none' }, 'unknown preset'], [{ id: ids.x, gpu: 5 }, 'is exclusive']]) {
            const r = await post(body);
            check(r.startsWith('409') && r.includes(text), `${JSON.stringify(body)}: ${r}`);
        }
        check(JSON.stringify(m.entry('b').demand) === before, 'a refused change was applied');
        const { presets } = await data();
        check(presets.low.cpu === 20 && !('timed' in presets) && (await shown(ids.b)).gpu === 50, JSON.stringify(presets));
        check(await post({ id: ids.a, est: 3, label: 'a2' }) === '200 ok' && m.entry('a2').timeout === 40, 'a running request was refused, or lost its limit');
        check(await post({ id: ids.b, as: 'low', cpu: 0, ram: 0.1, gpu: 5, disk: 0, est: 4, label: 'b2' }) === '200 ok', 'a change was refused');
        await until('b started', b.started);
        const e = await shown(ids.b);
        check(e.label === 'b2' && e.est === 4 && e.timeout === 16 && e.as === 'low' && e.type === 'low, cpu 0, ram 0.1, gpu 5, disk 0', JSON.stringify(e));
        for (const n of ['a', 'b']) m.end(n);
        for (const r of [a, b, x]) check(await r.exit === 0, `died: ${r.err}`);
        process.kill(server);
        await until('the server ended', () => !lives(server));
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
    if (process.argv[3] && !name.includes(process.argv[3])) continue;
    if (!WIN && name.startsWith('state held')) { console.log(`skip  ${name}`); continue; }
    const m = machine();
    try { await Promise.race([test(m), sleep(120000).then(() => { throw new Error('not done after 120 s'); })]); console.log(`ok    ${name}`); }
    catch (e) { failed++; console.log(`FAIL  ${name}\n      ${e.message.trim().replace(/\n/g, '\n      ')}`); }
    finally { try { m.clean(); } catch { /* a failed test's command still runs there */ } }
}
process.exit(failed ? 1 : 0);
