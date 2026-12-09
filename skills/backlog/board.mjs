// Board reader for the backlog skill (SKILL.md next to this file). Reads a project's board so the
// agent doesn't have to open item files one by one, and prints only what a mode needs.
//
//   node board.mjs [--repo <dir>] [--board <dir>] <command> [args]
//
//   where                        the board's folder, project and layout (exit 3 if there's no board yet)
//   summary [<area>]             what "show the board" prints, plus the area check's findings
//   list [filters] [--detail]    one line per item; filters: --status new,planned,in-progress,done,rejected,open,all
//                                (default open), --size quick,easy,... (qw, quick wins, moonshots ok),
//                                --priority critical,high,normal,low, --area a,b
//                                (items homed there; add --also to include items that list
//                                the area in `also`); --detail adds each item's
//                                summary, where/also and last log line; --top N keeps the N
//                                highest-priority items, oldest first within a priority;
//                                --count prints only counts (by status and priority, and by
//                                area on an area board)
//   find <N>...                  path, status and area of items by number
//   next                         the next free item number
//   check                        the area check (SKILL.md section 11): split/merge offers, uncovered code
//   inflight [--base <branch>]   other worktrees and recent unmerged branches with what they change,
//                                plus the board's in-progress items (pick.md, "Check the work in flight")
//
// Read-only: never writes to the board or the repo. Node 18+, no dependencies.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';

const STATUSES = ['1-new', '2-planned', '3-in-progress', '4-done', '5-rejected'];
const SHORT = { '1-new': 'new', '2-planned': 'planned', '3-in-progress': 'in-progress', '4-done': 'done', '5-rejected': 'rejected' };
const OPEN = ['1-new', '2-planned', '3-in-progress'];
const SIZES = ['quick', 'easy', 'medium', 'hard', 'moonshot'];
const SIZE_ALIASES = { qw: 'quick', quickwin: 'quick', quickwins: 'quick', 'quick wins': 'quick', 'quick win': 'quick', quicks: 'quick', moonshots: 'moonshot', easys: 'easy', mediums: 'medium', hards: 'hard' };
const PRIORITIES = ['critical', 'high', 'normal', 'low'];
const SPLIT_ITEMS = 60, OFFER_DAYS = 30, RECENT_DAYS = 14;

// ---------- args ----------
const argv = process.argv.slice(2);
const opts = {}; const pos = [];
for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
        const k = a.slice(2);
        if (['detail', 'no-check', 'also', 'count'].includes(k)) opts[k] = true;
        else opts[k] = argv[++i];
    } else pos.push(a);
}
const cmd = pos.shift() ?? 'summary';
const repoDir = resolve(opts.repo ?? process.cwd());

