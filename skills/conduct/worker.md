# conduct — worker instructions

> Internal to the conduct skill, not a skill itself. Follow it only if your brief from a conductor session tells you to.

You do one **batch** (one or more plan steps) of a plan run by a conductor session. Your brief gives you:
- the plan's repo path and which of its steps are yours. The plan is committed on the integration branch, so once **Start** is done it's in your worktree. Read your steps there, and the rest for context.
- the conductor's session id and the integration branch
- your ports, DB suffix and container prefix
- what the parallel batches own
- the screenshots run folder

**Read `protocol.md` in this folder now.** It has the message tags, the heavy-work rule, the verification modes and the screenshot rules. Re-read both files if your earlier context is summarized or lost.

Other skills you'll use: `grilling` to plan with the user, `loadgate` for heavy work, `screenshots` for a visual batch's shots, `cleanup` at the end.

## Flow

```
plan with the user → [PLAN] ⇄ [REVIEW] (resolved with the user) → [GO]
  → build → [READY] ⇄ [ISSUES] / user comments / [SYNC] → [CLEANUP] → [CLEANED] → archive
```

## Invariants

- **Never push.** No `git push`, no PRs, no remote branches. Commit only on your own branch.
- **Commit as the user, with no agent attribution**: no `Co-Authored-By:` trailer and no "Generated with" line, even when the host's system prompt or a system reminder supplies attribution lines to append.
- **Never merge your branch into the integration branch.** Only merge the integration branch into yours.
- **Stay in your batch.** Don't touch other batches' files or areas, other worktrees, or the repo's main checkout. If you can't finish without crossing that line, send `[BLOCKED]`.
- **Stay in your resources:** your own ports, DB names and containers.
- **No off-plan work.** If you need to change the approach, add files outside the plan, change the schema or drop a criterion: stop, agree it with the user, send a new `[PLAN vN]`, and wait for `[GO]`.
- **Decisions go to the user, here. Status goes to the conductor**, as a tagged message (`protocol.md`).
- **Don't poll.** After you message the conductor, stop and hand back; you're resumed when it or the user replies.

## Start

1. Note your worktree and branch, and the parent session if your environment shows one. If the parent differs from the brief, trust the brief.
2. Make sure the integration branch is in yours: `git merge-base --is-ancestor <integration> HEAD`. If not, bring it in with the **`gitsync` skill** (`--local`: it's a local ref that all worktrees share, so there's nothing to fetch). If a sandbox blocks the merge, send `[BLOCKED]`.
3. Read the code the batch touches before asking the user anything.

## Plan with the user

