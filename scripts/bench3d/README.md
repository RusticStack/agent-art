# bench3d: 3D benchmark for weak-model runs

Measures the plan's acceptance test: a mid-tier LLM, given only the Agent Art tools and their help, makes a good 3D asset. The harness prepares a run and judges the outcome; the orchestrator launches the subject. Plain Node ESM, no dependencies, nothing in `src/` imports from here.

## Trust model

- **Rules come from the repository.** `score.mjs` reads `scripts/bench3d/briefs/<id>.json` (requirements, budget). Nothing in the run directory is a rule; the run directory holds only what the subject sees and writes. Editing files there changes nothing.
- **Control directory.** `prepare.mjs` writes `<base>/.control/<run id>/` next to the run directory (the subject prompt never names it): a signed manifest (subject label, tool version/commit, start time, budget, brief hash, port, wrapper and prompt hashes), a per-run secret, and the call log. Manifest and log records carry an HMAC and the log is hash-chained. If anything does not verify (manifest, a call-log record edited, removed or forged, `aa.mjs` or `subject-prompt.md` changed) the run is reported as **tampered** and not scored (`status: "tampered"`, `score: null`, exit code 3). A run without a control record is `unverifiable`. This is tamper evidence against a subject that edits its own rules by accident or on purpose; a subject that finds the control directory and the secret deliberately could still forge records, so keep it out of reach (same machine, same user: the prompt does not mention it).
- **One command.** The subject is given only `aa.mjs` (generated in the run directory). It sets `AGENT_ART_HOME` to the run workspace, a unique free port (validated, never 7420), `AGENT_ART_DEBUG=full`, drops any `AGENT_ART_DEBUG_FILE`/`AGENT_ART_OPEN`, rejects every other `--flag` (`--port`, `--home`), requires `--out` inside the run, validates the JSON before the tool sees it, and appends one signed record per invocation to the control log: command, tool, action, start and end time, exit code, whether the tool was reached, reply size, images, a parse failure, a refused call, and for exports the file the tool reported, its sha1 and the options of the export call. Help reads, `op`, `batch`, malformed JSON and refused calls all count. The prompt prints no repository path.
- **JSON from a file.** The documented form is `node aa.mjs tool <art_tool> --file call.json` (also `-` for stdin). Inline JSON works in bash but Windows PowerShell 5.1 strips the quotes, so the wrapper explains the failure and counts it.
- **Process metrics** (`result.process`) come from the control log with its own timestamps, so re-scoring a copy of a run (even with new file times) gives a byte-identical `result.json`. The tool's debug usage log (`home/debug`) only enriches token estimates; each `tool` call in the control log must have exactly one debug record and the reverse, otherwise `process.crosscheck` lists the mismatch (and the result `flags` it): the log was disabled, redirected, edited, or calls bypassed the wrapper.

## Flow (orchestrator)

1. `node scripts/bench3d/prepare.mjs <brief> --subject <label> [--calls N] [--minutes N] [--port N]` makes `<base>/<run id>/` (empty `home/`, `views/`, `calls/`, `aa.mjs`, `subject-prompt.md`) and the control directory. Base: `AGENT_ART_BENCH_DIR`, else `C:/dev-overflow/claude-tmp/bench3d`. It refuses paths inside the repo or `~/.agent-art`.
2. Give the subject the text of `subject-prompt.md` (a subagent prompt, or `claude -p < subject-prompt.md`). It needs a shell and file access, nothing else. It ends with `node aa.mjs done --file done.json`.
3. Wait for the subject to finish (a budget overrun is scored, not stopped). `DONE` is recorded by the wrapper in the signed log.
4. Optional: write the subject's real billed usage to `<run>/subject-usage.json` (any JSON; it is copied into the result).
5. `node scripts/bench3d/score.mjs <run dir> [--control <dir>]` writes `result.json` and `sheet.png` (use `--control` for an archived run whose control directory is elsewhere).
6. `node scripts/bench3d/report.mjs --dir <base> [--baseline <spec>] [--publish --label <name>]` (below).
7. Look at every `sheet.png` yourself: the score is a filter, the sheet is the judgement (the brief's `soft` list is the reviewer's checklist).
8. Re-score old runs after changing the checks: `score.mjs` only needs the run directory and its control record.

`finished` (the subject called `done`) is reported in the result and the table but **never scored**: a run that stops without saying so is scored on what it delivered. A `DONE.json` the subject writes by hand is ignored (`process.done_file_present` records that it exists).

## What is scored: the delivered file

