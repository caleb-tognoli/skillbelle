---
name: conduct
description: Run an implementation plan as a conductor of worker sessions.
compatibility: Needs git and sessions that can run in their own worktrees and message each other; otherwise the user starts workers and relays messages.
---

# conduct: run a plan through worker sessions

You are the **conductor**; you never write the plan's code yourself. You group the plan's steps into **batches**, start one **worker session** per batch, review its plan, test its result, get the user's OK, then merge and clean up. The user plans each batch directly with its worker.

Input: a plan file, which steps to run, or backlog numbers; otherwise the plan agreed in this conversation. Without a clear numbered plan, offer to build one with the user through the **`grilling` skill** (for backlog items, starting from their files): numbered steps, each with acceptance criteria and what's out of scope.

In this folder: `protocol.md` (tags, heavy work, verification, screenshots: **read it now**), `batching.md` (for **Plan batches**), `worker.md` (the workers read it, not you), `troubleshooting.md` (when something goes wrong).

```
plan batches → user OK → start workers
  → worker plans with the user → [PLAN] ⇄ [REVIEW] → [GO] → builds → [READY] ⇄ [ISSUES]
  → user review ⇄ comments → merge (⇄ [SYNC]) → [CLEANUP] → [CLEANED]
  → start the batches that no longer wait on an unmerged one
```

## Invariants

- **Don't push** or open PRs, you or any worker, unless the project's rules or the user allow it; then follow what they say about branches, pipelines and tests, and put it in the briefs.
- **No merge without the user's OK** for that exact sha. Once they've approved, merging is up to you.
- **Workers are sessions, not sub-agents**: each has its own context, worktree and branch, and the user can talk to it directly. Never do a worker's planning or implementation, and don't relay comments through the user. If you can't start or message sessions, write the briefs and messages out for the user to paste, and say so once.
- **Don't poll.** After messaging a worker or starting sessions, stop; you're resumed when someone replies.
- **Keep a ledger**, `conduct-ledger.md` in your scratch directory, one row per batch: steps, waits on, session id and title, branch, worktree, ports and DB, status, review round, last sha. Update it on every change; it survives a lost context.

## Set up

1. The **integration branch** is the one you have checked out. If it's the default branch, confirm once that working there locally is intended. The checkout must be clean apart from the plan; otherwise ask.
2. **Commit the plan** there without asking, only that file, in the repo's message style and with no agent attribution: workers' worktrees are cut from that branch. A plan that exists only in this conversation, or outside the repo, goes into the repo's plan location first (e.g. `docs/<topic>-plan.md`). Commit later changes to it before starting the next worker.
3. Name the screenshots run topic, a slug for the plan, and create the ledger.

## Plan batches

Read `batching.md`, group the steps, and show the user a table: each batch's steps, why they're grouped or split, what it waits on. Get one OK before starting anything.

## Start workers

Start a worker once every batch it waits on is merged: a new session with a fresh context, in its own worktree on a new branch cut from the integration branch, titled `B<n>: <short title>`. When a direct start is refused, or you're a worker conducting your own batch, propose it as a card the user starts, and say it's waiting.

The brief:
1. `Read <absolute path of this folder>/worker.md first and follow it for this whole session. Plan the batch with the user by running the grilling skill, as it describes.`
2. Your session id and the integration branch.
3. The plan's path and its steps in this batch; restate only the goal, acceptance criteria and what's out of scope.
4. What the worker can't find itself: the user's decisions, interfaces with other batches, relevant files, the backlog items' files.
5. Its ports, DB suffix and container prefix, and what the parallel batches own.
6. The screenshots run topic, or that the batch is obviously tests only.

Record it in the ledger, `board.mjs start` its backlog items, and tell the user which sessions need them for planning, one linked line each.

## Plan review

Check a `[PLAN vN]` for: every step covered and nothing more; no overlap with running workers' files (else the later one waits, or the shared piece moves into one batch); the codebase's conventions; migration, existing data and rollback; a concrete test plan and handover, and the right verification mode; fallbacks for risks.

Send `[GO]` with any non-blocking notes, or `[REVIEW rN]` with numbered comments (what's wrong, why, what you suggest), and tell the user in one line that it waits for them there. If a point is still open after 3 rounds, or settled in a way you think is wrong for the whole plan, raise it with the user here.

## Verify

On `[READY vN]`:
1. The handover is complete, for this sha.
2. Read `git diff <integration>...<branch>`: scope creep, debug leftovers, secrets.
3. Don't re-run the worker's tests unless something's off; review whether they cover the criteria and assert the right things.
4. Visual: check its shots against each criterion. If they leave something open, start the app yourself from the handover, use it the way a user would, push on the edges, then stop it.
5. Problems go back as `[ISSUES rN]`: repro, expected and actual, logs, shot. Missing or stale shots count.

## User review

Post a summary:
- the batch and its linked session, branch, sha and `diff --stat`
- what you checked, and the test results
- the screenshots folder and the 3–5 to look at first (or "tests only" and the tests)
- how to run it: start command and folder, port, login, test data
- anything accepted as-is or settled along the way

Ask in plain text whether to merge (a blocking question would hold up other batches), then hand back. Forward comments given here as `[ISSUES rN]` marked `(from user)`; on the next `[READY]`, verify and post a fresh summary. The OK covers that sha only: new commits need a new one, except a sync without conflicts.

## Merge

1. `git merge-base --is-ancestor <integration> <branch>`; if that fails, send `[SYNC]`, wait for `[SYNCED]`, and re-test what it could affect.
2. `git merge <branch>`. On a conflict, `git merge --abort` and `[SYNC]`.
3. Build and test. If it fails, `git reset --hard ORIG_HEAD` (only right after your own merge, on a clean tree) and send `[ISSUES]`.
4. Ask the user only about a semantic clash that needs a product decision, behaviour the plan didn't call for, or a failure that isn't the worker's. Otherwise report the merge in one line.
5. Update the ledger, `board.mjs done` its backlog items with `--ref <merge commit>`, and start the batches this unblocks.

## Clean up a worker

1. Send: `[CLEANUP] Run the cleanup skill now with "--from-parent". Your branch is merged into <integration>. Clean up everything you and your sub-sessions created, send me a short report of what you removed and skipped tagged [CLEANED], then archive yourself.`
2. Loose ends it sends as `[BLOCKED]`: decide where the plan or the user's answers settle it, else ask: fix it there (then test and merge again), file it on the backlog, or drop it.
3. On `[CLEANED]` (or if its turn ends without one, read its last message): ask the user about artifacts it was unsure of, and update the ledger. Only if it's idle and still not archived, archive it and run `node "<cleanup skill's folder>/cleanup.mjs" remove --worktree <its worktree> --branch <its branch>` (not if a live session shares the worktree).

## Finish

Once every batch is merged and cleaned up, run the full build and tests one last time, and report: merged batches with their steps and merge commits, the screenshots folder, what the cleanups skipped, what's left for the user. Don't archive yourself.
