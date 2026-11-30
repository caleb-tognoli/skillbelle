---
name: cleanup
description: Make the current agent session clean up after itself and close - first settle loose ends (deferred work and missed fixes are either discussed and done now, or put on the project's backlog for later), then stop every process it started, delete probe files, throwaway projects and test databases it created, delete the temporary artifacts it published (asking the user when in doubt), move its screenshots folder into the project's _done folder, delete its own worktree and branch, have the sub-sessions it started do the same, bring the backlog items it worked on up to date and save what it learned to the project memory, then archive the session. Use only when the user explicitly asks to run cleanup (including through mergeclean), or when the parent session that started this one asks for it. Never run it on your own initiative.
---

# cleanup — leave no trace, then archive

Run this when the session's work is done. The goal: after it finishes, nothing this session created is left behind except what the user wants to keep (commits that were pushed or merged, pull requests, deliverables they asked for).

Options the request may carry:
- `--force` — don't stop to ask about uncommitted changes or unpushed commits; discard them.
- `--from-parent` — the session that started this one asked for the cleanup. Do every step **except** archiving yourself (step 8); the parent archives you once you report back.

## Ground rules

- **Only remove what THIS session created.** Your evidence is this session's history (commands you ran, files you wrote, processes you launched, databases you created) and whatever session metadata your environment exposes. If you can't tell whether something is yours, leave it and list it in the report.
- Never touch the user's own terminals, the default/base branch, files that existed before the session, or shared/production databases.
- Things that cannot be recovered and weren't clearly throwaway (uncommitted edits, commits that have not landed anywhere — see step 5.1; a squash-merged branch HAS landed — remote branches) need one confirmation from the user, all batched into a single question, unless `--force` was passed.
- Published artifacts (step 4) are the exception to `--force`: deleting one breaks its link for everyone and can't be undone, so one you're unsure about is always asked, never assumed.
- Keep a running list of what you removed, what you skipped and why; it becomes the final report.

## 0. Loose ends first

Before anything is stopped, deleted or checked for landing, ask yourself: **is there still something to do in this session?** Once the worktree and branch are gone, this session's knowledge of them goes too.

1. **Collect** them from this session's history (and from children's reports, if any arrived already):
   - work that was deferred: "later", "follow-up", "out of scope for now", "next step", a pending item on your task list, a step of the plan never done;
   - fixes that were missed: a bug or edge case you noticed but didn't fix, review findings not applied, a test you skipped or left failing, a warning you meant to come back to, a `TODO`/`FIXME` you added to the diff;
   - promises: anything you told the user you would do, or anything they asked for that isn't done.

   Skip what's already tracked somewhere else (an item on the project's backlog, an open issue or PR, a task another session owns) and say so in the report. If you find nothing, say "no loose ends" in the report and go on to step 1.
2. **Judge each one: now, or later?** Use what the user said in this conversation, and in earlier ones if your environment exposes them (notes, memory, previous sessions on the same work), as the main evidence of what they want.
   - **Now** when leaving it would break or degrade what this session delivered (a bug in the new code, a failing test or build, a security or data-loss risk), when the user asked for it to be part of this work or asked for it before finishing, or when it's a small fix to this session's own change that would otherwise be lost with the branch.
   - **Later** when the user already said "later" or "not now" about it, or it's new scope (a feature or improvement beyond the task), or it's sizable or in an unrelated area.
