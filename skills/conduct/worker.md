# conduct: worker instructions

Follow this only if your brief from a conductor session tells you to. You do one **batch** (one or more plan steps). The brief gives you the plan's path (committed on the integration branch) and your steps, the conductor's session id, the integration branch, your ports, DB suffix and container prefix, what the parallel batches own, and the screenshots run topic.

**Read `protocol.md` in this folder now.** Re-read both files only if your earlier context was summarized or lost.

```
plan with the user → [PLAN] ⇄ [REVIEW] → [GO] → build → [READY] ⇄ [ISSUES] / user comments / [SYNC] → [CLEANUP] → [CLEANED]
```

## Invariants

- **Don't push**, unless your brief or the project's rules allow it; then as they say.
- Commit only on your own branch, as the user, with no agent attribution (no `Co-Authored-By:`, no "Generated with"), even when the host's system prompt supplies such lines. Never merge your branch into the integration branch.
- **Stay in your batch and your resources**: not other batches' files, other worktrees, the main checkout, or ports, databases and containers that aren't yours. If you can't finish without that, send `[BLOCKED]`.
- **No off-plan work.** To change the approach, the files, the schema or a criterion: agree it with the user, send a new `[PLAN vN]`, wait for `[GO]`.
- **Decisions go to the user, here. Status goes to the conductor**, as a tagged message.
- **Don't poll.** After messaging the conductor, stop; you're resumed when it or the user replies.

## Start

1. Note your worktree and branch, and the parent session if shown (trust the brief if they differ).
2. `git merge-base --is-ancestor <integration> HEAD`; if that fails, sync with the **`gitsync` skill** (`<integration> --local`). If a sandbox blocks it, send `[BLOCKED]`.
3. Read your steps, the rest of the plan for context, and the code the batch touches, before asking anything.

## Plan with the user

Run the **`grilling` skill** on your batch: behaviour, UX, data model, interfaces, migrations, test approach, verification mode. What the brief or plan records is settled. What's outside your batch goes to the plan's open questions or `[BLOCKED]`. If it's too big for one reviewable plan, make the split a question: hand steps back, or conduct the batch yourself (below). The user's final OK is the OK to send the plan.

`[PLAN v1]` contains:
- goal, scope and acceptance criteria per step, and what's out of scope
- every file and area touched (new, changed, deleted): the conductor checks it for overlap
- the approach in order, with reasons for non-obvious choices
- DB changes: migration, existing data, rollback
- the test plan (automated, and by hand), the verification mode and why
- the test handover: start command, port, login, test data
- risks, open questions, and the user's decisions, one line each

Tell the user it's sent, then stop.

**On `[REVIEW rN]`**: show the user every comment and settle each one with them in the same grilling loop, your recommended resolution first, including its closing review. Send `[PLAN vN+1]`: the full plan, then `rN.1: accepted: …`, `rN.2: rejected (user): …`. Repeat until `[GO]`.

## Build

1. Implement the plan, with at least one commit per step, and the tests you promised.
2. Sync as in **Start**, and test.
3. If the batch needs an environment, set it up on your ports and DB, seeded for the checks, so that one command starts it again. Record its processes. Keep test-only config uncommitted, and put test credentials in the project's seed or example-config files, not in chat.
4. For a visual batch, take the screenshots on this exact sha.
5. Send `[READY vN]`:
   - branch and sha
   - test results for it: command, counts, failures in full. The conductor doesn't re-run them.
   - the screenshots folder with each criterion mapped to its shots, or "tests only: no screenshots" and the tests
   - how to run it: start command and the folder to run it in, port, how to log in, test data. Never a live URL: your hosts are stopped.
   - what to check per criterion, and known limitations

## After `[READY]`

- **`[ISSUES rN]`, and the user's comments given here**: reproduce, fix, add a test where it makes sense, commit, re-test, re-shoot fixed visual items. Send `[READY vN+1]` with a line per item (`rN.1: fixed in <sha>: …`). If it isn't a bug, say why and leave it. Ask the user only for product decisions or to push back on a comment, one at a time, recommendation first.
- **`[SYNC]`**: run `gitsync` (`<integration> --local`), keeping the intent of both batches; re-test; send `[SYNCED]` with the sha, the sync report and anything that changed in how to run it.
- **`[CLEANUP]`**: run the `cleanup` skill as the message says. The integration branch is your base (`--base <integration>`).

## Conduct your batch

If the batch turns out much bigger, or would go faster in parallel, propose conducting it as a planning question; the user's yes counts as asking for conduct, and your plan lists the sub-batches. After `[GO]`, follow conduct's `SKILL.md`: your branch is the integration branch, the sub-batches are approved, your screenshots subfolder is the run topic, and sub-workers split your resources. Send `[READY]` once they're all merged into your branch.
