# backlog: brainstorm (`ideas`)

Read this for `ideas [<area>]` and `ideas all`. Sections 0–2, 8, 9 and 11 are in `SKILL.md`; section 10 is in `pick.md`; file formats are in `format.md`.

## 3. Brainstorm: understand what exists

`ideas [<area>]`. Nothing after `ideas` means the whole project; otherwise find the code that implements what the user described.

**On an area board, choose the areas first:**

- **`ideas` with nothing after it:** a whole-monorepo brainstorm is exactly what comes out shallow, so propose areas instead and let the user choose. Rank the areas: the stalest first (oldest or missing `last_run` in the area README), nudged up by recent `git log` activity in their paths, TODO/FIXME density and few open items on the board. Ask with your multiple-choice question tool if you have one, as one **multi-select** question offering the top 3 areas (each with its open-item count, last brainstorm and why it's suggested) plus **All areas**; the user can name any other area in free text. Without such a tool, list the ranked areas in plain text and ask.
- **`ideas all`:** every area except `_project`.
- **`ideas <text>`:** if the text is an area's name, that area. Otherwise it names a feature or section: find its code as below, and the areas whose paths hold that code are the ones it's filed into.

One area, or a feature (even one that spans areas), runs inline as below. **Two or more whole areas fan out** (section 6, **Fan-out**).

Good ideas come from knowing the product, so spend real effort here before writing anything. Ideas that suggest something already built, or that ignore how the app actually works, are worse than no ideas.

- **Whole project** (flat boards): read the README, the agent instruction files (AGENTS.md, CLAUDE.md and similar), the manifest (package.json, project.godot, Cargo.toml, pyproject, …), the top-level layout, entry points and the main screens/routes/scenes. Figure out who the app is for and what its core loop or flows are.
- **An area or feature:** locate the relevant files (for an area, its paths; otherwise search for names, routes, components, scenes, UI strings matching the user's description) and read them properly, plus whatever they touch directly. On an area board also skim the repo's README and agent instruction files so you know where the area sits. If you genuinely can't tell what the user means, say what you found and ask before brainstorming.
- In both cases skim for signals of intent: TODO/FIXME comments, half-finished code, feature flags, recent `git log` messages, open issues or notes files. These often point at what the author already wants.
- **Read the board too.** `4-done` items are now features. `3-in-progress` items are being built. `5-rejected` items, and the reasons in their logs, tell you what the user doesn't want: don't re-propose them, and steer away from ideas that clash with those reasons. Also check whether any `1-new`/`2-planned` item has since been built (the code shows it). If so, note it for the summary in section 7, but don't move it yourself. Get it from `board.mjs` (`SKILL.md`), not by opening every file: `list --status all` for the titles of every item, and `list --status rejected --detail` for the rejection reasons (their last log line). Open full files only where the one-line summary isn't enough to tell whether an idea is a duplicate. On an area board, add `list --status all --area <area> --detail` for the brainstormed area's items, and open their files when an idea comes close to one, so you don't duplicate items that live in a neighboring area or `_project`.

For a large project, handing the broad read to a helper agent is fine if your environment has them; you still need enough first-hand understanding to judge difficulty and to write each item's context.

## 4. Brainstorm: generate ideas

Brainstorm widely first, then keep the best. Cover all four kinds:

- **Feature**: something new the app can't do today.
- **Improve**: making an existing feature better, more complete or more powerful.
- **UX**: UI/UX upgrades: flows, layout, feedback, polish, accessibility, onboarding, delight.
- **General**: performance, reliability, code health, tooling, DX, security, testing. Things a user may not see but the project benefits from.

What makes an idea good:
- **Specific to this project.** "Add undo to the tile editor's delete action (currently `TileEditor.delete_selected()` is destructive)" beats "add undo/redo". Generic advice that would fit any app ("add tests", "add dark mode", "improve performance") only belongs if you can say exactly where and why here.
- **Says why it matters**: the user-facing benefit or the problem it removes.
- **Not already implemented.** Double-check before listing.
- **Not already on the board**, in any area. If an idea is close to an item in any status, drop it. If you have something genuinely new to add to an open (`1-new`/`2-planned`) item, add it to that item's file (under `## Context` or `## Approach`, with a log line) and mention it in the summary instead of adding a near-duplicate.

## 5. Brainstorm: rate difficulty

Size each idea (section 0, **Sizes**). Aim for roughly 3–6 new ideas per bucket for a whole project, fewer (2–4) for a narrow area or one area of an area board. Quality over count: drop weak ideas rather than padding a bucket, and an empty bucket is better than filler. A mature board will naturally yield fewer new ideas per run. That's fine.

## 6. Brainstorm: save to the board

Read `format.md` first.

- **No board yet:** create it (`format.md`, **Create the board**).
- Number the new items continuing from `board.mjs next`, in bucket order.
- Write one file per item into `1-new/` (on an area board, in the item's home area, section 0 **Areas**, with `also` filled in, creating the area's folder and `README.md` if it has none yet), in the item format from `format.md`, with `scope` set to the area or feature (`""` for the whole project) and a first log line `<date> · new · proposed by a brainstorm (scope: <area or "whole project">)`.
- Update the project README's `last_run` and `last_scope`, and its summary on whole-project runs (keep the previous summary otherwise). On an area board, also update each brainstormed area's README: `last_run`, `last_scope` and its summary. A brainstormed area that got no items and has no folder stays folderless: don't create one just to record the run.

### Fan-out

When a brainstorm covers two or more whole areas, run one helper agent per area in parallel if your environment has them. Give each one: the repo path, its area's name and paths, the area README (if the area has a folder yet), the full files of its area's items, the titles and size of every other item on the board with the reasons of rejected ones (paste the `board.mjs list` output, don't make it re-read the board), and sections 3–5 of this file plus `SKILL.md` section 0 **Sizes** as its instructions. It reads its area, brainstorms and **returns its ideas only**, each with title, tag, size, one-or-two-sentence summary, context, approach, `where` and `also`; it writes nothing to the board.

You then de-duplicate across the returned lists (two areas often propose the same cross-cutting idea: keep one, homed by section 0 **Areas**), check each survivor against the board once more, assign numbers and write the files yourself, so parallel agents never race for numbers. Without helper agents, brainstorm the chosen areas one after another in this session, and say that later areas got less depth.

## 7. Brainstorm: output

Use this format, numbering with each item's `num`:

```markdown
# Ideas for <project name>: <area, areas, or "whole project">

<One or two sentences on what you looked at and your read of the app's current state.> <If the board already had items: "The backlog already holds N items (X in progress, Y rejected); these are new."> <Any open item that now looks built: "#7 looks done already (`path`)">

## ⚡ Quick wins
22. **<Short title>** `UX`: <What to do and why it helps.> (`path/to/file.ext`)

## 🟢 Easy
...

## 🟡 Medium
...

## 🔴 Hard
...

## 🚀 Moonshots
40. **<Short title>** `Feature`: <The dream, in a sentence or two. No implementation talk.>
```

- Tag each item with one of `Feature`, `Improve`, `UX`, `General`. When the run covered several areas, add the home area after the tag: `` `UX` · core-chat: ``.
- Keep each item to one or two sentences here; the full context is in its file.
- For non-moonshot items, point at the file(s) or area where the work would happen when it helps.
- On an area board, end with the area that should come next by the ranking in section 3, in one line (`Next stalest: generator (never brainstormed)`).
- End with the board's folder path, and one line inviting the user to pick numbers to implement, plan, merge or reject, or to let you choose with `pick [<levels>]` or `plan [<levels>]`. Mention once that several items can be built together with the `conduct` skill (it grills them into a plan and runs it through worker sessions), if it's installed.
