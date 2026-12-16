// The mechanical side of the cleanup skill (SKILL.md next to this file). It finds and removes; the
// agent decides what is the session's own, because only the session's history says that.
//
//   node cleanup.mjs scan [--scratch <dir>] [--base <b>] [--targets <a,b>]
//        read-only: worktree, branch and where it landed, remote branch and PRs, uncommitted files,
//        processes, containers, scratch files, screenshots topics and backlog items it may concern
//   node cleanup.mjs finish [--kill <pid,..>] [--delete <path> ...] [--topic <slug>] [--dotnet]
//                           [--keep-branch] [--keep-worktree] [--delete-remote] [--force]
//                           [--base <b>] [--targets <a,b>]
//        stops and deletes what it is given, then removes this session's branch (only if it landed)
//        and worktree (on Windows once the session has exited)
//   node cleanup.mjs remove --worktree <dir> [--branch <b>] [--targets <a,b>] [--force]
//        removes another session's worktree now, and its branch if it landed
//   node cleanup.mjs landed --branch <b> --targets <a,b>
//        exit 0 if the branch's work is in one of the targets, however it got there
//
// Exit codes: 0 done, 1 not landed, 2 usage, 3 something needs the user (`stop:` line). Node 18+.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WIN = process.platform === 'win32';
const HERE = dirname(fileURLToPath(import.meta.url));
const FLAGS = ['dotnet', 'keep-branch', 'keep-worktree', 'delete-remote', 'force'];
const [cmd, ...argv] = process.argv.slice(2), opts = { delete: [] };
for (let i = 0; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--') || !(FLAGS.includes(k) || ['scratch', 'base', 'targets', 'kill', 'delete', 'topic', 'worktree', 'branch'].includes(k))) { console.log(`unknown argument ${argv[i]}`); process.exit(2); }
    if (FLAGS.includes(k)) opts[k] = true;
    else { const v = argv[++i]; if (v === undefined) { console.log(`--${k} needs a value`); process.exit(2); } if (k === 'delete') opts.delete.push(v); else opts[k] = v; }
}
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
const sh = (exe, args, o = {}) => spawnSync(exe, args, { encoding: 'utf8', env, windowsHide: true, maxBuffer: 256 * 1024 * 1024, ...o });
const gitAt = (cwd, ...args) => { const r = sh('git', args, { cwd }); return r.status === 0 ? r.stdout.replace(/\s+$/, '') : null; };
const lines = s => (s ? s.split(/\r?\n/).filter(Boolean) : []);
const show = (arr, n, pre = '  ') => { arr.slice(0, n).forEach(x => console.log(pre + x)); if (arr.length > n) console.log(`${pre}... +${arr.length - n} more`); };
const list = v => (v ?? '').split(',').map(s => s.trim()).filter(Boolean);
const norm = p => { const x = p.replace(/\\/g, '/').replace(/\/+$/, ''); return WIN ? x.toLowerCase() : x; };
const real = p => { try { return realpathSync.native(p); } catch { return resolve(p); } };
const same = (a, b) => norm(real(a)) === norm(real(b));
const inside = (p, d) => { const r = relative(real(d), real(p)); return r !== '' && !r.startsWith('..') && !isAbsolute(r); };
const stop = msg => { console.log(`stop: ${msg}`); process.exit(3); };

