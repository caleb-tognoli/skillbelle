# backlog: working out areas

Read this when creating an area board, adding or splitting areas, or splitting a flat board (`SKILL.md` section 11 says when). Sections 0–2, 8, 9 and the rest of 11 are in `SKILL.md`.

## 11. Keep the areas current (continued)

### Work out the areas

Aim for areas of roughly 500–800 tracked files, each a real unit of the code:

1. Start from the top-level folders that hold code. Folders without code of their own (docs, pipelines, config, scripts) don't get an area: items about them go to the area they concern, or to `_project`.
2. While a unit is well over the target and has natural children (a `modules/` or `packages/` folder, subprojects with their own manifest or project file), split it into those children. Whatever is left at that level (the core libraries beside `modules/`) becomes its own area, such as `core-base`.
3. Stop at real units: never split a single project or module because it's big.
4. Group small siblings (well under the target) into one area instead of giving each its own, by parent folder or by obvious theme (`shared` for a folder of small libraries; `core-identity` for identity, auth and tenancy).
5. Add `_project`. Name each area (section 0, **Areas**) and record its `paths` in the area map. This creates no folders: an area's folder appears with its first item.

### Split a flat board

Work out the area map, set `layout: areas` and write the map. Move every item, in every status, into its home area, creating an area's folder and `README.md` only when its first item moves in (`SKILL.md` section 0, **Areas**: areas that get no items stay folderless) (section 0, **Areas**; an item whose `scope` names an area, or whose `where` is empty, goes by its `scope` or description), keeping its status folder and adding the log line `<date> · moved · board split into areas → <area>`. Then remove the old top-level status folders (they're empty now) and report the map and how many items went to each area.
