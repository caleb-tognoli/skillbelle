# conduct — shared protocol

> Internal to the conduct skill, not a skill itself. Both sides read it: the conductor (`SKILL.md`) and every worker (`worker.md`).

## Messages

Every message between the conductor and a worker starts with one of these tags. Each side sends it to the other session by its session id, using the environment's session-messaging tool (or, if there is none, the user pastes it across).

| Tag | Direction | Meaning |
|---|---|---|
| `[PLAN vN]` | worker → conductor | Full plan, version N. From v2 on, it also says how each review comment was resolved. |
| `[REVIEW rN]` | conductor → worker | Numbered review comments, round N. The worker resolves them with the user. |
| `[GO]` | conductor → worker | Plan approved. Any notes sent with it are part of the plan. |
| `[READY vN]` | worker → conductor | Implemented, committed, synced and tested. Carries the handover. |
| `[ISSUES rN]` | conductor → worker | Numbered problems, round N. Items marked `(from user)` come from the user. |
| `[SYNC]` | conductor → worker | Merge the integration branch in, re-test, then reply `[SYNCED]`. |
| `[SYNCED]` | worker → conductor | The new HEAD sha and test results. |
| `[BLOCKED]` | worker → conductor | The worker needs a decision, or something outside its batch. |
| `[CLEANUP]` | conductor → worker | Branch merged; run `cleanup --from-parent`. |
| `[CLEANED]` | worker → conductor | Cleanup report, sent right before the worker archives itself. |

Item numbers:
- review comments and issues: `rN.1`, `rN.2`, …
- comments the user gives directly in a worker session: `u.1`, `u.2`, …

## Heavy work

Conductor and workers share one machine, so both run all heavy work (builds, test suites, hosts, screenshot runs, timed runs) through the **`loadgate` skill**, whether or not the user's own instructions ask for it. Label requests with the batch (`B3: full tests`; the conductor uses `conductor: …`). The conductor's post-merge checks are `--urgent`, since waiting workers depend on them.

## Verification mode

Every plan declares one of two modes:

- **visual**: anything a user can see or click changes (UI, screens, flows, generated pages, emails, reports). It has to be seen working in the running app, and it needs screenshots.
- **tests only**: internals that unit or integration tests fully cover (refactors, services, data access, tested APIs). No screenshots. Both `[READY]` and the conductor's summary still say "tests only: no screenshots" and name the tests that cover it, so it's never skipped silently.

## Screenshots (visual only)

- **Files on disk.**
  - A screenshot that only shows up inside the conversation (from a built-in browser or preview tool) isn't saved anywhere, so it doesn't count.
  - Take them with the **`screenshots` skill**: a scenario file in your scratch directory (never in the repo), run by the shared runner `shots.mjs` in that skill's folder. It handles clicks, sign-in as the seed admin, waits, clips and frame strips, and it never leaves a headless browser running. Don't write your own browser launcher or copy the runner.
  - Check that the files exist and aren't empty, and look at them before you cite them.
- **Where.** Everything goes in the project's folder in the screenshots home, both defined by the `screenshots` skill (`screenshots/<project>/` in the skillbelle folder: `$SKILLBELLE_HOME/screenshots/<project>/`, else `~/skillbelle/screenshots/<project>/`; that skill says how to find or create the project folder).
  - The conductor creates one run folder for the plan in the project folder, with a descriptive slug.
  - Each worker creates its own descriptively named subfolder in it (e.g. `grid-paging-sorting`) and lays it out however suits the batch: per feature, viewport sizes. Before/after pairs are composed into single side-by-side images as the `screenshots` skill describes, never split into `before/` and `after/` folders.
  - The conductor's extra shots go in its own subfolder.
  - Nobody writes in `_done/` or in another session's folder. At the end, the conductor's `cleanup` moves the whole run folder into `_done/`; workers leave their subfolders where they are.
- **Names** say what each shot shows.
- **Coverage.**
  - The worker's set is the record of the batch: at least one shot per acceptance criterion a user can see. Its `[READY]` maps each criterion to its shot path(s), so a criterion without a shot counts as unchecked.
  - The conductor checks that set instead of re-shooting it. It saves shots only for what the set doesn't show: evidence for issues, edge cases the plan didn't list, and how the batch interacts with batches already merged.
- **After fixes**, add new shots. Don't overwrite ones the conductor or the user may already have looked at.
- **No secrets or real personal data** in shots.
