// The git side of the gitsync skill (SKILL.md next to this file): finds the base and its newest copy,
// fetches, merges (or rebases) it into the current branch and prints what the agent needs to know.
//
//   node sync.mjs [<base>] [--local] [--rebase] [--source <ref>] [--stash]
//   node sync.mjs --continue        after resolving conflicts (git add them first)
//   node sync.mjs --abort           puts everything back
//
// Exit codes: 0 done, 1 conflicts to resolve, 3 the user has to decide (see the `stop:` line), 2 usage.
// Never pushes. Node 18+, no dependencies.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2), opts = {}, pos = [];
for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--source') opts.source = argv[++i];
    else if (['--local', '--rebase', '--stash', '--continue', '--abort'].includes(a)) opts[a.slice(2)] = true;
    else if (a.startsWith('--')) { console.log(`unknown option ${a}`); process.exit(2); }
    else pos.push(a);
}

const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' };
const run = (args, timeout) => spawnSync('git', args, { encoding: 'utf8', env, timeout, windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
const git = (...args) => { const r = run(args); return r.status === 0 ? r.stdout.replace(/\s+$/, '') : null; };
const ok = (...args) => run(args).status === 0;
const lines = s => (s ? s.split(/\r?\n/).filter(Boolean) : []);
const show = (arr, n, pre = '  ') => { arr.slice(0, n).forEach(x => console.log(pre + x)); if (arr.length > n) console.log(`${pre}... +${arr.length - n} more`); };
const stop = msg => { console.log(`stop: ${msg}`); process.exit(3); };
const gitPath = p => resolve(git('rev-parse', '--git-path', p) ?? p);

if (!ok('rev-parse', '--is-inside-work-tree')) stop('not a git worktree');
process.chdir(git('rev-parse', '--show-toplevel'));
const PENDING = gitPath('skillbelle-sync.json');
const rebasing = () => existsSync(gitPath('rebase-merge')) || existsSync(gitPath('rebase-apply'));
const busy = () => ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].some(f => existsSync(gitPath(f))) || rebasing();
const pending = () => { try { return JSON.parse(readFileSync(PENDING, 'utf8')); } catch { return {}; } };
const short = ref => git('rev-parse', '--short', ref);

// Worktrees share one stash stack, so the entry is found again by its sha, never by its position.
function restoreStash(sha) {
    if (!sha) return;
    const r = run(['stash', 'apply', '--index', sha]);
    if (r.status !== 0 && run(['stash', 'apply', sha]).status !== 0) {
        console.log(`stash: ${sha.slice(0, 10)} did not apply cleanly; resolve it, then drop that entry (git stash list --format="%gd %H")`);
        return;
    }
    const entry = lines(git('stash', 'list', '--format=%gd %H')).find(l => l.endsWith(sha));
    if (entry) git('stash', 'drop', entry.split(' ')[0]);
    console.log('stash: restored');
}
function finish(st, how) {
    restoreStash(st.stash);
    rmSync(PENDING, { force: true });
    const files = lines(git('diff', '--name-only', st.before, 'HEAD'));
    console.log(`${how}: HEAD ${short('HEAD')}, ${files.length} file(s) changed by the sync`);
    if (files.length) console.log('next: build and test what it touched');
}
function conflicts(st) {
    const files = lines(git('diff', '--name-only', '--diff-filter=U'));
    console.log(`conflicts in ${files.length} file(s) (with the base's commits on each):`);
    for (const f of files.slice(0, 30)) {
        console.log(`  ${f}`);
        show(lines(git('log', '--format=%h %s', '-5', `${st.mergeBase}..${st.source}`, '--', f)), 5, '      ');
    }
    if (files.length > 30) console.log(`  ... +${files.length - 30} more`);
    if (st.stash) console.log('stash: your uncommitted work is set aside and comes back with --continue or --abort');
    console.log(`next: resolve them, git add, then node "${process.argv[1]}" --continue (or --abort)`);
    process.exit(1);
}

if (opts.abort) {
    const st = pending();
    if (busy()) git(rebasing() ? 'rebase' : 'merge', '--abort');
    restoreStash(st.stash);
    rmSync(PENDING, { force: true });
    console.log(`aborted: HEAD ${short('HEAD')}`);
    process.exit(0);
}
if (opts.continue) {
    const st = pending();
    if (!st.before) stop('no sync in progress');
    const open = lines(git('diff', '--name-only', '--diff-filter=U'));
    if (open.length) { console.log('still unmerged:'); show(open, 30); process.exit(1); }
    const touched = new Set(lines(git('diff', '--name-only', 'HEAD')));
    const marked = lines(git('grep', '-lE', '^(<<<<<<<|>>>>>>>)( |$)')).filter(f => touched.has(f));
    if (marked.length) { console.log('conflict markers left in:'); show(marked, 30); process.exit(1); }
    if (busy()) {
        const r = run(rebasing() ? ['rebase', '--continue'] : ['commit', '--no-edit']);
        if (rebasing()) conflicts(st);
        if (r.status !== 0) { console.log((r.stdout + r.stderr).trim()); process.exit(1); }
    }
    finish(st, st.rebase ? 'rebased' : 'merged');
    process.exit(0);
}

// ---------- orient ----------
const branch = git('branch', '--show-current');
if (!branch) stop('detached HEAD');
if (busy()) stop('a merge, rebase or cherry-pick is already in progress');
const remotes = lines(git('remote'));
const isBranch = b => b && ok('rev-parse', '--verify', '--quiet', `refs/heads/${b}`);
const upstream = b => git('rev-parse', '--abbrev-ref', `${b}@{upstream}`);
const defaultBase = () => {
    for (const r of ['origin', ...remotes]) { const h = git('symbolic-ref', '--short', `refs/remotes/${r}/HEAD`); if (h) return h.slice(r.length + 1); }
    return ['main', 'master', 'develop'].find(isBranch);
};
const base = pos[0] ?? defaultBase();
if (!base) stop('no base branch found; name one');
const up = isBranch(base) ? upstream(base) : null;
const remote = remotes.find(r => up?.startsWith(`${r}/`)) ?? (remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0] : null);
const onBase = branch === base;
console.log(`branch: ${branch}${onBase ? ' (the base itself)' : `, base: ${base}`}`);
const dirty = lines(git('status', '--porcelain'));
if (dirty.length) { console.log(`uncommitted: ${dirty.length}`); show(dirty, 20); }

