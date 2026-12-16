# backlog: writing items

Read this before filing items with `board add`, whichever skill files them.

Items go in on stdin (or `--file <path>`): `key: value` lines, a `---` line, then the body. Separate several items with a `===` line; a mistake in one files none.

```
node "<skill>/board.mjs" add <<'EOF'
title: Undo for tile delete
tag: Improve
size: easy
where: src/TileEditor.gd, src/History.gd
---
Make deleting tiles undoable; today `TileEditor.delete_selected()` is destructive and a misclick loses work.

## Context

- What exists today: the relevant code (paths, functions, data), how it behaves and what's wrong with it.
- Who hits this and when; what prompted it (a TODO, a commit, a related item #7).

## Approach

- A likely shape for the change in this codebase and the parts it touches.
- Risks, open questions, what pushed the size up or down.
EOF
```

The script adds the number, dates, file name, heading, folder and first log line.

| field | value |
| --- | --- |
| `title`, `tag`, `size` | required. Tag: `Feature` (something new), `Improve` (better existing feature), `UX`, `General` (performance, reliability, tooling, security, tests) |
| `priority` | default `high` for `scope: manual`, else `normal` |
| `scope` | where it came from: `manual` (`add`, the default), `cleanup`, or a brainstorm's area (`""` for the whole project) |
| `where` | file paths or folders, comma-separated; empty for moonshots |
| `area`, `also` | area boards: its home (default: the area owning most of `where`, else `_project`) and other areas it needs changes in |
| `status` | default `new` |
| `note` | the first log entry's text, e.g. `proposed by a brainstorm (scope: editor), approved by the user` |
| `log` | a further log entry, e.g. `priority · set to critical by the user` |

- **The file must stand on its own**: someone else picks it up later without redoing your research. Concrete paths, names, current behaviour, constraints; bullets, not an essay.
- The first paragraph is the summary that listings show: one or two sentences that make sense alone.
- A moonshot has `## The dream` instead of Context and Approach, with no implementation talk.
- Decisions made with the user go under `## Decisions`, one line each.
