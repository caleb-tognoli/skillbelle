// Example: sign in to a local app with its seeded test admin, then shoot a page.
//   node <screenshots skill folder>/shots.mjs <this file, copied to your scratch dir> <screenshots home>/<project>/<topic>/<point> https://127.0.0.1:<port>
// Credentials are read from the project's own committed seed/config file (local probe
// with seeded test values only). They go into `fill` steps, which shots.mjs never logs. Never print them.
// The project's docs or notes usually say which file holds them and which selectors the login page uses.
import { readFileSync } from 'node:fs';

// Adjust: the seed/config file of the app you run (in a worktree, use that worktree's copy) and where the admin sits in it.
const settings = JSON.parse(readFileSync('<path to the seed config>.json', 'utf8').replace(/^\uFEFF/, ''));
const admin = settings.Identity?.AdminUser ?? {};   // e.g. { UserName | Email, Password }

// Adjust: an element that exists only once the app is usable (SPA shell).
const shell = `!!document.querySelector('.app-shell')`;

export const width = 1600, height = 1000;
export const ready = shell;

export const steps = [
    // ASP.NET Identity-style login page; if the page has several forms, submit the password input's own form.
    { nav: '/', ready: `!!document.querySelector('[name="Input.Password"]') || ${shell}`, settle: 800 },
    { fill: '[name="Input.UserName"]', value: admin.UserName ?? admin.Email ?? '' },
    { fill: '[name="Input.Password"]', value: admin.Password ?? '' },
    { eval: `document.querySelector('[name="Input.Password"]').form.requestSubmit();`, wait: 500 },
    { until: shell, timeout: 60000, wait: 2000 },
    { shot: '01-home' },
];
