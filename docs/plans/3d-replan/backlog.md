# Issue record of the archived 3D line (not a work list)

This file is a record. It lists what was wrong with the unreleased tools on the archive branch `next/3d` when development was paused on 2026-11-13. Nobody works through it. The new line starts from `main` (`repo-decisions.md` W1), so most rows describe code that is not carried over. What each row means for the new tools is in `README.md` section 5; the work itself is in `work-packages.md`, whose packages cite rows from here as cases the new tools must pass.

Every item was reported by a package of 2026-11-13 (Y1 to Y7, Z1 to Z3) or seen by the orchestrator in that package's renders. The paths it names (`docs/plans/evidence/<package>/notes.md`, `docs/plans/3d-known-limits.md`) exist only on the archive branch. The status words (`open`, `partly`, `decision`) are the state on that day and are not updated; every `decision` row has since been decided in `README.md` section 7.

The owner's gate that came with this list still holds, in the plan's words: no test round and no MCP rebuild until the tools are proven able to reach the targets, with reference views that carry the subject's detail and a proof build of each target judged from every rotation (`orchestration.md` sections 2 and 7).

## 0. Owner direction given during the pause (2026-11-13). All three are done: the architecture is `architecture.md`, the human system is `human-system.md`, the scope question is answered by `README.md` R1