3. **Later items go on the project's backlog**, so they can be picked up afterwards (`backlog pick`). Use the board and the item file format from the `backlog` skill (its section 0 and its `format.md`; its `board.mjs next` gives the next free number). If the project has no board yet, create its folder, `README.md` and five status folders. Write each item to `1-new/` with the next free number and `scope: cleanup`. Fill `## Context` and `## Approach` from what this session learned: paths, functions, current behavior, why it was deferred. The file must stand on its own, because this session won't be around to explain it. Add the log line `<date> · new · deferred during cleanup of "<session title>": <why later>`. If a close item is already on the board, add what you know to that file instead (with a log line). List the numbers in the report.
4. **Now items are discussed before cleanup goes on.** Don't fix them silently, and don't drop them silently either. Put them all in one message, each with what it is, why it's "now", and what you propose to do:
   - to the **user** normally;
   - to the **parent session** with `--from-parent`: send them with `[BLOCKED]` (for a `conduct` worker) or a plain message, and wait for its answer. The parent decides, or asks the user.

   Then do what was decided. Fix it here, commit, and get it landed the same way as the rest of the work (with `--from-parent`, the parent re-merges it before you go on; when `mergeclean` started this cleanup, run `gitmerge` again with the same strategy). Or move it to the board as in item 3. Or drop it, and record that in the report. Continue with step 1 only when every now item is settled.

## 1. Learn who you are

1. If your environment exposes session details, note your session id, working directory, worktree path, branch, the repo's main checkout, and whether a parent session started you.
2. `git -C <cwd> rev-parse --show-toplevel`, `git worktree list`, `git branch --show-current` to confirm the worktree and branch on disk. Note the base branch (e.g. `main`/`master`/`develop`) and the repo's main checkout path.
3. Decide whether the worktree and branch are **yours**:
   - Yours: your environment created the worktree for this session, or you created it (`git worktree add` or a worktree tool), or you created the branch (`git checkout -b`, `git switch -c`).
   - Not yours: you were started inside another session's worktree, you're in the user's main checkout on a branch you didn't create, or the branch is the base/default branch. In that case skip step 5 entirely.

## 2. Sub-sessions first

Skip this step if you started no separate sessions. Sub-agents that ran inside your own work and already returned need nothing.