// ---------- repo ----------
const top = gitAt(process.cwd(), 'rev-parse', '--show-toplevel');
const git = (...a) => gitAt(top ?? process.cwd(), ...a);
const ok = (...a) => git(...a) !== null;
const worktrees = () => {
    const w = [];
    for (const l of lines(git('worktree', 'list', '--porcelain'))) {
        if (l.startsWith('worktree ')) w.push({ path: l.slice(9) });
        else if (l.startsWith('branch ')) w.at(-1).branch = l.slice(7).replace('refs/heads/', '');
    }
    return w;
};
const wts = top ? worktrees() : [];
const main = wts[0]?.path; // git always lists the main checkout first
const linked = !!top && !same(top, main);
const branch = git('branch', '--show-current') || null;
const remotes = lines(git('remote'));
// What gitmerge's land.mjs landed from this branch (a reused worktree can still hold an older branch's).
const landState = () => { try { const s = JSON.parse(readFileSync(resolve(top, git('rev-parse', '--git-path', 'skillbelle-land.json')), 'utf8')); return s.branch === branch ? s : {}; } catch { return {}; } };
const defaultBase = () => {
    for (const r of ['origin', ...remotes]) { const h = git('symbolic-ref', '--short', `refs/remotes/${r}/HEAD`); if (h) return h.slice(r.length + 1); }
    return ['main', 'master', 'develop'].find(b => ok('rev-parse', '--verify', '--quiet', `refs/heads/${b}`));
};
const base = opts.base ?? (top ? landState().base ?? defaultBase() : null);
const targetsFor = () => [...new Set([base, ...remotes.map(r => `${r}/${base}`), ...list(opts.targets)])].filter(Boolean);

// Whether a branch's work is in a target: merged, rebased or cherry-picked, squashed, or the same content.
function landed(ref, targets) {
    const tip = git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`), out = [];
    if (!tip) return { any: false, missing: true, out: [`branch ${ref} not found`] };
    let any = false;
    const [maj, min] = (git('--version')?.match(/(\d+)\.(\d+)/) ?? [0, 0, 0]).slice(1).map(Number);
    for (const t of targets) {
        const target = git('rev-parse', '--verify', '--quiet', `${t}^{commit}`);
        if (!target) continue;
        const mb = git('merge-base', target, tip);
        if (!mb) { out.push(`not in ${t}: no shared history`); continue; }
        let how = ok('merge-base', '--is-ancestor', tip, target) ? 'merged' : null;
        const cherry = how ? [] : lines(git('cherry', target, tip));
        if (!how && cherry.length && !cherry.some(l => l.startsWith('+'))) how = `rebased or cherry-picked, ${cherry.length} commit(s)`;
        if (!how) {
            // The branch's net change as one commit, compared with the target's commits by patch id.
            const probe = git('-c', 'user.name=probe', '-c', 'user.email=probe@localhost', 'commit-tree', `${tip}^{tree}`, '-p', mb, '-m', 'landed probe');
            if (probe && git('cherry', target, probe)?.startsWith('-')) how = 'squash-merged';
        }
        // Merging it would change nothing: a squash touched up later, or a manual copy (git 2.38+).
        if (!how && (maj > 2 || min >= 38)) {
            const tree = git('merge-tree', '--write-tree', '--no-messages', target, tip);
            if (tree && lines(tree)[0] === git('rev-parse', `${target}^{tree}`)) how = 'same content already there';
        }
        const files = how ? [] : lines(git('diff', '--name-only', mb, tip));
        if (!how && !files.length) how = 'no changes of its own';
        if (how) { any = true; out.push(`landed in ${t}: ${how}`); continue; }
        const differ = files.filter(f => git('rev-parse', '--verify', '--quiet', `${tip}:${f}`) !== git('rev-parse', '--verify', '--quiet', `${target}:${f}`));
        out.push(`NOT in ${t}: ${git('rev-list', '--count', `${mb}..${tip}`)} commit(s), ${differ.length} of ${files.length} file(s) differ: ${differ.slice(0, 8).join(', ')}${differ.length > 8 ? ` +${differ.length - 8} more` : ''}`);
    }
    if (!any) {
        const pr = pullRequests(ref).find(p => p.state === 'MERGED' && p.headRefOid === tip);
        if (pr) { any = true; out.push(`landed: PR #${pr.number} merged`); }
    }
    return { any, out: out.length ? out : ['none of the targets exist'] };
}
const remoteOf = ref => remotes.find(r => ok('rev-parse', '--verify', '--quiet', `refs/remotes/${r}/${ref}`));
let prs; // null when gh can't tell
function pullRequests(ref) {
    if (prs === undefined) {
        const r = remoteOf(ref) || git('config', `branch.${ref}.remote`) ? sh('gh', ['pr', 'list', '--head', ref, '--state', 'all', '--json', 'number,state,url,headRefOid'], { cwd: top, timeout: 20000 }) : { status: 0, stdout: '[]' };
        try { prs = r.status === 0 ? JSON.parse(r.stdout) : null; } catch { prs = null; }
    }
    return prs ?? [];
}

