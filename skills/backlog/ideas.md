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
- **Read the board too.** `4-done` items are now features. `3-in-progress` items are being built. `5-rejected` items, and the reasons in their logs, tell you what the user doesn't want: don't re-propose them, and steer away from ideas that clash with those reasons. Also check whether any `1-new`/`2-planned` item has since been built (the code shows it). If so, note it for the draft list in section 6, but don't move it yourself. Get it from `board.mjs` (`SKILL.md`), not by opening every file: `list --status all` for the titles of every item, and `list --status rejected --detail` for the rejection reasons (their last log line). Open full files only where the one-line summary isn't enough to tell whether an idea is a duplicate. On an area board, add `list --status all --area <area> --detail` for the brainstormed area's items, and open their files when an idea comes close to one, so you don't duplicate items that live in a neighboring area or `_project`.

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
- **Not already on the board**, in any area. If an idea is close to an item in any status, drop it. If you have something genuinely new to add to an open (`1-new`/`2-planned`) item, draft it as an **addition** to that item instead of a near-duplicate; it's reviewed like any other draft (section 7).

## 5. Brainstorm: rate difficulty

Size each idea (section 0, **Sizes**) and give it a priority (section 0, **Priorities**): `normal` unless the evidence says `critical` or `low`. Every draft gets a verdict from the user (section 7), so keep the list short and strong: about 10–12 drafts in all for a whole project or one area, 5–8 for a narrow feature, spread over the buckets by merit rather than evenly. Quality over count: drop weak ideas rather than padding a bucket, and an empty bucket is better than filler. A mature board will naturally yield fewer new ideas per run. That's fine.

## 6. Brainstorm: show the draft

Nothing goes on the board until the user approves it: the draft lives only in this conversation until section 7 files each idea.

### Fan-out