| # | Item | Status |
|---|---|---|
| 0.1 | Architecture first. The 3D tools have been mixed into one tool without a plan. Write an architecture plan for the whole 3D toolset and get the owner's approval before any more feature packages: separate, well-bounded tools, a shared core, clear formats. Scope: tools for making assets and animations that are exported; where they are used is not ours. The measure is an agent doing better than with a general 3D-editor MCP. Re-sort sections A to F under that plan (what stays, what moves, what leaves scope: scenes, sets, looks). | open |
| 0.2 | Human system. The Z2 figure work is to be dropped and scrapped (owner). Replace it with a proper sculpting tool that always starts from a naked base human at correct real-world size and proportions, in the faceted look of the person in the private target picture of the prone marksman (real facial planes, not a mannequin of boxes). Hair is a separate asset. Armour, clothing, helmets and gloves are a separate wearables tool that fits onto the base. Goal: a low-poly counterpart of a parametric digital-human system, usable by any game. | open |
| 0.3 | Before removing anything: ask the owner how far "scrapped" goes (Z2 only, or the older figure tools too; Z2's HUD changes are unrelated). Z2 is merged in next/3d as f3c52d9, not pushed. Section D rows D5 to D8 and D10 are superseded by 0.2. | decision |

## A. Reference views (highest priority; from Y2, Y6)

Seen on the weapon side-view reference (private sheets under `C:\dev-overflow\claude-tmp\y6\private\`).

| # | Issue | Status |
|---|---|---|
| A1 | Contact / floor shadow is kept as subject (round the butt pad, stock toe, grip toe, under the receiver). | open |
| A2 | Through-openings are cut wrong: stock opening wavy, cut 5 to 12 px short of its rim, false island inside; trigger guard an odd finger shape; foregrip polygon opening ragged; on the mat test case one pocket under a tube is missed. | open |
| A3 | False edges: notches on the upper rim, false slits on a glowing strip and in the muzzle block (one not listed in `doubt`); ragged rail end (about 20 px); small false teeth on the stock's lower edge. | open |
| A4 | The patterned backdrop is classed "smooth"; the tile / pattern model is rejected on the real picture. Two extra passes (edge snap, opening growth by local colour) are in the code and change nothing: fix or remove. | open |
| A5 | Regions miss small detail: grip ribs, gear teeth, most screws, all lettering. Large dark housings are split along shading, not along part edges. Estimated half to two thirds of visible parts carried (by eye, not measured): needs a measured score against a hand-made truth. | open |
| A6 | Mirrored-picture check by lettering gives "normal" on a visibly reversed picture; the side-facing hint did not fire either. | open |
| A7 | `doubt` boxes are coarse (12 large boxes); they should bound the doubtful stretch of the line. | open |
| A8 | Compare sheet uses a clay software view, not the three.js preview; turntable refs sheet is separate; perspective refs are scored in pixels only and ignore `crop`. (Y6 item 3, not started.) | open |
| A9 | First mass from views is a loft per top-outline piece: blocky pods, flat arms; no true visual hull from all views, no re-mesh to clean facets, no rounded sections. (Y6 item 4, not started.) | open |
| A10 | `outline_from` works on blueprint paths only (not `plate`, `extrude`, limb paths, form trace / facet guides) and keeps a coarse default (simplify 2, 64 points); no `fit:{to:"ref"}`. (Y6 item 5, not started.) | open |
| A11 | Refs are underlays only in the plain blueprint sheet and the form overlay, not in every design sheet kind. | open |
| A12 | Parts of a whole: `part_of` and `region` are accepted on a ref and do nothing; a cockpit cannot use its ship's views, a magazine its weapon's. (Y6 item 6, not started.) | open |
| A13 | The ship and cockpit reference views were never run through the new mask / regions; only the weapon side view was. Silver hull areas the colour of the backdrop were cut as holes in Y2 (needed `holes:false`). | open |
| A14 | Y2 / Y6 tests were written alongside the code, not failing-first; one Y2 assertion was changed for the four-column sheet. | note |

## B. Connected, sculpted bodies (from Y1, Y5)

Seen in `docs/plans/evidence/Y5/item9-proof.png`: one closed solid, but stock bars are sticks, grips are slabs, housings are plain boxes.

| # | Issue | Status |
|---|---|---|
| B1 | A housing segment is a straight prism: no taper along a segment, no sloped or curved top, no compound surface. | open |
| B2 | Frame / limb bar sections are only rectangle, octagon or round: no I, U or drawn section; bars come out thin against the target's thick sculpted frame. | open |
| B3 | Features (pocket, step, slot, rail, rib row, boss, through) follow the view axis, not the face normal: skewed on raked or curved faces. | open |
| B4 | No chamfer on feature rims, no fillet inside pockets. | open |
| B5 | Rib grooves that cross another feature can fail (2 of 5 in one test); they are dropped and named in the reply. | open |
| B6 | Body chamfer on round bodies: 19023 triangles, 84 s, and every feature then fails; the proof runs without a body chamfer. Proof build 54 s for 9438 triangles. | open |
| B7 | Sculpt (`to_form {style:"sculpt"}`): concave outline self-intersects; no front-view or top-view outline; no `width_at`; a sculpt cannot be a `body` member; a sculpt's `edge_highlight` gets no flag / taper (Y7). Only the dropped material is fixed. | open |
| B8 | Both sides by default applies only to a new first-person weapon blueprint with no one-sided `x` span; other symmetric props stay opt-in. | partly |
| B9 | The both-sides default mirrored a wrapped decal in `test/z1-decalwrap.test.js`; that test's blueprint was pinned to `sides:"near"`. Choice: keep, or leave decals out of the default. | decision |
| B10 | Items 3, 6, 8 of Y5 have only the one proof sheet as render; items 2, 4, 7 none. Tests written alongside the code. | note |
| B11 | Y1 leftovers still to confirm after Y5: crowded small facets at strut ends (Y5 added `min_facet` and tips: verify on the frame case), `join` across a form mass and a blueprint part in one body. | open |

## C. Marks, grime, cloth, set, neutral look (from Y4, Y7)

| # | Issue | Status |
|---|---|---|
| C1 | Decals: resolution does not follow decal size; a rotated mark is clipped with no warning; no `text_along:"sides"` on a triangle badge; lettering edges rough at decal scale; no marks on a set cloth. | open |
| C2 | Barcode "garbage" with a flipped box could not be reproduced (the flipped box is now accepted): re-check with the tester's exact call in `bench\round5\smg\calls.txt`. | open |
| C3 | Grime: heavy `cloud` and `patchy` still read close to black on mid-grey; `speckle` and `streak` look like cloud with a few dots / runs from a distance; white at 0.25 is faint. The target look is clean: check the presets against it. | open |
| C4 | `test/x9-grime.test.js`: one line now passes `calibrate:false`. Needs the owner's confirmation. | decision |
| C5 | Cloth: `tone`, `fold`, `facet` show nothing from a raised camera (a faceted red cloth is one flat colour in studio); no `rough` / material fields; no warm / cool sweep. (Y7 item 4, not started.) | open |
| C6 | Set: no hangar `yaw`; light-strip spill is a large near-white patch and its glow too strong; no strip along a ridge / lip; no `shadow:false` on fixtures. (Y7 item 5, not started.) | open |
| C7 | No neutral model-only presentation for judging a model from every turntable angle with identical light. Needed for the "model first, every rotation" method. (Y7 item 6, not started.) | open |
| C8 | Floor reflection amount for a polished floor; glint sprite on a highlight point. (Y7 item 7, not started.) | open |
| C9 | Edge highlight margin is thin: the plain chamfer is 1.05 to 1.07 of the card in bay and hangar against a required 1.0 (`test/x13-chamfer.test.js`); any look change must re-run it. The preview has no option for the old broad softbox. | open |
| C10 | Y7 did not open its `edge-bay`, `edge-dusk`, `edge-studio`, `edge-hangar`, `grime-presets` renders (measured only). Open and judge them. | open |
| C11 | Y4: shadow stepping at grazing light did not reproduce (guard test only); the tester's weapon scene was rendered once with no before image; three preview changes have no option back (16-tap filter, shadow map sized to a model under 2 m, broad softbox off rough surfaces). | note |

## D. Known-limits list (from Z1, Z2; Z3 pending)

| # | Issue | Status |
|---|---|---|
| D1 | Z1 not started: H3 (skin lumpiness by default), G1 and G2 (look operations locked in generator family code), every "to verify" entry L1 to L8, H1, H2, H4, H5, and the neutral hull-section proof. | open |
| D2 | L10 partly: the boolean still runs for a trim outline with its own profile or taper, for outlines over 12 convex pieces, and for one rounded case where the clip attempt is wasted (119 ms against 63 ms; cause: tiny nudge features close under the checker's weld). No smoke render. | partly |
| D3 | L11 remaining: bend round one axis only; the section must be visible whole from the bend axis; not run on a real hull skin with recesses, vents and a canopy frame. | partly |
| D4 | After Z1's last tolerance change in `src/model/prismclip.js`, these were not re-run: `w3c-stamps`, `fm2-text`, `x4-scene`, `y1-bodies`, `x1-tester-bugs`, `x2-tester-bugs`, `k1-limits`, `k3-limits`, `x13-chamfer`. | open |
| D5 | Figures (Z2): plates have no panel lines, vents, bolts, decals, trim colour, straps or hoses; the helmet is one section shape scaled along its height; fingers are chamfered blocks, not gloves; C5 verified for muscle only, not cloth form. | open |
| D6 | First-person 3D arms (Z2): the proof frame is poor: camera almost inside the forearm, weapon cut off at the frame edge, trigger hand hidden, hip hold; no shoulder shift, so the weapon had to be moved close for the support hand; blank backdrop; no sprite strips from the 3D arms. | open |
| D7 | Figure cost: 11 plates is about 22,000 triangles and 4 to 9 s, because stand-off plates are dense. | open |
| D8 | The software preview fallback does not turn its light for back views. | open |
| D9 | U5 partly: lossy and animated WebP screenshots are refused. U3 fixed for Latin only. | partly |
| D10 | Z2's HUD entries (U2, U3, U4, U6) were done by a sub-agent and not reviewed line by line; one edit to the compare hook in `figureops.js` was re-covered only by `figure-o2` and the z2 files (`figure`, `k3-limits` not re-run). | open |
| D11 | Z3 not started: F3 (soft / volumetric smoke, fog, motion blur), F5 (effects tuned for looks), X1 (lazy viewer bundles 54.5 of 55 kB). The effects half of X3 is not verified. | open |
| D12 | P5 partly: the default flower-bed kerb is still square and still flagged; it passes only with `kerb:{bevel:0.02}` (a default chamfer broke the twin test in `test/style.test.js`). | partly |
| D13 | P1: the place score is calibrated on made-up cases and an eye-ranked set, not on the target images. | open |
| D14 | Places look (seen in `docs/plans/evidence/Z3/proof_pad_dusk_haze.png`): buildings are pale boxes with blank walls and no large curved forms; the skyline is identical window-grid blocks standing on the cloud like cut-outs, one filling a third of a frame; one pale tone everywhere, no accents, panel breakup, signage or livery; crowd figures are three stacked boxes; no mid-size structures (gantries, canopies, vehicles). | open |
| D15 | A dressing piece near the queue glows white hot at dusk and night (second bloom fault, visible in the proof). | open |
| D16 | Cockpit interior from a drawing (seen in `docs/plans/evidence/Z3/x3_cockpit.png`): reads as an office booth: flat walls with square windows, a desk-like console block, ceiling strip lights, no curved canopy or canopy frame, the stick stands alone on the floor in front of the seat. Far from the cockpit target. | open |
| D17 | `solid` differs between the two forms of one place (0.02 vs 0.18); the ramp warning reads "1:12 is steeper than 1:12". | open |
| D18 | Z3: `npm run build:ui` and `check:build` were not rerun after the last preset edit; `k1-imports`, `e0-place-review`, `scene-review` not rerun after the merge. Other branches that edit the old cap literal in `test/quality.test.js` will conflict once (the size now lives in `test/tool-list-size.json`; `npm run tools:size -- --write` restates it). | open |

## E. Failing or unowned tests on next/3d

| # | Issue | Status |
|---|---|---|
| E1 | `test/t2-trace.test.js` D7 fails on an untouched next/3d ("old yaw 74.25"). Nobody owns it. | open |
| E2 | The style test timed out at 110 s once in the main checkout (it passes in the packages' runs): find out why it is slow. | open |
| E3 | No full-suite run has happened since the targeted-tests rule; whether one is wanted before a push or release has not been asked. | decision |

## F. Method and process, still owed

| # | Item |
|---|---|
| F1 | Proof builds of the three owner targets (ship, weapon, cockpit inside its ship) by the tool developers, model only on the neutral look, every reference view set, judged from every rotation. Tool gaps found there are fixed before any tester round. |
| F2 | Update `docs/plans/3d-known-limits.md` rows for what Y1 to Y7 fixed and add sections A to C there (or keep this file as their home). |
| F3 | Rewrite `C:\dev-overflow\claude-tmp\briefs\test-phase.md` for round six (model first, refs first, bodies first, MCP tools directly, turntable against every original view). |
| F4 | Then, and only then: `npm run build:ui` in the main checkout, confirm the MCP registration points at the local checkout, the owner restarts, round six on Fable 5.2. |
| F5 | Later phases unchanged: asset skills with weak-model trials, `art-startup` skill, strategy-style check, side-by-side gate, showcase (ask before publishing), final three-model test. |
