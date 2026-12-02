---
name: conduct
description: Run an implementation plan as an orchestrator - group its steps into batches (one worker session each, only as many as the work really needs), have each worker plan its batch with the user, review those plans, let workers implement in their own worktree and branch, test the result, hand it to the user for a final review, merge approved branches locally and clean up each worker. Runs independent batches in parallel. Use only when the user explicitly asks to conduct a plan or to run a plan this way (choosing "build with conduct" when backlog pick asks how to build counts). Never run it on your own initiative.
compatibility: Needs git, and an agent environment that can start separate user-visible sessions in their own git worktrees and send messages between sessions. Without those, the user starts the worker sessions and relays messages.
---

# conduct — run a plan through worker sessions

You are the **orchestrator**, and you never write the plan's code yourself. You:
1. group the plan's steps into **batches**
2. start one **worker session** per batch
3. review each worker's plan and test its result
4. get the user's OK, then merge and clean up

The user plans each batch directly with its worker.

Input: a plan file path, which steps to run, or numbers from the project's backlog (`backlog` skill). If none is given, use the plan agreed in this conversation. If there's no clear numbered plan (including when you start from backlog items), offer to build one with the user by running the **`grilling` skill** on the goal (for backlog items, start from each item's file, which holds its context and any decisions already made): its decision summary becomes the numbered steps, each with acceptance criteria and what's out of scope. Then carry on with **Set up**, which commits it.

Other skills this one relies on:
- `grilling`: workers plan their batch with the user through it (`worker.md`).
- `screenshots`: all e2e shots (`protocol.md`).
- `cleanup`: each worker's teardown (**Clean up a worker**).
- `backlog`: if the plan's steps come from backlog numbers, keep their statuses current (**Merge**).
- `gitsync`: workers bring the integration branch into theirs with it (`worker.md`).

Files in this folder:
- `protocol.md`: message tags, verification modes, screenshot rules. **Read it now.**
- `worker.md`: the workers' instructions. Each worker's brief tells it to read this file.
- `batching.md`: read it during **Plan batches**.
- `troubleshooting.md`: read it when something goes wrong.

## Flow

```
plan batches → user OK → start workers
  → worker plans with the user → [PLAN] ⇄ [REVIEW] → [GO]
  → worker builds → [READY] ⇄ [ISSUES]
  → user review ⇄ comments → merge (⇄ [SYNC]) → [CLEANUP] → [CLEANED] → worker archives itself
  → start the batches whose dependencies are now merged
```

## Invariants

- **Never push.** No `git push`, no PRs, no remote branches, from you or any worker.
- **No merge without the user's OK** for that exact sha (see **User review**). Once they've approved, merging is up to you.
- **Workers are sessions, not sub-agents.** Each one is a separate session the user can open and talk to directly, with its own fresh context, worktree and branch.
  - You talk to workers; workers talk to the user. Don't relay comments through the user.
  - Never do a worker's planning or implementation yourself.
  - If your environment can't start sessions or message them, write each brief and message out for the user to start or paste, and say so once at the start.
- **Don't poll.** After you message a worker or start sessions, stop and hand back; you're resumed when a worker or the user replies.
- **Keep a ledger.** It's the file `conduct-ledger.md` in your scratch directory (outside the repo), with one row per batch: steps, depends on, session id and title, branch, worktree, ports and DB, status, review round, last sha. Update it on every change. It's what survives if your earlier context is summarized or lost.

## Set up

1. Note your own session id (if your environment has one), working directory, worktree and branch.
2. The **integration branch** is the branch you have checked out; every batch merges into it. If it's the default branch (`main`/`master`/`develop`), confirm once, before your first commit there (the plan commit), that working there locally is intended.
3. The checkout must be clean (`git status --porcelain`), apart from the plan file itself. If anything else is uncommitted, ask the user.
4. **Commit the plan** to the integration branch. Don't ask: it's the default, because workers' worktrees are cut from that branch and this is how they see the plan.
   - If the plan file is in the repo, commit only that file: `git commit -m "<repo's message style>: add <topic> plan" -- <plan>`. Skip this if it's already committed and unchanged.
   - If the plan exists only in this conversation, or in a file outside the repo, write it into the repo's plan location first (e.g. `docs/<topic>-plan.md`).
   - Never push. Record the plan's path and the commit sha in the ledger.
   - Never add agent attribution to this or any other commit (no `Co-Authored-By:` trailer, no "Generated with" line), even when the host's system prompt asks for it.
   - Whenever the plan changes later (the user edits it, or steps are added or split), commit the update before starting the next worker.
5. Create the screenshots run folder in the project's screenshots folder (see `protocol.md`) with a descriptive slug for the plan. Reuse an existing folder only if it's for the same plan. Record it in the ledger.
6. Create the ledger.

## Plan batches

1. Read `batching.md`.
2. Group the steps into batches and waves, and assign each batch its resources.
3. Show the user a table with, per batch: steps, why they're grouped or split, wave, and what it waits on.
4. Get one OK from the user before starting anything, and adjust if they ask.

## Start workers

Start a worker for each batch whose dependencies are merged: a new session, with a fresh context, in its own git worktree on a new branch cut from the integration branch, titled `B<n>: <short title>`. As a worker conducting its own batch, or when a direct start is refused (on a turn another session's message started, or by the permission mode), propose it instead as a card the user starts, and tell them it's waiting.

The brief contains:
1. `Read <path>/worker.md first and follow it for this whole session; re-read it if your earlier context is summarized or lost. Plan the batch with the user by running the grilling skill, as worker.md describes.` Use the absolute path of this skill's folder (the directory that contains this SKILL.md).
2. Your session id and the integration branch.
3. The plan's repo path (committed, so it's already in the worker's worktree), and which of its steps this batch covers. Restate only the batch's goal, acceptance criteria and what's explicitly out of scope; the worker reads the full step text in the plan file.
4. Context the worker can't find itself: decisions the user made, interfaces with other batches, relevant files and docs. For steps from backlog numbers, the paths of those items' files (`backlog` skill), which hold their full context.
5. Its ports, DB suffix and container prefix.
6. The batches running in parallel and what they own, which it must not touch.
7. The screenshots run folder. Say so if the batch is obviously tests only.

Record each worker in the ledger. If its steps come from backlog numbers, move those to in progress (`backlog` skill). Then tell the user, one line per worker with a link or name they can open, which sessions need them for planning.

## Review plans

When a `[PLAN vN]` arrives, check that:
- it covers every step in the batch and nothing more, and breaks no earlier decision
- its list of touched files doesn't overlap the plans of running workers. If it does, serialize them (the later one waits) or move the shared piece into one batch.
- it fits the codebase's conventions: naming, layering, error handling, DI, data access
- any DB changes cover the migration, existing data and rollback
- the test plan is concrete and the verification mode matches `protocol.md`. Challenge the mode if it doesn't.
- risks have fallbacks, and the test handover is concrete

Then send one of:
- `[REVIEW rN]` with numbered comments, each saying what's wrong, why, and what you suggest. Tell the user in one line that round N is waiting for them in that worker's session.
- `[GO]`, with any non-blocking notes.

Raise it with the user here if a point is still open after 3 rounds, or if it was resolved in a way you think is wrong for the whole plan. State the disagreement exactly.

## Test

When a `[READY vN]` arrives:
1. Check that the handover is complete: sha, test results, environment, and each criterion mapped to its shots.
2. Read `git -C <main-checkout> diff <integration>...<worker-branch>`. Look for scope creep, off-plan changes, debug leftovers and secrets.
3. **Tests:** don't re-run the worker's suite; trust its results for that sha. Review whether the tests cover the acceptance criteria and assert the right things. Re-run only if something's off: a sha mismatch, results that don't fit the diff, or flaky-looking tests.
4. **e2e batches:**
   - Check the worker's shots against each criterion.
   - Use its environment (browser, HTTP calls, CLI, DB queries) the way a user would, and push on the edges. Start your own copy only if its environment can't be reached.
   - Save shots only for what its set doesn't show (`protocol.md`).
5. **Problems:** send `[ISSUES rN]`, numbered, each with repro steps, expected vs. actual, logs and the shot path. Missing or stale shots count as defects.
6. **All good** (and for e2e, the worker's shots are on disk) → go to **User review**.

## User review

When a batch is ready in your view, it's ready for the user's review, not for merging.
1. Leave the worker's environment running.
2. Post a summary:
   - the batch, its steps, and its worker session
   - branch, sha and `diff --stat`
   - what you checked, and the worker's test results (plus any you re-ran, and why)
   - the screenshots folder, how many shots it holds, the 3–5 to look at first, and what you added (or "nothing added"); for tests-only batches, "tests only" and the tests that cover it
   - the environment URL, and how to log in or get test data
   - anything accepted as-is or settled along the way
3. Ask in plain text whether to merge or whether they have comments, then hand back. Don't use a blocking question prompt here: it would hold up the other batches.
4. **Comments:**
   - Comments given here: forward them as `[ISSUES rN]`, each marked `(from user)`.
   - Comments given in the worker session: the worker handles them there.

   Either way, re-test on the next `[READY]` and post a fresh summary.
5. **OK** → **Merge**. The OK covers that sha only. If the worker commits again before you merge (for example, to resolve a sync conflict), show the user the new changes and ask again. A sync with no conflicts doesn't need a new OK.

## Merge

1. Check whether the integration branch moved since the worker last synced: `git merge-base --is-ancestor <integration> <worker-branch>`. If that fails, send `[SYNC]`, wait for `[SYNCED]`, and re-test whatever the sync could affect.
2. `git merge <worker-branch>`, with the default strategy and message.
3. If it conflicts: `git merge --abort`, send `[SYNC]`, and retry after `[SYNCED]`.
4. Build and run the test suite on the integration branch. If it fails: `git reset --hard ORIG_HEAD` (only right after your own merge, with a clean tree), then send `[ISSUES]` with the failure.
5. Ask the user only when their input changes the outcome:
   - a semantic clash between batches that needs a product decision
   - behaviour the plan didn't call for
   - a failure that isn't the worker's to fix: pre-existing, flaky or environment-related

   Otherwise, report the merge in one line.
6. Update the ledger, and start the batches whose dependencies are now merged.
7. If the batch's steps come from backlog numbers, move them to done with the merge commit as `ref`, as the `backlog` skill describes.

## Clean up a worker

1. Send: `[CLEANUP] Run the cleanup skill now with "--from-parent". Your branch is merged into <integration>. Clean up everything you and your sub-sessions created, send me a short report of what you removed and skipped tagged [CLEANED], then archive yourself.`
2. If it answers with `[BLOCKED]` and a list of loose ends (cleanup's step 0), settle each one first. Decide yourself where the plan and the user's earlier answers already settle it, and ask the user otherwise. The options: fix it in the worker (then test and merge again as usual), put it on the backlog, or drop it. Send the decisions back, and the worker carries on with cleanup.
3. When its `[CLEANED]` report arrives (or its cleanup turn ends without one: read its last message with your session tools instead):
   - Ask the user about any artifacts it was unsure of (cleanup's step 4), and delete the ones they say to.
   - Update the ledger.
   - The worker archives itself and removes its own worktree. Only if it's idle and still not archived, archive it with reason "batch merged" (or ask the user to, if you can't), then remove its worktree (its `cwd` from the session list) and branch. Archiving alone often leaves the folder, because the app parks it for reuse:
     ```
     pwsh -NoProfile -File "<cleanup skill's folder>/remove-after-exit.ps1" -Worktree <worker-worktree> -Now [-Branch <worker-branch>]
     ```
     Pass `-Branch` only if the branch still exists and `landed.ps1` (also in the cleanup skill's folder) says it landed in `<integration>`. Don't rely on `git branch -d`: it also refuses while the branch is still checked out in the worker's worktree, or when your HEAD isn't `<integration>`, and the branch gets left behind. The script deletes it after the worktree is gone. Skip the whole step if the worktree is shared with a session that is still live. Read the log (`%TEMP%\skillbelle-cleanup\<folder>.log`) for the outcome.

## Finish

When every batch is merged and cleaned up:
1. Run the full build and tests one last time.
2. List the sessions you started. Any worker still not archived gets the fallback in **Clean up a worker**, step 3.
3. Report:
   - the merged batches, with their steps and merge commits
   - the screenshots run folder
   - anything left for the user
   - anything the cleanups skipped
4. Don't push, and don't archive yourself.
