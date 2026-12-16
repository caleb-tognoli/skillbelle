// Tests backlog/board.mjs on throwaway boards in the temp folder.
//   node tests/board.mjs
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BOARD = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'backlog', 'board.mjs');
const ROOT = mkdtempSync(join(tmpdir(), 'skillbelle-board-'));
const env = { ...process.env, SKILLBELLE_HOME: join(ROOT, 'home') };
let fails = 0, n = 0;
const check = (name, cond, got) => { n++; if (!cond) { fails++; console.log(`FAIL ${name}${got === undefined ? '' : `\n---\n${got}\n---`}`); } };
const repo = name => { const d = join(ROOT, name); mkdirSync(d, { recursive: true }); spawnSync('git', ['init', '-q'], { cwd: d }); return d; };
const run = (cwd, args, input = '') => { const r = spawnSync(process.execPath, [BOARD, ...args], { cwd, env, input, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
const fileOf = out => out.match(/^ {4}(.+\.md)$/m)?.[1];
const item = (o, body = 'Summary here.\n\n## Context\n\n- A fact.\n\n## Approach\n\n- A way.') => `${Object.entries({ tag: 'Improve', size: 'easy', ...o }).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n${body}\n`;

try {
    { // ---------- flat ----------
        const d = repo('My Game'), b = (args, input) => run(d, args, input);
        let r = b(['view']);
        check('no board: exit 3', r.code === 3, r.out);
        check('no board: add refuses', b(['add'], item({ title: 'x' })).code === 3);
        r = b(['init']);
        const dir = join(env.SKILLBELLE_HOME, 'backlog', 'my-game');
        check('init: flat board', r.code === 0 && ['1-new', '5-rejected', 'README.md'].every(x => existsSync(join(dir, x))), r.out);
        check('init: not twice', b(['init']).code === 2);
        r = b(['add'], item({ title: 'Undo: for "tile" delete', where: 'src/a.gd, src/b.gd' }) + '\n===\n' + item({ title: 'Second', size: 'qw', scope: '"editor"', priority: 'low', note: 'proposed by a brainstorm', log: 'priority · set to low by the user' }));
        check('add: two items', r.code === 0 && /^#1 Undo: for "tile" delete · Improve · easy · high → New$/m.test(r.out) && /^#2 Second · Improve · quick · low → New$/m.test(r.out), r.out);
        const f1 = fileOf(r.out), t1 = readFileSync(f1, 'utf8');
        check('add: file', f1.endsWith('001-undo-for-tile-delete.md') && t1.includes('title: "Undo: for \\"tile\\" delete"') && t1.includes('where:\n  - src/a.gd\n  - src/b.gd') && /## Log\n\n- \d{4}-\d\d-\d\d · new · added by the user\n$/.test(t1), t1);
        check('add: bad field files nothing', b(['add'], item({ title: 'ok' }) + '\n===\n' + item({ title: 'bad', size: 'huge' })).code === 2 && b(['next']).out.trim() === '3');
        r = b(['list']);
        check('list: round-trips the title', r.out.includes('#1 · new · high · easy · Improve · Undo: for "tile" delete'), r.out);
        // CRLF survives
        writeFileSync(f1, t1.replace(/\n/g, '\r\n'));
        r = b(['start', '1', '--note', 'picked, planning']);
        let f = fileOf(r.out), t = readFileSync(f, 'utf8');
        check('start: moves, logs, keeps CRLF', /3-in-progress/.test(f) && !existsSync(f1) && !/[^\r]\n/.test(t) && t.includes('· in progress · picked, planning'), r.out + t);
        r = b(['append', '1', 'Decisions'], '- One\n'); b(['append', '1', 'decisions'], '- Two\n');
        t = readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
        check('append: new section before the log, then extends it', t.includes('- A way.\n\n## Decisions\n\n- One\n- Two\n\n## Log\n'), t);
        r = b(['done', '1', '--ref', 'abc1234']);
        t = readFileSync(fileOf(r.out), 'utf8');
        check('done: ref and log', /4-done/.test(fileOf(r.out)) && /^ref: abc1234\r$/m.test(t) && t.includes('· done · done in abc1234'), r.out + t);
        check('reject: needs a reason', b(['reject', '2']).code === 2);
        r = b(['prio', '2', 'critical']);
        check('prio: set and logged', /→ critical/.test(r.out) && readFileSync(fileOf(r.out), 'utf8').includes('priority · set to critical by the user'), r.out);
        b(['add'], item({ title: 'Third', status: 'planned', where: 'src/deep' }) + '\n===\n' + item({ title: 'Fourth' }));
        r = b(['merge', '3', '2', '4']);
        check('merge: priority, status, rejected', /#3 Third → New · critical/.test(r.out) && readFileSync(join(dir, '5-rejected', '002-second.md'), 'utf8').includes('rejected · merged into #3'), r.out);
        check('merge: only open items', b(['merge', '3', '1']).code === 2);
        r = b(['edit', '3', '--title', 'Third: better', '--size', 'hard', '--where', 'src/x,src/y']);
        t = readFileSync(fileOf(r.out), 'utf8');
        check('edit: fields and heading', t.includes('# #3 Third: better') && t.includes('size: hard') && t.includes('where:\n  - src/x\n  - src/y\nref:'), t);
        b(['defer', '3', '--note', 'too early']);
        r = b(['pick', 'hard', '--no-inflight']);
        check('pick: detail with the deferral', /candidates: 1/.test(r.out) && /log: .*deferred · picked, not now: too early/.test(r.out), r.out);
        check('pick: unknown word', b(['pick', 'hugee']).code === 2);
        r = b(['match'], 'src/x/one.gd\nother.txt\n');
        check('match: by where', /open items on the files/.test(r.out) && /#3/.test(r.out), r.out);
        const md = join(ROOT, 'v.md');
        r = b(['view', '--md', md]);
        check('view --md: page, short output', readFileSync(md, 'utf8').includes('## Critical (1)') && r.out.startsWith(md) && r.out.length < 600, r.out);
        check('show: whole item', /## Approach/.test(b(['show', '3']).out));
        b(['ran', '--scope', '', '--summary', 'A small game.']);
        t = readFileSync(join(dir, 'README.md'), 'utf8');
        check('ran: date and summary', /^last_run: \d{4}-/m.test(t) && /# My Game backlog\n\nA small game\.\n\nKept by/.test(t), t);
        // Writers at the same time never share a number
        await Promise.all([1, 2, 3, 4, 5, 6].map(i => new Promise(done => { const p = spawn(process.execPath, [BOARD, 'add'], { cwd: d, env }); p.stdin.end(item({ title: `Parallel ${i}` })); p.on('exit', done); })));
        const nums = readdirSync(join(dir, '1-new')).map(x => x.slice(0, 3));
        check('add: parallel writers', new Set(nums).size === nums.length && nums.length === 7, nums.join());
        check('no lock or temp files left', !readdirSync(dir).some(x => /lock|tmp/.test(x)));
    }
    { // ---------- areas ----------
        const d = repo('platform'), b = (args, input) => run(d, args, input);
        for (const f of ['app/package.json', 'api/go.mod', 'app/src/a.ts', 'api/b.go']) { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), '{}'); }
        spawnSync('git', ['add', '-A'], { cwd: d });
        let r = b(['init']);
        check('init: asks for areas', r.code === 3 && /looks like a monorepo/.test(r.out), r.out);
        r = b(['init', '--area', 'app: app', '--area', 'api: api, shared/*']);
        const dir = join(env.SKILLBELLE_HOME, 'backlog', 'platform');
        check('init: area map, no folders', /areas: app, api, _project/.test(r.out) && !existsSync(join(dir, 'app')), r.out);
        r = b(['add'], item({ title: 'In api', where: 'api/b.go' }) + '\n===\n' + item({ title: 'Anywhere', also: 'app' }));
        check('add: placed by where', /#1 In api .* · api$/m.test(r.out) && /#2 Anywhere .* · _project$/m.test(r.out) && existsSync(join(dir, 'api', 'README.md')), r.out);
        check('add: unknown area', b(['add'], item({ title: 'x', area: 'nope' })).code === 2);
        r = b(['move', '2', 'app']);
        check('move: to an area, drops it from also', /app[\\/]1-new/.test(r.out) && /^also: \[\]$/m.test(readFileSync(fileOf(r.out), 'utf8')) && /moved · _project → app/.test(readFileSync(fileOf(r.out), 'utf8')), r.out);
        check('view: one area', /area app\. Paths: app/.test(b(['view', 'app']).out), b(['view', 'app']).out);
        check('view: area and level', /easy, api: 1 open/.test(b(['view', 'easy', 'api']).out));
        r = b(['area', 'web', '--paths', 'web, site']);
        check('area: added before _project', /areas: app, api, web, _project/.test(r.out) && /areas: app, api \(no folder\)|areas: app, api, web/.test(b(['where']).out.replace(/ \(no folder\)/g, '')), r.out);
        check('area: not removed while in use', b(['area', 'app', '--remove']).code === 2);
        b(['move', '2', 'api']); r = b(['area', 'app', '--remove']);
        check('area: removed with its folder', !existsSync(join(dir, 'app')) && !/\bapp\b/.test(r.out), r.out);
        b(['declined', 'web']); b(['ran', 'api', '--scope', 'api', '--summary', 'The API.']);
        const t = readFileSync(join(dir, 'api', 'README.md'), 'utf8');
        check('ran: area README', /^last_scope: api$/m.test(t) && /# api\n\nThe API\./.test(t), t);
        check('declined: creates the README', /^split_offered: \d{4}/m.test(readFileSync(join(dir, 'web', 'README.md'), 'utf8')));
    }
} finally { rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
console.log(fails ? `${fails} of ${n} checks failed` : `ok: ${n} checks`);
process.exit(fails ? 1 : 0);
