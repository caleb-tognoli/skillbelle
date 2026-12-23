// Finds (or creates) the current project's folder in the screenshots home, for the screenshots skill
// (SKILL.md next to this file). shots.mjs and compare.mjs use it for --topic; cleanup for `done`.
//
//   node project.mjs [where]        the project folder, its topics and the user's notes
//   node project.mjs done <topic>   moves that topic folder into _done/
//   --project <name>                that project instead of the current folder's
//
// A project is matched by its git remote, else by its main checkout (so worktrees find it too), never
// by folder name alone. Outside a repository only a project already registered for that path is found:
// a new one needs --project, so scratch folders don't become projects. Node 18+, no dependencies.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const git = (args, cwd) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }); return r.status === 0 ? r.stdout.trim() : null; };
const normPath = p => {
    const x = resolve(String(p).trim().replace(/^~(?=$|[\\/])/, homedir())).replace(/\\/g, '/').replace(/\/+$/, '');
    return process.platform === 'win32' ? x.toLowerCase() : x;
};
const normRemote = u => String(u || '').trim().toLowerCase().replace(/^[a-z+]+:\/\//, '').replace(/^[^@/]+@/, '').replace(/:(?!\d)/, '/').replace(/\.git$/, '').replace(/\/+$/, '');
const field = (text, k) => (text.match(new RegExp(`^${k}:[ \\t]*(.*)$`, 'm'))?.[1] ?? '').trim().replace(/^["'](.*)["']$/, '$1');
const tilde = p => { const h = homedir().replace(/\\/g, '/'), x = p.replace(/\\/g, '/'); return x.toLowerCase().startsWith(h.toLowerCase() + '/') ? '~' + x.slice(h.length) : x; };
const dirs = d => { try { return readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { return []; } };
export const slug = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'project';
export const homeDir = () => join(process.env.SKILLBELLE_HOME ? resolve(process.env.SKILLBELLE_HOME.replace(/^~(?=$|[\\/])/, homedir())) : join(homedir(), 'skillbelle'), 'screenshots');

// The main checkout, or null outside a repository.
const checkout = cwd => {
    const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd);
    return common && basename(common) === '.git' ? dirname(common) : git(['rev-parse', '--show-toplevel'], cwd);
};
const outside = cwd => `no git repository at ${resolve(cwd)}: run this from the project's repository, or name the project with --project <name> (existing: ${dirs(homeDir()).join(', ') || 'none'})`;

export function projectDir({ cwd = process.cwd(), create = false, project } = {}) {
    const repo = checkout(cwd), main = repo ?? resolve(cwd);
    const remote = git(['remote', 'get-url', 'origin'], cwd) ?? '';
    const home = homeDir();
    const known = dirs(home).map(d => { try { return { dir: join(home, d), text: readFileSync(join(home, d, 'README.md'), 'utf8') }; } catch { return null; } }).filter(Boolean);
    const here = (remote && known.find(k => normRemote(field(k.text, 'repo')) === normRemote(remote)))
        || known.find(k => field(k.text, 'path') && normPath(field(k.text, 'path')) === normPath(main));
    const hit = project ? known.find(k => basename(k.dir) === slug(project) || slug(field(k.text, 'project')) === slug(project)) : here;
    if (hit || !create) return hit?.dir ?? null;
    if (!repo && !project) throw new Error(outside(cwd));
    const name = project ?? basename(main);
    let dir = join(home, slug(name));
    for (let n = 2; existsSync(dir); n++) dir = join(home, `${slug(name)}-${n}`);
    mkdirSync(join(dir, '_done'), { recursive: true });
    const url = remote.replace(/^([a-z+]+:\/\/)[^@/]*:[^@/]*@/i, '$1'); // never store a password from the remote URL
    writeFileSync(join(dir, 'README.md'), `---\nproject: ${name}\nrepo: ${here ? '' : url}\npath: ${here ? '' : tilde(main)}\n---\n\n# ${name} screenshots\n`);
    return dir;
}
// A topic (or topic/subfolder) in the project folder, created if missing.
export function topicDir(topic, opts) {
    const parts = topic.split(/[\\/]+/).filter(Boolean);
    if (!parts.length || parts.some(p => p === '..' || p === '_done')) throw new Error(`not a topic: ${topic}`);
    const dir = join(projectDir({ ...opts, create: true }), ...parts);
    mkdirSync(dir, { recursive: true });
    return dir;
}
export function topics(dir) {
    return dirs(dir).filter(d => d !== '_done').map(name => ({ name, at: statSync(join(dir, name)).mtimeMs })).sort((a, b) => b.at - a.at);
}
// Files a topic folder under _done/, never over an earlier one.
export function fileDone(topic, opts) {
    const dir = projectDir(opts);
    if (!dir || /[\\/]|^\.\.?$/.test(topic) || topic === '_done' || !existsSync(join(dir, topic))) return null;
    mkdirSync(join(dir, '_done'), { recursive: true });
    let to = join(dir, '_done', topic);
    for (let n = 2; existsSync(to); n++) to = join(dir, '_done', `${topic}-${n}`);
    renameSync(join(dir, topic), to);
    return to;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
    const args = process.argv.slice(2), at = args.indexOf('--project'), project = at >= 0 ? args.splice(at, 2)[1] : undefined;
    const [cmd = 'where', arg] = args;
    if (cmd === 'where') {
        const dir = projectDir({ project });
        if (!dir && !project && !checkout(process.cwd())) { console.error(outside(process.cwd())); process.exit(2); }
        if (!dir) { console.log(`no folder for this project yet in ${homeDir()}; --topic creates it`); process.exit(0); }
        console.log(`folder: ${dir}`);
        const t = topics(dir);
        console.log(`topics: ${t.slice(0, 15).map(x => x.name).join(', ') || 'none'}${t.length > 15 ? `, +${t.length - 15} older` : ''}`);
        const notes = readFileSync(join(dir, 'README.md'), 'utf8').replace(/^﻿?---[\s\S]*?\n---\s*/, '').replace(/^# .*\s*/, '').trim();
        if (notes) console.log(`the user's notes:\n${notes}`);
    } else if (cmd === 'done' && arg) {
        const to = fileDone(arg, { project });
        console.log(to ? `filed: ${to}` : `no topic "${arg}" in this project's folder`);
        process.exit(to ? 0 : 1);
    } else { console.log('usage: project.mjs [where] | done <topic> [--project <name>]'); process.exit(2); }
}
