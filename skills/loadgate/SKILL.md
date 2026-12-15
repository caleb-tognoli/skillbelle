---
name: loadgate
description: Machine-wide queue for resource-heavy work.
compatibility: Node.js 18+. Live CPU and RAM readings on any OS; live GPU and disk readings on Windows only (elsewhere those count declared demand only).
---

# loadgate: one queue for the machine's heavy work

Every session that uses it runs heavy commands through **`loadgate.mjs` in this skill's folder** (the directory that contains this SKILL.md; below, `<skill>`). The gate is machine-wide: all sessions and projects on the machine share one queue.

How it decides:
- **Nothing gated running → start at once**, whatever the machine's load. The gate only decides whether more work can *join*.
- **Joining** needs the declared demand of everything running plus this request to fit the machine's capacity per resource (CPU %, RAM GB, GPU %, disk %), and a loose live check: free RAM ≥ the request's RAM, and idle CPU (and on Windows GPU and disk) ≥ half its share. It also waits a settle time after the last start, so that start's load shows in the readings.
- **Queue:** first come, first served. Urgent requests go to the front. A later request that fits may start before one that doesn't, but each waiting request can be passed over only a few times (`passOvers`, default 3).
- **Exclusive** requests (`--as timed`) wait until no gated work is running, and nothing joins them.

## What to gate

Gate work that will load the machine (several cores, GBs of RAM, the GPU or heavy disk) for more than a short moment. You don't need to measure that: **if you'd run a command in the background or give it a longer-than-default timeout, run it through the gate.** Everything else runs as usual. Judge the whole command: a quick test run that builds first counts as long.

## Run it

```
node "<skill>/loadgate.mjs" run --as <preset> --est <minutes> --label "<what it is>" -- <program> <args>
```

- A program and its arguments after `--` are passed on exactly as given; quote them for your own shell as usual (`--filter "A!=x&B!=y"`).
- To use shell syntax (`&&`, pipes, redirects), pass the whole line as **one** quoted argument: it runs in the system shell (cmd on Windows, sh elsewhere). For PowerShell syntax: `-- pwsh -NoProfile -Command "..."`.
- The command's output and exit code pass through unchanged. The gate's own lines start with `loadgate:` on stderr: queued (position, estimated start, what it waits for), started, done.
- **Run it in the background whenever it may wait** (always, if others are gated), and don't poll: you're woken when it finishes. `--max-wait <min>` gives up with exit code 75 instead of waiting longer.
- Gated commands that start other gated commands don't wait twice: the inner one runs straight away.

Options:
- `--as <preset>`: the demand profile (default `build`). Override any value with `--cpu <%> --ram <GB> --gpu <%> --disk <%>`; `--exclusive` makes any request exclusive.

  | preset | CPU % | RAM GB | GPU % | disk % | for |
  |---|---|---|---|---|---|
  | `build` | 50 | 2 | 0 | 30 | compiles, bundling, packaging |
  | `test` | 40 | 1.5 | 0 | 20 | unit and integration suites |
  | `e2e` | 40 | 2.5 | 30 | 20 | browser and UI tests, screenshot runs |
  | `host` | 30 | 1.5 | 0 | 20 | starting a server, container or emulator (with `--until`) |
  | `gpu` | 20 | 2 | 80 | 10 | rendering, image or model work |
  | `io` | 10 | 1 | 0 | 70 | restores, DB imports, big downloads or copies |
  | `timed` | exclusive | | | | benchmarks, perf and timing runs |

- `--est <minutes>`: how long you expect it to run. Always pass it: you know whether this is a filtered run, a cold build or the full suite. If unsure, check `history` first. Without it the gate uses the median of this command's recent runs.
- `--label "<text>"`: what others see in the queue (e.g. `B3 full tests`).
- `--urgent`: front of the queue (still waits for room). Only for work other sessions are blocked on, like a conductor's post-merge check.
- `--until port:<n>|url:<url>|log:<text>`: for a long-running host. The gate holds the slot only while it starts, then returns (exit 0) and leaves it running, printing its pid. Its output goes to `--log <file>` (put it in your scratch directory). It gives up after `--ready-timeout <min>` (default 60). Start it in the background (some agents' shells kill what a foreground command leaves behind), and stop it yourself when you're done, with its whole process tree (the pid may be a wrapper around it).

## Check the queue

- `node "<skill>/loadgate.mjs" status [--mine] [--json | --md <file>]`: capacity in use, live load, then one line per running request (elapsed vs. estimate, expected end) and per waiting one (position, expected start and end, what it waits for). `>` marks this session's requests, and the last line sums them up; `--mine` keeps only those. A `+` after a time means it may be later, because an estimate is missing. Agents that expose no session id (`LOADGATE_SESSION` sets one) match by checkout folder instead. `--md` writes all of it as a Markdown page with a table and prints only the path and the summary.
- `node "<skill>/loadgate.mjs" history [<text>] [--limit <n>] [--all]`: this project's recent runs with estimate vs. actual minutes, wait time and exit code, to calibrate `--est`.

When the user invokes this skill with no arguments or asks for the queue, run `status --md <scratch directory>/loadgate-status.md` (the system temp directory if you have none) and reply with a link to the file and the printed summary; don't retype the table. Otherwise check only before you report a wait, not in a loop.

## Machine config

The first request on a machine writes `loadgate/config.json` in the skillbelle folder (`$SKILLBELLE_HOME`, else `~/skillbelle/`) from the detected hardware and prints its path. Tell the user once when that happens. It holds the capacity per resource, `passOvers`, `settleSeconds`, `historyMaxKB` (past it the script prunes the run history) and the presets. `config` shows it; `config --set <key>=<value>` changes it (e.g. `capacity.ram=12`, `presets.build.ram=3`); `config --reset` detects again. The same folder holds the queue's state and the run history; leave them to the script.