The asset that is scored is the delivered `.glb` (the path the tool's own export call reported, taken from the signed log), not the workspace model:

- gate checks: the model builds in the workspace; an export call of that model succeeded; the file exists inside the run directory; it is byte for byte what the export wrote (`export_unmodified`); it passes both repo glTF validators; and it matches the scorer's own export of the workspace model made with the same export options (node names, triangles, bounds, texture image hashes), so a file swapped in afterwards, a foreign model under the right file name, or a texture painted after the export fails. Any gate failure scores 0. Reads after the export (preview, info, budget, unwrap check) do not change the build and do not matter.
- requirements are measured on that file, see below.

## Requirements (hard checks)

Each requirement reports the measured value. Names are matched as whole tokens or exact names (`names.mjs`), never as substrings: `solid_base` is not a `lid`, `block` is not a `lock`, `carryover` is not a `carry`. A named part must also exist as geometry: a separate connected component (welded) that is **visible** (share of the best z-buffer view of the asset, 14 outside views, plus inside stations for interior briefs: a part buried in a box has no share), of a useful size, in a plausible place (position along an axis as a fraction of the asset, extent, above/below/farther than another part, at both ends), and counted once per component (a `min_count` of 12 keys needs 12 visible components). Types: `size_longest_m`, `size_axis_m`, `triangles` (a low floor: more than boxes), `components_min`, `rig_nodes_min`, `clips_min`, `part {names | tokens, min_count, min_visible, position, extent, subtree, ends, above, below, farther}`, `socket {names | tokens, position, near}`, `modules` (equal consecutive segments), `walkable` (a continuous floor from end to end for a 1.8 m, 0.35 m radius player with the named door opened; headroom, step height and collisions are checked on the geometry). `critical: true` requirements weigh double and each failed one halves the score. No requirement encodes a tool threshold: materials and draw calls are reported metrics (`assets.<m>.delivered`), not requirements.

## Composite and thresholds (formula version 2, or 3 when the critique enters)

`score = round(f_critical * (0.85 * quality + 0.15 * budget))`, 0 when the gate fails.

- requirements: weighted share of passing requirements, 0-100 (critical weigh 2).
- `f_critical = 0.5 ^ (failed critical requirements)`.
- quality: requirements, or with the critique `0.7 * critique + 0.3 * requirements` (then `formula_version` 3, `critique_used` true).
- budget: calls and minutes (from log timestamps) against the run's budget (the brief's, or the signed --calls / --minutes override of prepare, flagged when it differs), 100 within, falling to 0 at twice the budget.
- Bands: **strong** 80+, **usable** 60-79, **weak** 30-59, **fail** under 30 (and any gate failure). A grey box with 1 px cubes named like every part scores 5 (the substring-named build 3, a cylinder named keypad on an otherwise honest terminal 37); the honest selftest crate scores 100. Every plain-box build of the six briefs scores under 30 (`test/bench3d.test.js`).

Critique: `asset_critique` op / `art_asset critique` is built on another branch. It is detected at run time; this build records `critique: {available:false, reason, score:null}`. `manifest.subject_critique` records whether the subject's tool had it (the subject could call it), and `critique_capability` in the result records subject and scorer. When it runs, the reply must match the P0.6 shape (`verdict`, `score` 0-100, `checked[]`, `issues[]`, `skipped[]`; `incomplete` and `not_scored` carry no score) and be on the 0-100 scale; a critique that throws or returns something else stops scoring with an error rather than scoring without it silently. Briefs pass `critique: {class, style: "smooth"}` (the critique only scores smooth assets). Scores of formula version 2 and 3 are never mixed in the report.

## Report

`report.mjs` rows are keyed by **brief x subject x tool version** (the subject's checkout commit, `+dirty` if it had uncommitted changes) and the basis (brief hash, formula version, critique). A row shows `n`, the mean score, min-max and the sample standard deviation (n < 3 is marked), gate passes, requirement share, critique, calls, errors, estimated tokens, the primary asset's triangles, the basis and the scorer's commit (the subject's and the scorer's checkouts are both in `result.json`: `tool` and `scorer_tool`). `--baseline <subject>` (any version), `--baseline tool:<commit prefix>` or `--baseline <subject>@<commit prefix>` adds deltas; a delta against a baseline with a different brief hash, formula version or critique is refused with the reason, and such runs are never averaged. Tampered and unverifiable runs are listed and excluded. `--publish --label <name>` writes `docs/plans/bench3d/results/<date>-<label>.json` (schema 2) plus downscaled sheets; published records also serve as baselines.

## Add a brief

Copy `briefs/crate.json`. Fields: `id` (= file name), `title`, `class`, `prompt` (how a game developer would ask; no tool hints, no existing game or brand), `deliverables.models` (one with `role:"primary"`) and `exports`, `budget {max_calls, max_minutes}`, `requirements`, `soft` (reviewer criteria), `detail_focus` (regex of the part for the sheet's close-up), `critique` (options for the critique tool), `interior` (true when the asset is walked through: visibility is measured from inside). A requirement must be feasible with plain boxes (add an honest fixture in `fixtures.mjs`; the test builds it) and must fail for a single box. Add the new id to the list in `test/bench3d.test.js`.

## The sheet

`sheet.png`: per final model iso, front, side, back, top, a textured close-up (a placed camera on the brief's `detail_focus` part, seen from the direction it is most visible from; nothing isolated or recoloured) and the UV atlas, 384 px cells with large labels. Rendering goes through `renderers/<id>.mjs` (today `software`, the engine's rasterizer through `model_preview` / `render`). To use another renderer, add `renderers/<id>.mjs` exporting `views(ctx, ids)`, optionally `detail` and `atlas` (interface in `renderers/software.mjs`), and score with `--renderer <id>`. Engine work (metrics, export, critique, sheet) runs in a worker with a timeout (`BENCH3D_TIMEOUT_S`, default 180): a stage that hangs is reported and the models of that stage count as not built.

## Self test

`node scripts/bench3d/selftest.mjs [--no-sheet] [--keep] [--sheet-out f.png]` plays a scripted crate subject through `aa.mjs` (one deliberate tool error, one malformed-JSON call, an `op` call), scores it, checks every section, scores twice and a restored copy for determinism, and exercises report and publish. `test/bench3d.test.js` runs it and holds one regression test per review scenario.
