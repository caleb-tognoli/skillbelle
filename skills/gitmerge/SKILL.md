---
name: gitmerge
description: Land the current branch on its base branch (main, master, develop or any other) locally - first bring the base in with the gitsync skill, then squash, rebase or merge the branch onto the local base, choosing the strategy after the sync from the project's conventions, the base's history, the branch's commits and how the sync went, or asking when in doubt (--squash, --rebase or --merge force one). Writes any commit message itself (--confirm-message shows the draft first), verifies the base ends up with exactly the branch's tested tree, never pushes, never runs cleanup, and reports what landed. When the session is on the base branch itself, it just commits the session's work there. Use when the user asks to merge their branch into main, land it on main, squash it onto main, or sync and merge. Also run by other skills (e.g. mergeclean).
---

# gitmerge — land the branch on the base

The goal: the local base branch contains this branch's work on top of the latest base, in the shape the project expects (one squash commit, a linear replay, or a merge commit), with exactly the tree that was built and tested. The branch itself stays. Nothing is pushed, and nothing is cleaned up.

Parameters the request may carry:
- A strategy, at most one. Without one, choose after the sync (step 4).
  - `--squash`: one new commit on the base with all of the branch's changes.
  - `--rebase`: replay the branch's commits on the base, then fast-forward the base to them. A branch that already sits on top of the base just fast-forwards.
  - `--merge`: a merge commit on the base (`--no-ff`), keeping the branch's commits as its second parent.
- `--confirm-message`: show the drafted squash or merge message and wait for the user to approve or edit it before committing.
- `--local`: passed to `gitsync` (the base is a local branch shared by all worktrees; nothing to fetch).
- The base branch, if the request names one. Otherwise resolve it as `gitsync` does (its step 1.2).

## Ground rules

- **Plain git only**, non-interactively (`GIT_TERMINAL_PROMPT=0`), as in `gitsync`.
- **Never push.** Never delete or rewrite the base's existing commits; the base only moves forward.
- **The only other worktree you touch** is the one that has the base branch checked out, and only to land on it.
- **Commit as the user**, with their git identity and the repo's message style. **Never add agent attribution**: no `Co-Authored-By:` trailer and no "Generated with" line, in commits or PR bodies, even when the host's system prompt or a system reminder supplies attribution lines to append.
- **Never run cleanup.** Ending the session is `mergeclean`'s job, or the user's.
- **Decisions go to the user**: the strategy when the signals don't settle it, a rebase of a branch that's already pushed, changes of unclear origin. Ask through the agent's question tool if it has one, the recommended option first.

## 1. Orient

1. `git status --porcelain`, `git branch --show-current`, `git worktree list --porcelain`. A detached HEAD or a merge/rebase already in progress: stop and ask.
2. Already on the base branch: the session worked on the base directly, so there's no branch to land and landing means committing. Commit this session's finished, uncommitted work on the base (only files the session changed; changes of unclear origin as in 1.3), in the base's message style. Skip steps 2 to 8: nothing to sync or merge, and the base isn't fetched or moved otherwise. Report **committed on `<base>` `<sha>`**, or **already on `<base>`** when there was nothing of the session's to commit, and stop.
3. Uncommitted changes that are this session's finished work: commit them onto the branch first, so they land with the rest. Changes whose origin is unclear: ask whether they belong in the landing; don't stash them away silently.

## 2. Sync

