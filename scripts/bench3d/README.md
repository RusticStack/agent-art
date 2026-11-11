# bench3d: 3D benchmark for weak-model runs

Measures the plan's acceptance test: a mid-tier LLM, given only the Agent Art tools and their help, makes a good 3D asset. The harness prepares a run and judges the outcome; the orchestrator launches the subject. Plain Node ESM, no dependencies, nothing in `src/` imports from here.

Two measurements, deliberately separate:

- **completion** (`score.mjs`, deterministic): does the delivered file have what the brief asked for? Names where the prompt dictates an exact name, measured geometry for everything else. It is a filter: a crude asset that ticks every stated box completes.
- **visual** (`judge.mjs`, blind): is it any good? A judge who does not know who made what rates contact sheets, absolute and pairwise. Completion says "it is there", visual says "it is good".

## Trust model

- **Rules come from the repository.** `score.mjs` reads `scripts/bench3d/briefs/<id>.json` (requirements, budget). Nothing in the run directory is a rule; the run directory holds only what the subject sees and writes. Editing files there changes nothing.
- **Control directory.** `prepare.mjs` writes `<base>/.control/<run id>/` next to the run directory (the subject prompt never names it): a signed manifest (subject label, tool version/commit, start time, budget, brief hash, port, wrapper and prompt hashes, digest of the empty workspace), a per-run secret, the call log, and `config.json` (the names the prompt dictates, for the `done` check). Manifest and log records carry an HMAC and the log is hash-chained. If anything does not verify (manifest, a call-log record edited, removed or forged, `aa.mjs` or `subject-prompt.md` changed) the run is reported as **tampered** and not scored (`status: "tampered"`, `score: null`, exit code 3). This is tamper evidence against a subject that edits its own rules by accident or on purpose; a subject that finds the control directory and the secret deliberately could still forge records, so keep it out of reach (same machine, same user: the prompt does not mention it).
- **Unverifiable runs.** Every log record carries the digest of the workspace (`home/`, without `debug/` and `views/`) before and after the call, so the digests chain from the signed empty workspace to the end. A run is **unverifiable** (not scored, `status: "unverifiable"`, with the problems listed) when
  - the workspace changed outside `aa.mjs`: a direct call of the tool, a hand edit of a model or canvas between calls, or an edit after the last call;
  - the tool's own debug log (`home/debug`) and the signed log disagree: a call the wrapper made that the tool did not log (log disabled, redirected, deleted), or a tool call in the debug log with no matching wrapper invocation (calls outside the wrapper, a duplicated log). Every record of the debug log counts, whatever session it names;
  - there is no control record at all.
  A forger who reads the secret out of `aa.mjs` would also have to re-sign consistent workspace digests and forge the debug log, which is a plain file: this raises the effort, it does not make forgery impossible.
- **One command.** The subject is given only `aa.mjs` (generated in the run directory). It sets `AGENT_ART_HOME` to the run workspace, a unique free port (validated, never 7420), `AGENT_ART_DEBUG=full`, drops any `AGENT_ART_DEBUG_FILE`/`AGENT_ART_OPEN`, rejects every other `--flag` (`--port`, `--home`), requires `--out` inside the run, validates the JSON before the tool sees it, and appends one signed record per invocation to the control log: command, tool, action, start and end time, exit code, whether the tool was reached, reply size, images, a parse failure, a refused call, the workspace digests, and for exports the file the tool reported, its sha1, the options of the export call and a signature of the model as exported. Help reads, `op`, `batch`, malformed JSON and refused calls all count. The prompt prints no repository path. `--file`, `@file` and batch files must be inside the run directory (anything else is refused), and a file's content is never echoed in a message (a parse failure says `near character N`, a read failure the path relative to the run and the error code).
- **`done` checks the deliverable first.** `aa.mjs done` refuses (exit 1, nothing recorded as finished, a `done_refused` record in the log) while a model the brief asks for does not exist, was never exported, changed after its last export (the exported file is out of date) or lacks a part or socket whose exact name the prompt dictates (it says which close name it found: "`crate_lid` looks like it"). `done --anyway` finishes as it is; the record then carries `forced: true` and the open points. Scoring does not depend on `done` (see below): this is feedback to the subject, not a gate.
- **JSON from a file.** The documented form is `node aa.mjs tool <art_tool> --file call.json` (also `-` for stdin). Inline JSON works in bash but Windows PowerShell 5.1 strips the quotes, so the wrapper explains the failure and counts it.
- **Process metrics** (`result.process`) come from the control log with its own timestamps, so re-scoring a copy of a run (even with new file times) gives a byte-identical `result.json`. The tool's debug usage log enriches token estimates and is cross-checked as above (`process.crosscheck`).

