// The git side of the gitmerge skill (SKILL.md next to this file).
//
//   node land.mjs prep [<base>] [--local] [--source <ref>] [--stash]
//        syncs the base in (gitsync's sync.mjs), then prints what the strategy choice needs
//   node land.mjs land --squash|--rebase|--merge [-m <subject> [-m <body>]... | -F <file>] [<base>]
//                      [--source <ref>] [--rewrite-pushed] [--ignore-dirty] [--push]
//        lands HEAD's tree on the local base and verifies it; the first line is the outcome
//   node land.mjs land --push [<base>]
//        only pushes the base, when the work is already on it
//
// Squash and merge commits are built with `git commit-tree` from the tested tree and the base is
// fast-forwarded to them, so what lands is exactly what was tested and the user's own edits in the
// base's checkout are never swept into the commit. Exit codes: 0 landed or ready, 1 not landed,
// 2 usage, 3 the user has to decide, 4 on the base but not pushed. Pushes only with --push, never
// forced. Node 18+, no dependencies.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2), opts = { m: [] }, pos = [];
for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-m') opts.m.push(argv[++i] ?? '');
    else if (a === '-F') opts.file = argv[++i];
    else if (a === '--source') opts.source = argv[++i];
    else if (['--local', '--stash', '--squash', '--rebase', '--merge', '--rewrite-pushed', '--ignore-dirty', '--push'].includes(a)) opts[a.slice(2)] = true;
    else if (a.startsWith('-')) { console.log(`unknown option ${a}`); process.exit(2); }
    else pos.push(a);
}
const cmd = pos.shift();

const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' };
const run = (args, o = {}) => spawnSync('git', args, { encoding: 'utf8', env, windowsHide: true, maxBuffer: 256 * 1024 * 1024, ...o });
const git = (...args) => { const r = run(args); return r.status === 0 ? r.stdout.replace(/\s+$/, '') : null; };
const ok = (...args) => run(args).status === 0;
const lines = s => (s ? s.split(/\r?\n/).filter(Boolean) : []);
const show = (arr, n) => { arr.slice(0, n).forEach(x => console.log(`  ${x}`)); if (arr.length > n) console.log(`  ... +${arr.length - n} more`); };
const out = (msg, code) => { console.log(msg); process.exit(code); };
const notLanded = why => out(`not landed: ${why}`, 1);
const decide = why => out(`stop: ${why}`, 3);
const gitPath = (p, cwd) => { const r = run(['rev-parse', '--path-format=absolute', '--git-path', p], { cwd }); return r.status === 0 ? r.stdout.trim() : p; };
const inProgress = cwd => ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'].some(f => existsSync(gitPath(f, cwd)));

if (!ok('rev-parse', '--is-inside-work-tree')) decide('not a git worktree');
process.chdir(git('rev-parse', '--show-toplevel'));
const STATE = gitPath('skillbelle-land.json'); // what prep found, for land; what landed, for cleanup
const branch = git('branch', '--show-current');
const state = () => { try { const s = JSON.parse(readFileSync(STATE, 'utf8')); return s.branch === branch ? s : {}; } catch { return {}; } };
const short = r => git('rev-parse', '--short', r);

