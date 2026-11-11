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

Merged on 2026-11-11 after resume: **P0.2** runtime package `packages/three` (review fixes
included; three chunk 223.8 of 225 KiB gzip, about 1.3 KiB headroom), **P0.9** benchmark harness
`scripts/bench3d/` (its second fix round was not re-reviewed), **baseline 0.1**
(`bench3d/baseline-0.1.md`), and **plan version 3** after the owner reviewed the baseline sheets
(form before surface, vehicles pulled forward, new environments track; plan sections 2.7, D10-D14,
Phases Q, V, E).

Also merged 2026-11-11: spikes **SV** (ships) and **SE** (places), **P0.3** headless three.js
preview (fix round after review, not re-reviewed; gunship after edit 491 ms), **P0.1** smooth style
(five review rounds; three.js preview is the default for smooth). Plan additions the same day:
D15 call budgets, D16 enforced project style, D17 weapons lane (Phase G), E0, Phase X showcase
district (owner's request, with X0 reference study). The owner's game this serves is Fragmentation
(`KelpHect/fragmentation`, docs PR #1 open). Standing rules for briefs:
`C:\dev-overflow\claude-tmp\briefs\rules.md` (copy into the repository if that folder is lost).

## In progress (not merged)

Worktrees are under `.claude/worktrees/agent-<id>/`. Branch names are stable; use
`git worktree list` to find the directory.

| Package | Branch | State | Next step |
|---|---|---|---|
| P0.6 critique + `art_asset` | `wp/P0.6-critique` (`8efa93e` round 5) | Round 5b running: `rigBound` narrowed (a bare `parent` is grouping, not rigging), then merge of `next/3d`, alignment with P0.1 units and classes, tool-list cap. Review 4 material: `C:\dev-overflow\claude-tmp\p06-review4\`. | Short fifth review of 5b and the integration, then merge. Unblocks A1, G1, E8. |
| Q2 benchmark 0.2 | `wp/Q2-bench02` | Running: readable sheets, six-criterion rubric, multi-judge, sameness, scene briefs. | Review, merge, re-judge baseline, scene baselines. |
| Q1 quick fixes | `wp/Q1-quick-fixes` | Running (Sonnet). | Review, merge. |
| E0 preview for places | `wp/E0-place-preview` | Running (Sonnet). | Review, merge. |
| P1.1 + P1.2 normals, bevels | `wp/P1.1-normals-bevels` | Running (Opus). | Review, merge. |
| P1.4 loft and hull v2 | `wp/P1.4-loft-hull` | Running (Opus). | Review, merge; then V2, E2b. |
| V1 + V3 ship parts, surface | `wp/V1-ship-parts` | Running (Opus). | Review, merge; then V2. |
| E1 scene document | `wp/E1-scene` | Running (Opus). | Review, merge; then E2a, E4, E5. |

Each implementer merges `next/3d` into its branch before reporting. Tool-list size is at 43,993 of
a 44,000 cap: packages may grow it by at most 150 characters each and must report the number.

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

Order is plan section 8.5 (version 3): Q1 once P0.1 is merged; then form (P1.1, P1.2, P1.4, P1.5,
A1, V1-V3, E1, E2, E5) to Milestone F; then places (E3, E4, E6-E10, A3, P0.5, P0.7) to Milestone E;
surface work (Phase 3a) after that. Open follow-ups recorded in review reports: P1.3 hull sections
not wired; sweep normals at bends; P0.1 size warning cannot catch px numbers in large classes; P0.9
round 2 unreviewed.
