---
name: cleanup
description: Close the current session: delete its temp files, worktree and branch, then archive it.
compatibility: git 2.38+ and Node.js 18+.
---

# cleanup: leave no trace, then archive

After this, nothing the session created is left except what the user wants to keep: landed or pushed commits, pull requests, deliverables.

Options:
- `--force`: don't ask about uncommitted changes or unlanded commits; discard them.
- `--from-parent`: the session that started this one asked. Loose ends and doubts go to it instead of the user, and so does your report.

## Ground rules

- **Only remove what THIS session created**, going by its history. If you can't tell, leave it and list it in the report.
- Never shut down build servers or other processes that sessions share, only the ones this session started.
- Never touch the user's own terminals, the base branch, files from before the session, shared or production databases, or anything in the skillbelle folder (`$SKILLBELLE_HOME`, else `~/skillbelle/`).
- What can't be recovered and isn't clearly throwaway needs one confirmation, everything batched into a single question, unless `--force`.

`cleanup.mjs` in this skill's folder finds and removes things; you decide what is the session's own.

## 1. Scan, and settle loose ends

```
node "<skill>/cleanup.mjs" scan --scratch <your scratch directory> [--base <branch>] [--targets <branch>,…]
```

It reports the worktree, the branch and where it landed (however it was merged), its remote branch and PRs, uncommitted files, leftover processes, containers, scratch files, recent screenshots topics and the backlog items this work may concern. Pass the parent's branch, or the one yours was cut from, as a target.

Now ask yourself: **is there still something to do in this session?** Deferred work ("later", "follow-up", a plan step never done), missed fixes (a bug you noticed, a review finding, a failing or skipped test, a `TODO` you added), promises to the user, a project rule that belongs in the repository (section 3) and isn't there. Skip what's tracked elsewhere. For each:

- **Later**, when the user said so, or it's new scope, sizable or unrelated: file it on the backlog with `board.mjs add` (the `backlog` skill's `format.md`), `scope: cleanup`, `priority: normal` (`low` for a nice-to-have, `high` when the user asked for it this session), with a note saying why it was deferred. The file must stand on its own. If a close item exists, add to that one. Without a board, don't create one: list it in the report.
- **Now**, when leaving it would break or degrade what was delivered, the user asked for it as part of this work, or it's a missing project rule or a small fix to this session's own change: don't fix it silently or drop it silently. Put them all in one message, each with what it is and what you propose, to the user (or to the parent as `[BLOCKED]`), and wait. Then fix it here and land it like the rest, file it (`critical` if it breaks behaviour or risks data or security, else `high`), or drop it.

## 2. Sub-sessions

Only if this session started other sessions. Skip ones that were handed over to the user or are already archived; list remote ones that can't report back in your report. Stop each remaining child if it's busy, and send it: `Run the cleanup skill now with "--from-parent"<, "--force">. Clean up everything you and your own sub-sessions created, send me a short report of what you removed and skipped, then archive yourself.` Carry on meanwhile; don't poll.

## 3. Save what the session learned

**Backlog** (if the project has a board): bring the items this session worked on up to date with `board.mjs`, named in the request or not. If a conductor manages their status, only add what you learned.

- landed, or its PR merged → `done N --ref <commit or PR>`, with a note on anything built differently than planned
- open PR, or started but unfinished → stays in progress; `append` what's done, what's left and where the work is
- discarded → `reopen N --note …`; claimed by a pick but never started → `move N planned` if its decisions are written, else `reopen`
- turned down by the user → `reject N --note "<their words>"`; decisions made with the user → `append N Decisions`

**Project memory**, only if your environment has one for this project: save what a future session would want and can't get from the code, git or the backlog: how the user wants to work, how the project really builds and runs, decisions with their reasons, outside resources. Update the existing entry rather than adding a duplicate, and fix what this session proved wrong. No secrets. Don't ask first.

If the project keeps its knowledge for agents in the repository (you know from its instructions, this session or your memory), project rules (how it builds and runs, conventions, decisions with their reasons) belong there, and `gitmerge` writes them before landing. Then save only personal preferences and temporary notes in your own memory.

## 4. Remove

By hand, whatever the session created that the script can't: background jobs, previews and browser tabs, terminals, scheduled tasks, containers with their volumes and networks, test databases (only ones whose creation is in your history), throwaway projects outside the temp folder, debug edits in other checkouts (`git restore` those exact files). Published artifacts: delete the clearly throwaway ones; if in doubt, ask (or list them for the parent), even with `--force`.

Wait for any children first: say which ones and stop; resume when they report. Archive one that reported but didn't archive itself, then `cleanup.mjs remove --worktree <its folder> --branch <its branch>`, unless a live session shares that worktree.

Then everything else in one call:

```
node "<skill>/cleanup.mjs" finish [--kill <pid>,…] [--delete <path>]… [--topic <slug>] [--targets …]
```

- `--kill`: the processes from the scan that are yours.
- `--delete`: your scratch entries and probe files, by name; the scratch directory may hold another session's.
- `--topic`: the screenshots topic folder this session created; it moves to `_done/`. Not one you only added to, nor one inside a parent's run folder.
- It then deletes the branch, only if it landed, and removes the worktree. On Windows that happens once the session has exited, and the output names the log.
- `--keep-branch` / `--keep-worktree`: for ones that aren't yours (you were started inside another session's worktree, or the user made the branch). `--delete-remote`: the remote branch too, if this session created it and it landed.
- `stop: …`: uncommitted or unlanded work is left. Ask once (discard, land or push first, or keep the branch), quoting the output. Pass `--force` only on a yes or when you were given it.

## 5. Report and archive

Report briefly, **before** archiving: loose ends (fixed, filed as #N, dropped, or none), backlog items and memory updated, what was removed, the new screenshots path, what was kept or skipped and why, the children's reports folded in, and anything left for the user. With `--from-parent`, also send it to the parent with your messaging tool (a `conduct` worker tags it `[CLEANED]`).

Then archive this session (reason: "cleanup complete"). If that's refused, say why and what to do.