// ---------- newest copy ----------
let source = opts.source, why = 'asked for';
if (!source) {
    const local = isBranch(base) ? base : null;
    let far = null;
    if (!opts.local && remote) {
        const f = run(['fetch', '--quiet', remote, base], 90000);
        if (f.status !== 0) console.log(`fetch failed, the base may be out of date: ${((f.stderr || '').trim().split('\n').pop() || 'timed out').slice(0, 200)}`);
        else if (ok('rev-parse', '--verify', '--quiet', `refs/remotes/${remote}/${base}`)) far = `${remote}/${base}`;
    }
    if (!local && !far) stop(`no branch "${base}" here or on the remote`);
    if (!local || !far) { source = local ?? far; why = far ? 'no local copy' : opts.local || !remote ? 'local base' : 'local copy'; }
    else {
        const [ahead, behind] = git('rev-list', '--left-right', '--count', `${local}...${far}`).split(/\s+/).map(Number);
        if (ahead && behind) stop(`${local} and ${far} have diverged (${ahead} and ${behind} commits); ask which to bring in, then pass --source <ref>`);
        source = ahead ? local : far;
        why = ahead ? `${ahead} commit(s) ahead of ${far}` : behind ? `local ${local} is ${behind} behind` : `same as local ${local}`;
    }
}
if (!ok('rev-parse', '--verify', '--quiet', `${source}^{commit}`)) stop(`unknown ref ${source}`);
console.log(`source: ${source} ${short(source)} (${why})`);

if (ok('merge-base', '--is-ancestor', source, 'HEAD')) { console.log('already up to date'); process.exit(0); }

// ---------- what comes in ----------
const st = { before: git('rev-parse', 'HEAD'), source: git('rev-parse', source), mergeBase: git('merge-base', source, 'HEAD'), rebase: !!opts.rebase };
if (!st.mergeBase) stop(`${source} and ${branch} share no history`);
const incoming = lines(git('log', '--no-merges', '--format=%h %s', `HEAD..${source}`));
console.log(`incoming: ${incoming.length} commit(s)`);
show(incoming, 20);
const ours = new Set(lines(git('diff', '--name-only', st.mergeBase, 'HEAD')));
const both = lines(git('diff', '--name-only', st.mergeBase, source)).filter(f => ours.has(f));
if (both.length) { console.log(`changed on both sides: ${both.length}`); show(both, 20); }

if (onBase) {
    const r = run(['merge', '--ff-only', source]);
    if (r.status !== 0) stop(`${base} can't fast-forward to ${source}: ${(r.stderr || '').trim().split('\n')[0]}`);
    finish(st, 'fast-forwarded');
    process.exit(0);
}
// Untracked files don't get in a merge's way (git refuses by itself if one would be overwritten).
if (dirty.length && (opts.stash || dirty.some(l => !l.startsWith('??')))) {
    if (!opts.stash) stop('uncommitted changes: commit the finished work, or pass --stash to set them aside for the sync');
    const tag = `gitsync-${branch}-${Date.now()}`;
    const r = run(['stash', 'push', '-u', '-m', tag]);
    const mine = lines(git('stash', 'list', '--format=%H %gs')).find(l => l.endsWith(tag));
    if (r.status !== 0 || !mine) stop(`could not stash: ${(r.stderr || r.stdout).trim()}`);
    st.stash = mine.split(' ')[0];
}
writeFileSync(PENDING, JSON.stringify(st));
// A base commit with the same tree as one of the branch's own commits is this branch's earlier squash
// landing. Record it as merged first, or every later edit to the same lines would conflict with it.
if (!opts.rebase) {
    const mine = new Set(lines(git('log', '--format=%T', `${st.mergeBase}..HEAD`)));
    const squash = lines(git('log', '--first-parent', '--format=%H %T', `${st.mergeBase}..${st.source}`)).find(l => mine.has(l.split(' ')[1]))?.split(' ')[0];
    if (squash && ok('merge', '--no-edit', '-s', 'ours', squash)) console.log(`${short(squash)} is this branch's own earlier landing: nothing to merge from it`);
}
const r = run(opts.rebase ? ['rebase', source] : ['merge', '--no-edit', source]);
if (r.status !== 0) {
    if (busy()) conflicts(st);
    restoreStash(st.stash);
    rmSync(PENDING, { force: true });
    stop(`git ${opts.rebase ? 'rebase' : 'merge'} failed: ${(r.stderr || r.stdout).trim().slice(0, 600)}`);
}
finish(st, opts.rebase ? 'rebased' : 'merged without conflicts');