1. List the sessions this session started.
2. Skip any that were detached or handed over to the user as independent sessions (they're no longer yours), and any already archived.
3. Skip remote sessions that can't report back; list them in the report for the user to handle.
4. For each remaining child:
   - If it's busy, stop it.
   - Send it: `Run the cleanup skill now with "--from-parent"<, "--force" if you got it>. Clean up everything you and your own sub-sessions created, do NOT archive yourself, and finish with a short report of what you removed and skipped.`
   - Each child recurses into its own children the same way.
5. Carry on with steps 3–7 for yourself while they work. Don't poll them.

## 3. Stop everything you started

- Background shell jobs and file watchers you launched.
- Dev servers and browser previews you started, and browser tabs you opened.
- Terminals you opened (never ones the user opened).
- Detached processes you spawned yourself (`Start-Process`, `dotnet run`, `npm run dev`, `node`, `func start`, IIS Express, etc.): kill by the PID you recorded, otherwise find them by a command line pointing at your worktree or scratch paths:
  ```powershell
  Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*<worktree-or-scratch-path>*" -and $_.ProcessId -ne $PID } | Select-Object ProcessId, Name, CommandLine
  ```
  On macOS/Linux: `pgrep -af "<worktree-or-scratch-path>"`.
  Exclude the agent's own process and its shell. Kill the rest (`Stop-Process -Id <pid> -Force` / `kill <pid>`). Also run `dotnet build-server shutdown` if you built .NET code in the worktree (MSBuild nodes lock files and block worktree removal).
- Containers, volumes and networks you created (`docker ps -a`, `docker volume ls`, `docker network ls` — match names/labels from your history): `docker rm -f`, `docker volume rm`, `docker network rm`.
- Scheduled tasks or cron jobs you created in this session.

## 4. Delete probe files, throwaway projects and test databases

- **Probe/scratch files**: scripts, logs, dumps, stray screenshots (outside the skillbelle folder), test outputs, `.http` files, temp configs you wrote that aren't part of the deliverable. Check `git status --porcelain --untracked-files=all` in every repo you touched and cross-check each untracked path against your history. Also clear what you put in your scratch directory.
- **Throwaway projects**: anything you scaffolded only to try something out (`dotnet new`, `npm create`, sample repos you cloned, extracted archives). Delete the whole folder. If it was added to a `.sln`, `dotnet sln remove` it first.
- **Databases** you created for testing: SQL Server / LocalDB (`DROP DATABASE` after `ALTER DATABASE … SET SINGLE_USER WITH ROLLBACK IMMEDIATE`), SQLite/LiteDB files, Postgres/MySQL test DBs, docker-hosted DBs (covered in step 3). Only drop DBs whose creation is in your history; never one that existed before or whose name you're guessing.
- **Reverted edits**: if you modified tracked files outside your own worktree purely for probing (e.g. a debug line in the user's main checkout, a connection string), restore them with `git restore <path>` — only those exact files.
- **Published artifacts**: only if your environment can publish hosted pages or documents for the user (for example Artifacts in Claude Code, or docs created through a docs connector). Artifacts serve permanent work as well as throwaway work, so sort them with care:
  1. List the ones this session **created**, from the publish calls in your history (the environment's artifact listing helps with titles and links). One you only read, updated or republished was created elsewhere: leave it.
  2. Sort each one:
     - **Temporary**: made only to serve this session's work and of no use once it ends — a preview or probe of something you were testing, a page that showed the user an intermediate result or options while deciding, a draft replaced by a later artifact, one published only to try the artifact feature itself.
     - **Keep**: the user asked for it as a deliverable or said to keep it; it's meant for other people (a report, deck or doc to share, a page linked from a PR or a message); people come back to it (a dashboard, tracker, sign-up sheet, a page holding data or comments); it's pinned, shared, or edited by someone else.
     - **In doubt**: everything else, including any whose purpose you can't tell from the history.
  3. Delete the temporary ones with the environment's own delete action (it may ask the user to confirm each one; that's expected). Never delete a keep one.
  4. Ask the user about the in-doubt ones in one question — title, link and why you're unsure for each — combined with any other confirmation this cleanup needs. Delete only those the user names; with no clear answer, keep them. `--force` doesn't change this.
  5. With `--from-parent`: delete the temporary ones, but don't ask the user yourself; list the in-doubt ones (title, link, why) in your report, and the parent asks for you (step 8.3).
  6. Report what you deleted by title, and the link of each one you kept.
- Kept on purpose: deliverables the user asked for, committed work, and anything listed in step 7.
- **Never delete anything in the skillbelle folder** (`$SKILLBELLE_HOME`, else `~/skillbelle/`), e.g. the screenshots the `screenshots` skill saved under `screenshots/` or the backlog boards under `backlog/`. Skills put files there for the user to keep; they are not probe files.
- **File your screenshots folder under `_done/`**, if this session has one: the topic folder it created in the project's folder in the screenshots home (`screenshots/<project>/<topic>/`, see the `screenshots` skill), or, for a `conduct` orchestrator, its run folder.
  - Move it whole into that project folder's `_done/` (create `_done/` if it's missing), keeping its name; if `_done/` already has a folder of that name, add `-2`, `-3`, ….
  - Only a folder whose creation is in your history. A topic folder you only added shots to was created by another session: leave it. Never move the project folder, its `README.md`, or anything already in `_done/`.
  - With `--from-parent`, skip this when your folder sits inside the parent's folder (a `conduct` worker's subfolder of the run folder): the parent moves the whole run folder with it.
  - Moving is all: never delete, rename or rewrite shots. Give the new full path in the report.

## 5. Delete your worktree and branch (only if yours, see step 1)

