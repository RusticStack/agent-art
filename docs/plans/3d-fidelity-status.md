# 3D fidelity: status

Companion to `3d-fidelity.md` (now version 4). Updated 2026-11-12 against `next/3d` tip `74243ec`;
the previous update was at `4482b81` (2026-11-11). Development was paused on 2026-11-10 and resumed
by the owner on 2026-11-11. Sections below keep their history; the first section is the current state.
Numbers marked "not verified" were not checked against git or a log when this file was written.

## Current state (2026-11-12, `next/3d` tip `74243ec`)

Merged since the previous update (`git log --first-parent 4482b81..next/3d`, oldest first):

| Package | Merge | Date | What landed |
|---|---|---|---|
| P0.6 | `c157ac0` | 2026-11-11 | Model critique with verified fixes, `art_asset` (critique, allow), bench3d formula 3 |
| V1 + V3 (v3 hull surface) | `2ff9b48` | 2026-11-11 | Ship parts with volume (airfoil wings, fins, gear, engines, canopy, anchors), liveries, clean surface, palette atlas export |
| E6 | `1ab1fab` | 2026-11-11 | Runtime environment (sky, sun shadows, haze, clouds, cloud sea, time-of-day presets), `env` in previews, scene environment block |
| E4 | `d90df0c` | 2026-11-11 | Vegetation (trees, shrubs, hedges, flower beds, grass, potted plants; variants, detail levels, instancing; wind helper) |
| G1 | `57fc11e` | 2026-11-11 | Project style (roles, liveries, presets, style check with verified fixes, set review, brief); ship liveries and plants read the project style |
| E2 | `19d3bf0` | 2026-11-11 | Curved architecture (platform, arc beam, colonnade, canopy roof, curved wall, glass tower, railing, kerb, ramp, stair), walk areas, project style roles |
| E7 | `1035d63` | 2026-11-11 | Vista (cloud sea banks and cumulus, seeded skyline, traffic streaks), `scene.vista`, `/vista` runtime helper, vista shot in place previews |
| E8 | `ea73b97` | 2026-11-12 | Scene critique (score, ranked findings, verified and constructive fixes, text plan map, `scene.intent`, open-area budget) |
| F1 | `ef06c5f` | 2026-11-12 | Review follow-ups (socket group lookup, lighter styled architecture, marker lengths in metres, draw-call estimate, scene advice, scatter on walk surfaces, unknown-option convention, place preview framing, verified unwrap advice) |
| A1 | `0b541cd` | 2026-11-12 | Archetype engine (constraint solver, design languages, form kit, sub-assemblies, sameness; `art_asset` options / design / vary; families handheld, equipment_rack, power_cell) |
| E3 | `e292d8e` | 2026-11-12 | Ground and water (paving, deck, planter beds, pool, channel, fountain; water export marker and `/water` helper), plant base fixes |
| F2 | `74243ec` | 2026-11-12 | Follow-ups (place critique sees parts inside a model, fine paving pattern, deterministic unwrap deadline test, preview bundle without the node-material chunk, options detail out of the schema, vista shot / clear lanes / district window tones) |

Checks at the tip: the last post-merge suite was reported as 1099 pass, 0 fail, 1 skipped, and the
limits golden passes (figures reported by the orchestrator; not verified here, no log was read). The
tool-list cap in `test/quality.test.js` is 45,721 characters (verified in the file, F2.7 measurement).

In flight (worktrees under `.claude/worktrees/agent-<id>/`; use `git worktree list`):

| Package | Branch | State |
|---|---|---|
| E5 set dressing | `wp/E5-set-dressing` (tip `35ceda2`) | Fix round, narrowed to scene-level items (avenues, lamps, benches, dress scoring speed). Not merged. |
| V3 hero ships (v4) | `wp/V3-hero-ships` (tip `9d97f4b`) | Running. Four original hero ships, cockpits, one walkable interior, Sonnet trial, `gaps.md`. |
| W3 hero weapons (v4) | `wp/W3-hero-weapons` (tip `b73d343`, a V3 commit; no W3 commit of its own seen) | Running. Five original hero weapons, attachments, fire / reload animation, first person with arms. Worktree state not inspected. |
| MCP survey | no branch | Running. Report will be at `C:\dev-overflow\claude-tmp\research\3d-mcp-survey.md` (pending). |

Parked, not merged (owner decision 2026-11-12, plan D19):

| Package | Branch | Why |
|---|---|---|
| V2 ship archetype | `wp/V2-ship-archetype` (tip `4b68922`) | Output rejected by the owner ("random blobs with thrusters"). Handover: `docs/plans/evidence/V2/handover.md` on that branch. |
| A2b weapons | `wp/A2b-weapons` (tip `180d97f`) | Archetype route de-prioritised in favour of hand-built hero weapons (W3). README on that branch judges it against the owner's ship test. |

Open items:

- Rounded hedge and `flower_bed` fail `sharp_edges` (74 % and 56-84 % of hard-edge length against a 30 %
  limit). No change kept; the recommended fix (a), treat plant parts by silhouette folds only, and the
  later geometry fix (b) are in `docs/plans/evidence/F2/notes.md`. Whether (a) has since landed: not verified.
