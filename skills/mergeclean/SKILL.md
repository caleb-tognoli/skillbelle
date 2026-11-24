---
name: mergeclean
description: End a session in one step - land the current branch on its base with the gitmerge skill (gitsync, then squash, rebase or merge, chosen from context or asked; --squash, --rebase, --merge, --confirm-message and --local are passed through), or, when the session worked on the base itself, commit its work there; and only if it landed, run the cleanup skill to settle loose ends, delete the branch and worktree, update the backlog and memory, and archive the session. If the landing stops or fails, nothing is cleaned up. Never pushes. Use when the user asks to merge and clean up, land this and close the session, or wrap up the session onto main. Running it counts as the user asking for cleanup; to land without cleaning up, use gitmerge instead.
---

# mergeclean — land the branch, then clean up

`gitmerge` followed by `cleanup`, with cleanup gated on the landing. Calling this skill is the user's explicit request for cleanup; calling `gitmerge` alone is how they skip it.

Parameters (all passed through):
- To `gitmerge`: `--squash` | `--rebase` | `--merge`, `--confirm-message`, `--local`, and the base branch if the request names one.
- To `cleanup`: `--force`.

## 1. Land

Run the **`gitmerge` skill** with the parameters it takes. Its questions (conflicts during the sync, then the strategy when in doubt, then the message with `--confirm-message`) come up as usual. Read the outcome from the first line of its report.

## 2. Clean up only if it landed

- `landed …` or `already landed`: go on to step 3.
- `committed on <base> …` or `already on <base>`: the session worked on the base itself, so its work is on the base now (or already was). Go on to step 3; that is not a reason to stop. Cleanup sees the base branch and leaves branch and worktree alone.
- Anything else (`not landed: …`, a stop for the user that isn't resolved, a failed verification): **don't run cleanup.** Say in one line why it stopped, and tell the user to run `mergeclean` again (or `cleanup` on its own) once it's sorted. Stop here; the branch, worktree and session stay as they are.

## 3. Clean up

Run the **`cleanup` skill**, passing `--force` if you got it. Its branch check (`landed.ps1`) recognises a squash, rebase or merge landing, so it deletes the branch without asking.

If cleanup's step 0 settles loose ends by fixing them now, those fixes are new commits on the branch and must land "the same way" as the rest: run `gitmerge` again with the strategy step 1 used (pass it explicitly so it doesn't ask again), then let cleanup carry on. A squash adds a second squash commit on top of the first. On the base itself, gitmerge just commits the fixes there.

## 4. Report

Cleanup's final report, headed by gitmerge's outcome line and its strategy and reason. Cleanup gives the report before it archives the session, so it's the last thing the user sees. Nothing is pushed.
