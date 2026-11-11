# bench3d: 3D benchmark for weak-model runs

Measures the plan's acceptance test: a mid-tier LLM, given only the Agent Art tools and their help, makes a good 3D asset. The harness prepares a run and judges the outcome; the orchestrator launches the subject. Plain Node ESM, no dependencies, nothing in `src/` imports from here.

## Flow (orchestrator)

1. `node scripts/bench3d/prepare.mjs <brief> --subject <label>` makes `<base>/<run id>/` with an empty `home/` (the run's `AGENT_ART_HOME`), `subject-prompt.md`, `brief.json`, `run.json`. Base: `AGENT_ART_BENCH_DIR`, else `C:/dev-overflow/claude-tmp/bench3d`. It refuses paths inside the repo or `~/.agent-art`.
2. Give the subject the text of `subject-prompt.md` (a subagent prompt, or `claude -p < subject-prompt.md`). It needs a shell and file access, nothing else. The prompt carries the exact CLI bridge command with this run's home, `AGENT_ART_DEBUG=full` and `AGENT_ART_DEBUG_SESSION=<run id>`.
3. Wait for `<run>/DONE.json` (the subject writes `{"models": [...]}` when finished; a budget overrun is scored, not stopped).
4. Optional: write the subject's real billed usage to `<run>/subject-usage.json` (any JSON; it is copied into the result).
5. `node scripts/bench3d/score.mjs <run dir>` writes `result.json` and `sheet.png`.
6. `node scripts/bench3d/report.mjs --dir <base> [--baseline <subject>] [--publish --label <name>]` prints the brief x subject table with deltas; `--publish` copies a compact `results/<date>-<label>.json` plus downscaled sheets into `docs/plans/bench3d/`.
7. Look at every `sheet.png` yourself: the score is a filter, the sheet is the judgement (the brief's `soft` list is the reviewer's checklist).
8. Re-score old runs after changing the formula or the checks: `score.mjs` only needs the run directory. Scoring is deterministic (same run, same `result.json` apart from `scored_at`).

## Add a brief

Copy `briefs/crate.json`. Fields: `id` (= file name), `title`, `class`, `prompt` (how a game developer would ask; no tool hints, no existing game or brand), `deliverables.models` (one with `role:"primary"`) and `exports`, `budget {max_calls, max_minutes}`, `requirements` (mechanical), `soft` (reviewer criteria), `detail_focus` (regex of the node for the sheet's close-up), `critique` (options for the critique tool). Requirement types: `size_longest_m`, `size_axis_m {axis}`, `triangles`, `materials_max`, `parts_min`, `rig_nodes_min`, `clips_min`, `node {pattern, min_count, min_triangles}`, `socket {pattern, min_count}`, `walk_check`. Add the new id to the list in `test/bench3d.test.js`.

## What score.mjs computes

`result.json` sections: `process` (calls by tool and action, errors with the first 10 messages, estimated tokens in/out, wall time, previews, help topics and skills read), `deliverables.checks` (model builds, `.glb` exists / validates with both repo validators / is newer than the last edit), `requirements` (each with the measured value), `assets.<model>` (triangles, parts, materials, draw calls, bounds in m, rig nodes with subtree triangles, sockets, clips, unwrap state atlas vs per-part, texel density per metre, budget class, `uv_check` 0-100), `critique` (below), `composite`, `budget`, `sheet`.

Composite (formula version 1, weights in `score.mjs`; every component is stored, so the formula can change without new subject runs):

- gate: the primary model builds with triangles, its `.glb` exists, validates and is current. Gate fails: score 0.
- requirements: share of the applicable hard requirements that pass, 0-100 (a `walk_check` the engine cannot analyse is not applicable).
- critique: `art_asset critique` score 0-100 when the engine has it. It is detected at run time (`asset_critique` op or `art_asset` tool); otherwise `critique: {available:false, reason, score:null}` and it is left out.
- quality: critique available `0.7 * critique + 0.3 * requirements`, else `requirements`.
- budget: calls and minutes against the brief's budget, 100 within, falling to 0 at twice the budget.
- score: `round(0.85 * quality + 0.15 * budget)`.

## The sheet

`sheet.png`: per final model iso, front, side, back, top, a detail close-up (the node matching `detail_focus`, else the node with most triangles, rendered alone; a 3/4 view stands in when there is none) and the UV atlas, 512 px cells, labelled. Rendering goes through `renderers/<id>.mjs` (today `software`, the engine's rasterizer through `model_preview` / `render`). To use another renderer (the headless three.js preview), add `renderers/<id>.mjs` exporting `views(ctx, ids)`, optionally `detail` and `atlas` (interface in `renderers/software.mjs`), and score with `--renderer <id>`.

## Self test

`node scripts/bench3d/selftest.mjs [--no-sheet] [--keep] [--sheet-out f.png]` plays a scripted crate subject through the CLI bridge (one deliberate error), scores it, checks every section, scores twice for determinism, and exercises report and publish. `test/bench3d.test.js` runs it (about 4 s).
