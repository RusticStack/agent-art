# X10 handover (replies, patches, tool bugs from round four)

Branch `wp/X10-replies-bugs` from next/3d 0443df3. Tests: `test/x10-replies.test.js` (one test per item, neutral shapes).

## Status per item
1. Reply size: done. `src/model/replycompact.js`. A form call that did not re-send the whole form (patch, merge, edit,
   overlay) lists only the masses whose build changed (signature of geometry + fields, old form built once more) and
   any mass with a problem; `masses_rest` sums the rest (count, faces, triangles, closed, detail by kind, ids, a count of
   their unchanged warnings); `warnings_shared` names each repeated warning once with its masses; `masses_removed`. A
   whole store of more than 24 masses lists the problem masses and groups every warning once. `reply:"full"` keeps all.
   Every mass report has `detail:{groove, rail, pipe, shell, decals, wire_tubes, ..}` = what was built.
   Blueprint patch replies list `stamps_grew` only for stamps the patch touched. Scene / update replies cap the
   material list at 24 (reply:"full" all).
2. Patches: done. `src/model/prespatch.js`. `update {presentation:{patch:{..}}}` (objects merge, null removes, lights
   by name with add); every presentation is checked at update like the preview reads it. `update {set:{<part id>:
   {marks:{<id|index>:{..}|null, add:[..]}}}}` patches list fields of a part by item.
3. Black render: done (guard + both stamp bugs). The black frame itself did not reproduce on the final gun (same rail
   stamp, same materials: renders normally), so the guard is the safety net: `src/preview3/renderguard.js` reports
   `render_black`, `suspect_geometry` (non-finite / zero-normal / degenerate by part id) and the next step. Root causes
   found: a stamp instance ignored `x` / `x_at` / `x_w` (now read, so the rail lands where asked); unread instance
   fields are named; ribs / vent `dir:"u"` growing past the host says how to get a row along u.
4. Text on ground surfaces: done. Renders show the default already reads right from the outward side
   (`text_xz_default_top.png`); the tester's camera looked from the far side, so the text was upside down (a D turned
   180 degrees looks mirrored). New `read_from` (mark or cloth; "+z", "-x", "back", [x,y,z]) turns / mirrors text for
   that reader (`text_xz_read_from_minus_z_top.png`), `angle` turns any mark; tested per plane and side. Big stepped
   letters in one text mark build. Cloth help states u / v per plane.
5. Sheet underlay: partly. The sheet reply now states each view's axes ("right +z, up +y, seen from -x") and an
   underlay note; `underlay.flip:"u"|"v"|"uv"`. Finding: the sheet side view runs +z to the right, but the model
   preview's "side" cell draws the barrel (+z) on the left, so preview side and sheet side are mirror images. Not
   changed (it would change existing preview output); needs an owner decision.
6. Errors late or wrong: done. Store runs the layer-part build check (`src/model/bpdry.js`, about 50 ms on the gun)
   and the strict tube option check; `pts:[]` on a rod / stack is dropped with an auto_fixed line; the per-path
   problem pass now gets the blueprint anchors (a valid anchor was blamed); `edge_highlight` on a rod builds (a warning
   says it does nothing on a round rod); sheet views as a list of `{id, ..}` work, other lists get the right form.
7. Overlay decals: done. Decal triangles carry their texture alpha; the clear backing is not painted.
8. Set floor: done. `set.floor:"lowest"|"y0"|<m>`; a ground part's base by default when there is one; reply `floor`
   says which. Changed `packages/three/src/stage.js` and both stagepresets copies (kept identical).
9. Rods in form: done. `src/model/formrod.js`: a mass `{id, rod:{from, to, via, r, sag|slack, wires, gap, sides, clips}}`
   between form points, mirrored with the form, counted in the reply and patch signatures.
10. Cost review: done for the largest kinds (see below).

## Replay (bytes; `C:\dev-overflow\claude-tmp\x10\replay.mjs`, base = next/3d 0443df3)
| call | args before -> after | reply before -> after |
|---|---|---|
| cockpit form store (207 masses) | 52227 | 110550 -> 6800 |
| cockpit form patch (one point) | 78 | 110714 -> 2430 |
| cockpit form patch (one mass field) | 70 | 110723 -> 2658 |
| ship form store | 12694 | 11538 -> 2148 |
| ship form patch (one point) | 76 | 11583 -> 2134 |
| smg blueprint patch (one set + one stamp) | 167 | 1644 -> 474 |
| smg scene update (whole parts) | 5197 | 2787 -> 1831 |
| smg scene change of one mark + one placement | 4672 -> 97 | 2787 -> 1831 |
| smg presentation change (exposure + key) | 526 -> 103 | 2787 -> 1879 |

## Not done / for others
- Preview side vs sheet side mirror (item 5 finding).
- The exact round-four black frame was not reproduced; only the guard and the found causes are fixed.
