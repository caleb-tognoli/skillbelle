# backlog: areas

Read this when `board init` reports a monorepo, or the area check (in `board view`, `pick` and `check`) reports something.

An area is one part of a monorepo, sized so a brainstorm can read it properly. The board README maps each area's name to its repo paths. An area's folder appears with its first item. `_project` holds repo-wide items (build, CI, conventions) and code no area covers. An item lives in the area that owns most of its work and lists the others in `also`.

## Work out the areas

Aim for roughly 500–800 tracked files each (`git ls-files`, without build output, vendored or generated files), and real units of the code:

1. Start from the top-level folders that hold code. Docs, pipelines, config and scripts get no area.
2. Split a unit well over the target into its natural children (`modules/`, `packages/`, subprojects with their own manifest); what's left at that level becomes its own area, like `core-base`.
3. Never split a single project or module just because it's big.
4. Group small siblings by parent folder or theme (`shared`, `core-identity`).
5. Name each with a short slug of its paths: `core-chat`, `generator`.

Then `board init --area "core-chat: core/modules/chat" --area "shared: libs/a, libs/b" …` (`_project` is added for you), and show the list once. Don't ask first.

## What the area check reports

Changes that move no items happen without asking, in one line. Changes that move items are offered in one short question: before a brainstorm, otherwise at the end. On a no: `board declined [<area>]` (not offered again for 30 days).

- **`new area needed`**: work out the area and add it, `board area <name> --paths <a,b>`.
- **`offer split`** on a flat board: work out the areas, add each with `board area`, then move every item in every status with `board move N… <area>`.
- **`offer split`** or **`maybe split`** for an area (the latter only if it has natural children): add the new areas, move the items, then `board area <old> --remove`.
- **`offer merge`** (its code is gone): move its items to the area that now holds the code, or `_project`, then remove it.
- **`area folder not in the map`**: made by hand; offer to add it.
