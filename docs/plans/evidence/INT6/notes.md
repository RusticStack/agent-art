# INT6: X5 merged into next/3d (which holds X4 and X6)

## Handover
Branch `wp/INT6-x5` from next/3d a2f7fc5, `git merge --no-ff wp/X5-form-surface-camera`. Tests: `test/int6-merge.test.js`
(neutral slabs, a plate, a box seat, a bar on a card, blocks on a red sheet; the browser tests skip only with no
Chromium). Smoke renders: run it with `INT6_EVIDENCE=docs/plans/evidence/INT6`.

Conflicts (both sides kept):
- `src/model/form.js` faceDecal: X4's marks / stepped shapes (`shapes: [...d.shapes, ...ms]`) together with X5's lift over
  the highest facet of a faceted face (`lift + rise`).
- `src/preview3/stage.js` stageReply: X4's `light_range` line kept; X5's directional cap line and the rig cap line
  (joined into one `light_capped`) kept.
Auto-merged files read for consistency: formops, modelops (matchLook stored presentation start next to X6's ground
parts), docs, style (facet_tone 0..0.6 comment next to X4's MARK_FIELDS), options (X5 tint next to X6 frame keys),
lookmatch (X5 keep-the-better next to X6 light reply fields), lookhelp, both stagepresets / envpresets pairs
(byte-identical between src/preview3 and packages/three/src).

Interaction checks (all in test/int6-merge.test.js):
1. Wear after X4 add_ridge: the drawn ridge split the slab 6 -> 13 faces, wear_drawn "grime 1 on 7 faces, edges 0.35
   on 6 faces .. 0.5 m tiles" (every face carries a wear texture), local std on the top 1.05 clean -> 3.59 grime.
   After X6 to_form with a carried cut: grime renders on the converted grip (std 0.41 -> 1.83 in the patch used);
   wear_drawn says "0.25 m tiles" for scale 0.5: on a weapon-scale model the grime texture is capped at 512 px, the
   reply states the real tile (true, not a tiling bug; no warning). Faceted face: a stepped frame + text on "deck"
   lies over the highest facet; a stepped mark on "deck.2" lies on that facet's plane (within 2 mm).
2. Gunmetal bar with edge_highlight 0.45 on a #808080 card, showroom, key az 70 el 55 x2.5: face 3.9 / 255 before
   (crushed). Changed `gunmetal` base #3e434a -> #50565e in src/model/matlib.js: face 9.7, chamfer 95.4, card 113.1,
   cast shadow on the card 52.1 at rgb 52,52,53 (neutral). Not changed: dark_anodised reads 0.0 on the same face
   (owner X6 material; a follow-up should lift it too).
3. Match on the saturated red ground sheet: the full suggestion scored worse (histogram 0.1031 vs 0.0815 before), the
   exposure-only retry scored 0.0378 and was kept (`kept: "after (exposure only)"`). The after panel is no longer
   over-exposed (interaction3-match-red-sheet.png).
4. Mirror form beside an X4 cloth path: a -x point 0.4 mm off is welded (point_warnings), the def box copy is closed
   with its twin (12 faces); X6 hide:"sl1" (the use id) drops both mirror sides (24 triangles), hide:"mat" drops the
   cloth. The hidden flag on the use reaches every copy (expandUses carries it).
5. Loosened tests re-measured after the merge: rl1-look region ratio 0.6035 (old bound 0.6 still fails: kept 0.62);
   x1 #15 centre sample under hangar is the box [79,77,76] (old sample cannot hold: kept the beside-the-box sample);
   int4 framing bottom edge differs by 14 px (old 3 px fails: kept 20). Nothing could be tightened back.

Changed beyond the merge: `gunmetal` base colour in src/model/matlib.js (item 2); new test/int6-merge.test.js (6 tests).

## Validation
Full suite (129 files, every test file but test/limits.test.js, concurrency 2): 1453 tests, 1452 pass, 0 fail,
1 skipped. Limits golden by name pass. quality / tokens / llms / style 85 pass; tool-list cap unchanged at 47131
(measured 47131). vitest 992 / 992. build:ui, check:ui (types not stale), check:build pass: preview bundle
812.8 / 972.8 kB raw. llms-full.txt regenerated with npm run docs:llms.

Evidence: interaction2-gunmetal-bar-showroom.png (dark face, bright chamfer, grey cast shadow on the card),
interaction3-match-red-sheet.png (reference, before, kept "after (exposure only)", not over-exposed).