// ---------- processes ----------
function processes() {
    if (WIN) {
        const r = sh('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
            '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress'], { timeout: 60000 });
        try { return JSON.parse(r.stdout).map(p => ({ pid: p.ProcessId, ppid: p.ParentProcessId, name: p.Name, cmd: p.CommandLine ?? '' })); } catch { return []; }
    }
    return lines(sh('ps', ['-axo', 'pid=,ppid=,command=']).stdout).map(l => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean)
        .map(([, pid, ppid, c]) => ({ pid: +pid, ppid: +ppid, name: c.split(/\s/)[0].split('/').pop(), cmd: c }));
}
// Processes whose command line names one of the folders, leaving out this script and everything above it.
function processesIn(folders) {
    const all = processes(), by = new Map(all.map(p => [p.pid, p])), skip = new Set();
    for (let p = process.pid; p && !skip.has(p); p = by.get(p)?.ppid) skip.add(p);
    const needles = folders.filter(Boolean).flatMap(f => [norm(resolve(f)), norm(real(f))]);
    return all.filter(p => !skip.has(p.pid) && p.ppid !== process.pid && needles.some(n => norm(p.cmd).includes(n)));
}
const kill = pid => WIN ? sh('taskkill', ['/PID', pid, '/T', '/F']).status === 0 : (() => { try { process.kill(+pid, 'SIGKILL'); return true; } catch { return false; } })();

// ---------- neighbours ----------
const sibling = (...p) => { const f = join(HERE, '..', ...p); return existsSync(f) ? f : null; };
const shotsProject = async () => { const f = sibling('screenshots', 'project.mjs'); return f ? import(pathToFileURL(f).href) : null; };

async function scan() {
    if (!top) console.log('not in a git repo');
    else {
        console.log(`worktree: ${top}${linked ? ` (linked; main checkout ${main})` : ' (the main checkout)'}`);
        sh('git', ['fetch', '--quiet', '--prune'], { cwd: top, timeout: 60000 });
        if (!branch) console.log('branch: none (detached)');
        else if (branch === base) console.log(`branch: ${branch} (the base: nothing to delete)`);
        else {
            console.log(`branch: ${branch}`);
            const l = landed(branch, targetsFor());
            show(l.out, 10);
            if (!l.any) for (const w of wts.filter(w => w.branch === base)) {
                const mine = new Set(lines(git('diff', '--name-only', `${base}...${branch}`)));
                const n = lines(gitAt(w.path, 'status', '--porcelain')).filter(x => mine.has(x.slice(3))).length;
                if (n) console.log(`  ${n} of its files are uncommitted in ${w.path} (a squash not committed yet?): keep the branch`);
            }
            const r = remoteOf(branch);
            if (r) console.log(`remote branch: ${r}/${branch}`);
            const p = pullRequests(branch);
            if (prs === null) console.log('pull requests: unknown (gh is missing or not signed in)');
            p.forEach(x => console.log(`pull request #${x.number}: ${x.state} ${x.url}`));
        }
        const dirty = lines(git('status', '--porcelain', '--untracked-files=all'));
        console.log(`uncommitted: ${dirty.length || 'none'}`); show(dirty, 25);
    }
    const ps = processesIn([linked && top, opts.scratch]);
    console.log(`processes in the worktree or scratch: ${ps.length || 'none'}`);
    show(ps.map(p => `${p.pid} ${p.name}: ${p.cmd.replace(/\s+/g, ' ').slice(0, 140)}`), 20);
    const d = sh('docker', ['ps', '-a', '--format', '{{.Names}} ({{.Image}}, created {{.RunningFor}}, {{.State}})'], { timeout: 15000 });
    if (d.status === 0 && d.stdout.trim()) { console.log('containers:'); show(lines(d.stdout), 15); }
    if (opts.scratch) {
        let e = []; try { e = readdirSync(opts.scratch, { withFileTypes: true }).map(x => x.name + (x.isDirectory() ? '/' : '')); } catch { }
        console.log(`scratch: ${e.length ? '' : 'empty'}${e.slice(0, 40).join(', ')}${e.length > 40 ? ` +${e.length - 40} more` : ''}`);
    }
    const shots = await shotsProject(), dir = shots?.projectDir();
    const recent = dir ? shots.topics(dir).filter(t => Date.now() - t.at < 3 * 864e5) : [];
    if (recent.length) console.log(`recent screenshots topics in ${dir}: ${recent.map(t => t.name).join(', ')}`);
    const board = sibling('backlog', 'board.mjs');
    if (board && top) {
        const st = landState();
        const files = st.landed ? git('diff', '--name-only', st.from, st.landed) : branch && branch !== base ? git('diff', '--name-only', `${base}...${branch}`) : '';
        const r = sh(process.execPath, [board, 'match'], { cwd: top, input: files ?? '' });
        console.log(r.status === 3 ? 'backlog: no board' : r.stdout.trim());
    }
}

