// Tests how screenshots/project.mjs, shots.mjs and compare.mjs find or create a project's folder.
//   node tests/screenshots-project.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'screenshots');
const ROOT = realpathSync.native(mkdtempSync(join(tmpdir(), 'skillbelle-shots-')));
const HOME = join(ROOT, 'home', 'screenshots'), plain = join(ROOT, 'scratchpad'), app = join(ROOT, 'plain-app'), repo = join(ROOT, 'My.Repo'), wt = join(ROOT, 'wt');
const env = { ...process.env, SKILLBELLE_HOME: join(ROOT, 'home') };
let fails = 0, n = 0;
const check = (name, cond, got) => { n++; if (!cond) { fails++; console.log(`FAIL ${name}\n---\n${got}\n---`); } };
const run = (cwd, script, ...args) => { const r = spawnSync(process.execPath, [join(SKILL, script), ...args], { cwd, env, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
const git = (cwd, ...args) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); };
const projects = () => existsSync(HOME) ? readdirSync(HOME).sort().join(',') : '';
const refused = r => r.code === 2 && /no git repository at .*--project <name>/.test(r.out) && !/\n\s+at /.test(r.out);

try {
    for (const d of [plain, app, repo, join(ROOT, 'b'), join(ROOT, 'a')]) mkdirSync(d);
    git(repo, 'init', '-q'); git(repo, 'commit', '-q', '--allow-empty', '-m', 'x'); git(repo, 'remote', 'add', 'origin', 'https://example.com/x/My.Repo.git');
    git(repo, 'worktree', 'add', '-q', wt);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    for (const d of ['b', 'a']) writeFileSync(join(ROOT, d, '01-x.png'), png);
    const scenario = join(ROOT, 's.mjs');
    writeFileSync(scenario, "export const steps = [{ nav: 'data:text/html,hi', settle: 0 }, { shot: '01-hi' }];");
    let r;

    // Outside a repository: a clear message, nothing created
    check('where outside', refused(r = run(plain, 'project.mjs')), r.out);
    check('shots outside', refused(r = run(plain, 'shots.mjs', scenario, '--topic', 't')), r.out);
    check('compare folders outside', refused(r = run(plain, 'compare.mjs', '../b', '../a', '--topic', 't')), r.out);
    check('compare files outside', refused(r = run(plain, 'compare.mjs', '../b/01-x.png', '../a/01-x.png', '--topic', 't')), r.out);
    check('nothing created', projects() === '', projects());

    // A repository, then its worktree
    r = run(repo, 'shots.mjs', scenario, '--topic', 't');
    check('repository creates its project', r.code === 0 && projects() === 'my-repo' && existsSync(join(HOME, 'my-repo', 't', '01-hi.png')), r.out);
    r = run(wt, 'compare.mjs', '../b', '../a', '--topic', 'pairs');
    check('worktree finds it', r.code === 0 && projects() === 'my-repo' && existsSync(join(HOME, 'my-repo', 'pairs', '01-x.png')), r.out);

    // --project: an existing project by name, or a new one; its path is found again without the option
    r = run(plain, 'project.mjs', '--project', 'My.Repo');
    check('--project finds an existing one', r.code === 0 && /topics: .*pairs/.test(r.out) && projects() === 'my-repo', r.out);
    r = run(app, 'shots.mjs', scenario, '--topic', 't', '--project', 'Plain App');
    check('--project creates one', r.code === 0 && projects() === 'my-repo,plain-app', r.out);
    r = run(app, 'project.mjs');
    check('registered path is found', r.code === 0 && /folder: .*plain-app/.test(r.out), r.out);
    r = run(app, 'project.mjs', 'done', 't');
    check('done outside a repository', r.code === 0 && existsSync(join(HOME, 'plain-app', '_done', 't')), r.out);
    r = run(repo, 'project.mjs', 'done', 't');
    check('repository still finds its own', r.code === 0 && existsSync(join(HOME, 'my-repo', '_done', 't')), r.out);
} finally { rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
console.log(fails ? `${fails} of ${n} failed` : `all ${n} checks passed`);
process.exit(fails ? 1 : 0);
