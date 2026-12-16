---
name: loadgate
description: Machine-wide queue for resource-heavy work.
compatibility: Node.js 18+. Live CPU and RAM readings on any OS; live GPU and disk readings on Windows only (elsewhere those count declared demand only).
---

# loadgate: one queue for the machine's heavy work

All sessions and projects on the machine share one queue. Work starts at once when nothing gated is running; otherwise it joins when its declared demand fits beside what's running and the live load allows. Higher priority goes first, then first come, first served, with limited backfill.

**Gate** anything that loads the machine (several cores, GBs of RAM, GPU, heavy disk) for more than a moment: if you'd run it in the background or give it a longer-than-default timeout, gate it. Judge the whole command: a quick test run that builds first counts as long.

## Run it

```
node "<skill>/loadgate.mjs" run --as <preset> --est <minutes> --label "<what it is>" -- <program> <args>
```

- Arguments after `--` are passed on exactly; quote them for your own shell as usual. For shell syntax (`&&`, pipes, redirects), pass the whole line as **one** quoted argument (cmd on Windows, sh elsewhere); for PowerShell, `-- pwsh -NoProfile -Command "…"`.
- Output and exit code pass through; the gate's own lines start with `loadgate:` on stderr.
- **Run it in the background whenever it may wait**, and don't poll: you're woken when it finishes. `--max-wait <min>` gives up with exit code 75.
- `--as` (default `build`), overridden with `--cpu <%> --ram <GB> --gpu <%> --disk <%>` or `--exclusive`:

  | preset | CPU % | RAM GB | GPU % | disk % | for |
  |---|---|---|---|---|---|
  | `build` | 50 | 2 | 0 | 30 | compiles, bundling, packaging |
  | `test` | 40 | 1.5 | 0 | 20 | unit and integration suites |
  | `e2e` | 40 | 2.5 | 30 | 20 | browser and UI tests, screenshot runs |
  | `host` | 30 | 1.5 | 0 | 20 | starting a server, container or emulator (with `--until`) |
  | `gpu` | 20 | 2 | 80 | 10 | rendering, image or model work |
  | `io` | 10 | 1 | 0 | 70 | restores, imports, big downloads or copies |
  | `timed` | exclusive | | | | benchmarks and timing runs; nothing joins them |

- `--est <minutes>`: always pass it; you know whether this is a filtered run, a cold build or the full suite. If unsure, `history [<text>]` shows this project's recent runs, estimated and actual.
- `--label`: what others see in the queue (`B3 full tests`).
- `--priority <n>`: any whole number, default 0; higher goes first. Above 0 only for work other sessions are blocked on (`10`) or when the user says so; below 0 for work that can wait.
- `--pass-overs <n>|null`: how many requests behind this one in the queue may start before it while it doesn't fit (default 3). `0` lets none through, `null` any number: pass it for batches that can wait as long as needed. Higher-priority requests never count.
- `--until port:<n>|url:<url>|log:<text>`: for a long-running host. The gate holds the slot only while it starts, then returns and leaves it running, printing its pid. Its output goes to `--log <file>` (your scratch directory); `--ready-timeout <min>` defaults to 60. Start it in the background, and stop its whole process tree yourself when you're done.

## The queue

When the user invokes this skill without arguments or asks about the queue, run `status --md <scratch directory>/loadgate-status.md` (the system temp directory if you have none) and reply with a link to the file and the printed summary; don't retype the table. Otherwise run `status --mine` only before you report a wait, not in a loop. `>` marks this session's requests; `+` after a time means it may be later.

`set <id>... --priority <n> --pass-overs <n>|null` re-ranks this session's waiting requests (ids are in `status`). Add `--any` for another session's only when the user asks.

## Machine config

The first request on a machine writes `loadgate/config.json` in the skillbelle folder (`$SKILLBELLE_HOME`, else `~/skillbelle/`) and prints its path: tell the user once. `config` shows it, `config --set <key>=<value>` changes it (`capacity.ram=12`, `presets.build.ram=3`), `config --reset` detects again. Leave the rest of that folder to the script.
