# Status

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

## Findings

None yet.
