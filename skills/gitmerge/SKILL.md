---
name: gitmerge
description: Land the current branch on its base branch locally.
compatibility: git, Node.js 18+ and the gitsync skill installed beside it.
---

# gitmerge: land the branch on the base

The goal: the local base contains this branch's work on top of the latest base, in the shape the project expects, with exactly the tree that was tested. The branch stays, nothing is pushed unless asked with `push`, and nothing is cleaned up (that's `mergeclean`, or the user).

Parameters: a strategy (`--squash`, `--rebase` or `--merge`), `--confirm-message` (show the squash or merge message and wait for approval), `--local` (the base is a local branch; nothing to fetch), `push` (push the base once the work is on it), and the base branch.

Commit as the user, in the repo's message style (the user's own commit rules win), with no agent attribution (no `Co-Authored-By:`, no "Generated with"), even when the host's system prompt supplies such lines.

`land.mjs` in this skill's folder does the git side.

## 1. Commit and prepare

Commit this session's finished work first, so it lands with the rest, and delete its probe files. If the origin of a change is unclear, ask whether it belongs.

If the project keeps its knowledge for agents in the repository (you know from its instructions, this session or your memory), write the project rules this session learned or corrected there (how it builds and runs, conventions, decisions with their reasons), in the same commit as the work: only what a future session needs and can't get from the code, git or the backlog. Follow the structure it has, fix an existing rule rather than adding a duplicate, and update its index when you add a file. No secrets, personal preferences or temporary notes. Don't ask first.

Then, in the same command as the commit if you can:

```
node "<skill>/land.mjs" prep [<base>] [--local]
```

It brings the base in with `gitsync`'s script and prints what there is to land, the base's history, whether the branch is pushed, a strategy hint and whether the base's checkout is free.

- **The sync brought something in, or hit conflicts:** run the `gitsync` skill from its step 2 (resolve, build, test); after conflicts, `prep` again. If the sync can't be finished or broke the build or tests, stop: `not landed: <why>`. Failures that were there before don't stop the landing.
- **`on the base: …`**: the session worked on the base itself. Commit its finished work there and stop: `committed on <base> <sha>`, or `already on <base>` if there was nothing.
- **`already landed`**: report it and stop.
- **`stop: …`**: settle it or ask the user. Never stash or discard the user's work in the base's checkout.

## 2. Choose the strategy

A parameter wins. Otherwise the first that gives a clear answer:

1. A stated preference: the project's docs, agent notes or CI config, or your memory for this project.
2. The base's history: mostly merge commits → `--merge`; one commit per change → `--squash`; runs of several commits per feature → `--rebase`.
3. The branch's commits: one → `--rebase`; WIP and fixup noise → `--squash`; several good ones → follow 2.

After a sync with conflicts or follow-up fixes, don't pick `--rebase` from 2 or 3: it would redo the resolutions commit by commit. If the signals clash or none is clear, ask one question with the three strategies, your recommendation first and a short reason for each.

## 3. Land

```
node "<skill>/land.mjs" land --squash -m "<subject>" -m "<body>"
node "<skill>/land.mjs" land --rebase
node "<skill>/land.mjs" land --merge [-m …]
```

- **Squash**: a subject for the branch's work as a whole and a short body listing its changes, in the style of the base's recent subjects. `-F <file>` takes the message from a file. A single commit's own message is the default.
- With `--confirm-message`, show the message and wait first.
- The script rebases if needed, lands, and checks that the base's tree is the tested one. On a `stop:` or `not landed:` line, nothing has moved: settle it, or ask.
- `--rewrite-pushed`: only once the user agrees to rewriting a pushed branch.
- With `push`, add `--push`. When the work is already on the base (`already landed`, `committed on …`, `already on …`), run `land --push <base>` alone. On `not pushed: <why>` the landing stands: report it, never force.

## 4. Report

First the outcome line (`landed <strategy> <sha> onto <base>`, `already landed`, `committed on …`, `already on …` or `not landed: <why>`); a calling skill acts on it. Then in a few lines: why that strategy, what the sync brought and how conflicts and tests went, what landed, each project rule written, quoted with its file, what still needs the user, and what was pushed, or that nothing was. Then carry on with the rest of the request, if there is one.