// Where the base is checked out, if anywhere.
function checkoutOf(base) {
    let path = null;
    for (const l of lines(git('worktree', 'list', '--porcelain'))) {
        if (l.startsWith('worktree ')) path = l.slice(9);
        else if (l === `branch refs/heads/${base}`) return path;
    }
    return null;
}
// What stops a fast-forward in that checkout: an operation in progress, or tracked edits to incoming files.
function checkoutProblem(dir, base, tip) {
    if (inProgress(dir)) return `a merge, rebase or cherry-pick is in progress in ${dir}`;
    const incoming = new Set(lines(git('diff', '--name-only', base, tip)));
    const edits = lines(run(['status', '--porcelain', '--no-renames'], { cwd: dir }).stdout).map(l => l.slice(3).replace(/^"|"$/g, ''));
    const hit = edits.filter(f => incoming.has(f));
    return hit.length ? `uncommitted changes in ${dir} overlap the landing: ${hit.slice(0, 10).join(', ')}${hit.length > 10 ? ` +${hit.length - 10} more` : ''}` : null;
}
const isPushed = () => {
    const up = git('rev-parse', '--abbrev-ref', `${branch}@{upstream}`);
    const remotes = lines(git('remote'));
    if (up && remotes.some(r => up === `${r}/${branch}`)) return true;
    return remotes.some(r => ok('rev-parse', '--verify', '--quiet', `refs/remotes/${r}/${branch}`));
};
// Pushes the local base where a plain `git push` from it would go, and ends the script.
function pushBase(base) {
    const notPushed = why => out(`not pushed: ${why}`, 4);
    const remotes = lines(git('remote')), conf = k => git('config', k), own = conf(`branch.${base}.remote`);
    const remote = [conf(`branch.${base}.pushRemote`), conf('remote.pushDefault'), own, 'origin', remotes.length === 1 && remotes[0]].find(r => remotes.includes(r));
    if (!remote) notPushed('no remote to push to');
    const name = (remote === own && conf(`branch.${base}.merge`)?.replace(/^refs\/heads\//, '')) || base, far = `refs/remotes/${remote}/${name}`;
    if (!ok('rev-parse', '--verify', '--quiet', far)) notPushed(`${remote} has no branch "${name}"; ask before creating it`);
    const commits = lines(git('log', '--format=%h %s', `${far}..refs/heads/${base}`));
    if (!commits.length) out(`nothing to push: ${remote}/${name} has all of ${base}`, 0);
    // From the base's checkout, so a pre-push hook sees the tree being pushed.
    const r = run(['push', remote, `refs/heads/${base}:refs/heads/${name}`], { cwd: checkoutOf(base) ?? undefined });
    if (r.status !== 0) notPushed((r.stderr || r.stdout).trim().slice(-600));
    console.log(`pushed ${base} to ${remote}/${name}: ${commits.length} commit(s)`);
    show(commits, 20);
    process.exit(0);
}

if (cmd === 'prep') {
    const sync = join(dirname(fileURLToPath(import.meta.url)), '..', 'gitsync', 'sync.mjs');
    if (!existsSync(sync)) decide(`the gitsync skill is not installed next to this one (${sync})`);
    const passed = [pos[0], opts.local && '--local', opts.stash && '--stash', ...(opts.source ? ['--source', opts.source] : [])].filter(Boolean);
    // On the base itself there is nothing to sync or land: say so before anything moves.
    const remoteHead = git('symbolic-ref', '--short', 'refs/remotes/origin/HEAD')?.replace(/^origin\//, '');
    const assumed = pos[0] ?? remoteHead ?? ['main', 'master', 'develop'].find(b => ok('rev-parse', '--verify', '--quiet', `refs/heads/${b}`));
    if (branch && branch === assumed) {
        const dirty = lines(git('status', '--porcelain'));
        console.log(`on the base: ${branch}\nuncommitted: ${dirty.length || 'none'}`); show(dirty, 30);
        if (dirty.length) { console.log('recent subjects:'); show(lines(git('log', '--format=%s', '-8')), 8); }
        process.exit(0);
    }
    const r = spawnSync(process.execPath, [sync, ...passed], { encoding: 'utf8', env, windowsHide: true });
    process.stdout.write(r.stdout); process.stderr.write(r.stderr ?? '');
    if (r.status !== 0) process.exit(r.status ?? 1);
    const base = r.stdout.match(/, base: (.+)$/m)?.[1].trim(), source = r.stdout.match(/^source: (\S+)/m)?.[1];
    writeFileSync(STATE, JSON.stringify({ branch, base, source }));

    const commits = lines(git('log', '--no-merges', '--format=%h %s', `${source}..HEAD`));
    const dirty = lines(git('status', '--porcelain')).length;
    if (dirty && ok('diff', '--quiet', source, 'HEAD')) decide(`nothing committed to land, but ${dirty} uncommitted file(s): commit the finished work, then prep again`);
    if (ok('diff', '--quiet', source, 'HEAD')) out(ok('diff', '--quiet', base, 'HEAD') ? 'already landed' : `nothing of its own to land (same tree as ${source})`, 0);
    console.log(`\nto land: ${commits.length} commit(s), ${lines(git('diff', '--name-only', source, 'HEAD')).length} file(s)`);
    show(commits, 20);
    const last = lines(git('log', '--first-parent', '--format=%p|%s', '-30', source)).map(l => l.split(/\|(.*)/s));
    const merges = last.filter(([p]) => p.includes(' ')).length;
    console.log(`${base} history: ${merges} merge commit(s) in the last ${last.length}; recent subjects:`);
    show(last.slice(0, 8).map(x => x[1]), 8);
    const pushed = isPushed(), noisy = commits.filter(c => /^\S+ (wip|fixup!|squash!|address |try |tmp|temp\b|oops)/i.test(c)).length;
    console.log(`branch pushed: ${pushed ? 'yes' : 'no'}`);
    const hint = merges > last.length / 2 ? '--merge (the base lands by merge commits)'
        : commits.length === 1 ? `--rebase (a single commit lands as it is)${lines(git('rev-list', '--merges', `${source}..HEAD`)).length ? ', or --squash if the sync had conflicts or needed fixes' : ''}`
        : noisy ? `--squash (${noisy} WIP or fixup commit(s))`
        : '--squash for one commit per change, --rebase if features land as runs of commits';
    console.log(`signals: ${hint}`);
    if (dirty) console.log(`before landing: commit or delete the ${dirty} uncommitted file(s), or pass --ignore-dirty to leave them out`);
    const dir = checkoutOf(base);
    const problem = dir && checkoutProblem(dir, base, 'HEAD');
    console.log(`${base} is ${dir ? `checked out in ${dir}` : 'not checked out'}${problem ? `\nstop: ${problem}` : ''}`);
    process.exit(problem ? 3 : 0);
}

if (cmd === 'land') {
    const strategy = ['squash', 'rebase', 'merge'].filter(s => opts[s]);
    if (strategy.length > 1 || (!strategy.length && !opts.push)) out('usage: land needs exactly one of --squash, --rebase, --merge', 2);
    const how = strategy[0], st = state();
    const base = pos[0] ?? st.base, source = opts.source ?? st.source ?? base;
    if (!base) out('no base: run prep first, or name it', 2);
    if (!how) {
        if (!ok('rev-parse', '--verify', '--quiet', `refs/heads/${base}`)) out(`no local branch "${base}"`, 2);
        if (![base, source, st.landed].some(r => r && ok('diff', '--quiet', r, 'HEAD'))) out(`${branch || 'HEAD'} has work that is not on ${base}: land it with a strategy`, 2);
        pushBase(base);
    }
    if (!branch) notLanded('detached HEAD');
    if (branch === base) notLanded(`already on ${base}`);
    if (inProgress()) notLanded('a merge, rebase or cherry-pick is in progress');
    const dirty = lines(git('status', '--porcelain'));
    if (dirty.length && !opts['ignore-dirty']) { console.log(`not landed: ${dirty.length} uncommitted change(s) would be left out; commit them, or pass --ignore-dirty`); show(dirty, 20); process.exit(1); }
    if (!ok('merge-base', '--is-ancestor', source, 'HEAD')) notLanded(`${source} is not in ${branch} yet; run prep again`);
    const old = git('rev-parse', '--verify', '--quiet', `refs/heads/${base}`);
    if (old && !ok('merge-base', '--is-ancestor', old, 'HEAD')) notLanded(`${base} has moved since the sync; run prep again`);
    if (ok('diff', '--quiet', source, 'HEAD') && old && ok('diff', '--quiet', old, 'HEAD')) {
        console.log('already landed');
        if (opts.push) pushBase(base);
        process.exit(0);
    }
    const dir = checkoutOf(base), problem = dir && checkoutProblem(dir, base, 'HEAD');
    if (problem) decide(problem);

    const tested = git('rev-parse', 'HEAD'), own = lines(git('log', '--no-merges', '--format=%H', `${source}..HEAD`));
    const parent = git('rev-parse', `${source}^{commit}`);
    let tip;
    if (how === 'rebase') {
        if (lines(git('rev-list', '--merges', `${source}..HEAD`)).length) {
            if (isPushed() && !opts['rewrite-pushed']) decide(`rebasing would rewrite ${branch}, which is pushed; ask, then pass --rewrite-pushed`);
            const r = run(['rebase', source]);
            const same = r.status === 0 && ok('diff', '--quiet', tested, 'HEAD');
            if (!same) {
                if (r.status !== 0) git('rebase', '--abort'); else git('reset', '--hard', tested);
                decide(`the rebase ${r.status !== 0 ? 'hits conflicts' : 'ends on a different tree than the tested one'} (put back); ask whether to land with --squash or --merge instead`);
            }
        }
        tip = git('rev-parse', 'HEAD');
    } else {
        let message = opts.file ? readFileSync(resolve(opts.file), 'utf8') : opts.m.join('\n\n');
        if (!message.trim()) {
            if (how === 'merge') message = `Merge branch '${branch}'`;
            else if (own.length === 1) message = git('log', '-1', '--format=%B', own[0]);
            else out('a squash of several commits needs a message (-m or -F)', 2);
        }
        const file = join(tmpdir(), `skillbelle-msg-${process.pid}.txt`);
        writeFileSync(file, message.trim() + '\n');
        try {
            // commit-tree runs no hooks, so give a commit-msg hook (commitlint and the like) its say.
            const hook = run(['hook', 'run', '--ignore-missing', 'commit-msg', '--', file]);
            if (hook.status !== 0 && !/not a git command/.test(hook.stderr)) notLanded(`the commit-msg hook refused the message:\n${(hook.stdout + hook.stderr).trim()}`);
            const sign = git('config', '--type=bool', 'commit.gpgsign') === 'true' ? ['-S'] : [];
            const r = run(['commit-tree', ...sign, 'HEAD^{tree}', '-p', parent, ...(how === 'merge' ? ['-p', tested] : []), '-F', file]);
            if (r.status !== 0) notLanded(`git commit-tree failed: ${r.stderr.trim()}`);
            tip = r.stdout.trim();
        } finally { rmSync(file, { force: true }); }
    }

    const note = `gitmerge: ${how} ${branch}`;
    const r = dir ? run(['merge', '--ff-only', tip], { cwd: dir, env: { ...env, GIT_REFLOG_ACTION: note } })
        : run(['update-ref', '-m', note, `refs/heads/${base}`, tip, old ?? '0'.repeat(40)]);
    if (r.status !== 0) notLanded(`${base} did not move: ${(r.stderr || r.stdout).trim().slice(0, 600)}`);

    if (git('rev-parse', `refs/heads/${base}`) !== tip) notLanded(`${base} is not at ${tip} after the landing`);
    if (!ok('diff', '--quiet', tested, base)) notLanded(`${base}'s tree differs from the tested one`);
    const files = lines(git('diff', '--name-only', parent, tip));
    writeFileSync(STATE, JSON.stringify({ branch, base, source, landed: tip, from: parent }));
    console.log(`landed ${how} ${short(tip)} onto ${base}`);
    console.log(`${how === 'rebase' ? `${own.length} commit(s)` : git('log', '-1', '--format=%s', tip)}; ${files.length} file(s); tree verified${opts.push ? '' : '; nothing pushed'}`);
    if (opts.push) pushBase(base);
    process.exit(0);
}
out('usage: land.mjs prep|land (see the top of this file)', 2);
