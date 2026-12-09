# backlog: file formats

Read this before writing anything on a board: creating a board, filing an item (`add`, a brainstorm, items other skills file, a merge or split of items, an area split), or creating an area's folder. Listing, showing and picking don't need it. Sections 0–2, 8, 9 and 11 are in `SKILL.md`.

## 0. The board (continued): files

### Layouts

A flat board:

```
~/skillbelle/backlog/
  my-game/
    README.md                         project, summary, last brainstorm
    1-new/
      022-tile-palette-search.md
      040-live-co-editing.md
    2-planned/
    3-in-progress/
      012-undo-for-tile-delete.md
    4-done/
      003-cap-history.md
    5-rejected/
      005-dark-mode.md
```

An area board:

```
~/skillbelle/backlog/
  platform/
    README.md                         project, summary, area map
    _project/                         repo-wide items (build, CI, conventions)
      README.md
      1-new/
        051-shared-build-cache.md
    core-chat/
      README.md                       area paths, summary, last brainstorm
      1-new/
        041-typing-indicator.md
      3-in-progress/
        012-unread-badges.md
    generator/
      README.md
      1-new/
        017-git-push-retry.md
                                      (shared: in the area map, no items yet, so no folder)
```

### Create the board

Create the project folder in the backlog home and its `README.md`. The folder name is a slug of the project's name; if that folder is already taken by a different project, add `-2`, `-3`, … Then check the repo's shape (`areas.md`, **Detect a monorepo**):

- **Not a monorepo:** `layout: flat`, and create the five status folders.
- **A monorepo:** `layout: areas`. Work out the area map (`areas.md`, **Work out the areas**), write it into the README (no area folders yet: `SKILL.md` section 0, **Areas**), and print the map once in that run's output (`Split into 12 areas: core-base, core-chat, …`). Don't ask first.

### Project README

`<project>/README.md`:

```markdown
---
project: platform
repo: https://example.com/platform.git
path: ~/src/platform
layout: areas
last_run: 2026-11-16
last_scope: core-chat
split_offered: ""
areas:
  - name: core-base
    paths: [core/Core.*, core/tests]
  - name: core-chat
    paths: [core/modules/chat]
  - name: shared
    paths: [shared]
  - name: _project
    paths: []
---

# platform backlog

<One or two sentences: your read of the app from the latest whole-project brainstorm or area split.>

Kept by the backlog skill. One file per item; its folder is its status, and on an area board its area folder is its area. Numbers never change and are unique across the board. Move a file to another folder to change its status or area.
```

- `project`: the project's name.
- `repo`: the git remote URL (empty if none). `path`: the project root (the main checkout, not a worktree), written with `~` for the home folder.
- `layout`: `flat` or `areas`.
- `last_run`, `last_scope` and the summary describe the latest brainstorm on the board (empty until the first one). Update `last_run` and `last_scope` after each brainstorm, and the summary on whole-project runs and area splits only.
- `split_offered`: the date the user last declined a split offered by section 11 (empty if never).
- `areas` (area boards only): the area map. `paths` are repo-relative folders or globs.

### Area README

`<project>/<area>/README.md`, area boards only, created with the area's folder when its first item is filed:

```markdown
---
area: core-chat
paths: [core/modules/chat]
last_run: 2026-11-16
last_scope: core-chat
split_offered: ""
---

# core-chat

<One or two sentences: what this part of the code does, from your latest brainstorm of it.>
```

`paths` mirrors the area map (the project README wins if they disagree). `last_run`, `last_scope` and the summary describe this area's latest brainstorm; `split_offered` is the date the user last declined splitting or merging this area.

### Item file

```markdown
---
num: 12
title: Undo for tile delete
tag: Improve
size: easy
priority: normal
scope: tile editor
also: []
created: 2026-11-16
updated: 2026-11-18
where:
  - src/TileEditor.gd
  - src/History.gd
ref: ""
---

# #12 Undo for tile delete

Make deleting tiles undoable; today `TileEditor.delete_selected()` is destructive and a misclick loses work.

## Context

- What exists today and how it works: the relevant code (paths, functions, data), the current behavior and its problem.
- Why it matters: who hits this and when.
- What prompted it: a TODO, a half-finished branch, a `git log` message, a related item (#7).

## Approach

- How it could be built in this codebase: the parts it touches, a likely shape for the change.
- Risks, open questions and anything that pushed the size up or down.

## Log

- 2026-11-16 · new · proposed by a brainstorm (scope: tile editor), approved by the user
- 2026-11-18 · in progress · started
```

| field | value |
| --- | --- |
| `num` | integer, unique, continuous: the next free one is what `board.mjs next` prints (1 on a new board) |
| `title` | short title (quote it if it contains `:` or starts with a special character) |
| `tag` | `Feature` \| `Improve` \| `UX` \| `General` |
| `size` | `quick` \| `easy` \| `medium` \| `hard` \| `moonshot` |
| `priority` | `critical` \| `high` \| `normal` \| `low` (`SKILL.md` section 0, **Priorities**) |
| `scope` | where the item came from: the area of the brainstorm that proposed it (`""` = whole project), `"manual"` for `add`, `"cleanup"` for deferred work filed by the `cleanup` skill |
| `also` | area boards only: other areas the item needs changes in (empty list if none) |
| `created`, `updated` | dates (`YYYY-MM-DD`) |
| `where` | file paths or areas (empty list for moonshots) |
| `ref` | commit hash or PR link once done |

The point of a file per item is that it **carries its full context**: someone, or another agent (for example a `conduct` worker), should be able to pick the item up later from the file alone, without redoing your research. So write down what you learned while reading the code: concrete paths, function names, the current behavior, the constraints you noticed. Keep it tight: bullets and short paragraphs, not an essay. The first paragraph is the one-or-two-sentence summary that the chat output and board listings use (`board.mjs` shows it), so make it stand on its own.

- **Moonshots** replace `## Context` and `## Approach` with a single `## The dream`: what it would be like, with no implementation talk.
- **The file grows with the item.** Decisions from a `grilling` session go in a `## Decisions` section; anything learned while building it goes under `## Context` or `## Approach`; every status, priority or area change gets a `## Log` line (`date · status · note`, or `date · moved · <from> → <to>: <why>`), and so does every merge and split (`SKILL.md` section 9). A rejection's log line holds the reason. Bump `updated` on every change.
