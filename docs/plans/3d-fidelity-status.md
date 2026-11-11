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

## In progress (not merged)

Worktrees are under `.claude/worktrees/agent-<id>/`.

| Package | Branch, last commit | Worktree id | State | Next step |
|---|---|---|---|---|
| P0.1 smooth style | `wp/P0.1-style-units`, `f928e82` | `a2fdd395f1957ad05` | Round 5 done (one `DEF_LENGTHS` table, scan to fixpoint, twin harness widened). Final review running; scratch `C:\dev-overflow\claude-tmp\p01-review3\r5\`. | Merge if clean; then flip `defaultPreviewRenderer` for smooth (P0.3) and align class names and metres with P0.6. |
| P0.6 critique + `art_asset` | `wp/P0.6-critique`, `31c7477` | `a79784ee52aede84c` | Round 4 running: seated or inserted parts are intent, not errors; only shallow grazes get a move; bounded `full:true`; monotone scoring. Reviewer material `C:\dev-overflow\claude-tmp\p06-review3\`. | Fourth review. |
| P0.3 headless preview | `wp/P0.3-headless-preview`, `db92a2d` | `a03a83473a70a801d` | Implemented; review running (scratch `C:\dev-overflow\claude-tmp\p03-review\`). Known miss: gunship preview after an edit 953 ms against a 500 ms target. | Fixes, merge. |
| Q2, SV, SE | started 2026-11-11 | - | Benchmark 0.2 and the two spikes of plan version 3. | Review verdicts, then brief V1-V3 and E1-E2. |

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
