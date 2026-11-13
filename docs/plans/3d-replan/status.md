| P0.15 | Head slice | waiting (P0.14) | | | || P0.14 | Hull slice | running | `wp/P0.14-hull-slice` | | || P0.13 | Weapon slice | waiting (P0.12) | | | || P0.11 | Studio sheet, first form | merged | `wp/P0.11-studio-sheet` | `fdab95a` | for P1.5: each tile fits its own view, so sizes cannot be compared between tiles (needs a shared-scale option and a scale bar); smallest tile is 700 px; small holes are hard to read without close-ups || P0.10 | Standalone executable proof | waiting (P0.7a) | | | || P0.9 | Human source data inspection | merged | `wp/P0.9-human-data` | `684b72c` | free animation tier has 43 clips, none for rifle or prone || P0.8 | Our own finishing operations, proof | running | `wp/P0.8-finishing-ops` | | || P0.7 | Reference models trial, run as two agents: a (cut-out and part masks), b (depth, camera, 3D scaffold, drawn views) | b merged, a running | `wp/P0.7a-masks`, `wp/P0.7b-geometry` | b: `ce776be` | b: drawn flat views not run (the only export is 40.9 GB) || P0.6 | Codecs, fonts, rasterizer pieces into `base`; HUD tool | running | `wp/P0.6-base-codecs-hud` | | || P0.5 | Kernel layer proof on the two libraries | merged | `wp/P0.5-kernel-proof` | `0f57c18` | for P1.2: a face split by a cut keeps one name on both pieces (needs a piece index); library memory is never freed (needs a scope); one test times out on Bun only || P0.2b | Guard fixes after the merges: named imports in the two kernel backends; browser page files in `page/` folders, skipped by the module-load test | running | `wp/P0.2b-guard-fixes` | | |
| P0.3 | TypeScript set-up, check and format commands, publish build | running | `wp/P0.3-typescript-setup` | | || P0.2 | `base` zone and import-boundary test | merged | `wp/P0.2-base-zone` | `67205d8` | on the combined branch two guard tests fail (computed import in two backends; a browser page script loaded by the module test): fixed by P0.2b |# Status

Part of the 3D toolset replan. Kept by the orchestrator. Read right after `README.md`. One line per package; findings of each phase proof below.

Launched by the owner on 2026-11-13 ("launch"). Current phase: 0.

States: `running` (an agent has it), `review` (reported, the orchestrator is opening the proof), `merged` (on `next/core3d`), `waiting` (its start condition is not met), `blocked` (says why).

## Phase 0

| Id | Package | State | Branch | Merge commit | Open items |
|---|---|---|---|---|---|
| P0.1 | Archive tag, integration branch, plan folder, `evidence/` ignored | merged | (by hand) | this commit | none |
| P0.2 | `base` zone and import-boundary test | running | `wp/P0.2-base-zone` | | |
| P0.3 | TypeScript set-up, check and format commands, publish build | waiting (P0.2) | | | |
| P0.4 | Tool profiles, size guard per profile, `setup 3d`, `THIRD-PARTY.md` | merged | `wp/P0.4-profiles` | `1591521` | default list hash unchanged; setup installs 8 libraries, 591 MB; publish build must compile the `.ts` import in `src/profiles.js` (P0.3) |
| P0.5 | Kernel layer proof on the two libraries | running | `wp/P0.5-kernel-proof` | | |
| P0.6 | Codecs, fonts, rasterizer pieces into `base`; HUD tool | waiting (P0.2) | | | |
| P0.7 | Reference models trial, run as two agents: a (cut-out and part masks), b (depth, camera, 3D scaffold, drawn views) | running | `wp/P0.7a-masks`, `wp/P0.7b-geometry` | | merged when both parts are in |
| P0.8 | Our own finishing operations, proof | waiting (P0.11) | | | |
| P0.9 | Human source data inspection | running | `wp/P0.9-human-data` | | |
| P0.10 | Standalone executable proof | waiting (P0.5, P0.7) | | | |
| P0.11 | Studio sheet, first form | running | `wp/P0.11-studio-sheet` | | |
| P0.12 | Tracing trial | running | `wp/P0.12-tracing` | | weak-model pass by the orchestrator after merge |
| P0.13 | Weapon slice | waiting (P0.11, P0.12) | | | |
| P0.14 | Hull slice | waiting (P0.11) | | | |
| P0.15 | Head slice | waiting (P0.9, P0.14) | | | |

