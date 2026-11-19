# OPT6 handover: one broker per home

`agent-art tool`, `op` and `batch` now send the whole call to the broker of their workspace home, started on first use. Every reply, stderr line, exit code and written file is the same as in-process (proof below). Measures are in `docs/perf/baseline.md` (section OPT6).

## How it works

- `src/broker.js` (new). The client reads `<home>/cache/broker.json` (pid, port, token, version, root, stamp) and asks `/broker/health` on 127.0.0.1. No answer and a dead pid: the lock is stale and removed. To start one, a client takes `<home>/cache/broker.lock` (exclusive create; a lock whose pid is dead or that is older than 30 s is taken over), spawns `node --max-old-space-size-percentage=50 <entry> broker --home <home>` detached (explicit arguments, never `NODE_OPTIONS`; the client's own Node flags are forwarded except preloads and inspector flags), and waits up to 15 s for the lock file.
- The broker is the entry (`bin/agent-art.js`, so the compile cache is on) running `runBroker`: an HTTP server on a random port with a per-start token, an admission queue and worker threads. A worker thread is started from the same entry with `workerData.agentArtBroker`; `src/main.js` then runs `workerMain` instead of the CLI.
- Each call runs in a worker on a fresh `Engine({ home, cwd })` with the caller's working folder, through the same `runTool` / `engine.run` / `packResult` as the in-process CLI, so per-process state (canvas versions, undo history, activity ids) starts empty exactly as in a fresh process. A batch runs on one Engine, as in-process. The engine is flushed before the reply, under a lock shared by the threads (one write phase at a time). What an op writes to stdout or stderr is captured and printed by the client before the reply.
- Admission: classes `small` 64 MB, `render` 256 MB, `heavy3d` 1536 MB (`memoryClass`: by tool, action and op name; any tool outside the released list is `heavy3d`). FIFO; a call is admitted while a thread is free and the sum stays under the budget (half of `process.availableMemory()` at start); a call is always admitted when nothing runs.
- Threads scale with demand: one per two calls running or waiting (`Admission` `perThread` 2), up to `max(1, min(floor(os.availableParallelism() / 3), floor(budget / 256 MB)))`, so at most 8 on this machine (4 at 8 callers, 2 at 4); `AGENT_ART_BROKER_THREADS` fixes the count instead. Each thread gets `resourceLimits.maxYoungGenerationSizeMb` 8. Idle threads beyond one are stopped after 2 minutes; the broker exits after 10 idle minutes, or when its lock file is removed or taken over.
- Off: `--in-process` (a switch) or `AGENT_ART_NO_BROKER=1`. A running `serve` / MCP server on the port with the same home is still used first, exactly as before. Anything else that stops the broker path (not startable, another version or package folder, another home, another stamp) is one `note:` line on stderr and the call runs in-process. The stamp hashes version, package folder, Node version, the code (newest file time under `src/` in a checkout, `dist/main.js` in the package), forwarded flags and the environment ops read (`AGENT_ART_*` except home, port, debug, open, profile and broker settings; `NODE_OPTIONS`, `PLAYWRIGHT_BROWSERS_PATH`, `EYE_DEBUG`, `TZ`, `LANG`, `LC_ALL`). Editing a source file therefore makes later calls run in-process (with the note) until the old broker idles out or `agent-art broker stop`.
- `agent-art broker status|stop`; the usage text has two new lines for it.
- `src/main.js`: the program's modules are imported on first use (they were static imports), so a broker call starts a thin client: about 66 MB against 131 MB per process. `VERSION` and `APP_ID` are read without loading the server. The port probe uses `node:http` instead of `fetch` (same 1 s limit, same JSON).

## Released files touched

`src/main.js` only (entry body). `bin/agent-art.js`, `src/server.js` and `src/mcp.js` are unchanged: the MCP server path is the same code. Outside the listed files: `scripts/preload.mjs` sets `AGENT_ART_NO_BROKER=1` for test processes unless already set, so the tests that spawn the CLI in temp homes do not leave brokers behind; the broker tests set it per call.

## Proof

- `test/broker.test.js` (6 tests): a 14-step sequence (create, draw, view with image, info, undo with nothing to undo, `./` export against the caller's folder, bare export, list, unknown tool, op info, op render with image, unknown op, a batch with an error and `--keep-going`, a bad profile) gives the same stdout, stderr, exit code and files through the broker and in-process; two callers write 8 canvases at once through one broker and match the in-process result; a lock file and a start lock left by a dead process are taken over; a broker with another stamp is left alone and the call runs in-process with one note and the same reply; `--in-process`, `AGENT_ART_NO_BROKER` and a running `serve` make no broker; memory classes and the FIFO budget.
- Corpus `--check --broker` (new flag: every tool case goes through a broker that the call starts; the harness stops it after the run): 38 of 38 same on the merge with OPT12. Plain `--check` and `--check --pow-legacy`: same. The harness now runs cases with `AGENT_ART_NO_BROKER=1` by default, so the measured process is the whole work, as before.
- The pipelines measure hashes all replies and all files of the home: equal in both modes on every run.

## Notes for other packages

- Concurrency between threads: `FileIndex.save` (`src/base/index.js:109`) names its temporary file by `process.pid`, which every thread of the broker shares. The broker only flushes under its write lock, so this is safe for the flush at the end of a call; a debounce timer that fires inside a long async op could still write at the same time as another thread's flush. Using `threadId` in that name removes the case; `src/base/index.js` is not an OPT6 file, so it is left for its owner. Two calls on the same canvas are still last-writer-wins, as two processes are today.
- Memory: a thread costs about 50 to 100 MB of program copy. The saving is the node base of every caller; threads follow demand so both 4 x 20 and 8 x 20 are faster and smaller than separate processes (`docs/perf/baseline.md`, OPT6).
- OPT11 and OPT12 can host their pools and warm services in the broker process (one per home); `memoryClass` is where a new heavy op declares its class.
- Batch: each item's image is written in the broker thread right after the item runs (`saveBatchImage`, against the caller's folder, fs error text naming the path as given), so a batch without `--keep-going` stops at a failed write before any later item runs, as in-process. The identity test covers it and compares the home files.
- OPT-N3 edits the entry and the build after this: `src/main.js` already imports the program lazily, so splitting the bundle will make the thin client thinner still.

## Dependencies

None added.
