# skillbelle

Personal [Agent Skills](https://agentskills.io/specification) that work with any agent that reads `SKILL.md` folders. The repo is also a Claude Code plugin marketplace, so tools that understand that format can install and update it in one step.

| Skill | What it does | Needs |
|---|---|---|
| [`screenshots`](skills/screenshots/SKILL.md) | Saves on-disk screenshots of a running web app to `~/skillbelle/screenshots/<project>/` with a shared headless-Edge runner that never leaks browsers, and composes before/after pairs into one labelled side-by-side image. | Windows, Microsoft Edge, Node.js 22+ |
| [`conduct`](skills/conduct/SKILL.md) | Runs an implementation plan as a conductor: batches → one worker session per batch (own worktree and branch) → plan review → verify → user review → local merge → cleanup. | git, plus an agent that can start separate sessions and message them (otherwise you relay by hand) |
| [`cleanup`](skills/cleanup/SKILL.md) | Makes a session settle loose ends (do now, or defer to the backlog), stop its processes, delete its probe files, test DBs, temporary artifacts, worktree and branch (after checking the work landed), move its screenshots folder into `_done/`, update the backlog items it worked on and the project memory (only personal preferences and temporary notes if the project keeps its knowledge in the repository), then archive itself. | git 2.38+, Node.js 18+, PowerShell for `remove-after-exit.ps1` (Windows only); `gh` to see pull requests |
| [`grilling`](skills/grilling/SKILL.md) | Interviews you one question at a time about a plan or design, walking its decision tree, then critiques the answers together until you agree. Other skills run it whenever they need your decisions. | Nothing (uses the agent's multiple-choice question tool if it has one) |
| [`auto-grilling`](skills/auto-grilling/SKILL.md) | A `grilling` where a helper agent answers in your place, without seeing the recommendations, so a disagreement means something. You still get the questions where the two can't agree, that are costly to undo, or that only you can settle; `--full` asks you nothing. It ends with a plan to approve, the calls you might refuse at the top. Existing features are questioned, not protected. Runs only when you name it. | An agent that can start helper agents and keep talking to them; the `grilling` skill |
| [`backlog`](skills/backlog/SKILL.md) | Keeps a project backlog on a board in `~/skillbelle/backlog/<project>/`: one markdown file per item, with its full context, in a folder per status (`1-new` … `5-rejected`). Monorepos get split into areas automatically (a folder per area, each with its own status folders), so brainstorms stay deep and the board stays light. `backlog` shows it, `backlog <area>` shows one area, `backlog ideas [area|all]` brainstorms a short draft of new items sorted into Quick wins → Moonshots (with no area on a monorepo it proposes the stalest areas and fans out over the ones you pick), then walks you through it one idea at a time (approve, reject or discuss) and files only what you approve, `backlog add <text>` files one, `show`/`move`/`start`/`done`/`reject`/`reopen`/`prio`/`merge`/`split` manage them, each item carries a priority (`critical`, `high` for what you add, `normal` for brainstorms and cleanup, `low`), `backlog pick` chooses what to build next by priority, then impact, with related items riding along, around what other sessions are already building, marking each item in progress as soon as you keep it so a second pick can't take it while you plan, and `backlog plan` chooses what most needs defining and works out its features and scope with you, merging and splitting items on the way, without building. A script (`board.mjs`) does all reading and writing of the board, so big boards stay cheap to show and pick from. | Node.js 18+ |
| [`gitsync`](skills/gitsync/SKILL.md) | Brings the base branch into your branch ("pull from main") with plain git and any remote: picks the newest copy, merges, resolves conflicts by keeping both sides' intent, regenerates generated files, rebuilds and re-tests, commits as you, never pushes, and reports what came in. | git, Node.js 18+ |
| [`gitmerge`](skills/gitmerge/SKILL.md) | Lands your branch on the local base: `gitsync` first, then squash, rebase or merge, picked after the sync from the project's conventions, the base's history, your branch's commits and how the sync went, or asked when unclear (`--squash`/`--rebase`/`--merge` force one, `--confirm-message` shows the commit message first). If the project keeps its knowledge for agents in the repository, the rules the session learned are written there and land with the work. Checks the base ends up with exactly the tested tree, never cleans up, and pushes the base only when you add `push` (`/gitmerge push`), never forced. | git, Node.js 18+ |
| [`loadgate`](skills/loadgate/SKILL.md) | One machine-wide queue for heavy work (builds, test suites, browser runs, app hosts, GPU, bulk I/O, timed runs), so parallel sessions don't overload the machine. A small script wraps each heavy command: it starts at once when nothing gated is running, otherwise when its declared CPU, RAM, GPU and disk demand fits beside the running work and the live load allows. Higher priority first, then first come, first served, with backfill limited per request except for short jobs that end before the blocked one can start, exclusive requests, hosts that hold a slot only while they start, and wait estimates from each run's history. A live page shows the queue in the browser, where you can re-rank, correct, limit and cancel requests. Runs far past their estimate are stopped, and the machine is kept from idle sleep on mains power while work runs or waits. Opt in per session or for all of them (see [Use loadgate everywhere](#use-loadgate-everywhere)). | Node.js 18+; live GPU and disk readings on Windows only |
| [`mergeclean`](skills/mergeclean/SKILL.md) | Ends a session: `gitmerge` with the same parameters, then `cleanup` only if the branch landed and, with `push`, the push went through (a session that worked on the base itself commits there and cleans up). Use `gitmerge` alone to keep the session. | what `gitmerge` and `cleanup` need |

The skills work together, so install them as a set:

- `conduct` workers plan their batch with you through `grilling`, bring the integration branch in with `gitsync`, take screenshots of visual batches with `screenshots` and tear down with `cleanup`. With no plan, `conduct` grills you into one first. The conductor and its workers always run heavy work through `loadgate`.
- `backlog` feeds `conduct`: pick backlog numbers to build, or let `backlog pick [levels]` choose some, grill you on them, then build them inline or hand them to `conduct`, whichever you choose, and the run keeps their statuses current (in progress → done with the merge commit).
- `cleanup` files deferred work on the backlog (if the project already has one; only your own `backlog ideas` or `backlog add` creates a board), so `backlog pick` can find it later, and moves the items its session worked on to their new status.
- `gitmerge` is `gitsync` plus landing the branch on the base; `mergeclean` is `gitmerge` plus `cleanup`, run only when the landing worked.
- Every skill that needs your decisions runs `grilling`. To have one use `auto-grilling`, say so when you start it ("backlog pick, with auto-grilling"); it covers that session only, so ask for it in `conduct`'s workers if you want it there too.
- `grilling`, `auto-grilling`, `backlog`, `gitsync`, `gitmerge` and `loadgate` also work on their own.

### Use loadgate everywhere

`loadgate` only helps among sessions that use it, so to gate all your sessions, add a line like this to your agent's global instructions (for Claude Code, `~/.claude/CLAUDE.md`):

```markdown
- Run heavy work (anything you'd run in the background or with a long timeout) through the loadgate skill.
```

Files the skills keep for you live in one place, the **skillbelle folder** (`~/skillbelle/`, see [Configuration](#configuration)); `cleanup` never deletes anything there (it only moves its session's screenshots folder into `_done/`).

## Install

Pick the route for your agent. Routes marked **auto-update** keep themselves current once set up; the others need the update command shown.

### Claude Code: plugin (recommended, auto-update)

```
/plugin marketplace add caleb-tognoli/skillbelle
/plugin install skillbelle@skillbelle
```

Or from a shell:

```bash
claude plugin marketplace add caleb-tognoli/skillbelle
```

```bash
claude plugin install skillbelle@skillbelle
```

Then turn on updates: `/plugin` → **Marketplaces** → `skillbelle` → **Enable auto-update**. It's off by default for third-party marketplaces. Claude Code checks in the background after your first message and asks you to run `/reload-plugins` when there's something new.

To set it up the same way on every machine, put this in `~/.claude/settings.json` (you still run the install command once per machine):

```json
{
  "extraKnownMarketplaces": {
    "skillbelle": {
      "source": { "source": "github", "repo": "caleb-tognoli/skillbelle" },
      "autoUpdate": true
    }
  },
  "enabledPlugins": { "skillbelle@skillbelle": true }
}
```

Notes:
- Skills show up as `/skillbelle:screenshots`, `/skillbelle:conduct`, `/skillbelle:cleanup`, `/skillbelle:grilling`, `/skillbelle:auto-grilling`, `/skillbelle:backlog`, `/skillbelle:gitsync`, `/skillbelle:gitmerge`, `/skillbelle:mergeclean`, `/skillbelle:loadgate`; the bare names also work when nothing else uses them.
- If you had these skills in `~/.claude/skills/`, delete those copies so they don't load twice.
- **Private repo:** background updates use your machine's git credentials non-interactively. A `GITHUB_TOKEN`/`GH_TOKEN` variable alone isn't enough: run `gh auth login` then `gh auth setup-git`, or have an SSH key loaded in ssh-agent. Without a GitHub SSH key, set `CLAUDE_CODE_PLUGIN_PREFER_HTTPS=1`.

### Claude apps (claude.ai, Desktop): plugin (auto-update)

**Customize → Plugins → Add → Add marketplace**, enter `caleb-tognoli/skillbelle`, install `skillbelle`, and turn on **Sync automatically**. A private repo needs **Connect GitHub** first.

Plugins added this way also sync into Claude Code as `skillbelle@synced`, so on a machine signed in to that account you don't need the Claude Code route too; pick one, or you'll get the skills twice.

### GitHub Copilot CLI: plugin (auto-update)

```bash
copilot plugin marketplace add caleb-tognoli/skillbelle
```

```bash
copilot plugin install skillbelle@skillbelle
```

For automatic updates, add `"autoUpdate": true` to this marketplace's `extraKnownMarketplaces` entry in your Copilot **user** settings. Otherwise update with `copilot plugin update skillbelle`.

### OpenAI Codex: plugin

```bash
codex plugin marketplace add caleb-tognoli/skillbelle
```

Codex reads `.claude-plugin/marketplace.json` as a compatible format. Update with `codex plugin marketplace upgrade skillbelle`. If the plugin route doesn't pick the skills up, use the cross-agent installer below (Codex reads `~/.agents/skills`).

### Any agent: cross-agent installer

Works for Claude Code, Codex, Cursor, Gemini CLI, Antigravity, GitHub Copilot, OpenCode and many more. Needs Node.js 22.20+.

```bash
npx skills add caleb-tognoli/skillbelle -g --all --copy
```

- `-g` installs for your user instead of the current project; `-a <agent> …` limits it to specific agents (`claude-code`, `codex`, `cursor`, `gemini-cli`, `github-copilot`, `opencode`, `antigravity`…).
- `--copy` writes real copies per agent; leave it out to get symlinks to one shared copy, which on Windows needs Developer Mode or admin rights.
- Update everything with `npx skills update -g` (or check first with `npx skills check`).
- The tool sends anonymous telemetry; set `DO_NOT_TRACK=1` to turn it off.

GitHub CLI 2.90+ has an equivalent (preview): `gh skill install caleb-tognoli/skillbelle --all --scope user --agent <agent>`, updated with `gh skill update --all`.

### Cursor

Cursor's GitHub import needs a `.cursor-plugin/` manifest, which this repo doesn't ship. Use the cross-agent installer (`-a cursor`) or the manual route.

### Gemini CLI

```bash
gemini skills install https://github.com/caleb-tognoli/skillbelle.git --path skills/conduct
```

Repeat with `--path skills/screenshots`, `--path skills/cleanup`, `--path skills/grilling`, `--path skills/auto-grilling`, `--path skills/backlog`, `--path skills/gitsync`, `--path skills/gitmerge`, `--path skills/mergeclean` and `--path skills/loadgate`. Gemini CLI also reads `~/.agents/skills`, so the cross-agent installer works too. (Gemini CLI has been succeeded by Antigravity, which installs plugins with `agy plugin install https://github.com/caleb-tognoli/skillbelle`.)

### Manual: clone and link (auto-update with a scheduled pull)

Clone once, then link each skill folder into your agent's skills directory:

```bash
git clone https://github.com/caleb-tognoli/skillbelle.git ~/src/skillbelle
```

Windows (directory junctions, no admin needed), e.g. for Claude Code:

```bat
for %s in (screenshots conduct cleanup grilling auto-grilling backlog gitsync gitmerge mergeclean loadgate) do mklink /J "%USERPROFILE%\.claude\skills\%s" "%USERPROFILE%\src\skillbelle\skills\%s"
```

macOS/Linux:

```bash
for s in screenshots conduct cleanup grilling auto-grilling backlog gitsync gitmerge mergeclean loadgate; do ln -s ~/src/skillbelle/skills/$s ~/.claude/skills/$s; done
```

Keep it current with `git -C ~/src/skillbelle pull --ff-only` (by hand, from a scheduled task/cron job, or from your agent's session-start hook if it has one).

User-level skills directories:

| Agent | User skills directory |
|---|---|
| Claude Code | `~/.claude/skills` |
| Codex | `~/.agents/skills` |
| GitHub Copilot | `~/.copilot/skills` or `~/.agents/skills` |
| Cursor | `~/.cursor/skills` or `~/.agents/skills` (also reads `~/.claude/skills`) |
| Gemini CLI | `~/.gemini/skills` or `~/.agents/skills` |
| Antigravity | `~/.gemini/config/skills` |
| OpenCode | `~/.config/opencode/skills` (also reads `~/.claude/skills` and `~/.agents/skills`) |

`~` is `%USERPROFILE%` on Windows.

### Single-skill upload (Claude apps without marketplaces)

Zip one skill folder so the folder is at the top of the archive (`conduct.zip` → `conduct/SKILL.md`), then **Customize → Skills → + → Upload a skill**. Uploads don't update themselves; re-upload after changes.

## Configuration

- `SKILLBELLE_HOME`: the skillbelle folder, where skills save files for you. Default `~/skillbelle/` (`%USERPROFILE%\skillbelle\` on Windows). Each skill uses its own subfolder:
  - `screenshots/`: shots from `screenshots`, one folder per project (with a `README.md` naming the repo, plus room for your own notes, and a `_done/` folder where `cleanup` files each session's topic folder and you file the rest), holding one folder per topic (conduct runs get one per plan).
  - `backlog/`: boards from `backlog`, one folder per project, holding a folder per status (`1-new`, `2-planned`, `3-in-progress`, `4-done`, `5-rejected`) with one `.md` file per item. A monorepo's board has a folder per area (plus `_project` for repo-wide items), each holding its own status folders; an area's folder is only created when its first item is filed there.
  - `loadgate/`: the machine config (`config.json`, written on first use from the detected hardware), the shared queue (`state.json`), the run history (`history.jsonl`) and default host logs (`hosts/`) of `loadgate`.
- `SHOTS_TIMEOUT`, `SHOTS_READY`, `SHOTS_BROWSER`, `SHOTS_BASE`: see [screenshots](skills/screenshots/SKILL.md).

Project-specific details (seed credentials file, login selectors, the app's ready selector, ports) belong in each project's own docs or agent notes, not in these skills.

## Changing the skills

- Frontmatter uses only fields from the [Agent Skills spec](https://agentskills.io/specification): `name`, `description`, and optionally `license`, `compatibility`, `metadata`, `allowed-tools`. Other keys (e.g. `argument-hint`) make some hosts reject the skill. Keep `description` at 1024 characters or fewer (the spec's limit); hosts may reject or truncate a longer one, cutting off the trigger phrases at its end.
- Write instructions in host-neutral terms: no tool names, slash commands or features of one particular agent. Refer to files as "in this skill's folder".
- No usernames, absolute paths or project names.
- A skill that saves files for the user writes them to its own subfolder of the skillbelle folder (`$SKILLBELLE_HOME/<subfolder>/`, else `~/skillbelle/<subfolder>/`), states that path in its own SKILL.md (skills can be installed one folder at a time, so a script uses another skill's only if that skill is needed anyway, or does without it), and gets a line under [Configuration](#configuration). Scratch files stay in the agent's scratch directory.
- When a skill needs decisions from the user, it runs `grilling` rather than improvising a Q&A; when it needs shots, `screenshots`; when it brings a base branch in, `gitsync`; when it lands a branch on the base, `gitmerge`; when a session tears down, `cleanup`.
- `screenshots/shots.mjs` is shared by every session: add step types or optional fields, don't change what existing steps do, and keep the browser cleanup and the `agent-shots-<pid>-` profile names. After editing it, copy `examples/selftest.mjs` to a scratch folder and run `node skills/screenshots/shots.mjs <scratch>/selftest.mjs <scratch>/out`: it must exit 0, write 7 files and a contact sheet, and leave no `msedge.exe` whose command line contains `agent-shots-`. `compare.mjs` renders through it and has no browser handling of its own.
- **Keep them cheap.** Every turn an agent takes re-reads its whole context, so a saved step is worth more than a saved paragraph. Finding, counting, formatting, moving and upkeep go in the skill's script, in one call that prints only what the next decision needs; long output goes to a file the agent links. The skill text keeps the decisions, each rule once, in the skill that owns it.
- After editing `backlog/board.mjs`, run `node tests/board.mjs`. After editing `gitsync/sync.mjs`, `gitmerge/land.mjs` or `cleanup/cleanup.mjs`, run `node tests/git-skills.mjs` (a few minutes). All of them, and `screenshots/project.mjs`, must stay dependency-free.
- After editing `screenshots/project.mjs`, or how `shots.mjs` and `compare.mjs` pick their output folder, run `node tests/screenshots-project.mjs` (under a minute).
- After editing `loadgate/loadgate.mjs` or `loadgate/page.html`, run `node skills/loadgate/selftest.mjs` (a state file held open, damaged or left behind; priorities, pass-over limits, short jobs passing blocked ones and `set`; corrected figures, estimates and labels; cancelling; presets; estimates from history; runs inside gated runs; the stop limit; machine sleep; the live page), then run it against a scratch `SKILLBELLE_HOME` with several overlapping requests (declared fit, backfill, exclusive, `--max-wait`, `--until`, a killed wrapper) and check `status`, `history` and `page`; it must stay dependency-free.
- Validate the plugin manifests with `claude plugin validate .`.
- No `version` is set in the manifests on purpose: each commit counts as a new version, so every push reaches auto-updating installs.
