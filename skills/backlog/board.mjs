// Board script for the backlog skill (SKILL.md next to this file). Reads and writes a project's board,
// so the agent never opens item files to list them or edits frontmatter, logs and folders by hand.
//
//   node board.mjs [--repo <dir>] [--board <dir>] <command> [args]
//
// Read (exit 3 if the project has no board yet):
//   view [<words>] [--md <file>]   the board, an area (its name), or the open items of some sizes and
//                                  priorities; --md writes it all as a page and prints only the counts
//   pick [<words>] [--plan]        work in flight, the area check and the candidates, for pick.md;
//                                  --no-inflight prints only the candidates
//   list [<words>] [--detail]      one line per item; filters: --status new,planned,in-progress,done,
//                                  rejected,open,all (default open), --size, --priority, --area, --also
//                                  (also items that list the area in `also`); --detail adds the summary,
//                                  where/also and last log line; --top <N>; --count
//   show <N>... [--md <file>]      the items in full
//   find <N>...                    each item's line and file path
//   match                          in-progress items, and open items whose `where` covers a file on stdin
//   where | next | check           the board's folder | the next number | the area check
//   inflight [--base <branch>]     other worktrees and recent unmerged branches with what they change
// Write (each logs its change, bumps `updated` and prints the result with the file path):
//   init [--layout flat] [--area "<name>: <path>, <path>"]...    creates the board
//   add [--file <f>]               files the items on stdin or in a file; see format.md
//   move <N>... <status|area> [--ref <r>] [--note <n>]     also: start, done, reject, reopen <N>...
//   prio <N>... <priority> [--note <n>]      defer <N>... --note <reason>
//   edit <N> [--title|--tag|--size|--scope|--where|--also|--ref <v>] [--note <n>]
//   append <N> <section> [--note <n>]        adds stdin under that section (Context, Decisions, ...)
//   merge <N> <M>...               M... go to rejected, N takes the highest priority
//   area <name> --paths <a,b> | --remove     ran [<area>...] --scope <s> [--summary <s>]
//   declined [<area>]              the user turned down a split or merge offer
//
// <words> are sizes, priorities and area names as the user typed them. Never touches the repo.
// Node 18+, no dependencies.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync, mkdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';

const STATUSES = ['1-new', '2-planned', '3-in-progress', '4-done', '5-rejected'];
const SHORT = { '1-new': 'new', '2-planned': 'planned', '3-in-progress': 'in-progress', '4-done': 'done', '5-rejected': 'rejected' };
const OPEN = ['1-new', '2-planned', '3-in-progress'];
const SIZES = ['quick', 'easy', 'medium', 'hard', 'moonshot'];
const SIZE_ALIASES = { qw: 'quick', quickwin: 'quick', quickwins: 'quick', 'quick wins': 'quick', 'quick win': 'quick', quicks: 'quick', moonshots: 'moonshot', easys: 'easy', mediums: 'medium', hards: 'hard' };
const PRIORITIES = ['critical', 'high', 'normal', 'low'];
const SPLIT_ITEMS = 60, OFFER_DAYS = 30, RECENT_DAYS = 14, MAX_CANDIDATES = 30;
const TAGS = ['Feature', 'Improve', 'UX', 'General'];

