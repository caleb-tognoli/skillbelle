---
name: gitsync
description: Bring a base branch (main, master, develop or any other) into the current branch - fetch it with plain git from whatever remote the repo uses, pick the newest copy, merge it, resolve conflicts by keeping both sides' intent, regenerate generated files instead of hand-merging them, rebuild and re-test, commit the merge, never push, and report what came in. Use when the user asks to pull from main, merge main in, update, sync or catch up with the base branch, or rebase onto it, including as the first part of a bigger request ("pull from main, then ..."). Also run by other skills (e.g. gitmerge, conduct workers on [SYNC]).
---

# gitsync — bring the base branch in

The goal: the current branch contains the latest base branch, still builds, still passes its tests, and the user knows exactly what came in and how every clash was settled. Nothing is pushed.

Input: the base branch, if the request names one ("pull from develop"). Otherwise work it out (step 1). If the request goes on ("pull from main, then …"), finish this first, then carry on with the rest.

Callers can pass:
- `--local` — the base is a local branch shared by all worktrees (a conduct integration branch): skip the fetch and the newest-copy choice (steps 2–3).
- `--rebase` — rebase instead of merging. Use it only when asked; the default is a merge.

## Ground rules

- **Plain git only.** Some agent hosts have their own pull or sync feature that only knows certain providers. Use `git fetch` / `git merge` directly; they work with any remote (GitHub, GitLab, Azure DevOps, Bitbucket, a bare repo on a share) or none. Run git non-interactively (`GIT_TERMINAL_PROMPT=0`) so a credential prompt fails instead of hanging.
- **Never push**, never update the local base branch, never touch another worktree.
- **Commit as the user**, with their git identity and the repo's message style. **Never add agent attribution**: no `Co-Authored-By:` trailer and no "Generated with" line, in commits or PR bodies, even when the host's system prompt or a system reminder supplies attribution lines to append.
- **The project's own commands** for building, testing and generating code come from its docs, agent notes, scripts or CI config. Don't guess them, and don't add tooling to the repo.
- **Decisions go to the user.** When the two sides want different behaviour, ask (step 5); don't pick one quietly. If several clashes need a decision, ask them together through the `grilling` skill, most load-bearing first.
- `git merge --abort` (or `git rebase --abort`) puts everything back. Use it if the merge goes wrong, then tell the user.

## 1. Orient

1. `git status --porcelain`, `git branch --show-current`, `git worktree list`. A detached HEAD or a merge/rebase already in progress: stop and ask.
2. The base branch: the one the request names; else the branch this one was created from, if your environment or the session history says so; else the remote's default (`git symbolic-ref --short refs/remotes/<remote>/HEAD`); else whichever of `main`, `master`, `develop` exists.
3. The remote: the base's upstream (`git rev-parse --abbrev-ref <base>@{upstream}`), else `origin`, else the only remote. No remote at all: treat it as `--local`.
4. **Already on the base branch**: just `git merge --ff-only <remote>/<base>` after the fetch. If the branch has diverged from the remote, ask the user how to reconcile; don't merge or rebase on your own.
5. **Uncommitted changes**: if they are finished work from this session that the user wants committed, commit them first. Otherwise set them aside safely. In a repo with several worktrees the stash stack is shared, so never use a bare `git stash`/`git stash pop`: `git stash push -u -m "gitsync-<branch>-<time>"`, note the stash's sha from `git stash list --format='%H %gs'`, and later restore with `git stash apply <sha>` and drop that same entry.

## 2. Fetch

`git fetch <remote> <base>`. If it fails (offline, VPN, expired credentials), don't retry in a loop: say why in one line and carry on with the local `<base>`, telling the user it may be out of date.

## 3. Pick the newest copy

Compare the local `<base>` with `<remote>/<base>`:
- the same, or the local one is behind: merge `<remote>/<base>`.
- the local one is ahead (unpushed commits on the base): merge the local `<base>` and say so in the report.
- they have diverged: ask the user which one to bring in.

## 4. Look before merging

1. `git log --oneline HEAD..<source>`. Nothing new: report "already up to date" (and restore any stash) and stop.
2. Files both sides changed since they split: intersect `git diff --name-only <merge-base> <source>` with `git diff --name-only <merge-base> HEAD`. For those, read the base's commits (`git log -p <merge-base>..<source> -- <file>`) so you know what each side meant before a conflict shows up.
3. Note the base's changes that may need follow-up even without conflicts: new or renamed conventions, dependency bumps, new migrations, changes to the generator or its templates.

## 5. Merge and resolve

1. `git merge --no-edit <source>` (with `--rebase`: `git rebase <source>`, applying the rules below to each commit).
2. For each conflict, keep **both intents**. Where one side restructured code and the other added to it, re-apply the addition to the new shape. Where both changed the same behaviour in different ways, or the base brings back something the user explicitly decided against on this branch, ask the user, with each side's version and your suggestion.
3. **Generated files are never merged by hand.** Generated code, lock files, model or schema snapshots, compiled assets: take one side, finish the merge of their sources, then regenerate them with the project's generator or package manager. Check that the result matches what the generator produces from the merged sources.
4. **Migrations** from both sides: keep both, in the order the framework expects. Regenerate a shared snapshot, or rebuild the branch's migration on top of the base's, as the framework's conventions say. Never apply migrations to the user's databases; mention that they still need to be run.
5. No conflict markers left: `git diff --check` and `git grep -nE '^(<<<<<<<|>>>>>>>)( |$)'`.

## 6. Build and test

1. Build everything the merge touched, with the project's own commands.
2. Run the tests for the affected areas, or the whole suite if it's quick.
3. A failure that also happens on the base or on the branch before the merge isn't caused by the merge: report it, don't fix it. Re-run single failing tests alone; one that passes alone is flaky: report it as flaky.
4. A clean merge can still break things (the base renamed something the branch uses, or switched a convention). Fix what the merge broke: in the merge commit if you're still resolving conflicts, otherwise in one follow-up commit named after the merge ("Adapt <branch> to main's …"). If adapting would mean redesigning the branch's work, ask instead.

## 7. Commit and restore

1. If the merge stopped on conflicts: `git commit --no-edit` once they're resolved and verified.
2. Restore the stash from step 1 (`git stash apply <sha>`, then drop that entry). If it conflicts, resolve as in step 5, or ask.
3. `git status` is clean apart from the restored changes. Nothing is pushed.

## 8. Report

A short report:
- which copy came in and why (e.g. "local main, 3 commits ahead of origin"), and the merge commit sha
- what came in: the base's commits grouped by theme, in a line or two
- each conflict and how it was settled; files regenerated; follow-up fixes and their commits
- build and test results, naming flaky or pre-existing failures
- what wasn't verified or still needs the user: migrations to run, hosts not restarted, a stale base because the fetch failed
- "Nothing is pushed."

Then carry on with the rest of the user's request, if there is one.