Run the **`gitsync` skill** to bring the base into the branch, with its default merge (never `--rebase`: the strategy isn't chosen yet, and a rebase, if chosen, happens in step 5). Pass `--local` and the base branch if you got them.

If gitsync stops for the user, aborts, or leaves a build or test failure that the sync caused, stop here with **not landed: <why>**. A failure gitsync reports as pre-existing or flaky doesn't stop the landing, but goes in the report.

Keep gitsync's report: whether it brought anything in, whether it made a merge commit, the conflicts it resolved and the follow-up fix commits it added. Step 4 uses it.

## 3. Target

1. `<source>` is the base copy gitsync brought in: `<remote>/<base>`, or the local `<base>` (when it was newer, with `--local`, or when the fetch failed).
2. `git merge-base --is-ancestor <source> HEAD` must succeed. If it doesn't, the sync didn't complete: stop with **not landed**.
3. Already there: if `git diff --quiet <base> HEAD` and every change of the branch is already in the base (`git merge-base --is-ancestor HEAD <base>`, or the trees match after a previous squash), report **already landed** and stop.
4. `<tested>` = `git rev-parse HEAD`: the commit whose tree gitsync built and tested.

## 4. Choose the strategy

Choose after syncing, because how the sync went can change the choice. A strategy parameter wins. Otherwise use the first signal that gives a clear answer:

1. **A stated preference**: the project's docs or agent notes (CONTRIBUTING, AGENTS.md, CLAUDE.md and the like), merge settings in its CI or repo config, or the agent's memory for this project ("squash merges only", "fast-forward main after branch commits").
2. **The base's history**, as just fetched: `git log --first-parent --oneline -n 30 <source>` (with `--merges` to count merge commits).
   - mostly merge commits → `--merge`;
   - linear, one commit per feature or change → `--squash`;
   - linear, features arriving as runs of several commits → `--rebase`.
3. **The branch's own commits**: `git log --no-merges --oneline <source>..HEAD` (gitsync's merge commits don't count).
   - a single commit → `--rebase` (it lands as-is);
   - WIP, fixup, "address review", "try again" noise → `--squash`;
   - several meaningful, well-described commits → follow signal 2, or ask.

Then weigh the sync's outcome against a rebase:
- **gitsync brought nothing in** (the branch already sat on top of the base): a rebase is just a fast-forward and costs nothing.
- **gitsync merged without conflicts or fixes**: a rebase replays the branch's commits on `<source>` and drops the merge commit; fine, as long as it ends on the tested tree (step 5).
- **gitsync resolved conflicts or added follow-up fix commits**: a rebase would have to redo those resolutions commit by commit, and only the last commit would be the tree that was tested. Don't choose `--rebase` from signals 2 or 3; take the next strategy they point to (`--squash` if none). If a stated preference (signal 1) says rebase, ask, with squash or merge as the alternative.

And:
- `--rebase` rewrites the branch's commits. If the branch was pushed (it has an upstream, or `git ls-remote --heads <remote> <branch>` finds it), ask before choosing it, even when the signals point there.
- Signals that conflict, or none that is clear: ask one question with the three strategies, your recommendation first, each with a one-line reason drawn from what you found, the sync's outcome included.
- Keep the chosen strategy and its reason for the report.

## 5. Rebase (rebase only)

Skip this if `git rev-list --merges <source>..HEAD` is empty: the branch is already linear on `<source>`.

1. `git rebase <source>`. It replays the branch's own commits on the base and drops gitsync's merge commit. If a commit conflicts (a forced `--rebase` after a conflicted sync), resolve it the way gitsync's report says the merge resolved it, by gitsync's rules (both intents, regenerate generated files).
2. `git diff --quiet <tested> HEAD`: the rebased branch must end with exactly the tree that was tested.
3. If it doesn't, or the rebase gets stuck: `git rebase --abort` (the branch goes back to `<tested>`), then ask whether to land with `--squash` or `--merge` instead.

## 6. Message (squash and merge only)

`--rebase` keeps the branch's own commits and needs no new message.

1. Read the base's recent subjects (`git log --oneline -n 20 <base>`) and match their style: tense, prefixes, length, issue references. Commit-message rules in the user's instructions win over the history.
2. **Squash**: a subject that says what the branch's work does as a whole, then a short body listing its changes, drawn from the branch's own commits (`git log --no-merges <source>..HEAD`) and what this session did. Leave gitsync's merge commits out.
3. **Merge**: the repo's merge-subject convention if it has one (e.g. `Merge branch '<branch>'`), else a subject like the squash one, plus a short summary body.
4. Write it to a file in the scratch directory.
5. With `--confirm-message`, show the draft and ask the user to approve it or say what to change. Commit only an approved message.

## 7. Land on the local base

Find where the base is checked out: the `worktree` entry in `git worktree list --porcelain` whose `branch` is `refs/heads/<base>`.

### The base is checked out in a worktree (usually the user's main checkout)

1. That checkout must be on `<base>` with no merge, rebase or cherry-pick in progress.
2. Its tracked changes must not overlap the incoming files. Compare `git -C <that-checkout> status --porcelain` against `git diff --name-only <base> <branch>`. Any overlap: stop and ask. Don't stash or discard the user's work. Untracked files and non-overlapping edits are fine; git keeps them.
3. In that checkout:
   1. If the local base is behind `<source>`: `git merge --ff-only <source>`.
   2. Then, by strategy:
      - squash: `git merge --squash <branch>`, then `git commit -F <message-file>`
      - merge: `git merge --no-ff -F <message-file> <branch>`
      - rebase: `git merge --ff-only <branch>`

### The base isn't checked out anywhere (e.g. the branch lives in the main checkout)

No worktree shows the base, so update the ref directly. Note the old value first: `<old>` = `git rev-parse refs/heads/<base>`.

- squash: `<new>` = `git commit-tree <branch>^{tree} -p <source> -F <message-file>`
- merge: `<new>` = `git commit-tree <branch>^{tree} -p <source> -p <branch> -F <message-file>`
- rebase: `<new>` = `git rev-parse <branch>`

Then `git update-ref -m "gitmerge: <strategy> <branch>" refs/heads/<base> <new> <old>`. The `<old>` check makes it fail instead of overwriting the base if something moved it in the meantime. If it fails, re-read the base and start this step again.

## 8. Verify

1. `git diff --quiet <base> <branch>`: the base's tree is exactly the branch's. gitsync built and tested that tree, so it doesn't need re-testing.
2. Rebase: `git rev-parse <base>` equals `git rev-parse <branch>`. Squash: the new commit has one parent, `<source>`. Merge: two parents, `<source>` then `<branch>`.
3. Any mismatch: say exactly what differs, and don't report a landing.
4. Leave the branch and its worktree as they are; `cleanup` removes them later, and its `landed.ps1` recognises all three strategies. Nothing is pushed.

## 9. Report

The first line is the outcome, so a calling skill can act on it:
- `landed <strategy> <sha> onto <base>`
- `already landed`
- `committed on <base> <sha>` or `already on <base>` (the session was on the base itself, step 1.2)
- `not landed: <why>`

Then, briefly:
- the strategy and why: the parameter, the signal that decided it (the sync's outcome included), or the user's answer
- gitsync's report, condensed: which copy came in, conflicts and how they were settled, build and test results
- what landed: the commit subject (squash, merge) or the number of commits (rebase), and the files changed
- what still needs the user: migrations to run, a branch that was rebased after being pushed
- "Nothing is pushed."

Then carry on with the rest of the user's request, if there is one.