## Conventions set at launch

- `package.json` and `package-lock.json` are owned by P0.4 until it is merged. Other packages install what they need in their own worktree without saving it, and list name, exact version, licence and size in their handover note. The lists are folded into the 3D dependency set after the merges.
- Until P0.2 and P0.6 are merged there is no picture reading in `src/base/`. P0.12 owns `src/core3d/backends/picture.ts` for reading and writing pictures in the meantime; P1.6 settles it against `base`.
- Folders per package in this phase: P0.2 `src/base/`, `test/base/`, re-exports at old paths; P0.4 server registration, command line, `package.json`, `THIRD-PARTY.md`; P0.5 `src/core3d/kernel/`, `src/core3d/backends/` (CAD and mesh files), `test/3d/kernel/`; P0.11 `src/core3d/look/`, `src/core3d/backends/` (renderer file), `test/3d/look/`; P0.12 `src/core3d/ref/`, `src/core3d/backends/picture.ts`, `test/3d/ref/`; P0.7 and P0.9 nothing under `src/`, scripts in `handover/<id>/`.

## Gate of phase 0

Not reached. The orchestrator opens each slice (P0.13, P0.14, P0.15) beside its picture before the briefs that build on it are written (`work-packages.md`).

## Decisions taken from the phase 0 reports

- Axis convention and view names (from P0.11, now the convention of the toolset; P1.4 writes it into the frame vocabulary): right-handed, Y up, metres. An asset faces +Z; its left side is +X. Views are named by where the camera stands: `front`, `back`, `left`, `right`, `top`, `bottom`; `front_left` and the like at azimuth 45, elevation 30; `_low` at elevation -30; any angle as `az:el`. Long assets (weapons, ships, vehicles) follow the same rule: the muzzle or nose points to +Z, so their profile is the `left` or `right` view. Test solids of P0.5 and P0.11 that lie along X are test solids, not a second convention.
- Units at the library border (from P0.5): the CAD library works in millimetres, the mesh library in metres; every signature above the backends is in metres.
- Libraries reach the backends through an importer the tool layer passes (the set-up loader); the default importer inside a backend names each library literally. `core3d` never imports the set-up module.
- Files that run in the browser live in a folder named `page/`; the module-load test skips those folders.
- Human base (from P0.9): the open human-maker base mesh (one closed body of 13 378 quads, one topology for both bases through its shape targets), with the 65-joint naming of the CC0 animation library. Helper geometry, joint cubes, the mouth bag, eye pockets and ear canals are removed. Animation files under AGPL are not used. This is the source P0.15 and P7.1 start from.

## Findings

- P0.7b, a route does not hold: models that read depth and camera from one picture do not give usable proportions. On the white fighter the recovered length : width : height was 1 : 0.97 : 0.26 and 1 : 0.70 : 0.30 against 1 : 0.49 : 0.20 measured on the real views; on the machine gun the point cloud fell apart. The single-picture 3D scaffold model gave a blob. What does hold: surface direction (normals) and depth order per picture are clear and fast (MoGe-2 ViT-S, 0.3 to 1.2 s on the graphics card), and the text reader finds labels. Consequence for P1.7 and the targets with one picture only: proportions come from real views where they exist, otherwise from the agent's stated estimate checked by overlay; the models serve as a normal and depth-order layer under the tracing, never as measurements.
- P0.5: face names survive extrude, cut, chamfer and fillet through the library's own history (178 faces, none unnamed); too large a chamfer can be answered with the edges and the largest value that works.
- P0.11: first sheet about 1 s, later sheets about 0.2 s in the same process; about 9 s as a fresh command (browser start).