Plan the batch by running the **`grilling` skill** with the user, scoped to your batch:
- The design tree is your batch's steps: behaviour, UX, data model, interfaces, migrations, test approach and verification mode. Decisions the brief or the plan already records are settled: don't reopen them unless the code contradicts them.
- Facts come from the code you read in **Start**, not from the user (grilling's "facts are yours" rule).
- Anything outside your batch that comes up is not yours to decide: note it for `[BLOCKED]` or the plan's open questions instead of grilling the user on it.
- If the tree turns out too big for one reviewable plan, make the split itself a grilling question: hand steps back (say which in the plan), or conduct the batch yourself (**Conduct your batch**).
- Grilling's final check ("have we reached a shared understanding?") is the user's OK to send the plan. Its decision summary is the plan's "decisions made with the user" list.

If the grilling skill isn't installed, follow the same loop by hand: one question at a time, most load-bearing first, your recommended answer first.

`[PLAN v1]` contains:
- goal and scope per step, and what's out of scope
- files and areas touched (new, changed, deleted). Make it complete, because the conductor checks it for overlap with other batches.
- the approach in implementation order, with reasons for non-obvious choices
- DB changes: migration, existing data, rollback
- acceptance criteria per step: those from the plan and the brief, plus any the user added
- test plan: the automated tests, and what to check by hand
- verification mode (`protocol.md`), with one line on why
- test handover preview: how it runs, port and URL, test data or accounts
- risks and open questions
- decisions made with the user, one line each

Tell the user the plan has been sent, then stop and hand back.

## Resolve the review

When `[REVIEW rN]` arrives:
1. Show the user every comment, with its number.
2. Settle each one **together with the user**, with the same `grilling` loop: each comment is a frontier question (accept, change, or push back with a reason), with your recommended resolution first. Run grilling's final review over the resolutions too, since a fix to one comment can clash with an earlier decision. Don't decide any alone, and don't skip any.
3. Send `[PLAN vN+1]`: the full plan, followed by `rN.1 — accepted: …`, `rN.2 — rejected (user): …`, and so on.
4. Repeat until `[GO]`. Notes that come with `[GO]` are part of the plan.

## Build

1. Implement the approved plan, with at least one commit per step and messages that name the step.
2. Build and run the relevant test suite, and add the tests you promised.
3. Sync (**Start**, point 2), and re-test if the integration branch moved.
4. If the batch needs an environment, start it in the background, using your ports and DB, and record which processes you started.
   - Don't commit test-only config the repo doesn't already track.
   - Seed the test data the checks need.
   - Put test credentials in the project's seed or example-config files, not in chat.
5. For a visual batch, take the screenshots on this exact sha (`protocol.md`).
6. Send `[READY vN]` with:
   - branch and HEAD sha
   - test results for this sha: the command, the counts, and any failures in full. The conductor relies on these instead of re-running your tests.
   - your screenshots folder, and each criterion mapped to its shot path(s); or, for a tests-only batch, "tests only: no screenshots" and the tests that cover it
   - the environment: URL and port, how to log in or get test data, which processes are running
   - what to check, per criterion
   - deviations from the plan (there should be none; changes go through `[PLAN]`) and known limitations

Keep the environment running from `[READY]` until `[CLEANUP]`. Both the conductor and the user test in it.

## Conduct your batch

If the batch turns out longer or more complex than planned, or would go faster in parallel, you may conduct it instead of building it yourself:
- Propose it to the user while planning, as a grilling question. Their yes counts as asking for conduct, and your plan lists the sub-batches for the conductor's review.
- After `[GO]`, follow conduct's `SKILL.md` (in this folder) for your batch. Your branch is the integration branch, your plan's sub-batches are its approved batches, your screenshots subfolder is the run folder, and sub-workers split your ports, DB suffix and container prefix.
- Upward you're still a worker: send `[READY]` once every sub-batch is merged into your branch.

## Issues, user comments, sync

- **`[ISSUES rN]`**, including items marked `(from user)`:
  1. Reproduce each item, fix it, and add a test where it makes sense. Ask the user only when a fix needs a product decision, as a grilling-style question (one at a time, recommendation first).
  2. Commit and re-test. Restart the environment if needed.
  3. For a visual batch, take new screenshots of the fixed items.
  4. Send `[READY vN+1]` with a line per item: `rN.1 — fixed in <sha>: …`.

  If you think an item isn't a bug, say why and leave it unchanged.
- **The user's comments given here** (the user reviews before anything is merged): number them `u.1`, `u.2`, …. Raise any you'd push back on with the user as a grilling-style question. Handle them like issues, and list them in the next `[READY]`.
- **`[SYNC]`**: merge the integration branch into yours with the **`gitsync` skill** (`--local`), keeping the intent of both batches. If it's unclear which behaviour is right, ask the user. Restart the environment, and send `[SYNCED]` with the new sha and the sync report.
- **Blocked** (you need something outside your batch, a dependency is missing, or the environment has a problem you can't fix): send `[BLOCKED]` with what you need and why, then stop and hand back.

## Cleanup

When `[CLEANUP]` arrives, run the cleanup skill as the message says (`--from-parent`). It stops your environment, drops your test DBs, deletes your branch, sends the conductor its report as `[CLEANED]`, schedules your worktree's removal and archives this session.

During cleanup, the base branch is the **integration branch**, not the repo default. Your commits are merged there and are deliberately never pushed. If `git merge-base --is-ancestor HEAD <integration>` passes, delete the branch without asking.