// ---------- args ----------
const argv = process.argv.slice(2);
const opts = {}; const pos = []; const areaArgs = [];
for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
        const k = a.slice(2);
        if (['detail', 'no-check', 'count', 'plan', 'no-inflight', 'remove'].includes(k) || (k === 'also' && pos[0] === 'list')) opts[k] = true;
        else if ((opts[k] = argv[++i]) === undefined) { console.log(`--${k} needs a value`); process.exit(2); }
        else if (k === 'area') areaArgs.push(opts.area);
    } else pos.push(a);
}
const cmd = pos.shift() ?? 'view';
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
const isStatus = w => STATUSES.find(s => s === w || SHORT[s] === w || SHORT[s].replace('-', '') === w.replace(/[- ]/g, ''));
// Plain words ("easy", "qw", "high", an area's name) as filters, so the user's own words can be passed on.
function wordFilters(words, b) {
    const f = { sizes: [], prios: [], areas: [] };
    for (const w of words.join(' ').replace(/quick wins?/gi, 'quick').split(/[\s,]+/).filter(Boolean)) {
        if (sizeOf(w)) f.sizes.push(sizeOf(w));
        else if (PRIORITIES.includes(w.toLowerCase())) f.prios.push(w.toLowerCase());
        else if (b.areas.some(a => a.name === w) || b.items.some(i => i.area && i.area === w)) f.areas.push(w);
        else die(`"${w}" is no size (${SIZES.join(', ')}, qw), priority (${PRIORITIES.join(', ')}) or area${b.areas.length ? ` (${b.areas.map(a => a.name).join(', ')})` : ' (this board has none)'}`);
    }
    return f;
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

// ---------- write ----------
const pad = n => String(n).padStart(2, '0');
const today = (() => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; })();
const slug = (s, max) => {
    const x = s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return (x.length > max ? x.slice(0, max + 1).replace(/-[^-]*$/, '') : x) || 'item';
};
const csv = v => String(v ?? '').replace(/^\[|\]$/g, '').split(',').map(s => s.trim()).filter(Boolean);
const yaml = v => {
    const s = String(v ?? '');
    return s === '' || /^[\s\-?:,[\]{}#&*!|>'"%@`]|: |:$| #|\s$|^(true|false|null|yes|no|~|[\d.+-]+)$/i.test(s) ? JSON.stringify(s) : s;
};
const yamlList = a => (a.length ? `[${a.map(x => /[,[\]]/.test(x) ? JSON.stringify(x) : yaml(x)).join(', ')}]` : '[]');
const readText = f => readFileSync(f, 'utf8');
const save = (f, text) => { const tmp = `${f}.${process.pid}.tmp`; writeFileSync(tmp, text); renameSync(tmp, f); };
const stdin = () => { if (process.stdin.isTTY) return ''; try { return readFileSync(0, 'utf8').replace(/^﻿/, ''); } catch { return ''; } };
// Edits a file's text with \n line ends and writes it back with its own.
function editFile(file, fn) {
    const raw = readText(file), crlf = raw.includes('\r\n');
    const text = fn(raw.replace(/\r\n/g, '\n'));
    save(file, crlf ? text.replace(/\n/g, '\r\n') : text);
}
// Sets one frontmatter field to a one-line value or a block of indented lines, adding it if it's missing.
function setField(text, key, value) {
    const m = text.match(/^(﻿?---\n)([\s\S]*?)(\n---[ \t]*(?:\n|$))/);
    if (!m) return `---\n${key}: ${value}\n---\n\n${text}`;
    const ls = m[2].split('\n'), at = ls.findIndex(l => l.startsWith(`${key}:`)), entry = `${key}:${value.startsWith('\n') ? '' : ' '}${value}`;
    if (at < 0) ls.push(entry);
    else { let end = at + 1; while (end < ls.length && /^(\s|- |-$)/.test(ls[end])) end++; ls.splice(at, end - at, entry); }
    return m[1] + ls.join('\n') + m[3] + text.slice(m[0].length);
}
const block = a => (a.length ? `\n${a.map(x => `  - ${yaml(x)}`).join('\n')}` : '[]');
function addLog(text, entry) {
    const l = `- ${today} · ${entry}`;
    const m = text.match(/^## Log[ \t]*$/m);
    if (!m) return `${text.trimEnd()}\n\n## Log\n\n${l}\n`;
    const after = m.index + m[0].length, next = text.slice(after).search(/^## /m), end = next < 0 ? text.length : after + next;
    const body = text.slice(after, end).trim();
    return `${text.slice(0, after)}\n\n${body ? body + '\n' : ''}${l}\n${next < 0 ? '' : '\n' + text.slice(end)}`;
}
function appendTo(text, section, add) {
    const name = section.replace(/^#+\s*/, '').trim();
    const m = [...text.matchAll(/^## (.+?)[ \t]*$/gm)].find(x => x[1].toLowerCase() === name.toLowerCase());
    if (!m) {
        const log = text.search(/^## Log[ \t]*$/m), at = log < 0 ? text.length : log;
        return `${text.slice(0, at).trimEnd()}\n\n## ${name}\n\n${add}\n${log < 0 ? '' : '\n' + text.slice(at)}`;
    }
    const after = m.index + m[0].length, next = text.slice(after).search(/^## /m), end = next < 0 ? text.length : after + next;
    const before = text.slice(0, end).trimEnd(), listOnList = /^- /.test(add) && /^(- |[ \t]+\S)/.test(before.split('\n').pop());
    return `${before}\n${listOnList ? '' : '\n'}${add}\n${next < 0 ? '' : '\n' + text.slice(end)}`;
}
const WORD = { ...SHORT, '3-in-progress': 'in progress' };
const TITLE = { '1-new': 'New', '2-planned': 'Planned', '3-in-progress': 'In progress', '4-done': 'Done', '5-rejected': 'Rejected' };

// One writer at a time, so two sessions never take the same number.
function locked(dir, fn) {
    const lock = join(dir, '.lock'), end = Date.now() + 15000;
    for (;;) {
        try { writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; } catch (e) {
            if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
            try { if (Date.now() - statSync(lock).mtimeMs > 10000) { rmSync(lock, { force: true }); continue; } } catch { }
            if (Date.now() > end) die(`the board is locked (${lock})`, 1);
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
        }
    }
    const free = () => rmSync(lock, { force: true });
    process.once('exit', free);
    try { return fn(); } finally { free(); process.removeListener('exit', free); }
}
const areaReadme = (a, run) => `---\narea: ${a.name}\npaths: ${yamlList(a.paths)}\nlast_run: ${run?.date ?? '""'}\nlast_scope: ${yaml(run?.scope)}\nsplit_offered: ""\n---\n\n# ${a.name}\n`;
// The folder for an item of that area and status; an area's folder and README come with its first item.
function folderFor(b, area, status) {
    if (b.layout === 'flat' || area === '(top level)') { const d = join(b.dir, status); mkdirSync(d, { recursive: true }); return d; }
    const a = b.areas.find(x => x.name === area);
    const dir = join(b.dir, area), d = join(dir, status);
    mkdirSync(d, { recursive: true });
    if (a && !existsSync(join(dir, 'README.md'))) {
        const run = csv(b.readme.last_scope).includes(area) ? { date: b.readme.last_run, scope: b.readme.last_scope } : null;
        save(join(dir, 'README.md'), areaReadme(a, run));
    }
    return d;
}
const itemsBy = (b, nums) => nums.map(n => {
    const it = b.items.filter(i => i.num === Number(n));
    if (!it.length) die(`#${n} is not on the board`);
    if (it.length > 1) die(`#${n} is on the board twice: ${it.map(i => i.file).join(', ')}`);
    return it[0];
});
// Splits "3 11 done" or "4 low" into the numbers and the rest.
const numsAnd = words => ({ nums: words.filter(w => /^#?\d+$/.test(w)).map(w => w.replace('#', '')), rest: words.filter(w => !/^#?\d+$/.test(w)).join(' ') });
function moveFile(b, it, area, status) {
    const to = join(folderFor(b, area, status), basename(it.file));
    if (to !== it.file) {
        if (existsSync(to)) die(`${to} already exists`);
        renameSync(it.file, to);
        if (it.area === '(top level)') try { rmdirSync(dirname(it.file)); } catch { } // the old flat folders go once they're empty
    }
    return to;
}
const result = (it, to, file = it.file) => console.log(`#${it.num} ${it.title} → ${to}\n    ${file}`);

function moveItems(b, nums, target) {
    const status = isStatus(target.toLowerCase()), area = status ? null : b.areas.find(a => a.name === target);
    if (!nums.length || (!status && !area)) die(`usage: move <N>... <status${b.layout === 'areas' ? '|area' : ''}>; statuses: ${Object.values(SHORT).join(', ')}${b.layout === 'areas' ? `; areas: ${b.areas.map(a => a.name).join(', ')}` : ''}`);
    if (status === '5-rejected' && !opts.note) die('a rejection needs --note <reason>: it keeps later brainstorms from proposing it again');
    for (const it of itemsBy(b, nums)) {
        const file = moveFile(b, it, area?.name ?? it.area, status ?? it.status);
        editFile(file, t => {
            if (opts.ref) t = setField(t, 'ref', yaml(opts.ref));
            if (area && it.also.includes(area.name)) t = setField(t, 'also', yamlList(it.also.filter(a => a !== area.name)));
            t = setField(t, 'updated', today);
            return addLog(t, area ? `moved · ${it.area} → ${area.name}${opts.note ? `: ${opts.note}` : ''}`
                : `${WORD[status]} · ${opts.note ?? { '1-new': 'reopened', '2-planned': 'planned', '3-in-progress': 'started', '4-done': opts.ref ? `done in ${opts.ref}` : 'done' }[status]}`);
        });
        result(it, `${area ? area.name : TITLE[status]}${opts.ref ? ` (${opts.ref})` : ''}`, file);
        if (status === '4-done' && !opts.ref && !it.ref) console.log('    no ref: add the commit or PR with edit --ref');
    }
}

// Items to file: "key: value" lines, a line with ---, the body; several items are split by a === line.
function parseNew(text, b) {
    return text.replace(/\r\n/g, '\n').split(/^={3,}[ \t]*$/m).map(s => s.trim()).filter(Boolean).map((doc, i) => {
        const bad = msg => die(`item ${i + 1}: ${msg}; nothing was filed`);
        const [head, ...rest] = doc.replace(/^---\n/, '').split(/^---[ \t]*$/m);
        const it = { logs: [], body: rest.join('---').trim() };
        for (const l of head.split('\n').filter(x => x.trim())) {
            const m = l.match(/^([a-z]+):\s*(.*)$/i);
            if (!m) bad(`not a "key: value" line: ${l}`);
            const k = m[1].toLowerCase(), v = m[2].startsWith('[') ? m[2].trim() : String(scalar(m[2]));
            if (k === 'log') it.logs.push(v);
            else if (['title', 'tag', 'size', 'priority', 'scope', 'area', 'also', 'where', 'status', 'note', 'ref'].includes(k)) it[k] = v;
            else bad(`unknown field "${k}"`);
        }
        if (!it.title) bad('no title');
        it.tag = TAGS.find(x => x.toLowerCase() === (it.tag ?? '').toLowerCase()) ?? bad(`tag must be one of ${TAGS.join(', ')}`);
        it.size = sizeOf(it.size ?? '') ?? bad(`size must be one of ${SIZES.join(', ')}`);
        it.scope ??= 'manual';
        it.priority = (it.priority ?? priorityOf({ scope: it.scope })).toLowerCase();
        if (!PRIORITIES.includes(it.priority)) bad(`priority must be one of ${PRIORITIES.join(', ')}`);
        it.status = isStatus((it.status ?? 'new').toLowerCase()) ?? bad(`unknown status "${it.status}"`);
        it.where = csv(it.where); it.also = csv(it.also);
        if (!it.body) bad('no body after the --- line');
        if (b.layout === 'areas') {
            it.area ??= homeArea(b, it.where);
            for (const a of [it.area, ...it.also]) if (!b.areas.some(x => x.name === a)) bad(`no area "${a}"; areas: ${b.areas.map(x => x.name).join(', ')}`);
            it.also = it.also.filter(a => a !== it.area);
        } else it.area = '';
        return it;
    });
}
// The area whose paths cover most of the item's files, else _project.
function homeArea(b, where) {
    const score = b.areas.map(a => { const re = a.paths.map(globRe); return [a.name, where.filter(w => re.some(r => r.test(w.replace(/\\/g, '/')))).length]; }).sort((x, y) => y[1] - x[1]);
    return score[0]?.[1] ? score[0][0] : '_project';
}
function addItems(b, text) {
    const list = parseNew(text, b);
    if (!list.length) die('nothing to file: give the items on stdin or with --file (format.md)');
    let num = Math.max(0, ...b.items.map(i => i.num));
    for (const it of list) {
        num++;
        const note = it.note ?? (it.scope === 'manual' ? 'added by the user' : `filed (scope: ${it.scope || 'whole project'})`);
        const fm = [`num: ${num}`, `title: ${yaml(it.title)}`, `tag: ${it.tag}`, `size: ${it.size}`, `priority: ${it.priority}`, `scope: ${yaml(it.scope)}`,
            ...(b.layout === 'areas' ? [`also: ${yamlList(it.also)}`] : []), `created: ${today}`, `updated: ${today}`, it.where.length ? `where:${block(it.where)}` : 'where: []', `ref: ${yaml(it.ref)}`];
        const log = [`${WORD[it.status]} · ${note}`, ...it.logs].map(l => `- ${today} · ${l}`).join('\n');
        const file = join(folderFor(b, it.area, it.status), `${String(num).padStart(3, '0')}-${slug(it.title, 50)}.md`);
        save(file, `---\n${fm.join('\n')}\n---\n\n# #${num} ${it.title}\n\n${it.body}\n\n## Log\n\n${log}\n`);
        console.log(`#${num} ${it.title} · ${it.tag} · ${it.size} · ${it.priority} → ${TITLE[it.status]}${it.area ? ` · ${it.area}` : ''}\n    ${file}`);
    }
}

const areaMap = areas => `\n${areas.map(a => `  - name: ${a.name}\n    paths: ${yamlList(a.paths)}`).join('\n')}`;
function init() {
    const info = repoInfo(), main = info.main ?? repoDir, project = basename(main), files = trackedFiles();
    const areas = areaArgs.map(a => { const [n, p = ''] = a.split(/:(.*)/s); return { name: slug(n, 40), paths: csv(p) }; });
    if (!areas.length && opts.layout !== 'flat') {
        const sig = files.length ? monorepoSignals(files) : [];
        if (sig.length) die(`looks like a monorepo: ${sig.join('; ')}\nwork out its areas (areas.md) and rerun with --area "<name>: <path>, <path>" for each, or --layout flat`, 3);
    }
    let dir = join(home(), slug(project, 60));
    for (let n = 2; existsSync(dir); n++) dir = join(home(), `${slug(project, 60)}-${n}`);
    mkdirSync(dir, { recursive: true });
    const h = homedir().replace(/\\/g, '/'), p = main.replace(/\\/g, '/');
    const path = p.toLowerCase().startsWith(h.toLowerCase() + '/') ? '~' + p.slice(h.length) : p;
    const repo = info.remote.replace(/^([a-z+]+:\/\/)[^@/]*:[^@/]*@/i, '$1'); // never store a password from the remote URL
    if (areas.length) areas.push({ name: '_project', paths: [] });
    else for (const s of STATUSES) mkdirSync(join(dir, s));
    save(join(dir, 'README.md'), `---\nproject: ${yaml(project)}\nrepo: ${yaml(repo)}\npath: ${path}\nlayout: ${areas.length ? 'areas' : 'flat'}\nlast_run: ""\nlast_scope: ""\nsplit_offered: ""\n${areas.length ? `areas:${areaMap(areas)}\n` : ''}---\n\n# ${project} backlog\n\nKept by the backlog skill. One file per item; its folder is its status, and on an area board its area folder is its area. Numbers never change and are unique across the board. Move a file to another folder to change its status or area.\n`);
    console.log(`board created: ${dir}${areas.length ? `\nareas: ${areas.map(a => a.name).join(', ')}` : ''}`);
}
// The README's text before the "Kept by" note is the project (or area) summary.
function setSummary(text, summary) {
    const m = text.match(/^# .+$/m);
    if (!m) return text;
    const at = m.index + m[0].length, rest = text.slice(at).trim(), kept = rest.search(/^Kept by the backlog skill/m);
    return `${text.slice(0, at)}\n\n${summary}\n${kept >= 0 ? `\n${rest.slice(kept)}\n` : ''}`;
}

// ---------- pages ----------
function mdItems(its, b) {
    return its.map(i => `- **#${i.num} ${i.title}** · ${i.size || '?'} · ${i.priority} · ${i.tag || '?'}${b.layout === 'areas' ? ` · ${i.area}` : ''}${i.summary ? `  \n  ${i.summary}` : ''}`).join('\n');
}
function page(title, about, scope, b, byLevel) {
    const out = [`# ${title}`, '', ...(about ? [about, ''] : []), counts(scope), ''];
    const open = scope.filter(i => OPEN.includes(i.status));
    const section = (h, its) => { if (its.length) out.push(`## ${h} (${its.length})`, '', mdItems(its, b), ''); };
    if (byLevel) for (const s of SIZES) section(s[0].toUpperCase() + s.slice(1), open.filter(i => i.size === s).sort((x, y) => statusOrder(y.status) - statusOrder(x.status) || byPriority(x, y) || byNum(x, y)));
    else {
        if (b.layout === 'areas' && scope === b.items) {
            out.push('| area | open | in progress | done | last brainstorm |', '| --- | --- | --- | --- | --- |');
            for (const a of b.areas) { const n = f => scope.filter(i => i.area === a.name && f(i)).length; out.push(`| ${a.name} | ${n(i => OPEN.includes(i.status))} | ${n(i => i.status === '3-in-progress')} | ${n(i => i.status === '4-done')} | ${b.areaReadmes[a.name]?.last_run || 'never'} |`); }
            out.push('');
        }
        section('Critical', sorted(open.filter(i => i.priority === 'critical')));
        for (const s of ['3-in-progress', '2-planned', '1-new']) section(TITLE[s], open.filter(i => i.status === s && i.priority !== 'critical').sort((x, y) => byPriority(x, y) || y.num - x.num));
    }
    return out.join('\n');
}
const writePage = (text, summary) => { writeFileSync(resolve(opts.md), `${text}\nBoard folder: \`${b.dir}\`\n`); console.log(`${resolve(opts.md)}\n${summary}`); };
const printCheck = b => { const c = check(b); console.log(`\narea check: ${c.length ? '' : 'nothing to offer'}`); c.forEach(x => console.log(`- ${x}`)); };

function tallies(its) {
    const tally = key => Object.entries(its.reduce((m, i) => (m[key(i)] = (m[key(i)] ?? 0) + 1, m), {})).sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k} ${n}`).join(', ');
    console.log(`${its.length} item(s)${its.length ? `; by status: ${tally(i => SHORT[i.status])}; by priority: ${tally(i => i.priority)}; by size: ${tally(i => i.size || '?')}` : ''}`);
    if (b.layout === 'areas' && its.length) console.log(`by area: ${tally(i => i.area)}`);
}
const ranked = its => [...its].sort((x, y) => byPriority(x, y) || (x.created || '9999').localeCompare(y.created || '9999') || byNum(x, y));
const topOf = (its, n) => its.length > n ? sorted(ranked(its).slice(0, n)) : its;

// ---------- commands ----------
if (cmd === 'inflight') { const d = findBoard(); inflight(d ? readBoard(d) : null); process.exit(0); }
const boardDir = findBoard();
if (cmd === 'init') { if (boardDir) die(`this project already has a board: ${boardDir}`); init(); process.exit(0); }
if (!boardDir) die(`no board for this project yet (backlog home: ${home()})`, 3);
const b = readBoard(boardDir);
const areaNames = b.areas.map(a => a.name);
const write = fn => locked(b.dir, () => fn(readBoard(boardDir)));
const knownArea = (bb, name) => bb.areas.find(a => a.name === name) ?? die(`no area "${name}"; areas: ${bb.areas.map(a => a.name).join(', ') || 'none (a flat board)'}`);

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
        for (const n of pos.map(x => Number(x.replace('#', '')))) {
            const it = b.items.filter(i => i.num === n);
            if (!it.length) console.log(`#${n}: not on the board`);
            it.forEach(i => console.log(`${line(i, b)}\n    ${i.file}`));
        }
        break;
    }
    case 'show': {
        const its = itemsBy(b, numsAnd(pos).nums);
        if (!its.length) die('usage: show <N>... [--md <file>]');
        const text = its.map(i => `# #${i.num} ${i.title}\n\n${i.tag} · ${i.size} · ${i.priority} · ${TITLE[i.status]}${i.area ? ` · ${i.area}` : ''}${i.ref ? ` · ${i.ref}` : ''}\n\n${parseDoc(readText(i.file)).body.replace(/\r\n/g, '\n').replace(/^#\s+.+$/m, '').trim()}\n\n\`${i.file}\`\n`).join('\n---\n\n');
        if (opts.md) writePage(text, its.map(i => line(i, b)).join('\n')); else console.log(text);
        break;
    }
    case 'match': {
        const files = lines(stdin()).map(f => f.replace(/\\/g, '/'));
        const ip = sorted(b.items.filter(i => i.status === '3-in-progress'));
        console.log(`backlog in progress: ${ip.length ? '' : 'none'}`); print(ip, b);
        const hits = b.items.filter(i => ['1-new', '2-planned'].includes(i.status)).map(i => {
            const re = i.where.map(w => w.replace(/[:#(\s].*$/, '')).filter(Boolean).map(globRe);
            return { i, n: files.filter(f => re.some(r => r.test(f))).length };
        }).filter(h => h.n).sort((x, y) => y.n - x.n);
        if (hits.length) { console.log('open items on the files this branch changed:'); print(hits.slice(0, 8).map(h => h.i), b); if (hits.length > 8) console.log(`... +${hits.length - 8} more`); }
        break;
    }
    case 'list': {
        const st = statusFilter(opts.status), w = wordFilters(pos, b);
        const sizes = [...w.sizes, ...(opts.size ? opts.size.split(',').map(s => sizeOf(s) ?? die(`unknown size "${s}"; use ${SIZES.join(', ')} or qw`)) : [])];
        const prios = [...w.prios, ...(opts.priority ? opts.priority.split(',').map(s => {
            const p = s.toLowerCase().trim();
            return PRIORITIES.includes(p) ? p : die(`unknown priority "${s}"; use ${PRIORITIES.join(', ')}`);
        }) : [])];
        const areas = [...w.areas, ...(opts.area ? opts.area.split(',').map(s => s.trim()) : [])];
        for (const a of areas) if (!areaNames.includes(a) && !b.items.some(i => i.area === a)) die(`no area "${a}"; areas: ${areaNames.join(', ')}`);
        let its = sorted(b.items.filter(i => st.includes(i.status) && (!sizes.length || sizes.includes(i.size)) && (!prios.length || prios.includes(i.priority)) && (!areas.length || areas.includes(i.area) || (opts.also && i.also.some(x => areas.includes(x))))));
        if (opts.count) { tallies(its); break; }
        const total = its.length, top = opts.top ? Number(opts.top) : 0;
        if (opts.top && !(top > 0)) die(`--top needs a positive number, got "${opts.top}"`);
        if (top) its = topOf(its, top);
        console.log(`${its.length < total ? `${its.length} of ${total} item(s), highest priority first, then oldest` : `${total} item(s)`}${b.layout === 'areas' ? ' (#num · status · priority · size · tag · area · title)' : ' (#num · status · priority · size · tag · title)'}`);
        print(its, b, opts.detail);
        break;
    }
    case 'pick': {
        const w = wordFilters(pos, b), sizes = w.sizes.length ? w.sizes : opts.plan ? SIZES : SIZES.filter(s => s !== 'moonshot');
        if (!opts['no-inflight']) { inflight(b); printCheck(b); console.log(''); }
        const pool = sorted(b.items.filter(i => ['1-new', '2-planned'].includes(i.status) && (!w.prios.length || w.prios.includes(i.priority)) && (!w.areas.length || w.areas.includes(i.area))));
        const its = pool.filter(i => sizes.includes(i.size) || (!i.size && !w.sizes.length));
        if (!its.length) { console.log('no candidates'); if (pool.length) { process.stdout.write('other sizes: '); tallies(pool); } break; }
        if (its.length > MAX_CANDIDATES && b.layout === 'areas' && !w.areas.length) {
            console.log(`${its.length} candidates; by area (critical, high): ` + b.areas.map(a => [a.name, its.filter(i => i.area === a.name)]).filter(([, x]) => x.length).sort((x, y) => y[1].length - x[1].length)
                .map(([n, x]) => `${n} ${x.length} (${x.filter(i => i.priority === 'critical').length}, ${x.filter(i => i.priority === 'high').length})`).join('; '));
            console.log('too many to read: choose an area, then rerun with its name and --no-inflight');
            break;
        }
        const top = topOf(its, MAX_CANDIDATES);
        console.log(`candidates: ${top.length < its.length ? `the top ${top.length} of ${its.length}, by priority then age` : its.length}`);
        print(top, b, true);
        break;
    }
    case 'view': {
        const w = wordFilters(pos, b), levels = [...w.sizes, ...w.prios], area = w.areas.length === 1 && !levels.length ? w.areas[0] : null;
        const name = b.readme.project ?? basename(b.dir);
        if (levels.length || w.areas.length > 1) {
            const its = b.items.filter(i => (!w.sizes.length || w.sizes.includes(i.size)) && (!w.prios.length || w.prios.includes(i.priority)) && (!w.areas.length || w.areas.includes(i.area)));
            const open = sorted(its.filter(i => OPEN.includes(i.status))), what = [...levels, ...w.areas].join(', ');
            const head = `${what}: ${open.length} open (${counts(its)})`;
            if (opts.md) writePage(page(`${name} backlog: ${what}`, '', its, b, true), head);
            else { console.log(head); print(open, b, true); }
            if (!open.length) console.log(`open items by size: ${SIZES.map(s => `${s} ${b.items.filter(i => OPEN.includes(i.status) && i.size === s).length}`).join(', ')}`);
            break;
        }
        const scope = area ? b.items.filter(i => i.area === area) : b.items;
        const run = area ? b.areaReadmes[area] ?? {} : b.readme;
        const also = area ? sorted(b.items.filter(i => i.area !== area && OPEN.includes(i.status) && i.also.includes(area))) : [];
        const about = `${area ? `Paths: ${(b.areas.find(x => x.name === area)?.paths ?? []).join(', ') || '-'}. ` : ''}Last brainstorm: ${run.last_run || 'never'}${run.last_scope && !area ? ` (${run.last_scope})` : ''}`;
        const crit = sorted(scope.filter(i => OPEN.includes(i.status) && i.priority === 'critical'));
        if (opts.md) {
            const text = page(`${name} backlog${area ? `: ${area}` : ''}`, about, scope, b);
            writePage(text + (also.length ? `\n## Elsewhere, also touching ${area} (${also.length})\n\n${mdItems(also, b)}\n` : ''), `${counts(scope)}${crit.length ? `; open critical: ${crit.map(i => `#${i.num} ${i.title}`).join(', ')}` : ''}\n${about}`);
        } else {
            console.log(`board: ${b.dir} (${b.layout})\n${area ? `area ${area}. ` : ''}${about}`);
            if (b.layout === 'areas' && !area) {
                console.log('\narea · open · in progress · done · last brainstorm');
                for (const x of b.areas) { const n = f => b.items.filter(i => i.area === x.name && f(i)).length; console.log(`${x.name} · ${n(i => OPEN.includes(i.status))} · ${n(i => i.status === '3-in-progress')} · ${n(i => i.status === '4-done')} · ${b.areaReadmes[x.name]?.last_run || 'never'}`); }
            }
            console.log(`\ncounts: ${counts(scope)}`);
            if (crit.length) { console.log('\nCRITICAL (open):'); print(crit, b); }
            for (const s of ['3-in-progress', '2-planned']) {
                const its = scope.filter(i => i.status === s && i.priority !== 'critical').sort((x, y) => byPriority(x, y) || byNum(x, y));
                console.log(`\n${SHORT[s]}:${its.length ? '' : ' none'}`); print(its, b);
            }
            const newest = scope.filter(i => i.status === '1-new' && i.priority !== 'critical').sort((x, y) => byPriority(x, y) || y.num - x.num).slice(0, area ? 10 : 5);
            console.log(`\ntop new (highest priority, then newest):${newest.length ? '' : ' none'}`); print(newest, b);
            if (also.length) { console.log(`\nopen items elsewhere that also touch ${area}:`); print(also, b); }
        }
        if (!opts['no-check']) printCheck(b);
        break;
    }
    case 'check': { const c = check(b); console.log(c.length ? c.map(x => `- ${x}`).join('\n') : 'nothing to offer'); break; }

    case 'add': { const text = opts.file ? readText(resolve(opts.file)) : stdin(); write(bb => addItems(bb, text)); break; }
    case 'move': { const { nums, rest } = numsAnd(pos); write(bb => moveItems(bb, nums, rest)); break; }
    case 'start': case 'done': case 'reject': case 'reopen':
        write(bb => moveItems(bb, numsAnd(pos).nums, { start: 'in-progress', done: 'done', reject: 'rejected', reopen: 'new' }[cmd]));
        break;
    case 'prio': case 'priority': {
        const { nums, rest } = numsAnd(pos), p = rest.toLowerCase();
        if (!nums.length || !PRIORITIES.includes(p)) die(`usage: prio <N>... ${PRIORITIES.join('|')}`);
        write(bb => itemsBy(bb, nums).forEach(it => {
            editFile(it.file, t => addLog(setField(setField(t, 'priority', p), 'updated', today), `priority · ${opts.note ?? `set to ${p} by the user`}`));
            result(it, p);
        }));
        break;
    }
    case 'defer': {
        if (!opts.note) die('usage: defer <N>... --note <reason>');
        write(bb => itemsBy(bb, numsAnd(pos).nums).forEach(it => {
            editFile(it.file, t => addLog(setField(t, 'updated', today), `deferred · picked, not now: ${opts.note}`));
            result(it, `deferred (stays ${TITLE[it.status]})`);
        }));
        break;
    }
    case 'edit': {
        const set = { title: yaml, tag: v => TAGS.find(x => x.toLowerCase() === v.toLowerCase()) ?? die(`tag: ${TAGS.join(', ')}`), size: v => sizeOf(v) ?? die(`size: ${SIZES.join(', ')}`), scope: yaml, where: v => block(csv(v)), also: v => yamlList(csv(v).map(a => knownArea(b, a).name)), ref: yaml };
        const vals = Object.keys(set).filter(k => opts[k] !== undefined).map(k => [k, set[k](opts[k])]), nums = numsAnd(pos).nums;
        if (!nums.length || (!vals.length && !opts.note)) die(`usage: edit <N> [${Object.keys(set).map(k => `--${k} <v>`).join('] [')}] [--note <n>]`);
        write(bb => itemsBy(bb, nums).forEach(it => {
            editFile(it.file, t => {
                for (const [k, v] of vals) t = setField(t, k, v);
                if (opts.title) t = t.replace(/^# .*$/m, () => `# #${it.num} ${opts.title}`);
                return addLog(setField(t, 'updated', today), `${WORD[it.status]} · ${opts.note ?? `edited: ${vals.map(x => x[0]).join(', ')}`}`);
            });
            console.log(`#${it.num} ${opts.title ?? it.title}: updated\n    ${it.file}`);
        }));
        break;
    }
    case 'append': {
        const { nums, rest } = numsAnd(pos), text = (opts.file ? readText(resolve(opts.file)) : stdin()).replace(/\r\n/g, '\n').trim();
        if (nums.length !== 1 || !rest || !text) die('usage: append <N> <section>, with the text on stdin or in --file');
        write(bb => itemsBy(bb, nums).forEach(it => {
            editFile(it.file, t => { t = setField(appendTo(t, rest, text), 'updated', today); return opts.note ? addLog(t, `${WORD[it.status]} · ${opts.note}`) : t; });
            console.log(`#${it.num} ${it.title}: added to ${rest}\n    ${it.file}`);
        }));
        break;
    }
    case 'merge': {
        const nums = numsAnd(pos).nums;
        if (nums.length < 2 || new Set(nums).size < nums.length) die('usage: merge <N> <M>...');
        write(bb => {
            const [keep, ...gone] = itemsBy(bb, nums), all = [keep, ...gone];
            const wrong = all.filter(i => !['1-new', '2-planned'].includes(i.status));
            if (wrong.length) die(`only new and planned items merge: ${wrong.map(i => `#${i.num} is ${SHORT[i.status]}`).join(', ')}`);
            const p = ranked(all)[0].priority, status = all.every(i => i.status === '2-planned') ? '2-planned' : '1-new';
            const file = moveFile(bb, keep, keep.area, status);
            editFile(file, t => addLog(setField(setField(t, 'priority', p), 'updated', today), `merged · took in ${gone.map(i => `#${i.num}`).join(', ')}`));
            for (const g of gone) {
                const to = moveFile(bb, g, g.area, '5-rejected');
                editFile(to, t => addLog(setField(t, 'updated', today), `rejected · merged into #${keep.num}`));
                result(g, `merged into #${keep.num}`, to);
            }
            result(keep, `${TITLE[status]} · ${p}: rewrite it to cover them all`, file);
        });
        break;
    }
    case 'area': {
        const name = pos[0];
        if (!name || (!opts.remove && !opts.paths)) die('usage: area <name> --paths <a,b> | --remove');
        write(bb => {
            const areas = bb.areas.filter(a => a.name !== name), dir = join(bb.dir, name);
            if (opts.remove) {
                knownArea(bb, name);
                if (bb.items.some(i => i.area === name)) die(`${name} still has items; move them first`);
                for (const s of STATUSES) try { rmdirSync(join(dir, s)); } catch { }
                rmSync(join(dir, 'README.md'), { force: true });
                try { rmdirSync(dir); } catch { }
            } else {
                const a = { name: slug(name, 40), paths: csv(opts.paths) };
                if (!areas.some(x => x.name === '_project')) areas.push({ name: '_project', paths: [] });
                areas.splice(areas.findIndex(x => x.name === '_project'), 0, a);
                if (existsSync(join(dir, 'README.md'))) editFile(join(dir, 'README.md'), t => setField(t, 'paths', yamlList(a.paths)));
            }
            editFile(join(bb.dir, 'README.md'), t => setField(setField(t, 'layout', 'areas'), 'areas', areaMap(areas)));
            console.log(`areas: ${areas.map(a => a.name).join(', ')}`);
            if (bb.layout === 'flat') console.log('the board is an area board now; its items are still at the top level: move each to its area');
        });
        break;
    }
    case 'ran': {
        const mark = t => setField(setField(t, 'last_run', today), 'last_scope', yaml(opts.scope));
        write(bb => {
            pos.forEach(n => knownArea(bb, n));
            editFile(join(bb.dir, 'README.md'), t => (opts.summary && !pos.length ? setSummary(mark(t), opts.summary) : mark(t)));
            for (const n of pos) { const f = join(bb.dir, n, 'README.md'); if (existsSync(f)) editFile(f, t => (opts.summary && pos.length === 1 ? setSummary(mark(t), opts.summary) : mark(t))); }
        });
        console.log(`brainstorm recorded: ${pos.join(', ') || opts.scope || 'whole project'}`);
        break;
    }
    case 'declined': {
        write(bb => {
            const f = join(pos[0] ? join(bb.dir, knownArea(bb, pos[0]).name) : bb.dir, 'README.md');
            if (!existsSync(f)) { mkdirSync(dirname(f), { recursive: true }); save(f, areaReadme(knownArea(bb, pos[0]))); }
            editFile(f, t => setField(t, 'split_offered', today));
        });
        console.log(`noted: not offered again for ${OFFER_DAYS} days`);
        break;
    }
    default: die(`unknown command "${cmd}" (see the top of board.mjs)`);
}