async function finish() {
    const pids = list(opts.kill);
    for (const p of pids) console.log(kill(p) ? `stopped ${p}` : `could not stop ${p} (already gone?)`);
    if (opts.dotnet) { sh('dotnet', ['build-server', 'shutdown'], { timeout: 60000 }); console.log('dotnet build servers stopped'); }

    const home = process.env.SKILLBELLE_HOME ? resolve(process.env.SKILLBELLE_HOME) : join(homedir(), 'skillbelle');
    let removed = 0;
    for (const p of opts.delete.map(x => resolve(x))) {
        if (!existsSync(p)) continue;
        const allowed = inside(p, tmpdir()) || (opts.scratch && inside(p, opts.scratch)) || (top && inside(p, top));
        if (same(p, home) || inside(p, home) || !allowed) { console.log(`left ${p}: only files in the temp folder or this worktree are deleted here`); continue; }
        if (top && inside(p, top) && lines(git('ls-files', '--', p)).length) { console.log(`left ${p}: git tracks it`); continue; }
        try { rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); removed++; } catch (e) { console.log(`left ${p}: ${e.message}`); }
    }
    if (opts.delete.length) console.log(`deleted ${removed} of ${opts.delete.length} path(s)`);

    if (opts.topic) {
        const to = (await shotsProject())?.fileDone(opts.topic);
        console.log(to ? `screenshots filed: ${to}` : `no screenshots topic "${opts.topic}"`);
    }
    if (!top) return;

    const own = branch && branch !== base && !opts['keep-branch'] ? branch : null;
    if (linked || own) {
        const dirty = lines(git('status', '--porcelain', '--untracked-files=all'));
        if (dirty.length && !opts.force) { console.log(`uncommitted: ${dirty.length}`); show(dirty, 25); stop('commit, delete or (once the user agrees) --force them; branch and worktree left alone'); }
    }
    if (linked && !branch && !opts.force) {
        const l = landed('HEAD', targetsFor());
        if (!l.any) { show(l.out, 10, ''); stop('the detached HEAD has commits that landed nowhere: give them a branch, or --force once the user agrees'); }
    }
    if (own) {
        const l = landed(own, targetsFor());
        show(l.out, 10, '');
        if (!l.any && !opts.force) stop(`${own} has not landed: ask whether to discard (--force), land it first or keep it (--keep-branch)`);
        const remote = remoteOf(own);
        if (remote && opts['delete-remote']) {
            if (pullRequests(own).some(p => p.state === 'OPEN')) console.log(`kept ${remote}/${own}: it has an open pull request`);
            else console.log(sh('git', ['push', remote, '--delete', own], { cwd: top, timeout: 60000 }).status === 0 ? `deleted ${remote}/${own}` : `could not delete ${remote}/${own}`);
        } else if (remote) console.log(`kept ${remote}/${own}`);
        if (linked) git('checkout', '--quiet', '--detach');
        else if (!ok('switch', '--quiet', base)) stop(`could not switch ${top} to ${base}; ${own} left alone`);
        git('branch', '-D', own);
        console.log(ok('rev-parse', '--verify', '--quiet', `refs/heads/${own}`) ? `could not delete branch ${own}` : `deleted branch ${own}`);
    }
    if (linked && !opts['keep-worktree']) removeWorktree(top, { now: false, force: opts.force, keepBranch: branch && !own ? branch : null });
}

