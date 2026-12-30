// Tests gitsync/sync.mjs, gitmerge/land.mjs and cleanup/cleanup.mjs on throwaway repos in the temp folder.
//   node tests/git-skills.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILLS = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills');
const ROOT = realpathSync.native(mkdtempSync(join(tmpdir(), 'skillbelle-git-')));
const env = { ...process.env, SKILLBELLE_HOME: join(ROOT, 'home'), GIT_CONFIG_GLOBAL: join(ROOT, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\tname = Test\n\temail = test@localhost\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');

let fails = 0, n = 0;
const check = (name, cond, got) => { n++; if (!cond) { fails++; console.log(`FAIL ${name}${got === undefined ? '' : `\n---\n${got}\n---`}`); } };
const git = (cwd, ...args) => { const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const node = (cwd, script, ...args) => { const r = spawnSync(process.execPath, [join(SKILLS, script), ...args], { cwd, env, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
const sync = (cwd, ...a) => node(cwd, 'gitsync/sync.mjs', ...a);
const land = (cwd, ...a) => node(cwd, 'gitmerge/land.mjs', ...a);
const clean = (cwd, ...a) => node(cwd, 'cleanup/cleanup.mjs', ...a);
const put = (dir, f, text) => writeFileSync(join(dir, f), text);
const commit = (dir, f, text, msg) => { put(dir, f, text); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', msg); };

// A bare origin, a main checkout and a linked worktree on a feature branch.
let seq = 0;
function setup() {
    const d = join(ROOT, `t${++seq}`), main = join(d, 'main'), wt = join(d, 'wt'), origin = join(d, 'origin.git');
    mkdirSync(d);
    git(ROOT, 'init', '-q', '--bare', origin);
    git(ROOT, 'clone', '-q', origin, main);
    commit(main, 'a.txt', 'one\ntwo\nthree\n', 'Start');
    git(main, 'push', '-q', 'origin', 'main');
    git(main, 'remote', 'set-head', 'origin', 'main');
    git(main, 'worktree', 'add', '-q', '-b', 'feat', wt);
    return { d, main, wt, origin };
}
const head = (dir, ref = 'HEAD') => git(dir, 'rev-parse', ref);
const tree = (dir, ref) => git(dir, 'rev-parse', `${ref}^{tree}`);

try {
    { // ---------- sync ----------
        const { main, wt, d, origin } = setup();
        let r = sync(wt);
        check('sync: up to date', r.code === 0 && /already up to date/.test(r.out), r.out);
        commit(wt, 'b.txt', 'b\n', 'Add b');
        commit(main, 'c.txt', 'c\n', 'Add c');
        r = sync(wt);
        check('sync: local base ahead of origin is used', r.code === 0 && /source: main .*ahead of origin\/main/.test(r.out) && /merged without conflicts/.test(r.out), r.out);
        check('sync: brought c in', existsSync(join(wt, 'c.txt')));
        commit(main, 'a.txt', 'one\nMAIN\nthree\n', 'Main edits two');
        commit(wt, 'a.txt', 'one\nFEAT\nthree\n', 'Feat edits two');
        r = sync(wt);
        check('sync: conflict lists the file and the base commit', r.code === 1 && /a\.txt\n\s+\w+ Main edits two/.test(r.out), r.out);
        check('sync: --continue refuses unmerged files', sync(wt, '--continue').code === 1);
        git(wt, 'add', 'a.txt');
        r = sync(wt, '--continue');
        check('sync: --continue refuses conflict markers', r.code === 1 && /markers/.test(r.out), r.out);
        put(wt, 'a.txt', 'one\nBOTH\nthree\n'); git(wt, 'add', 'a.txt');
        r = sync(wt, '--continue');
        check('sync: --continue commits', r.code === 0 && git(wt, 'log', '-1', '--format=%p').includes(' ') && !git(wt, 'status', '--porcelain'), r.out);
        // Uncommitted work
        commit(main, 'e.txt', 'e\n', 'Add e');
        put(wt, 'a.txt', 'one\nWIP\nthree\n'); put(wt, 'new.txt', 'n\n');
        r = sync(wt);
        check('sync: dirty tree stops', r.code === 3 && /uncommitted/.test(r.out), r.out);
        r = sync(wt, '--stash');
        check('sync: --stash restores', r.code === 0 && /stash: restored/.test(r.out) && readFileSync(join(wt, 'a.txt'), 'utf8').includes('WIP') && existsSync(join(wt, 'new.txt')) && existsSync(join(wt, 'e.txt')) && !git(wt, 'stash', 'list'), r.out);
        git(wt, 'checkout', '--', 'a.txt'); rmSync(join(wt, 'new.txt'));
        commit(main, 'f.txt', 'f\n', 'Add f'); put(wt, 'probe.log', 'p\n');
        r = sync(wt);
        check('sync: untracked files are no obstacle', r.code === 0 && existsSync(join(wt, 'f.txt')) && existsSync(join(wt, 'probe.log')), r.out);
        rmSync(join(wt, 'probe.log'));
        // Conflict then abort, with a stash
        commit(main, 'a.txt', 'one\nMAIN2\nthree\n', 'Main again'); commit(wt, 'a.txt', 'one\nFEAT2\nthree\n', 'Feat again');
        put(wt, 'keep.txt', 'k\n');
        const before = head(wt);
        r = sync(wt, '--stash');
        check('sync: conflict with stash', r.code === 1, r.out);
        r = sync(wt, '--abort');
        check('sync: --abort puts everything back', r.code === 0 && head(wt) === before && existsSync(join(wt, 'keep.txt')) && !git(wt, 'stash', 'list'), r.out);
        // Diverged base
        const other = join(d, 'other'); git(ROOT, 'clone', '-q', origin, other); commit(other, 'z.txt', 'z\n', 'Add z'); git(other, 'push', '-q');
        r = sync(wt);
        check('sync: diverged base asks', r.code === 3 && /diverged/.test(r.out), r.out);
        r = sync(wt, '--local', '--stash');
        check('sync: --local ignores origin', r.code === 1 && /source: main/.test(r.out), r.out);
        sync(wt, '--abort');
        git(wt, 'checkout', '-q', '--detach');
        check('sync: detached head stops', sync(wt).code === 3);
    }
    { // ---------- offline ----------
        const { main, wt, origin } = setup();
        commit(main, 'c.txt', 'c\n', 'Add c');
        rmSync(origin, { recursive: true, force: true });
        const r = sync(wt);
        check('sync: failed fetch falls back to the local base', r.code === 0 && /fetch failed/.test(r.out) && existsSync(join(wt, 'c.txt')), r.out);
    }
    { // ---------- squash, with the user's own edits in the base checkout ----------
        const { main, wt } = setup();
        commit(main, 'other.txt', 'x\n', 'Other'); git(main, 'push', '-q');
        commit(wt, 'b.txt', 'b\n', 'Add b'); commit(wt, 'b.txt', 'bb\n', 'fixup! Add b');
        put(main, 'other.txt', 'user edit\n'); put(main, 'staged.txt', 's\n'); git(main, 'add', 'staged.txt');
        let r = land(wt, 'prep');
        check('prep: squash signal', r.code === 0 && /signals: --squash/.test(r.out) && /to land: 2 commit/.test(r.out), r.out);
        check('land: squash needs a message', land(wt, 'land', '--squash').code === 2);
        r = land(wt, 'land', '--squash', '-m', 'Add "b"', '-m', 'Body & more');
        check('land: squash', r.code === 0 && /^landed squash \w+ onto main/.test(r.out), r.out);
        check('land: tree matches', tree(main, 'main') === tree(wt, 'feat'));
        check('land: one parent, message kept', git(main, 'log', '-1', '--format=%B%p', 'main').replace(/\s+/g, ' ').match(/^Add "b" Body & more \w+$/));
        check('land: the user\'s edits stay uncommitted', /^ M other\.txt/m.test(' ' + git(main, 'status', '--porcelain')) && /^A {2}staged\.txt/m.test(git(main, 'status', '--porcelain')), git(main, 'status', '--porcelain'));
        check('landed: squash seen', /squash-merged/.test(clean(wt, 'landed', '--branch', 'feat').out));
        // A second squash after a late fix
        commit(wt, 'b.txt', 'bbb\n', 'Late fix');
        r = land(wt, 'prep'); check('prep: after a squash', r.code === 0, r.out);
        r = land(wt, 'land', '--squash', '-m', 'Fix b');
        check('land: second squash', r.code === 0 && tree(main, 'main') === tree(wt, 'feat'), r.out);
        r = land(wt, 'prep'); check('prep: already landed', /already landed/.test(r.out), r.out);
        // Overlap
        commit(wt, 'other.txt', 'mine\n', 'Edit other');
        r = land(wt, 'prep');
        check('prep: overlapping edits stop', r.code === 3 && /overlap/.test(r.out), r.out);
        check('land: overlapping edits stop', land(wt, 'land', '--rebase').code === 3 && readFileSync(join(main, 'other.txt'), 'utf8') === 'user edit\n');
    }
    { // ---------- merge and rebase ----------
        const { main, wt } = setup();
        commit(wt, 'b.txt', 'b\n', 'Add b');
        let r = land(wt, 'prep');
        check('prep: single commit', /signals: --rebase/.test(r.out), r.out);
        r = land(wt, 'land', '--rebase');
        check('land: rebase is a fast-forward', r.code === 0 && head(main) === head(wt), r.out);
        commit(wt, 'c.txt', 'c\n', 'Add c'); commit(main, 'm.txt', 'm\n', 'Add m');
        land(wt, 'prep');
        r = land(wt, 'land', '--rebase');
        check('land: rebase drops the sync merge', r.code === 0 && !git(main, 'rev-list', '--merges', 'main') && existsSync(join(main, 'c.txt')), r.out);
        commit(wt, 'd.txt', 'd\n', 'Add d');
        land(wt, 'prep'); r = land(wt, 'land', '--merge');
        check('land: merge has two parents and a default subject', r.code === 0 && git(main, 'log', '-1', '--format=%p %s').match(/^\w+ \w+ Merge branch 'feat'$/), r.out);
        commit(wt, 'p.txt', 'p\n', 'Add p'); git(wt, 'push', '-q', 'origin', 'feat'); commit(main, 'q.txt', 'q\n', 'Add q');
        land(wt, 'prep');
        r = land(wt, 'land', '--rebase');
        check('land: rewriting a pushed branch asks', r.code === 3 && /rewrite-pushed/.test(r.out), r.out);
        put(wt, 'x.txt', 'x\n');
        check('land: uncommitted files stop it', land(wt, 'land', '--squash', '-m', 'x').code === 1);
        rmSync(join(wt, 'x.txt'));
        commit(main, 'late.txt', 'l\n', 'Moved');
        r = land(wt, 'land', '--squash', '-m', 'x');
        check('land: a base that moved is refused', r.code === 1 && /^not landed/.test(r.out), r.out);
        r = land(main, 'prep');
        check('prep: on the base', /^on the base: main\nuncommitted: none/.test(r.out), r.out);
    }
    { // ---------- base not checked out, rejected message ----------
        const { main, wt } = setup();
        git(main, 'checkout', '-q', '-b', 'else');
        commit(wt, 'b.txt', 'b\n', 'Add b');
        const hook = join(main, '.git', 'hooks', 'commit-msg');
        writeFileSync(hook, '#!/bin/sh\ngrep -q "^OK" "$1" || { echo "needs OK"; exit 1; }\n', { mode: 0o755 });
        land(wt, 'prep');
        let r = land(wt, 'land', '--squash', '-m', 'bad');
        check('land: commit-msg hook is honoured', r.code === 1 && /needs OK/.test(r.out), r.out);
        r = land(wt, 'land', '--squash', '-m', 'OK b');
        check('land: base not checked out', r.code === 0 && tree(main, 'main') === tree(wt, 'feat'), r.out);
    }
    { // ---------- cleanup ----------
        const { main, wt, d } = setup();
        const scratch = join(d, 'scratch'); mkdirSync(scratch); put(scratch, 'probe.txt', 'x');
        commit(wt, 'b.txt', 'b\n', 'Add b');
        mkdirSync(join(env.SKILLBELLE_HOME, 'screenshots'), { recursive: true });
        node(wt, 'screenshots/project.mjs', 'where');
        const { topicDir } = await import('../skills/screenshots/project.mjs');
        process.env.SKILLBELLE_HOME = env.SKILLBELLE_HOME;
        const topic = topicDir('my-topic', { cwd: wt });
        const stray = spawnSync(process.execPath, ['-e', `const c=require('child_process').spawn(process.execPath,['-e','setTimeout(()=>{},60000)',process.argv[1]],{detached:true,stdio:'ignore'});c.unref();console.log(c.pid)`, join(scratch, 'x')], { encoding: 'utf8' }).stdout.trim();
        let r = clean(wt, 'scan', '--scratch', scratch);
        check('scan: not landed', /NOT in main: 1 commit/.test(r.out), r.out);
        check('scan: finds the stray process, scratch and topic', r.out.includes(`${stray} `) && /scratch: probe\.txt/.test(r.out) && /my-topic/.test(r.out), r.out);
        r = clean(wt, 'finish', '--keep-worktree');
        check('finish: refuses an unlanded branch', r.code === 3 && git(wt, 'branch', '--show-current') === 'feat', r.out);
        land(wt, 'prep'); land(wt, 'land', '--squash', '-m', 'Add b (squashed)');
        put(wt, 'probe.log', 'p');
        r = clean(wt, 'finish', '--keep-worktree');
        check('finish: refuses uncommitted files', r.code === 3 && /probe\.log/.test(r.out), r.out);
        r = clean(wt, 'finish', '--keep-worktree', '--kill', stray, '--delete', join(wt, 'probe.log'), '--delete', join(scratch, 'probe.txt'), '--delete', join(wt, 'a.txt'), '--delete', topic, '--topic', 'my-topic');
        check('finish: done', r.code === 0 && !git(main, 'branch', '--list', 'feat') && !existsSync(join(wt, 'probe.log')) && !existsSync(join(scratch, 'probe.txt')), r.out);
        check('finish: leaves tracked files and the skillbelle folder', existsSync(join(wt, 'a.txt')) && /left .*a\.txt: git tracks it/.test(r.out) && /left .*my-topic/.test(r.out), r.out);
        check('finish: files the topic', !existsSync(topic) && readdirSync(join(topic, '..', '_done')).includes('my-topic'), r.out);
        let alive = true; try { process.kill(+stray, 0); } catch { alive = false; }
        check('finish: stopped the process', !alive);
        // Another session's worktree
        const child = join(d, 'child'); git(main, 'worktree', 'add', '-q', '-b', 'child', child); commit(child, 'k.txt', 'k\n', 'Add k');
        put(child, 'dirty.txt', 'd');
        r = clean(main, 'remove', '--worktree', child, '--branch', 'child');
        check('remove: keeps a dirty worktree', existsSync(join(child, 'dirty.txt')), r.out);
        rmSync(join(child, 'dirty.txt'));
        git(child, 'checkout', '-q', 'child');
        r = clean(main, 'remove', '--worktree', child, '--branch', 'child');
        check('remove: worktree goes, unlanded branch stays', !existsSync(child) && git(main, 'branch', '--list', 'child'), r.out);
        git(main, 'merge', '-q', 'child');
        r = clean(main, 'remove', '--worktree', child, '--branch', 'child');
        check('remove: landed branch goes', !git(main, 'branch', '--list', 'child'), r.out);
        r = clean(main, 'remove', '--worktree', main);
        check('remove: never the main checkout', r.code === 3, r.out);
    }
    { // ---------- push ----------
        const { main, wt, d, origin } = setup();
        const far = () => head(origin, 'main');
        commit(wt, 'b.txt', 'b\n', 'Add b');
        land(wt, 'prep');
        check('push: alone refuses unlanded work', land(wt, 'land', '--push').code === 2 && far() === head(main));
        let r = land(wt, 'land', '--rebase');
        check('push: not without --push', r.code === 0 && /nothing pushed/.test(r.out) && far() !== head(main), r.out);
        r = land(wt, 'land', '--push');
        check('push: alone, after a landing', r.code === 0 && /^pushed main to origin\/main: 1 commit/.test(r.out) && far() === head(main), r.out);
        r = land(wt, 'land', '--push');
        check('push: nothing left', r.code === 0 && /^nothing to push/.test(r.out), r.out);
        commit(wt, 'c.txt', 'c\n', 'Add c'); commit(wt, 'c.txt', 'c2\n', 'Edit c');
        land(wt, 'prep'); r = land(wt, 'land', '--squash', '-m', 'Add c', '--push');
        check('push: with the landing', r.code === 0 && /^landed squash/.test(r.out) && !/nothing pushed/.test(r.out) && /^pushed main/m.test(r.out) && far() === head(main), r.out);
        commit(main, 'd.txt', 'd\n', 'Add d');
        r = land(main, 'land', '--push', 'main');
        check('push: from the base itself', r.code === 0 && far() === head(main), r.out);
        // The remote moves after prep: the landing stands, the push is refused and not forced.
        const other = join(d, 'other'); git(d, 'clone', '-q', origin, other);
        commit(wt, 'e.txt', 'e\n', 'Add e'); land(wt, 'prep');
        commit(other, 'f.txt', 'f\n', 'Add f'); git(other, 'push', '-q');
        r = land(wt, 'land', '--squash', '-m', 'Add e', '--push');
        check('push: rejected', r.code === 4 && /^landed squash/.test(r.out) && /^not pushed: /m.test(r.out) && far() === head(other) && existsSync(join(main, 'e.txt')), r.out);
        git(main, 'branch', 'local-base');
        r = land(main, 'land', '--push', 'local-base');
        check('push: a base the remote lacks asks', r.code === 4 && /has no branch "local-base"/.test(r.out), r.out);
    }
    { // ---------- landed, however it got there ----------
        const { main, wt } = setup();
        commit(wt, 'b.txt', 'b\n', 'Add b'); commit(wt, 'c.txt', 'c\n', 'Add c');
        commit(main, 'm.txt', 'm\n', 'Main');
        const l = () => clean(main, 'landed', '--branch', 'feat');
        check('landed: no', l().code === 1);
        git(main, 'cherry-pick', 'feat~1', 'feat');
        check('landed: cherry-picked', /cherry-picked, 2/.test(l().out), l().out);
        commit(main, 'b.txt', 'b\nmore\n', 'Touch up'); git(main, 'reset', '-q', '--soft', 'HEAD~3'); put(main, 'extra.txt', 'e'); git(main, 'add', '-A'); git(main, 'commit', '-qm', 'Squash touched up');
        git(main, 'commit', '-q', '--allow-empty', '-m', 'later');
        check('landed: partial content is not landed', l().code === 1, l().out);
        put(main, 'b.txt', 'b\n'); git(main, 'commit', '-qam', 'Undo touch-up');
        check('landed: same content', l().code === 0 && /same content/.test(l().out), l().out);
    }
} finally {
    for (const t of readdirSync(ROOT)) try { rmSync(join(ROOT, t), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { }
    try { rmSync(ROOT, { recursive: true, force: true }); } catch { }
}
console.log(fails ? `${fails} of ${n} checks failed` : `ok: ${n} checks`);
process.exit(fails ? 1 : 0);