- Critique score calibration: 100 means "no defect", not "good". Scores must not close a look item (plan D23).
- Viewer chunk sizes are near their caps (the three chunk was 223.8 of 225 KiB gzip when P0.2 merged;
  F2 removed the node-material chunk from the preview bundle; current sizes not verified).
- Evidence PNG weight in `docs/plans/evidence/` keeps growing (size not measured).
- Older follow-ups below (bent-hull interiors, hull v2 groove edges, bevels on loft v2 and ribbon, bench
  0.3, scene-brief baselines) were not re-checked in this update.

Owner quality verdicts (these override any score):

- E7 vista sheet: "nowhere close to orison ... looks like you're testing the tools".
- V2 ships: "random blobs with thrusters"; "very far ... even for a low poly version".
- Archetypes: "making into specific archetypes"; tools "can't be the constraint it should always be
  capable of hand building new things with high quality, not only via templates".
- Low poly does not mean less detail or simple shapes: ships as complex as the references, fully
  textured, with proper cockpits and interiors; weapons fully animated, with attachments.
- "we are going on the correct direction now" (hand-built hero approach).

Next: plan version 4 (D18-D23, Phase H). Hero packages V3 and W3 finish first, then O1 (after the
survey), S1 strategy-style check, and R1 op-set consolidation (existing archetypes become presets).
Standing brief rules: `C:\dev-overflow\claude-tmp\briefs\rules.md`.

## Merged into `next/3d` (tip `f45ba21` before this file; history up to `4482b81`)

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

Merged later on 2026-11-11, each after an independent Opus review and a fix round (the fix rounds
themselves were not re-reviewed; the post-merge suite was green each time): **Q2** benchmark 0.2
(`bench3d/baseline-0.2.md`), **P1.4** loft v2, hull v2, ribbon, sweep winding, shared unknown-option
helper `src/model/options.js` (`df5035e`), **P1.1 + P1.2** global normal pass, bevels, class-based
`bevel:"auto"` (`b105cdf`), **E0** place previews with interiors and levels (`17a36b8`), **Q1** quick
fixes (`de000fa`), **E1** scene document with verified check fixes (`d8857ec`; its post-merge
suite was started but not read when this file was written).

## In progress as of 2026-11-11 (history; P0.6, V1 + V3, E2, E4, E6 are all merged, see the current state above)

Worktrees are under `.claude/worktrees/agent-<id>/`. Branch names are stable; use
`git worktree list` to find the directory.

| Package | Branch | State | Next step |
|---|---|---|---|
| P0.6 critique + `art_asset` | `wp/P0.6-critique` | Last fix round after the fifth review (an incomplete critique must not raise the bench score, `allow` visibility, units, repetition grouping), then merge of `next/3d`. Review material: `C:\dev-overflow\claude-tmp\p06-review5`. | Merge. Unblocks A1, G1, G2, G3, E5, E8, P0.7. |
| V1 + V3 ship parts, surface | `wp/V1-ship-parts` | Review fixes accepted; last merge of `next/3d` (mirror and socket overlap with Q1). | Merge; then V2 (needs A1). |
| E2 curved architecture | `wp/E2-architecture` | Started (Opus). | Review, merge; then E3. |
| E4 vegetation | `wp/E4-vegetation` | Started (Opus). | Review, merge. |
| E6 sky, light, air | `wp/E6-sky-light` | Started (Opus). | Review, merge; then E7. |

Each implementer merges `next/3d` into its branch before reporting. Tool-list size is 44,117; the cap
is raised by exactly each package's measured growth: at most 150 characters each, reported.

Open follow-ups from the reviews: interiors and walk_check on bent hulls are refused, not solved;
hull v2 grooves lose their soft edge when branches are unioned; bevels build nothing on loft v2 and
ribbon (a note says what to use); marker data in smooth is internal units; upper-level eye shots can
be mostly sky and far stray objects are not trimmed in place previews; ship gear bays on bent hulls
are flat plates; adopt the unknown-option helper tool-wide; bench 0.3 (judge calibration on the
owner's verdicts, set-level originality, sameness scope, three.js sheets); scene-brief baselines.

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
- 2026-11-12, plan version 4: D18 target first, tool second; D19 general operations are the product,
  archetypes are optional presets (V2 and A2b parked); D20 plural form languages; D21 calls and sizes
  reported per asset with a weak-model trial; D22 definition of done; D23 look gates judged against
  the owner's references.

## Queued after the above (superseded on 2026-11-12 by the version 4 order in plan section 8.5)

Order is plan section 8.5 (version 3): Q1 once P0.1 is merged; then form (P1.1, P1.2, P1.4, P1.5,
A1, V1-V3, E1, E2, E5) to Milestone F; then places (E3, E4, E6-E10, A3, P0.5, P0.7) to Milestone E;
surface work (Phase 3a) after that. Open follow-ups recorded in review reports: P1.3 hull sections
not wired; sweep normals at bends; P0.1 size warning cannot catch px numbers in large classes; P0.9
round 2 unreviewed.