When a brainstorm covers two or more whole areas, run one helper agent per area in parallel if your environment has them. Give each one: the repo path, its area's name and paths, the area README (if the area has a folder yet), the full files of its area's items, the titles and size of every other item on the board with the reasons of rejected ones (paste the `board.mjs list` output, don't make it re-read the board), and sections 3–5 of this file plus `SKILL.md` section 0 **Sizes** and **Priorities** as its instructions, with a budget of about 6–8 ideas. It reads its area, brainstorms and **returns its ideas only**, each with title, tag, size, priority, one-or-two-sentence summary, context, approach, `where` and `also`; it writes nothing to the board.

You then de-duplicate across the returned lists (two areas often propose the same cross-cutting idea: keep one, homed by section 0 **Areas**), check each survivor against the board once more, and show them as one draft. Without helper agents, brainstorm the chosen areas one after another in this session, and say that later areas got less depth.

### The draft list

Label drafts with letters (`a`, `b`, … `z`, then `aa`), never numbers: an item gets its board number only when it's filed. Use this format:

```markdown
# Ideas for <project name>: <area, areas, or "whole project">

<One or two sentences on what you looked at and your read of the app's current state.> <If the board already had items: "The backlog already holds N items (X in progress, Y rejected); these are new."> <Any open item that now looks built: "#7 looks done already (`path`)">

## ⚡ Quick wins
a. **<Short title>** `UX`: <What to do and why it helps.> (`path/to/file.ext`)

## 🟢 Easy
...

## 🟡 Medium
...

## 🔴 Hard
...

## 🚀 Moonshots
k. **<Short title>** `Feature`: <The dream, in a sentence or two. No implementation talk.>

## ➕ Additions to open items
l. **#7 <its title>**: <What you'd add to it and why.>
```

- Tag each item with one of `Feature`, `Improve`, `UX`, `General`. Add its priority after the tag when it isn't `normal` (`` `General` · critical: ``), and say why in its sentence. When the run covered several areas, add the home area last: `` `UX` · low · core-chat: ``.
- Keep each item to one or two sentences; the full context goes in its file when it's filed.
- For non-moonshot items, point at the file(s) or area where the work would happen when it helps.
- Leave out empty sections.

Update the project README's `last_run` and `last_scope` now, and its summary on whole-project runs (keep the previous summary otherwise); on an area board, also each brainstormed area's README that already exists (`last_run`, `last_scope`, summary). The run counts even if the user turns every draft down. A brainstormed area without a folder gets its README, filled in with this run, only when its first item is filed; one that ends with no items stays folderless. With no board yet, these updates wait for the board, which the first filed item creates.

## 7. Brainstorm: review each idea and file it

Right after the draft list, ask one opening question (with your multiple-choice tool if you have one): **Review one by one** (first, recommended), **Approve all** or **Reject all**. Say in its description that a free-text answer can drop drafts up front (`drop c f`) and that at any point later "approve the rest" or "reject the rest" ends the review. Approve all and Reject all file every draft at once, as below.

### One verdict per draft

Go through the drafts in list order, a **verdict question** per draft: should it go on the board? Its options are **Approve** (at its proposed priority), **Approve as <priority>** (the one level up or down you'd more likely consider), **Reject** and **Discuss**, with your honest verdict first and marked recommended. The question stands on its own: the letter, title, size, priority and tag, then the pitch and why it matters in a sentence or two (`c. Undo for tile delete (easy, normal, Improve): delete_selected() is destructive, so a misclick loses work. File it?`). With a short-label field, use the letter and a word or two (`c · Undo`).

- **Bundle up to four** verdict questions per call: they're independent, as grilling's bundling rule requires. Without a multiple-choice tool, list up to four drafts with your verdict on each and let the user answer in one line (`a yes, b no, c discuss`).
- **Free text is the real answer**: "approve, but make it medium", "approve, critical", "reject, we're moving off that library" or "fold it into #7" are applied as said (folding in makes it an addition to #7).
- **File each answered draft as soon as its bundle comes back** (below), before the next question, so nothing decided is lost if the session ends. Then take any Discuss drafts from that bundle, one at a time, then the next bundle.

### Discuss

Run the **`grilling` skill** on that one draft (its **When another skill runs it**). The draft's context and approach are settled facts, not questions. The scope is whether the idea is worth filing and its shape: what it does for the user, what's in and out, its size, whether it should be split into several items or folded into an existing one. Don't open implementation questions yourself (`plan` and `pick` work those out later), but follow the user if they go there. Grilling's final question is replaced by this draft's verdict question, Approve or Reject, as it now stands after the discussion; its summary becomes the item's `## Decisions`. A split files each part as its own item (all approved by that answer unless the user says otherwise), naming the siblings in each part's `## Context`.

### Filing

Read `format.md` before filing the first one.

- **No board yet:** create it (`format.md`, **Create the board**) with the first filed item, approved or rejected.
- Each filed item takes the number from `board.mjs next` at the moment it's filed, in the item format from `format.md`, with `scope` set to the area or feature (`""` for the whole project). On an area board it goes in its home area (section 0, **Areas**) with `also` filled in, creating the area's folder and `README.md` if it has none yet.
- **Approved** → `1-new/` with its approved `priority`, log line `<date> · new · proposed by a brainstorm (scope: <area or "whole project">), approved by the user` (plus `, priority <priority> set by the user` when they chose one other than proposed). Decisions from a discussion go in its `## Decisions`, one line each.
- **Rejected** → `5-rejected/`, the full file all the same, so future brainstorms know what was turned down and why, with one log line `<date> · rejected · proposed by a brainstorm (scope: <…>), rejected by the user: <their reason>`. If they gave no reason, end it at `rejected by the user` and don't ask for one: the review already asks enough questions.
- **Additions:** approved → write it into that item's file (under `## Context` or `## Approach`), with the log line `<date> · <its status> · added from a brainstorm` and `updated` bumped. Rejected → nothing is written.

### Closing review

Once every draft has a verdict, review the items approved in this run together, as grilling's closing review would: two new items that overlap, or a new item that overlaps an open item on the board. Raise each as one question, recommending a merge (`SKILL.md` section 9) or keeping them apart. Skip this when nothing approved comes close to another item.

### Critical items

Then, for each item approved as `critical` in this run, ask one question: **Fix it now** (recommended) or **Leave it for the next pick**. Fix it now runs `pick` on that item from **Brief the pick** (`pick.md`), right after this brainstorm's output.

### Output

End with one line per filed item, approved first, in bucket order (`#41 Export map as PNG · Feature · easy · normal → New`, plus `· core-chat` on an area board; `#44 Dark mode for exports → Rejected`; `#7 ← addition`), then:

- Any open item that looked built, again (`#7 looks done already`), so the user can `done` it.
- On an area board, the area that should come next by the ranking in section 3, in one line (`Next stalest: generator (never brainstormed)`).
- The board's folder path, and one line inviting the user to pick numbers to implement or plan, or to let you choose with `pick [<levels>]` or `plan [<levels>]`. Mention once that several items can be built together with the `conduct` skill (it grills them into a plan and runs it through worker sessions), if it's installed.
