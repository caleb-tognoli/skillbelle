---
name: cleanup
description: Make the current agent session clean up after itself and close - stop every process it started, delete probe files, throwaway projects and test databases it created, delete its own worktree and branch, have the sub-sessions it started do the same, then archive the session. Use only when the user explicitly asks to run cleanup, or when the parent session that started this one asks for it. Never run it on your own initiative.
---

# cleanup — leave no trace, then archive

Run this when the session's work is done. The goal: after it finishes, nothing this session created is left behind except what the user wants to keep (commits that were pushed or merged, pull requests, deliverables they asked for).

Options the request may carry:
- `--force` — don't stop to ask about uncommitted changes or unpushed commits; discard them.
- `--from-parent` — the session that started this one asked for the cleanup. Do every step **except** archiving yourself (step 7); the parent archives you once you report back.

## Ground rules

- **Only remove what THIS session created.** Your evidence is this session's history (commands you ran, files you wrote, processes you launched, databases you created) and whatever session metadata your environment exposes. If you can't tell whether something is yours, leave it and list it in the report.
- Never touch the user's own terminals, the default/base branch, files that existed before the session, or shared/production databases.
- Things that cannot be recovered and weren't clearly throwaway (uncommitted edits, commits that have not landed anywhere — see step 5.1; a squash-merged branch HAS landed — remote branches) need one confirmation from the user, all batched into a single question, unless `--force` was passed.
- Keep a running list of what you removed, what you skipped and why; it becomes the final report.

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
5. Carry on with steps 3–6 for yourself while they work. Don't poll them.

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
- Kept on purpose: deliverables the user asked for, committed work, and anything listed in step 6.
- **Never delete anything in the skillbelle folder** (`$SKILLBELLE_HOME`, else `~/skillbelle/`), e.g. the screenshots the `screenshots` skill saved under `screenshots/` or the ideas boards under `ideas/`. Skills put files there for the user to keep; they are not probe files.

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
   - **Worktree your environment created for this session**: you can't delete it from inside (on Windows your own session process keeps the folder locked), and archiving doesn't reliably delete it either: the Claude desktop app parks clean archived worktrees in a reuse pool for later sessions. So leave it for now, make sure it's clean (`git status` empty), and remove it in step 7 with `remove-after-exit.ps1` in this skill's folder, which runs outside the session and deletes the folder once the session process has exited.
   - **With `--from-parent`**: leave it clean; the parent removes it after archiving you (step 7.2).
   - **Worktree you made yourself** that you are not currently in: `git -C <main-checkout> worktree remove --force <path>` then `git worktree prune`. If you are in it, move out first.

## 6. Report

Write a short report: removed (processes, files, projects, DBs, branch/worktree), skipped and why, and anything the user still needs to handle (remote sub-sessions, kept branches with open PRs, things you weren't sure were yours).

- With `--from-parent`: stop here with that report. Do not archive yourself.
- Otherwise continue to step 7.

## 7. Wait for sub-sessions, then archive

1. If any child from step 2 hasn't reported back yet, say in one line which ones you're waiting on and stop. Resume here when they report (these instructions still apply).
2. When every child has reported: read each report, then archive each child (reason: "cleanup"). Once a child is archived its process is gone, so remove its worktree (its `cwd` from the session list) right away, unless it shares a worktree with a session that is still live:
   ```
   pwsh -NoProfile -File "<this skill's folder>/remove-after-exit.ps1" -Worktree <child-worktree> -Now [-Branch <child-branch>] [-Force]
   ```
   Pass `-Branch` if the child's branch still exists and passes the same safety checks as step 5 (run `landed.ps1` with your own branch among the targets, since children usually land in your branch). Pass `-Force` only if the user confirmed discarding the child's uncommitted changes or `--force` was passed; without it a dirty worktree is skipped. The script prints nothing on success; its log is `%TEMP%\skillbelle-cleanup\<folder>.log` — read it and put the outcome in the report.
3. Fold the children's reports into yours and give the final report to the user **before** archiving — the conversation ends with it.
4. If your environment created your worktree (step 5.5), schedule its removal right before archiving:
   ```
   pwsh -NoProfile -File "<this skill's folder>/remove-after-exit.ps1" -Worktree <your-worktree> [-Branch <branch>] [-Force]
   ```
   It starts a detached helper outside your process tree and returns at once. The helper waits for this session's process to exit, kills leftover processes still running from the worktree, removes the worktree with `git worktree remove` (falling back to deleting the folder) and prunes. Pass `-Branch` only if step 5 decided the branch goes but it still exists. Pass `-Force` only if the user confirmed discarding or `--force` was passed. If archiving is refused the session never exits, and after an hour the helper gives up without removing anything. Mention the log path (`%TEMP%\skillbelle-cleanup\<folder>.log`) in the final report. Windows only; on macOS/Linux nothing locks the folder, so just run `git -C <main-checkout> worktree remove --force <worktree>` before archiving.
5. Archive this session (reason: "cleanup complete"). If your environment can't, or refuses (still busy, pinned, a child still working), tell the user exactly why and what to do.