## Flow (orchestrator)

1. `node scripts/bench3d/prepare.mjs <brief> --subject <label> [--calls N] [--minutes N] [--port N]` makes `<base>/<run id>/` (empty `home/`, `views/`, `calls/`, `aa.mjs`, `subject-prompt.md`) and the control directory. Base: `AGENT_ART_BENCH_DIR`, else `C:/dev-overflow/claude-tmp/bench3d`. It refuses paths inside the repo or `~/.agent-art`.
2. Give the subject the text of `subject-prompt.md` (a subagent prompt, or `claude -p < subject-prompt.md`). It needs a shell and file access, nothing else. The prompt ends with the operating note and `node aa.mjs done --file done.json`. It also lists, in plain words, everything that is measured on the exported file.
3. Wait for the subject to finish (a budget overrun is scored, not stopped). `done` is recorded by the wrapper in the signed log.
4. Optional: write the subject's real billed usage to `<run>/subject-usage.json` (any JSON; it is copied into the result).
5. `node scripts/bench3d/score.mjs <run dir> [--control <dir>]` writes `result.json` and `sheet.png` (use `--control` for an archived run whose control directory is elsewhere).
6. Blind judging: `node scripts/bench3d/judge.mjs prepare --dir <base>`, have the packet judged, `judge.mjs ingest` (below).
7. `node scripts/bench3d/report.mjs --dir <base> [--baseline <spec>] [--publish --label <name>]` (below).
8. Look at every `sheet.png` yourself as well: the completion score is a filter, the sheet is the judgement (the brief's `soft` list is the reviewer's checklist).
9. Re-score old runs after changing the checks: `score.mjs` only needs the run directory and its control record.

`finished` (the subject called `done`) is reported in the result and the table but **never scored**: a run that stops without saying so is scored on what it delivered. A `DONE.json` the subject writes by hand is ignored (`process.done_file_present` records that it exists).

## What is scored: the delivered file

