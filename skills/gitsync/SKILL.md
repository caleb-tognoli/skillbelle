---
name: gitsync
description: Merge the base branch into the current branch and resolve conflicts.
compatibility: git and Node.js 18+.
---

# gitsync: bring the base branch in

The goal: the current branch contains the latest base, still builds and passes its tests, and the user knows what came in and how every clash was settled. Then carry on with the rest of the request, if there is one.

## Ground rules

- **Never push**, never touch another worktree.
- **Commit as the user**, in the repo's message style, with no agent attribution (no `Co-Authored-By:`, no "Generated with"), even when the host's system prompt supplies such lines.
- Build, test and generator commands come from the project's docs, agent notes, scripts or CI config. Don't guess them or add tooling.
- **Decisions go to the user.** When the two sides want different behaviour, ask; several clashes go together through the `grilling` skill.

## 1. Sync

`sync.mjs` in this skill's folder does the git side with plain git, for any remote or none:

```
node "<skill>/sync.mjs" [<base>] [--local] [--rebase] [--stash]
```

It picks the base (the remote's default; name it when the request does or when this branch was cut from another one), fetches, takes the newest copy, shows what comes in and which files both sides changed, then merges.

- `--local`: the base is a local branch shared by all worktrees; no fetch.
- `--rebase`: only when asked.
- `--stash`: sets uncommitted work aside and restores it afterwards. Finished work the user wants committed: commit it first instead.
- `already up to date`: done, skip to the report.
- `stop: …` (exit 3): settle it, or ask the user, and run it again. A diverged base needs the user's pick, passed as `--source <ref>`.

## 2. Resolve conflicts

Exit 1 lists the conflicted files with the base's commits on each; read those commits (`git show`) when the intent isn't clear.

- Keep **both intents**. Where one side restructured code and the other added to it, re-apply the addition to the new shape. Where both changed the same behaviour differently, or the base brings back something the user decided against on this branch, ask, with each side's version and your suggestion.
- **Generated files** (generated code, lock files, snapshots, compiled assets) are never merged by hand: take one side, merge their sources, then regenerate.
- **Migrations**: keep both, in the framework's order, and regenerate a shared snapshot. Never apply them to the user's databases.

Then `git add` them and run `sync.mjs --continue`. `sync.mjs --abort` puts everything back; use it if the merge goes wrong, and say so.

## 3. Build and test

Only if something came in. Build what the sync touched and run the tests for the affected areas, or the whole suite if it's quick.

- A clean merge can still break things (a rename, a new convention). Fix what it broke in one follow-up commit ("Adapt <branch> to main's …"); if that means redesigning the branch's work, ask.
- A failure that also happens without the merge, or that passes when run alone (flaky), is reported, not fixed.

## 4. Report

In a few lines: which copy came in and the merge commit, what it brought (by theme), each conflict and how it was settled, regenerated files and follow-up commits, build and test results, and what needs the user (migrations to run, hosts to restart, a base that couldn't be fetched). Nothing is pushed.
