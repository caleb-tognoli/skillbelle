---
name: loadgate
description: Machine-wide queue for resource-heavy work.
compatibility: Node.js 18+. Live CPU and RAM readings on any OS; live GPU and disk readings on Windows only (elsewhere those count declared demand only). Keeping the machine awake needs PowerShell on Windows, caffeinate on macOS, systemd-inhibit on Linux; without it, everything else still works.
---

# loadgate: one queue for the machine's heavy work

All sessions and projects on the machine share one queue. Work starts at once when nothing gated is running; otherwise it joins when its declared demand fits beside what's running and the live load allows. Higher priority goes first, then first come, first served, with limited backfill: a request that fits may start before one that doesn't fit yet if it should end before that one can start, or by using one of its pass-overs.

**Gate** anything that loads the machine (several cores, GBs of RAM, GPU, heavy disk) for more than a moment: if you'd run it in the background or give it a longer-than-default timeout, gate it. Judge the whole command: a quick test run that builds first counts as long.

## Run it

```
node "<skill>/loadgate.mjs" run --as <preset> --est <minutes> --label "<what it is>" -- <program> <args>
```

- Arguments after `--` are passed on exactly; quote them for your own shell as usual. For shell syntax (`&&`, pipes, redirects), pass the whole line as **one** quoted argument (cmd on Windows, sh elsewhere); for PowerShell, `-- pwsh -NoProfile -Command "…"`.
- Output and exit code pass through; the gate's own lines start with `loadgate:` on stderr.
- **Run it in the background whenever it may wait**, and don't poll: you're woken when it finishes. `--max-wait <min>` gives up with exit code 75.
- **A run far past its estimate is stopped** with everything it started, exit code 124: after 4 times its estimate but at least 10 minutes more, or after 4 hours without an estimate. Pass `--timeout <min>` when a healthy run may take longer.
- **A run the user cancels**, waiting or running, exits with 77: don't run it again unless they ask.
- `--as` (default `mid`): pick by how much this command loads the machine in this project, not by its kind; a test run can be any of the first three.

  | preset | CPU % | RAM GB | GPU % | disk % | for |
  |---|---|---|---|---|---|
  | `low` | 20 | 1 | 0 | 10 | one or two cores: a small project, a run limited to few threads, starting a light host |
  | `mid` | 40 | 1.5 | 0 | 20 | several cores: one project's build or tests, a browser run |
  | `high` | 75 | 2.5 | 0 | 30 | most cores: a whole solution, a full parallel suite |
  | `gpu` | 20 | 2 | 80 | 10 | rendering, image or model work |
  | `disk` | 10 | 1 | 0 | 70 | restores, imports, big downloads or copies |

- `--cpu <%> --ram <GB> --gpu <%> --disk <%>` override single values when you know better, such as a thread limit you set, or `--gpu 30` for a browser run.
- `--exclusive`: for benchmarks and timing runs; nothing runs beside it.
- `--est <minutes>`: always pass a quick guess; don't look anything up. It counts only the first time: once the same command has run in the same folder of the project, in any worktree, the median of its last runs replaces it. The start line says which estimate was used. For a run you know will be far slower than before, such as a cold build, pass `--timeout`.
- `--label`: what others see in the queue (`B3 full tests`).
- `--priority <n>`: any whole number, default 0; higher goes first. Above 0 only for work other sessions are blocked on (`10`) or when the user says so; below 0 for work that can wait.
- `--pass-overs <n>|null`: how many requests behind this one in the queue may start before it while it doesn't fit (default 3). `0` lets none through, `null` any number: pass it for batches that can wait as long as needed. Higher-priority requests never count, nor do those that should end before this one can start (their estimate × 1.5 + 1 minute), so these pass even at `0`.
- `--until port:<n>|url:<url>|log:<text>`: for a long-running host. The gate holds the slot only while it starts, then returns and leaves it running, printing its pid. Its output goes to `--log <file>` (your scratch directory); `--ready-timeout <min>` defaults to the stop limit above. Start it in the background, and stop its whole process tree yourself when you're done.

- **Inside a gated run**, a second `run` starts at once in the outer run's slot. `--until`, `--ready-timeout`, `--log` and `--timeout` work as usual; the options for demand and queueing are ignored, and it says so. A host started there outlives the outer run.

## Sleep

While anything gated runs or waits, and for a minute after, loadgate keeps a machine on mains power from going to sleep by itself; the screen may still turn off. `status` says whether it does. It doesn't on battery, or with `config --set keepAwake=false`, and a lid or power button set to sleep still sleeps the machine. Time asleep counts towards no limit or estimate. An exclusive run that the machine slept through exits with 76: its measurements are worthless, so run it again.

## The queue

When the user invokes this skill without arguments or asks about the queue, run `page` and reply with the printed link and summary. It's a live page of the queue, where the user can also change and cancel requests, for browsers on this machine only; its server ends by itself an hour after the page was last open. If the user's browser is on another machine, run `status` and put the queue in your reply instead. Otherwise run `status --mine` only before you report a wait, not in a loop. `>` marks this session's requests; `+` after a time means it may be later.

`set <id>...` changes this session's requests (ids are in `status`), which keep their place:

- **When a figure, estimate or label turns out wrong, correct it with `set` instead of queueing again**, waiting or running: `--as`, `--cpu`, `--ram`, `--gpu`, `--disk`, `--est`, `--label` as in `run`. `--as` resets all four figures; exclusive requests have none. An estimate set here wins over earlier runs and counts from the start of the run; the stop limit follows it unless `--timeout` was given, but never drops for running work.
- `--priority <n> --pass-overs <n>|null` re-ranks waiting ones.
- `--timeout <min>` moves the stop limit.

`cancel <id>...` drops waiting requests and stops running ones. Add `--any` to either for another session's only when the user asks.

## Machine config

The first request on a machine writes `loadgate/config.json` in the skillbelle folder (`$SKILLBELLE_HOME`, else `~/skillbelle/`) and prints its path: tell the user once. `config` shows it, `config --set <key>=<value>` changes it (`capacity.ram=12`, `presets.high.ram=4`, `stopAfter.timesEstimate=6`), `config --reset` detects again. Leave the rest of that folder to the script.
