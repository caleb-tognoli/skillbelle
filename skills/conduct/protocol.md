# conduct: shared protocol

Read by both sides: the conductor (`SKILL.md`) and every worker (`worker.md`).

## Messages

Every message starts with one of these tags and goes to the other session by its id, with the environment's session-messaging tool (or the user pastes it across).

| Tag | From | Meaning |
|---|---|---|
| `[PLAN vN]` | worker | The full plan. From v2 on, also how each review comment was resolved. |
| `[REVIEW rN]` | conductor | Numbered comments, resolved by the worker with the user. |
| `[GO]` | conductor | Plan approved; notes sent with it are part of it. |
| `[READY vN]` | worker | Implemented, committed, synced and tested, with the handover. |
| `[ISSUES rN]` | conductor | Numbered problems; `(from user)` marks the user's. |
| `[SYNC]` / `[SYNCED]` | conductor / worker | Merge the integration branch in and re-test / the new sha and results. |
| `[BLOCKED]` | worker | Needs a decision, or something outside its batch. |
| `[CLEANUP]` / `[CLEANED]` | conductor / worker | Branch merged, run `cleanup --from-parent` / its report. |

Comments and issues are numbered `rN.1`, `rN.2`, …; ones the user gives in a worker session `u.1`, `u.2`, ….

## Heavy work

Both sides run all heavy work (builds, test suites, hosts, screenshot runs) through the **`loadgate` skill**, labelled with the batch (`B3: full tests`, `conductor: …`). The conductor's post-merge checks are `--priority 10`.

**Hosts live for one run**: whoever starts a host (app, server, container, emulator) stops it when the run that needed it ends, also after `[READY]`. Stop it without deleting its data.

## Verification mode

Every plan declares one:
- **visual**: anything a user can see or click changes. It has to be seen working in the running app, with screenshots.
- **tests only**: internals that tests fully cover. `[READY]` and the conductor's summary still say "tests only: no screenshots" and name the tests.

## Screenshots (visual only)

- On disk, taken with the **`screenshots` skill**. One that only shows up in the conversation doesn't count.
- The conductor names one run topic for the plan; each worker shoots into its own subfolder (`--topic <run>/<batch-name>`), the conductor's extras into another.
- The worker's set is the record: at least one shot per acceptance criterion a user can see, mapped in `[READY]`. A criterion without a shot is unchecked. The conductor checks that set and adds shots only for what it doesn't show: issues, unplanned edge cases, interplay with merged batches.
