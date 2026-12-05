# conduct — grouping steps into batches

> Read by the conductor during **Plan batches**.

For each step, note what it touches: files and folders, DB schema and migrations, shared config, public interfaces, and the area of the app.

## Batches (one worker each)

A worker costs the user a planning Q&A, a review loop, a test environment and a merge, so put steps in the same batch by default.

**Same batch** when any of these hold:
- they touch the same files, classes or method regions, so they'd be serialized anyway
- they form a dependency chain and the later step is small
- they're small steps in the same area (feature, layer, screen), so one plan and one test pass cover them
- they share setup: a migration, seed data, a test environment, a new dependency

**Separate batches** only when the split buys something:
- they're independent, each is substantial, and running them in parallel saves real time
- together they'd be too big for one plan that can be reviewed and tested in one sitting
- they need unrelated decisions from the user that would muddle one Q&A

When in doubt, batch. If the plan's steps are already sized for one implementer each, map them 1:1. Merge two of them only if both are tiny and in the same area.

## Running in parallel

Two batches can run in parallel only if all of these hold:
- neither needs the other's result
- they share no files, no migrations and no shared config (DI registration, routing, appsettings)
- neither changes an interface the other uses

If they can't, the later one **waits on** the earlier one. There's no cap on how many workers run at once. A batch starts as soon as every batch it waits on is merged, so its worktree includes the merged work.

## Resources

Give each worker its own port block (e.g. base + 10×n), DB name suffix (`_b<n>`) and container prefix, so parallel test environments can't collide.
