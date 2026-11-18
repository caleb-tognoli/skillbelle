# backlog: pick and build (`pick`)

Read this for `pick [<levels>…] [<areas>…]` and plain-language requests like "what should I build next". Sections 0–2, 8, 9 and 11 are in `SKILL.md`; sections 3–7 are in `ideas.md`.

## 10. Pick and build

`pick [<levels>…] [<areas>…]`: choose what to build next yourself, plan it with the user, then build it.

### Levels and areas

Each level is a size (`SKILL.md` section 0, **Levels**). With levels, pick only items of those sizes. Without levels, pick from any size except `moonshot`: moonshots are picked only when asked for by name.

On an area board, any argument that is an area's name narrows the pick to items homed in those areas. Without areas, the whole board is in play.

If an argument is neither a level nor an area, say so, list the valid levels (and areas) and stop.

### Choose

1. **Candidates** are the items in `2-planned` and `1-new` with a matching size (and area). Never pick from `3-in-progress`, `4-done` or `5-rejected`. If there are none, say so (and which levels have items) and stop.
2. Shortlist from the candidates' frontmatter and last log line, then read the shortlisted files in full and check in the code that each one still isn't built. On an area board don't open every candidate's file: the frontmatter is enough to shortlist. An item that is built already isn't a candidate; mention it so the user can mark it done.
3. Pick **one item, or a few that belong together**. Several items are only worth picking together when at least one of these holds:
   - **all very easy**: a handful of quick or easy items, each a small, low-risk change, that one session can knock out in a row;
   - **they parallelize**: independent items touching separate parts of the code, which separate workers can build at once without stepping on each other (on an area board, items homed in different areas with no overlapping `also` usually qualify);
   - **they're related**: same feature, screen or subsystem, or one builds on another, so building them together saves work or makes for a coherent change.

   Otherwise pick one. Prefer `2-planned` items (already thought through), then the best value for the effort, and items that unblock or build on recent work. Pass over items whose latest log line is a deferral unless nothing else fits. Don't pad the pick to make it look bigger.
4. **Route** the pick:
   - **inline**, in this session: one item, or a few very easy or closely related ones that one session builds best in sequence;
   - **with `conduct`**: several items that parallelize, or a pick too big for one session. If `conduct` isn't installed, go inline and build them one after another.

### Brief the pick

Before any question, brief the user on what you picked, so they know what each item is about without opening its file. One block per item:

- a bold heading line: `#num Title` · size (· area on an area board);
- then 2–4 plain sentences: what exists today, the problem and who hits it, the likely change, and what it touches. Take it from the item's file (`## Context`, `## Approach`, any earlier `## Decisions`), refreshed by what you just checked in the code.

Write for someone who hasn't read the file: no frontmatter field names, no internal names or ids without saying what they are, file paths only where they help locate the change. No tables and no one-row-per-item lists; a blank line between items. For example:

```
**#12 Undo for tile deletes** · easy
Deleting a tile in the editor is permanent today, so a misclick loses work with no way back. The editor already keeps a history stack for moves (`editor/history.ts`); the plan is to record deletes there too. Touches the delete handler and the history stack.
```

After the items, one line on why they go together (only when there are several) and one line on the route. The user may swap items or change the route at any point; whether each item stays in is settled in the triage below.

### Plan

Run the **`grilling` skill** on the pick, starting from the items' files (their context, approach and any earlier decisions).

**Open with triage, one item at a time.** The briefing already gave each item's context, so don't repeat it; ask straight away, naming the item and its gist in a few words so the question stands on its own. Decide together:
- **keep**, and its scope: what's in, what's out, what "done" looks like;
- **defer**: it stays on the board where it is, with a log line `<date> · deferred · picked, not now: <reason>`;
- **reject**: it moves to `5-rejected` with the user's reason in its log line (section 9).

After triage, recheck the pick: if items were dropped, confirm the route still fits (a single item left goes inline). If nothing is left, say so and offer to pick again; the next pick skips the items deferred in this one.

Then grill the kept items through, and:
- Write each item's decisions, scope first, into its `## Decisions` section and move it to `2-planned` (section 9).
- **Inline:** grill down to an implementation plan: numbered steps, each with acceptance criteria and what's out of scope.
- **With `conduct`:** grill what each item must do and what's out of scope, enough for a plan with one or more numbered steps per item and acceptance criteria for each; conduct's workers plan the details of their own batch with the user later. Skip conduct's own offer to build a plan: this is it.

### Build

- **Inline:** move the items to `3-in-progress` and implement the plan, following the lifecycle in section 9 (on to `4-done` with the commit as `ref` once the work is committed).
- **With `conduct`:** run the `conduct` skill with the plan from grilling and the items' numbers and file paths. Conduct moves them through `3-in-progress` and `4-done` itself.