// ---------- helpers ----------
const git = (args, cwd = repoDir) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    return r.status === 0 ? r.stdout.replace(/\s+$/, '') : null;
};
const lines = s => (s ? s.split(/\r?\n/).filter(Boolean) : []);
const normPath = p => {
    if (!p) return '';
    let x = p.trim().replace(/^~(?=$|[\\/])/, homedir());
    x = resolve(x).replace(/\\/g, '/').replace(/\/+$/, '');
    return process.platform === 'win32' ? x.toLowerCase() : x;
};
const normRemote = u => (u || '').trim().toLowerCase()
    .replace(/^[a-z+]+:\/\//, '').replace(/^[^@/]+@/, '').replace(/:(?!\d)/, '/')
    .replace(/\.git$/, '').replace(/\/+$/, '');
const daysSince = d => { const t = Date.parse(d); return Number.isNaN(t) ? Infinity : (Date.now() - t) / 864e5; };
const dirs = p => { try { return readdirSync(p, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { return []; } };
const mdFiles = p => { try { return readdirSync(p).filter(f => f.endsWith('.md') && f.toLowerCase() !== 'readme.md'); } catch { return []; } };
const die = (msg, code = 2) => { console.log(msg); process.exit(code); };

// Minimal YAML frontmatter: scalars, quoted strings, inline lists, "- x" lists, and lists of objects (areas).
function scalar(v) {
    v = v.trim();
    if (v.startsWith('[') && v.endsWith(']')) {
        const inner = v.slice(1, -1).trim();
        return inner ? inner.match(/"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,]+/g).map(s => scalar(s)).filter(s => s !== '') : [];
    }
    if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) { try { return JSON.parse(v); } catch { return v.slice(1, -1); } }
    if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) return v.slice(1, -1).replace(/''/g, "'");
    return v;
}
function parseDoc(text) {
    const m = text.match(/^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
    const fm = {};
    if (m) {
        let key = null, obj = null, objIndent = -1, prop = null;
        for (const line of m[1].split(/\r?\n/)) {
            let r;
            if ((r = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/))) { key = r[1]; obj = null; fm[key] = r[2].trim() === '' ? '' : scalar(r[2]); continue; }
            if (!key) continue;
            if ((r = line.match(/^(\s*)-\s+([A-Za-z_][\w-]*):\s*(.*)$/))) {
                if (!Array.isArray(fm[key])) fm[key] = [];
                obj = { [r[2]]: r[3].trim() === '' ? '' : scalar(r[3]) }; objIndent = r[1].length; prop = r[2]; fm[key].push(obj); continue;
            }
            if (obj && (r = line.match(/^(\s+)([A-Za-z_][\w-]*):\s*(.*)$/)) && r[1].length > objIndent) { prop = r[2]; obj[prop] = r[3].trim() === '' ? '' : scalar(r[3]); continue; }
            if ((r = line.match(/^(\s*)-\s+(.*)$/))) {
                if (obj && r[1].length > objIndent + 1 && prop) { if (!Array.isArray(obj[prop])) obj[prop] = []; obj[prop].push(scalar(r[2])); }
                else { if (!Array.isArray(fm[key])) fm[key] = []; fm[key].push(scalar(r[2])); }
            }
        }
    }
    return { fm, body: m ? text.slice(m[0].length) : text };
}
const asList = v => (Array.isArray(v) ? v : v ? [v] : []).map(String).filter(Boolean);

// ---------- find the board ----------
function home() {
    const h = process.env.SKILLBELLE_HOME ? process.env.SKILLBELLE_HOME.replace(/^~(?=$|[\\/])/, homedir()) : join(homedir(), 'skillbelle');
    return join(resolve(h), 'backlog');
}
function repoInfo() {
    const top = git(['rev-parse', '--show-toplevel']);
    const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir']);
    const main = common && basename(common) === '.git' ? dirname(common) : top;
    return { top, main, remote: git(['remote', 'get-url', 'origin']) ?? '' };
}
function findBoard() {
    if (opts.board) return resolve(opts.board);
    const h = home(); const info = repoInfo();
    const roots = [info.top, info.main, repoDir].filter(Boolean).map(normPath);
    const cands = dirs(h).filter(d => !d.startsWith('_')).map(d => {
        const f = join(h, d, 'README.md');
        return existsSync(f) ? { dir: join(h, d), fm: parseDoc(readFileSync(f, 'utf8')).fm } : null;
    }).filter(Boolean);
    const r = normRemote(info.remote);
    return (r && cands.find(c => normRemote(c.fm.repo) === r))?.dir
        ?? cands.find(c => c.fm.path && roots.includes(normPath(c.fm.path)))?.dir ?? null;
}

// ---------- read the board ----------
// A missing or unknown priority is read from where the item came from: `add` → high, anything else → normal.
const priorityOf = fm => {
    const p = String(fm.priority || '').toLowerCase().trim();
    return PRIORITIES.includes(p) ? p : String(fm.scope || '').toLowerCase() === 'manual' ? 'high' : 'normal';
};
function readItem(file, status, area) {
    const text = readFileSync(file, 'utf8');
    const { fm, body } = parseDoc(text);
    const name = basename(file);
    const num = Number(fm.num) || Number((name.match(/^(\d+)-/) || [])[1]) || 0;
    const heading = (body.match(/^#\s+(.+)$/m) || [])[1] ?? '';
    const title = String(fm.title || heading.replace(/^#\d+\s+/, '') || name.replace(/^\d+-|\.md$/g, ''));
    const paras = body.replace(/^#\s+.+$/m, '').split(/\r?\n\s*\r?\n/).map(s => s.trim()).filter(Boolean);
    const summary = (paras.find(p => !p.startsWith('#')) ?? '').replace(/\s+/g, ' ');
    const log = (body.split(/^##\s+Log\s*$/m)[1] ?? '').split(/^##\s/m)[0];
    const lastLog = lines(log).map(l => l.trim()).filter(l => l.startsWith('- ')).pop()?.slice(2) ?? '';
    return {
        num, title, status, area, file, summary, lastLog,
        size: String(fm.size || '').toLowerCase(), tag: String(fm.tag || ''), priority: priorityOf(fm),
        updated: String(fm.updated || ''), created: String(fm.created || ''),
        where: asList(fm.where), also: asList(fm.also), ref: String(fm.ref || ''),
    };
}
function readBoard(dir) {
    const readme = existsSync(join(dir, 'README.md')) ? parseDoc(readFileSync(join(dir, 'README.md'), 'utf8')).fm : {};
    const layout = readme.layout === 'areas' ? 'areas' : 'flat';
    const items = [], areaReadmes = {};
    const scan = (base, area) => {
        for (const s of STATUSES) for (const f of mdFiles(join(base, s))) items.push(readItem(join(base, s, f), s, area));
    };
    if (layout === 'flat') scan(dir, '');
    else {
        for (const a of dirs(dir)) {
            if (STATUSES.includes(a)) { scan(dir, '(top level)'); continue; }
            const rf = join(dir, a, 'README.md');
            if (existsSync(rf)) areaReadmes[a] = parseDoc(readFileSync(rf, 'utf8')).fm;
            scan(join(dir, a), a);
        }
    }
    const areas = Array.isArray(readme.areas) ? readme.areas.filter(a => a && a.name).map(a => ({ name: String(a.name), paths: asList(a.paths) })) : [];
    return { dir, readme, layout, items, areas, areaReadmes };
}

// ---------- output ----------
const statusOrder = s => STATUSES.indexOf(s);
const line = (it, b) => {
    const parts = [`#${it.num}`, SHORT[it.status], it.priority, it.size || '?', it.tag || '?'];
    if (b.layout === 'areas') parts.push(it.area);
    return `${parts.join(' · ')} · ${it.title}`;
};
const detail = (it, b) => {
    const out = [line(it, b)];
    if (it.summary) out.push(`    ${it.summary.length > 300 ? it.summary.slice(0, 297) + '...' : it.summary}`);
    const w = [it.where.length ? `where: ${it.where.join(', ')}` : '', it.also.length ? `also: ${it.also.join(', ')}` : ''].filter(Boolean).join('   ');
    if (w) out.push(`    ${w}`);
    if (it.lastLog) out.push(`    log: ${it.lastLog}`);
    return out.join('\n');
};
const print = (items, b, det) => items.forEach(it => console.log(det ? detail(it, b) : line(it, b)));
const counts = items => STATUSES.map(s => `${SHORT[s]} ${items.filter(i => i.status === s).length}`).join(', ');
const sizeOf = w => { const k = w.toLowerCase().trim(); return SIZES.includes(k) ? k : SIZE_ALIASES[k] ?? (SIZES.includes(k.replace(/s$/, '')) ? k.replace(/s$/, '') : null); };
function statusFilter(v) {
    if (!v || v === 'open') return OPEN;
    if (v === 'all') return STATUSES;
    return v.split(',').flatMap(x => {
        x = x.trim().toLowerCase();
        if (x === 'open') return OPEN;
        const s = STATUSES.find(s => s === x || SHORT[s] === x || SHORT[s].replace('-', '') === x.replace(/[- ]/g, ''));
        if (!s) die(`unknown status "${x}"; use ${Object.values(SHORT).join(', ')}, open or all`);
        return [s];
    });
}
const byNum = (a, b) => a.num - b.num;
const byPriority = (a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority);
const sorted = items => [...items].sort((a, b) => statusOrder(a.status) - statusOrder(b.status) || byPriority(a, b) || a.num - b.num);

// ---------- area check ----------
const IGNORE = /(^|\/)(node_modules|vendor|dist|build|bin|obj|out|target|\.git)\//;
const NON_CODE = new Set(['docs', 'doc', '.github', '.vscode', '.idea', '.claude', 'pipelines', '.azuredevops', 'scripts', 'assets', 'images']);
function trackedFiles() { return lines(git(['ls-files'])).filter(f => !IGNORE.test(f)); }
function globRe(p) {
    const s = p.replace(/\\/g, '/').replace(/\/+$/, '').replace(/[.+^${}()|[\]]/g, '\\$&')
        .replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*');
    return new RegExp(`^${s}(/|$)`, process.platform === 'win32' ? 'i' : '');
}
function monorepoSignals(files) {
    const sig = [];
    const has = f => files.includes(f);
    for (const f of ['pnpm-workspace.yaml', 'lerna.json', 'nx.json', 'turbo.json', 'go.work']) if (has(f)) sig.push(`workspace manifest ${f}`);
    try { if (has('package.json') && JSON.parse(readFileSync(join(repoDir, 'package.json'), 'utf8')).workspaces) sig.push('package.json workspaces'); } catch { }
    try { if (has('Cargo.toml') && /^\[workspace\]/m.test(readFileSync(join(repoDir, 'Cargo.toml'), 'utf8'))) sig.push('Cargo workspace'); } catch { }
    const roots = new Set();
    for (const f of files) {
        const b = basename(f);
        if (/\.(sln|slnx)$/.test(b) || ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'project.godot'].includes(b)) {
            const top = f.includes('/') ? f.split('/')[0] : '';
            if (top) roots.add(top);
        }
    }
    if (roots.size >= 2) sig.push(`build roots in ${roots.size} top-level folders (${[...roots].slice(0, 6).join(', ')})`);
    const tops = {};
    for (const f of files) if (f.includes('/')) { const t = f.split('/')[0]; if (!NON_CODE.has(t.toLowerCase())) tops[t] = (tops[t] || 0) + 1; }
    const big = Object.entries(tops).filter(([, n]) => n >= 50);
    if (files.length > 2000 && big.length >= 3) sig.push(`${files.length} tracked files over ${big.length} top-level folders`);
    return sig;
}
function check(b) {
    const out = [];
    const open = b.items.filter(i => OPEN.includes(i.status));
    let files = null;
    const getFiles = () => (files ??= trackedFiles());
    if (b.layout === 'flat') {
        if (daysSince(b.readme.split_offered) < OFFER_DAYS) return out;
        const sig = getFiles().length ? monorepoSignals(getFiles()) : [];
        if (sig.length) out.push(`offer split: the repo looks like a monorepo (${sig.join('; ')})`);
        else if (open.length > SPLIT_ITEMS) out.push(`offer split: ${open.length} open items (over ${SPLIT_ITEMS})`);
        return out;
    }
    const fs = getFiles();
    const res = b.areas.map(a => ({ ...a, re: a.paths.map(globRe) }));
    const covered = new Map(res.map(a => [a.name, 0]));
    const uncovered = {};
    for (const f of fs) {
        let hit = false;
        for (const a of res) if (a.re.some(r => r.test(f))) { covered.set(a.name, covered.get(a.name) + 1); hit = true; }
        if (!hit && f.includes('/')) {
            const seg = f.split('/');
            if (NON_CODE.has(seg[0].toLowerCase())) continue;
            const key = seg.length > 2 ? seg.slice(0, 2).join('/') : seg[0];
            uncovered[key] = (uncovered[key] || 0) + 1;
        }
    }
    for (const [k, n] of Object.entries(uncovered).sort((x, y) => y[1] - x[1])) if (n >= 30) out.push(`new area needed: ${k} (${n} tracked files no area covers)`);
    for (const a of b.areas) {
        if (a.name === '_project') continue;
        const ar = b.areaReadmes[a.name] ?? {};
        if (daysSince(ar.split_offered) < OFFER_DAYS) continue;
        const n = open.filter(i => i.area === a.name).length;
        if (fs.length && covered.get(a.name) === 0) out.push(`offer merge: area ${a.name} covers no tracked files any more (${a.paths.join(', ')})`);
        else if (n > SPLIT_ITEMS) out.push(`offer split: area ${a.name} has ${n} open items`);
        else if (covered.get(a.name) > 1600) out.push(`maybe split: area ${a.name} covers ${covered.get(a.name)} files (target 500-800); offer only if it has natural children`);
    }
    for (const d of new Set(b.items.map(i => i.area))) if (d && !b.areas.some(a => a.name === d)) out.push(`area folder not in the map: ${d}`);
    return out;
}

// ---------- in flight ----------
function baseBranch() {
    if (opts.base) return opts.base;
    const h = git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
    const cands = [h?.replace(/^[^/]+\//, ''), 'main', 'master', 'develop'].filter(Boolean);
    return cands.find(c => git(['rev-parse', '--verify', '--quiet', `refs/heads/${c}`]) !== null) ?? cands[0];
}
const cap = (arr, n) => arr.length > n ? [...arr.slice(0, n), `... +${arr.length - n} more`] : arr;
const clip = (s, n) => s.length > n ? s.slice(0, n - 3) + '...' : s;
// Groups changed paths by folder (up to 3 levels deep), biggest first: "docs/devexpress-removal (32), README.md".
function pathGroups(files, n = 8) {
    const g = {};
    for (const f of files) { const seg = f.replace(/^"|"$/g, '').split('/'); const k = seg.length > 1 ? seg.slice(0, Math.min(3, seg.length - 1)).join('/') + '/' : seg[0]; g[k] = (g[k] || 0) + 1; }
    return cap(Object.entries(g).sort((a, b) => b[1] - a[1]).map(([k, c]) => c > 1 ? `${k} (${c})` : k), n).join(', ');
}
function inflight(b) {
    const base = baseBranch();
    const here = normPath(git(['rev-parse', '--show-toplevel']) ?? repoDir);
    const wts = []; let cur = null;
    for (const l of lines(git(['worktree', 'list', '--porcelain']))) {
        if (l.startsWith('worktree ')) wts.push(cur = { path: l.slice(9) });
        else if (cur && l.startsWith('branch ')) cur.branch = l.slice(7).replace('refs/heads/', '');
        else if (cur && l === 'detached') cur.branch = '(detached)';
    }
    const busy = new Set(wts.map(w => w.branch));
    const describe = (branch, wtPath) => {
        const out = [];
        if (branch && branch !== base && branch !== '(detached)') {
            const count = Number(git(['rev-list', '--count', `${base}..${branch}`]) || 0);
            const subjects = lines(git(['log', '--no-merges', '-3', '--format=%s', `${base}..${branch}`])).map(s => clip(s, 100));
            const changed = lines(git(['diff', '--name-only', `${base}...${branch}`]));
            if (count) out.push(`  ${count} commit(s) not on ${base}; latest: ${subjects.join(' | ') || '(merges only)'}`);
            if (changed.length) out.push(`  changes ${changed.length} file(s): ${pathGroups(changed)}`);
        }
        if (wtPath) {
            const st = lines(git(['status', '--porcelain'], wtPath)).map(l => l.slice(3));
            if (st.length) out.push(`  uncommitted ${st.length} file(s): ${pathGroups(st)}`);
        }
        return out;
    };
    console.log(`base: ${base}`);
    console.log('\nother worktrees:');
    let any = false;
    for (const w of wts) {
        if (normPath(w.path) === here || !existsSync(w.path)) continue;
        const d = describe(w.branch, w.path);
        if (!d.length) continue;
        any = true;
        const age = git(['log', '-1', '--format=%cr', w.branch && w.branch !== '(detached)' ? w.branch : 'HEAD'], w.path);
        console.log(`- ${w.branch ?? '?'} at ${w.path} (last commit ${age ?? '?'})`);
        d.forEach(x => console.log(x));
    }
    if (!any) console.log('  none with work on them');
    console.log(`\nunmerged branches with a commit in the last ${RECENT_DAYS} days (not in a worktree):`);
    const unmerged = new Set(lines(git(['branch', '--no-merged', base, '--format=%(refname:short)'])));
    const recent = lines(git(['for-each-ref', '--format=%(refname:short)|%(committerdate:unix)|%(committerdate:relative)', 'refs/heads']))
        .map(l => l.split('|')).filter(([n, t]) => unmerged.has(n) && !busy.has(n) && Date.now() / 1000 - Number(t) < RECENT_DAYS * 86400);
    if (!recent.length) console.log('  none');
    for (const [n, , rel] of recent) { console.log(`- ${n} (last commit ${rel})`); describe(n).forEach(x => console.log(x)); }
    if (b) {
        const ip = sorted(b.items.filter(i => i.status === '3-in-progress'));
        console.log('\nboard items in progress:');
        if (!ip.length) console.log('  none');
        ip.forEach(it => console.log(detail(it, b)));
    }
}

// ---------- commands ----------
if (cmd === 'inflight') { const d = findBoard(); inflight(d ? readBoard(d) : null); process.exit(0); }

const boardDir = findBoard();
if (!boardDir) die(`no board for this project yet (backlog home: ${home()})`, 3);
const b = readBoard(boardDir);
const areaNames = b.areas.map(a => a.name);

switch (cmd) {
    case 'where': {
        console.log(`board: ${b.dir}\nproject: ${b.readme.project ?? basename(b.dir)}\nlayout: ${b.layout}`);
        if (b.layout === 'areas') console.log(`areas: ${b.areas.map(a => a.name + (b.areaReadmes[a.name] ? '' : ' (no folder)')).join(', ')}`);
        console.log(`items: ${b.items.length} (${counts(b.items)})`);
        break;
    }
    case 'next': console.log(Math.max(0, ...b.items.map(i => i.num)) + 1); break;
    case 'find': {
        if (!pos.length) die('usage: find <N>...');
        for (const n of pos.map(Number)) {
            const it = b.items.filter(i => i.num === n);
            if (!it.length) console.log(`#${n}: not on the board`);
            it.forEach(i => console.log(`${line(i, b)}\n    ${i.file}`));
        }
        break;
    }
    case 'list': {
        const st = statusFilter(opts.status);
        const sizes = opts.size ? opts.size.split(',').map(s => sizeOf(s) ?? die(`unknown size "${s}"; use ${SIZES.join(', ')} or qw`)) : null;
        const prios = opts.priority ? opts.priority.split(',').map(s => {
            const p = s.toLowerCase().trim();
            return PRIORITIES.includes(p) ? p : die(`unknown priority "${s}"; use ${PRIORITIES.join(', ')}`);
        }) : null;
        const areas = opts.area ? opts.area.split(',').map(s => s.trim()) : null;
        if (areas) for (const a of areas) if (!areaNames.includes(a) && !b.items.some(i => i.area === a)) die(`no area "${a}"; areas: ${areaNames.join(', ')}`);
        let items = sorted(b.items.filter(i => st.includes(i.status) && (!sizes || sizes.includes(i.size)) && (!prios || prios.includes(i.priority)) && (!areas || areas.includes(i.area) || (opts.also && i.also.some(x => areas.includes(x))))));
        if (opts.count) {
            const tally = key => Object.entries(items.reduce((m, i) => (m[key(i)] = (m[key(i)] ?? 0) + 1, m), {})).sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k} ${n}`).join(', ');
            console.log(`${items.length} item(s)${items.length ? `; by status: ${tally(i => SHORT[i.status])}; by priority: ${tally(i => i.priority)}` : ''}`);
            if (b.layout === 'areas' && items.length) console.log(`by area: ${tally(i => i.area)}`);
            break;
        }
        const total = items.length, top = opts.top ? Number(opts.top) : 0;
        if (opts.top && !(top > 0)) die(`--top needs a positive number, got "${opts.top}"`);
        if (top && total > top) items = sorted([...items].sort((x, y) => byPriority(x, y) || (x.created || '9999').localeCompare(y.created || '9999') || byNum(x, y)).slice(0, top));
        console.log(`${items.length < total ? `${items.length} of ${total} item(s), highest priority first, then oldest` : `${total} item(s)`}${b.layout === 'areas' ? ' (#num · status · priority · size · tag · area · title)' : ' (#num · status · priority · size · tag · title)'}`);
        print(items, b, opts.detail);
        break;
    }
    case 'summary': {
        const area = pos[0];
        const scope = area ? b.items.filter(i => i.area === area) : b.items;
        console.log(`board: ${b.dir} (${b.layout})`);
        if (area) {
            const a = b.areas.find(x => x.name === area);
            if (!a && !scope.length) die(`no area "${area}"; areas: ${areaNames.join(', ')}`);
            const ar = b.areaReadmes[area] ?? {};
            console.log(`area ${area}: paths ${(a?.paths ?? []).join(', ') || '-'}; last brainstorm ${ar.last_run || 'never'}${b.areaReadmes[area] ? '' : ' (no folder yet)'}`);
        } else if (b.layout === 'areas') {
            console.log(`last brainstorm: ${b.readme.last_run || 'never'}${b.readme.last_scope ? ` (${b.readme.last_scope})` : ''}`);
            console.log('\narea · open · in progress · done · last brainstorm');
            for (const a of b.areas) {
                const its = b.items.filter(i => i.area === a.name);
                console.log(`${a.name} · ${its.filter(i => OPEN.includes(i.status)).length} · ${its.filter(i => i.status === '3-in-progress').length} · ${its.filter(i => i.status === '4-done').length} · ${b.areaReadmes[a.name]?.last_run || 'never'}`);
            }
        } else console.log(`last brainstorm: ${b.readme.last_run || 'never'}${b.readme.last_scope ? ` (${b.readme.last_scope})` : ''}`);
        console.log(`\ncounts: ${counts(scope)}`);
        const crit = sorted(scope.filter(i => OPEN.includes(i.status) && i.priority === 'critical'));
        if (crit.length) { console.log('\nCRITICAL (open):'); print(crit, b); }
        for (const s of ['3-in-progress', '2-planned']) {
            const its = scope.filter(i => i.status === s && i.priority !== 'critical').sort((x, y) => byPriority(x, y) || byNum(x, y));
            console.log(`\n${SHORT[s]}:${its.length ? '' : ' none'}`);
            print(its, b);
        }
        const newest = scope.filter(i => i.status === '1-new' && i.priority !== 'critical').sort((x, y) => byPriority(x, y) || y.num - x.num).slice(0, area ? 10 : 5);
        console.log(`\ntop new (highest priority, then newest):${newest.length ? '' : ' none'}`);
        print(newest, b);
        if (area) {
            const also = sorted(b.items.filter(i => i.area !== area && OPEN.includes(i.status) && i.also.includes(area)));
            if (also.length) { console.log(`\nopen items elsewhere that also touch ${area}:`); print(also, b); }
        }
        if (!opts['no-check']) { const c = check(b); console.log(`\narea check: ${c.length ? '' : 'nothing to offer'}`); c.forEach(x => console.log(`- ${x}`)); }
        break;
    }
    case 'check': { const c = check(b); console.log(c.length ? c.map(x => `- ${x}`).join('\n') : 'nothing to offer'); break; }
    default: die(`unknown command "${cmd}"; use where, summary, list, find, next, check or inflight`);
}