The asset that is scored is the delivered `.glb` (the path the tool's own export call reported, taken from the signed log), not the workspace model:

- gate checks: the model builds in the workspace; an export call of that model succeeded; the file exists inside the run directory; it is byte for byte what the export wrote (`export_unmodified`); it passes both repo glTF validators; and it matches the scorer's own export of the workspace model made with the same export options (node names, triangles, bounds, texture image hashes), so a file swapped in afterwards, a foreign model under the right file name, or a texture painted after the export fails. Any gate failure scores 0. Reads after the export (preview, info, budget, unwrap check) do not change the build and do not matter.
- requirements are measured on that file, see below.

## Requirements (hard checks)

Each requirement reports the measured value, and every one is said in plain words in the subject prompt (`say` in the brief; nothing is measured that the prompt does not state).

**Names only where the prompt dictates the exact name** (`lid`, `magazine`, `optic`, `muzzle`, `finger_1`..., `gear_1`..., `hardpoint_left`...). The name must also be real geometry (below). A dictated name resolves exactly, or as a **near miss** (`names.mjs`): the node contains every word of the dictated name as a whole token (`crate_lid`, `landing_gear_front` for `gear_1`), is a listed alias of the brief (`scope` for `optic`), a prefix of three letters or more (`mag`), or one typo away. Never a substring: `solid_base` is not a `lid`, `block` is not a `lock`. A near miss that passes its geometry checks counts with a 10% deduction on that requirement (`NEAR_FACTOR` 0.9, listed under `composite.requirements.near_names`), so a careful asset with unconventional names is not scored as a failure.

**Everything else is measured on the geometry**, whatever the pieces are called:

- a **piece** is a separate connected component (welded) of the delivered mesh, **visible** (share of the best z-buffer view of the asset, 14 outside views, plus inside stations for interior briefs: a piece buried in a box has no share), of a useful **size** (largest dimension as a share of the asset's diagonal), in a plausible **place** (position along an axis as a fraction of the asset, at both ends, inside another part's area), **standing out** from the body when asked, and **attached**: connected to the main body (the component with the largest bounding volume) through pieces whose boxes touch (gap within 2% of the asset). A part that floats is not attached.
- **one piece counts for one requirement** (requirements are evaluated in the brief's order, dictated names first; a requirement claims the pieces it uses). `handle_latch_label_1` cannot be a handle, a latch and a label at once, and a piece counted as a latch is not also a handle.
- types: `size_longest_m`, `size_axis_m`, `triangles` (a low floor: more than boxes), `components_min`, `rig_nodes_min`, `clips_min`, `part` (dictated names, `min_count`, `min_visible`, `position`, `extent`, `subtree`, `above`, `below`, `farther`), `blobs` (handles, latches, keys, engines: pieces found by geometry alone, with `size`, `position`, `protrude`, `ends`, `within`, `spread`), `markings` (thin flat pieces on the outside, or **painted** areas: a canvas of the workspace used as a part's texture, with at least 2% of its pixels in a region of a clearly different colour, so a stripe and a label painted on one canvas are two markings; markings painted straight into an unwrap atlas are not recognised, they are for the visual review), `transparent_part` (a canopy: a visible piece whose material is blended or has alpha below 0.95), `socket` (dictated names, `position`, `near`), `modules` (equal consecutive segments), `walkable` (a continuous floor from end to end for a 1.8 m, 0.35 m radius player with the named door opened).
- `weight` (default 1, 2 for `critical`; the trivially measured size and triangle checks weigh 0.5), `critical: true` requirements weigh double and each failed one halves the score. No requirement encodes a tool threshold: materials and draw calls are reported metrics (`assets.<m>.delivered`), not requirements.

## Composite (completion) and thresholds (formula version 2, or 3 when the critique enters)

`completion = round(f_critical * (0.85 * quality + 0.15 * budget))`, 0 when the gate fails (`result.score` and `result.composite.completion` hold the same number).

- requirements: weighted share of passing requirements, 0-100 (a near miss keeps 90% of its weight).
- `f_critical = 0.5 ^ (failed critical requirements)`.
- quality: requirements, or with the critique `0.7 * critique + 0.3 * requirements` (then `formula_version` 3, `critique_used` true).
- budget: calls and minutes (from log timestamps) against the run's budget (the brief's, or the signed --calls / --minutes override of prepare, flagged when it differs), 100 within, falling to 0 at twice the budget.
- Bands: **strong** 80+, **usable** 60-79, **weak** 30-59, **fail** under 30 (and any gate failure). The honest fixtures of all six briefs complete at 100, a plain box of any brief at 2-4, a grey box with 1 px cubes named like every part at 4, floating, speck-sized or substring-named builds under 30, one piece offered as handle, latch and label about 32 (`weak`), and the honest crate with a near-miss lid name at 98 (`test/bench3d.test.js`, item 7).

Critique: `asset_critique` op / `art_asset critique` is built on another branch. It is detected at run time; this build records `critique: {available:false, reason, score:null}`. `manifest.subject_critique` records whether the subject's tool had it (the subject could call it), and `critique_capability` in the result records subject and scorer. When it runs, the reply must match the P0.6 shape (`verdict`, `score` 0-100, `checked[]`, `issues[]`, `skipped[]`; `incomplete` and `not_scored` carry no score) and be on the 0-100 scale; a critique that throws or returns something else stops scoring with an error rather than scoring without it silently. Briefs pass `critique: {class, style: "smooth"}` (the critique only scores smooth assets). Scores of formula version 2 and 3 are never mixed in the report.

## Blind visual judging

`judge.mjs` measures what the mechanical score cannot: how good the asset is.

1. `node scripts/bench3d/judge.mjs prepare --dir <base> [--out <packet dir>] [--seed N] [--brief a,b] [--max-pairs N]` takes every scored run that has a `sheet.png` and builds a packet: one **absolute** item per run (the sheet of the primary model with the header and every cell label painted over: no text is left in the image) and **pairwise** items (two runs of the same brief from different subject/tool groups, shown as `a.png` and `b.png` in a random order). Item ids are random (seeded), each folder has the exact prompt (`prompt.md`), and `judgement.json` is the empty answer sheet. The packet contains no subject label, run id, tool version or file name that identifies a run. The key that maps ids to runs is written next to the packet (`<packet>.key.json`), never inside it. The same `--dir` and `--seed` give the same ids and the same A/B order.
2. Judge every item (a person, or a model: give it `prompt.md` and the image(s), and write its JSON answer into `judgement.json`). Absolute: `{"score": 1-10, "notes": "..."}`. Pairwise: `{"winner": "A" | "B" | "tie", "notes": "..."}`.
3. `node scripts/bench3d/judge.mjs ingest --packet <packet dir> [--partial]` validates the answers, unblinds them with the key and writes `visual.json` into each judged run directory. `report.mjs` shows them as the **visual** column (mean of the absolute scores, with how many runs were judged) and a **blind pairwise** section per brief and subject/tool group pair: wins, losses, ties and an exact two-sided sign test (ties dropped; fewer than 6 decisions is marked an anecdote).

Prompt texts are in `judge.mjs` (`absolutePrompt`, `pairwisePrompt`); a change to them is a change of method, note it with the results.

### Baseline procedure (before and after a tool change)

1. On the baseline checkout: `prepare` and run the subject on every brief, at least 3 runs per brief and subject (`n < 3` rows are anecdotes), `score` each run.
2. `report.mjs --dir <base> --publish --label baseline-<subject>` (compact record plus downscaled sheets in `docs/plans/bench3d/`).
3. On the changed checkout: the same runs with the same subject label. Do not edit the briefs in between (a changed brief hash, formula or scorer checkout is a different basis and the report refuses deltas across bases).
4. `judge.mjs prepare --dir <base>` over both sets of runs (both tool versions in one directory so pairs cross the versions), judge, `ingest`.
5. `report.mjs --dir <base> --baseline tool:<baseline commit prefix>`: completion deltas per brief, the visual column, and the pairwise sign test of new against old. Read the sheets of any brief where completion and visual disagree.

## Report

`report.mjs` rows are keyed by **brief x subject x tool version** (the subject's checkout commit, `+dirty` if it had uncommitted changes) and the basis: brief hash, formula version, critique, and **the scorer's checkout** (`b1b1b1/f2/s<commit>`): a change of scorer changes the numbers, so scores of different scorers are separate rows and are never compared. A row shows `n`, the mean completion, min-max and the sample standard deviation (n < 3 is marked), gate passes, requirement share, critique, the visual mean, calls, errors, estimated tokens, the primary asset's triangles and the basis (the subject's and the scorer's checkouts are both in `result.json`: `tool` and `scorer_tool`). `--baseline <subject>` (any version), `--baseline tool:<commit prefix>` or `--baseline <subject>@<commit prefix>` adds deltas; a delta against a baseline with a different basis is refused with the reason. Tampered and unverifiable runs are listed and excluded. `--publish --label <name>` writes `docs/plans/bench3d/results/<date>-<label>.json` (schema 2, with the visual judgements) plus downscaled sheets; published records also serve as baselines.

## Add a brief

Copy `briefs/crate.json`. Fields: `id` (= file name), `title`, `class`, `prompt` (how a game developer would ask; no tool hints, no existing game or brand; dictate an exact name only where game code would need it, with "exactly" and backticks), `deliverables.models` (one with `role:"primary"`) and `exports`, `budget {max_calls, max_minutes}`, `requirements` (each with a `say` sentence: it is printed in the subject prompt; a part, socket or modules requirement needs the dictated `names` and may list `aliases`; no name synonyms exist), `soft` (reviewer criteria), `detail_focus` (regex of the part for the sheet's close-up), `critique` (options for the critique tool), `interior` (true when the asset is walked through: visibility is measured from inside). A requirement must be feasible with plain boxes (add an honest fixture in `fixtures.mjs`; the test builds it, and every piece it counts must be attached to the body) and must fail for a single box. Add the new id to the list in `test/bench3d.test.js`.

## The sheet

`sheet.png`: per final model iso, front, side, back, top, a textured close-up (a placed camera on the brief's `detail_focus` part, seen from the direction it is most visible from; nothing isolated or recoloured) and the UV atlas, 384 px cells with large labels. Rendering goes through `renderers/<id>.mjs` (today `software`, the engine's rasterizer through `model_preview` / `render`). To use another renderer, add `renderers/<id>.mjs` exporting `views(ctx, ids)`, optionally `detail` and `atlas` (interface in `renderers/software.mjs`), and score with `--renderer <id>`. Engine work (metrics, export, critique, sheet, painted canvases) runs in a worker with a timeout (`BENCH3D_TIMEOUT_S`, default 180): a stage that hangs is reported and the models of that stage count as not built.

## Self test

`node scripts/bench3d/selftest.mjs [--no-sheet] [--keep] [--sheet-out f.png]` plays a scripted crate subject through `aa.mjs` (one deliberate tool error, one malformed-JSON call, an `op` call), scores it, checks every section, scores twice and a restored copy for determinism, and exercises report and publish. `test/bench3d.test.js` runs it and holds one regression test per review scenario (names and geometry, the `done` check, exclusivity and attachment, unverifiable runs, confined files, the scorer in the basis, blind judging, sanity).