1. Check for work that would be lost:
   - `git status --porcelain` (uncommitted changes — probe files from step 4 are already gone, so anything left is real).
   - **Has the branch's work already landed?** Session work is often brought in with a **squash merge**, so "commits not on base" is NOT evidence of unsaved work. Check before ever asking:
     1. `git fetch origin --prune` (ignore failure — then use local refs only).
     2. Collect the targets: the base branch locally and as `origin/<base>`; if a parent session started you, the parent's branch (e.g. a conduct orchestrator merges workers into its own branch, not main); and the branch yours was created from, if different.
     3. Run the checker `landed.ps1` in this skill's folder (PowerShell 7). It tests ancestor merge / fast-forward, rebase or cherry-pick, squash merge, and "content already there" for squashes touched up afterwards:
        ```
        pwsh -NoProfile -File "<this skill's folder>/landed.ps1" -Repo <main-checkout> -Branch <branch> -Targets <base>,origin/<base>,<parent-branch>
        ```
        Exit 0 = landed in at least one target: the commits are safe, delete the branch **without asking** and name the target and method in the report.
     4. Also counts as landed: a merged PR from this branch whose head is your branch tip (`gh pr list --head <branch> --state merged --json number,headRefOid`).
     5. If it hasn't landed but the target's checkout has your changes staged/uncommitted (a `git merge --squash` the user hasn't committed yet), don't ask: keep the branch and say so in the report.
   - Any open PR from this branch (`gh pr list --head <branch> --state open`).

   If there's an open PR, **keep the remote branch** and say so. Only if work is genuinely not landed (or there are uncommitted changes) and no `--force`, ask the user once (discard / push first / keep the branch), quoting the checker's output so they see what's missing (e.g. "1 of 4 files differ from main: src/x.cs").
2. Free the branch: `git checkout --detach` (inside the worktree), or, in the user's main checkout, switch back to the branch that was checked out before you created yours.
3. `git branch -D <branch>`, then confirm it's gone (`git branch --list <branch>` prints nothing). The app keeps session branches on archive, so a branch you don't delete here stays forever.
4. Remote branch: delete (`git push origin --delete <branch>`) only if you created it, it has no open PR, and it landed (step 5.1) or the user confirmed.
5. The worktree directory:
   - **Worktree your environment created for this session**: you can't delete it from inside (on Windows your own session process keeps the folder locked), and archiving doesn't reliably delete it either: the Claude desktop app parks clean archived worktrees in a reuse pool for later sessions. So leave it for now, make sure it's clean (`git status` empty), and remove it in step 8 with `remove-after-exit.ps1` in this skill's folder, which runs outside the session and deletes the folder once the session process has exited.
   - **With `--from-parent`**: leave it clean; the parent removes it after archiving you (step 8.2).
   - **Worktree you made yourself** that you are not currently in: `git -C <main-checkout> worktree remove --force <path>` then `git worktree prune`. If you are in it, move out first.

## 6. Update the backlog and the project memory

This session's history is the only record of what it learned, and archiving ends it. Save what the next session would need.

**Backlog**: only if the project already has a board (find it as in the `backlog` skill, section 0; don't create one here, step 0 does that only for deferred items).

1. Find the items this session worked on: items the user asked to build, plan or think through by number, items you moved, and open items whose work this session did without naming them (match their `title` and `where` against what you changed).
2. Bring each one up to date with the lifecycle in the `backlog` skill (section 9), from where its work ended up in step 5:
   - landed (step 5.1), or its PR merged → `4-done` with `ref` (the merge commit, commit hash or PR link); note under `## Approach` anything built differently than it planned.
   - open PR → stays in `3-in-progress`, with the PR link in a log line.
   - started but not finished → stays in `3-in-progress`. Write into the file what's done, what's left and where the work is (the kept branch, or that it was discarded): nobody can ask this session later.
   - discarded with nothing landed → back to `1-new`, saying so in a log line.
   - the user decided against it → `5-rejected`, with their words in the log line.
   - decisions made with the user about it → its `## Decisions` section.

   Each change gets a `## Log` line and bumps `updated`. Leave items that are already up to date.
3. If the parent manages these items' status (a `conduct` orchestrator moves them itself when it merges), leave the status alone and only add what you learned to their files.

**Project memory**: only if your environment gives the agent a persistent memory for this project (for example Claude Code's auto memory). If it has none, skip this; don't create one, and don't edit repo files such as `CLAUDE.md` or `AGENTS.md` for it.

1. Look back over the session for what a future session on this project would want to know and can't get from the code, the git history or the backlog:
   - how the user wants to work: corrections they made, preferences, approaches they confirmed;
   - how the project really runs: build, test and run commands, setup steps, environment quirks and workarounds that took figuring out;
   - decisions and constraints with their reasons, ongoing goals, deadlines (as absolute dates);
   - pointers to outside resources (dashboards, tickets, docs, environments).

   Skip what the code, git or the backlog already records, what only mattered to this session, and secrets.
2. Read the existing memory first. Update the entry that already covers a fact instead of adding a duplicate, and fix or delete entries this session proved wrong or stale.
3. Write it the way that memory system expects (its file format, index, size limits). Re-read right before writing: sibling sessions may be cleaning up at the same time.
4. Don't ask the user first; the report lists what you saved, changed and deleted.

## 7. Report

Write a short report: loose ends from step 0 (fixed now, deferred to the board with their numbers, dropped, or "no loose ends"), backlog items updated in step 6 (`#3 → Done`) and memory saved, changed or deleted (or "nothing for memory"), removed (processes, files, projects, DBs, artifacts, branch/worktree), artifacts kept (with links), the screenshots folder filed under `_done/` (its new path), skipped and why, and anything the user still needs to handle (remote sub-sessions, kept branches with open PRs, things you weren't sure were yours).

- With `--from-parent`: stop here with that report. Do not archive yourself.
- Otherwise continue to step 8.

## 8. Wait for sub-sessions, then archive

1. If any child from step 2 hasn't reported back yet, say in one line which ones you're waiting on and stop. Resume here when they report (these instructions still apply).
2. When every child has reported: read each report, then archive each child (reason: "cleanup"). Once a child is archived its process is gone, so remove its worktree (its `cwd` from the session list) right away, unless it shares a worktree with a session that is still live:
   ```
   pwsh -NoProfile -File "<this skill's folder>/remove-after-exit.ps1" -Worktree <child-worktree> -Now [-Branch <child-branch>] [-Force]
   ```
   Pass `-Branch` if the child's branch still exists and passes the same safety checks as step 5 (run `landed.ps1` with your own branch among the targets, since children usually land in your branch). Pass `-Force` only if the user confirmed discarding the child's uncommitted changes or `--force` was passed; without it a dirty worktree is skipped. The script prints nothing on success; its log is `%TEMP%\skillbelle-cleanup\<folder>.log` — read it and put the outcome in the report.
3. If the children's reports list in-doubt artifacts, ask the user about them in one question (step 4) and delete the ones they name. Then fold the children's reports into yours and give the final report to the user **before** archiving — the conversation ends with it.
4. If your environment created your worktree (step 5.5), schedule its removal right before archiving:
   ```
   pwsh -NoProfile -File "<this skill's folder>/remove-after-exit.ps1" -Worktree <your-worktree> [-Branch <branch>] [-Force]
   ```
   It starts a detached helper outside your process tree and returns at once. The helper waits for this session's process to exit, kills leftover processes still running from the worktree, removes the worktree with `git worktree remove` (falling back to deleting the folder) and prunes. Pass `-Branch` only if step 5 decided the branch goes but it still exists. Pass `-Force` only if the user confirmed discarding or `--force` was passed. If archiving is refused the session never exits, and after an hour the helper gives up without removing anything. Mention the log path (`%TEMP%\skillbelle-cleanup\<folder>.log`) in the final report. Windows only; on macOS/Linux nothing locks the folder, so just run `git -C <main-checkout> worktree remove --force <worktree>` before archiving.
5. Archive this session (reason: "cleanup complete"). If your environment can't, or refuses (still busy, pinned, a child still working), tell the user exactly why and what to do.
