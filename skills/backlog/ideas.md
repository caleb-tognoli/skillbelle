# backlog: brainstorm (`ideas`)

## 1. Choose the scope

`board view` first: it shows the areas with their last brainstorm, and runs the area check.

- **`ideas`** on a flat board: the whole project. On an area board, propose areas instead, as one multi-select question: the top 3, each with why (stalest first, nudged by recent commits, TODO density and few open items), plus **All areas**.
- **`ideas all`**: every area except `_project`.
- **`ideas <text>`**: that area, or else the feature or section it names.

One area or feature runs here. **Two or more whole areas fan out**: one helper agent per area, in parallel. Give each the repo path, its area's paths, the files of its area's items, `board list --status all` and `board list --status rejected --detail`, sections 2 and 3 of this file and **Sizes and priorities** from `SKILL.md`, and a budget of 6–8 ideas. It returns ideas only (title, tag, size, priority, summary, context, approach, where, also) and writes nothing. Merge duplicates across areas and show one draft. Without helpers, do the areas in turn and say the later ones got less depth.

## 2. Understand what exists

Ideas that ignore how the app works, or suggest something already built, are worse than none. Read properly:

- **Whole project**: README, agent notes, manifest, layout, entry points, main screens or routes. Who is it for, and what is its core loop?
- **Area or feature**: its files and what they touch. If you can't tell what the user means, say what you found and ask.
- Signals of intent: TODOs, half-finished code, feature flags, recent commits, notes.
- **The board**: `board list --status all`, and `board list --status rejected --detail` for what the user doesn't want and why. Open an item only when an idea comes close to it. Note any open item that now looks built.

## 3. Generate ideas

Brainstorm widely over all four tags (`format.md`), then keep the best: 10–12 for a project or area, 5–8 for a narrow feature, by merit rather than evenly. Never pad.

- **Specific to this project**: "add undo to the tile editor's delete" beats "add undo". Generic advice only if you can say exactly where and why here.
- **Says why it matters.**
- **Not built, and not on the board** in any status. Something new for an open item is drafted as an **addition** to it.
- Size and priority as in `SKILL.md`: `normal` unless the evidence says `critical` or `low`.

## 4. Show the draft

Nothing is filed yet. Letters, not numbers; one or two sentences each; leave out empty sections:

```markdown
# Ideas for <project>: <scope>

<What you looked at and your read of it. How many items the board holds. "#7 looks done already (`path`)">

## ⚡ Quick wins
a. **<Title>** `UX`: <what and why it helps> (`path/to/file`)

## 🟢 Easy
## 🟡 Medium
## 🔴 Hard
## 🚀 Moonshots
## ➕ Additions to open items
l. **#7 <its title>**: <what you'd add and why>
```

Add the priority after the tag when it isn't `normal`, and the home area when the run covered several. If there's a board, record the run: `board ran [<area>…] --scope "<scope>" [--summary "<your read of it, one or two sentences>"]` (the summary for a whole-project or one-area run); without one, do it after `board init`.

## 5. Review each idea

Ask one opening question: **Review one by one** (recommended), **Approve all** or **Reject all**; say that free text can drop some up front (`drop c f`) and that "approve the rest" works at any point.

Then one verdict question per draft, up to four per call: **Approve**, **Approve as <priority>** (the likelier other level), **Reject**, **Discuss**, your honest verdict first. Each stands on its own: letter, title, size, priority, tag, the pitch and why it matters. Free text is applied as said ("approve, but make it medium", "fold it into #7").

**File each answered bundle before the next question**, in one `board add` (read `format.md` first; `board init` if there's no board):

- **Approved**: `note: proposed by a brainstorm (scope: <scope>), approved by the user`, plus `log: priority · set to <p> by the user` when they chose another.
- **Rejected**: filed in full too, so it isn't proposed again: `status: rejected`, `note: proposed by a brainstorm (scope: <scope>), rejected by the user: <reason>`. Don't ask for a missing reason.
- **Additions**: `board append N Context` (or `Approach`) with `--note "added from a brainstorm"`. Rejected: nothing.

**Discuss**: run the `grilling` skill on that draft, before the next bundle. Its context is settled; the scope is whether it's worth filing and its shape (what it does, what's in and out, size, split or folded into another), not how to build it. Its final question is this draft's verdict; its decisions go under `## Decisions`.

Afterwards:
- If items approved now overlap each other or an open item, ask about each: merge (recommended) or keep apart.
- For each one approved as critical, ask: **Fix it now** (recommended; `pick.md` from **Brief**) or leave it for the next pick.

## 6. Output

The lines `board add` printed, approved first. Then open items that look built, the next stalest area (area boards), the board's folder, and one line on `pick` and `plan`.