function removeWorktree(dir, { now, force, del, keepBranch }) {
    if (WIN) {
        const ps = ['pwsh', 'powershell'].find(x => sh(x, ['-NoProfile', '-Command', 'exit 0']).status === 0);
        if (keepBranch) git('checkout', '--quiet', '--detach'); // the helper skips a worktree that is on a branch
        const r = sh(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'remove-after-exit.ps1'), '-Worktree', dir, '-Repo', main, ...(now ? ['-Now'] : []), ...(del ? ['-Branch', del] : []), ...(force ? ['-Force'] : [])], { cwd: main });
        const text = (r.stdout + r.stderr).trim();
        if (text) console.log(text);
        if (now) {
            const log = join(tmpdir(), 'skillbelle-cleanup', `${dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop()}.log`);
            try { const l = lines(readFileSync(log, 'utf8')); show(l.slice(l.findLastIndex(x => / start: /.test(x)) + 1), 12, ''); } catch { }
        }
        return;
    }
    process.chdir(main);
    const r = sh('git', ['worktree', 'remove', ...(force ? ['--force'] : []), dir], { cwd: main });
    console.log(r.status === 0 ? `removed ${dir}` : `could not remove ${dir}: ${r.stderr.trim()}`);
    gitAt(main, 'worktree', 'prune');
    if (del && r.status === 0) console.log(gitAt(main, 'branch', '-D', del) !== null ? `deleted branch ${del}` : `could not delete branch ${del}`);
}

switch (cmd) {
    case 'scan': await scan(); break;
    case 'finish': await finish(); break;
    case 'remove': {
        if (!opts.worktree) { console.log('usage: remove --worktree <dir> [--branch <b>] [--targets <a,b>] [--force]'); process.exit(2); }
        if (!top) stop('run it from a checkout of the same repo');
        if (same(opts.worktree, main) || same(opts.worktree, top)) stop('that is the main checkout or this session\'s own worktree');
        let del = opts.branch;
        if (del) {
            const l = landed(del, [...targetsFor(), ...(branch ? [branch] : [])]);
            if (!l.missing) show(l.out, 10, '');
            if (l.missing || (!l.any && !opts.force)) { if (!l.missing) console.log(`kept branch ${del}`); del = undefined; }
        }
        if (!existsSync(opts.worktree)) {
            git('worktree', 'prune');
            console.log(`worktree already gone${del ? `; ${git('branch', '-D', del) !== null ? 'deleted' : 'could not delete'} branch ${del}` : ''}`);
        } else {
            const on = worktrees().find(w => same(w.path, opts.worktree))?.branch;
            if (on && on !== opts.branch) stop(`that worktree is on ${on}; it may belong to another session`);
            if (on && !del) gitAt(opts.worktree, 'checkout', '--quiet', '--detach');
            removeWorktree(resolve(opts.worktree), { now: true, force: opts.force, del });
        }
        break;
    }
    case 'landed': {
        if (!opts.branch) { console.log('usage: landed --branch <b> [--targets <a,b>]'); process.exit(2); }
        const l = landed(opts.branch, targetsFor());
        show(l.out, 10, '');
        process.exitCode = l.any ? 0 : 1;
        break;
    }
    default: console.log('usage: cleanup.mjs scan|finish|remove|landed (see the top of this file)'); process.exitCode = 2;
}
