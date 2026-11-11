# 3D fidelity: status

Companion to `3d-fidelity.md`. Updated 2026-11-11. Development was paused on 2026-11-10 and resumed
by the owner on 2026-11-11; the four packages below were restarted from the state described.

## Merged into `next/3d` (tip `f45ba21` before this file)

| Package | What landed |
|---|---|
| Plan | `docs/plans/3d-fidelity.md` |
| P0.0 | `src/model3d.js` split into 17 modules under `src/model/`; no behaviour change |
| S1 | three 0.170 -> 0.187 in the web viewer; WebGL context-loss recovery; e2e readiness gate |
| S2 | Renderer verdict: TSL node materials on `WebGLRenderer` via `WebGLNodesHandler` |
| S4 | Unwrap verdict: xatlas (watlas) for the smooth style, in a worker with a time budget |
| S5 | Boolean verdict: manifold-3d above about 4k triangles, closed operands, vendored wasm |
| S6 | Performance baseline to 1M triangles, bottlenecks, H4 targets |
| S7 | Compression verdict: meshoptimizer + ktx2-encoder; gltf-transform rejected |
| P1.3 | Rounded and curved 2D input for shape, loft, revolve, tube / sweep profiles |

Verdict documents are in `docs/plans/spikes/`.

## In progress when paused (not merged)

Worktrees are under `.claude/worktrees/agent-<id>/`. All agents were stopped mid-task.

| Package | Branch, last commit | Worktree id | State | Next step on resume |
|---|---|---|---|---|
| P0.1 smooth style | `wp/P0.1-style-units`, `b7aa0e1` | `a2fdd395f1957ad05` | Third round in progress; **uncommitted edits** in 12+ files (ctm, damage, fracture, kitops, kitparts, materials, matops, meshops, overlays, style, modelops). Round-3 brief: every agent-typed length in smooth is metres or the call fails; items 1-8 of the second review; static-scan classification test. | Continue the round from the working tree, run the validation, then a third review. |
| P0.6 critique + `art_asset` | `wp/P0.6-critique`, `0898bf2` | `a79784ee52aede84c` | Round 3 just started, nothing uncommitted. Brief: fixes verified before they are emitted; reviewer failures 1-7; kit-internal issues as unscored info; global time budget; corpus of 54+ models with an independent oracle. Reviewer scripts: `C:\dev-overflow\claude-tmp\p06-review2\`. | Implement round 3, then a third review. |
| P0.2 runtime package | `wp/P0.2-runtime-three`, `46cc4c3` | `aace657149c64cca3` | Implementation complete and committed. The independent review was stopped before reporting. | Re-run the review (brief in the session log: independence, lifecycle, real node-material run, deterministic AO, viewer refactor, budgets), then merge, then start P0.3. |
| P0.9 benchmark harness | `wp/P0.9-bench3d`, no commit yet | `a829e0e28b2333203` | Partial, **uncommitted** `scripts/bench3d/`. | Finish per its brief, then run Haiku / Sonnet baselines. |

## Decisions taken since plan version 2

- S3 (headless preview spike) dropped: S2 answered it. Launch options recorded in `spikes/S2.md`.
- P0.10 (`art_asset` shell) folded into P0.6.
- Smooth style uses a fixed internal unit of 32 units per metre; texel density enters only as a UV
  scale. Known cost: weld tolerance is 0.3 mm.
- Critique fixes must be verified (applied in memory and re-checked) before being emitted as commands.
- UI bundle budget: three chunk 225 KiB gzip; separate lazy `nodes` chunk 85 KiB (pending P0.2 review).
- `test/limits.test.js` takes over ten minutes as a whole file: run the golden by name
  (`--test-name-pattern="limits corpus"`), never the whole file in the foreground.
- Agent worktrees start from `main`; briefs must tell the agent to branch from `next/3d`.

## Queued after the above

Integration of P0.1 and P0.6 (class names, metres in critique output); P0.3 headless three.js
preview; P0.4, P0.5, P0.7, P0.8; then Phase 1 (P1.1 normal pass, P1.2 bevels, P1.4 loft and hull v2,
P1.5, P1.6). Open follow-ups recorded in review reports: P1.3 hull sections not wired; sweep normals
at bends; P0.1 size warning cannot catch px numbers in large classes.
