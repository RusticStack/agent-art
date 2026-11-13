# Y2 multi-reference: handover

Branch `wp/Y2-multi-reference` from `next/3d` (e6fa451). State: all seven items have code and a test; limits listed below.

## What exists

- `src/model/refs.js` (pure): the stored set (`normRef`, `mergeRefs`), picture preparation (crop, shrink to 1024 px, rotate, flip), subject mask (`subjectMask`), outlines (`maskLoops`, `simplifyLoop`, `maskOutline`, `innerEdges`), frames (`refFrame`: pixels to metres), the model drawn from a view (`rasterTris`, `rasterView`), scores (`compareMasks`, `bestShift`, `proportions`, `proportionDiffs`), sheet drawing, the first mass (`hullFromViews`).
- `src/refops.js`: the `model_refs` op (action `refs`), `expandOutlineFrom` (blueprint paths), `sheetUnderlays` (plain blueprint sheet).
- Hooks: `src/modelops.js` (`refs` is a stored model key, `update {refs}` merges by id, preview turntable `refs:true`), `src/meshops.js` (`compare {refs}`), `src/formops.js` (`overlay {ref}`), `src/blueprintops.js` (`outline_from`, sheet underlays), `src/mcp.js` (action `refs`; `outline` may be an object), `src/model/style.js` (classification), help in `src/docs.js` (section `refs`) and `src/model/help3d.js` (route line).
- Test: `test/y2-refs.test.js` (9 tests, synthetic references rendered from a made-up craft and drawn shapes).

## Call shapes

- `refs {name, refs:{<id>:{image, view:"top"|"side"|"front"|"rear"|"bottom"|"left"|"right" | cam:{fit:{..}} | cam:{pos, look, fov}, crop?:[x,y,w,h], flip?:"u"|"v"|"uv", rotate?:90|180|270, align?:{a, b, length} | {a, b, model_pts} | {length}, kind?:"shape"|"style", note?, bg?, tol?, holes?}}}`; `{<id>:null}` removes; `refs {name, remove:[ids]}`; `refs {name}` lists. `update {name, refs:{patch}}` is the same patch. A new name creates the model.
- `refs {name, outline:{id, bg?, tol?, simplify?, points?, holes?, edges?}}` -> `pts`, `holes`, `edges`, `check` image.
- Blueprint path `{id, outline_from:"<ref id>", outline_opts?}` (in `blueprint` or `patch`): pts and holes filled in; reply `outline_from`.
- Blueprint sheet: each view's ref under its drawing; reply `refs_used`, `sheet[i].underlay`; `refs:false` leaves them out.
- `form {name, overlay:{ref:"<ref id>", size?, opacity?}}` (also `refs {name, overlay:{id}}`).
- `refs {name, build:{top, side?, front?, split?:"branches", stations?, section_points?, as?, mirror?}}` (alias `from_refs`).
- `compare {name, refs:"all"|[ids], size?, hide?, only?, path?}` (also `refs {name, compare:"all"}`).
- `preview {name, views:"turntable", refs:true}` adds `refs_sheet`; `refs {name, turntable:{n?, size?}}` alone.
- `refs {name, measure:true|[ids], limit?}`.

## Smoke outputs here (synthetic only)

- `compare-sheet.png`: the craft with its arms cut short against its three views: top row scores lowest.
- `build-from-refs-compare.png`: the first mass built from the three silhouettes, compared with them.
- `outline-check.png`: a bracket with a window on a gradient backdrop: outline, hole, one inner edge.
- `sheet-underlay.png`: a blueprint side view with its reference under the drawing.
- `turntable-refs.png`: eight angles and the top, each beside its nearest reference.
- `overlay-side.png`: the model over the side reference.

## Known limits (not done or partly done)

- Background `auto` follows the backdrop from the picture's border and stops at edges. A subject whose colour matches the backdrop with a soft rim leaks. A surface coloured like the backdrop inside the subject is cut as a hole: set `holes:false` on such refs (the reply warns when holes were cut).
- The first mass is one loft per piece of the top outline: width from the top, height from the side, section from the front outline at each station. A keel, drooping arms or anything the three outlines cannot say needs points moved or more masses. Branches are found along the length only (pieces that separate in the top view).
- Design sheets (`blueprint.sheet`) do not take refs as underlays on their own yet (their own `underlay:{image}` still works). Only the plain blueprint sheet does.
- `outline_from` works on blueprint paths, not on `plate` / `extrude` parts.
- Perspective refs are scored in pixels only (no cm), and `crop` is not applied to them (the camera fit is for the whole picture).
- The turntable refs sheet is a clay software render, not the three.js preview.
- Tool list grew by 16 characters (cap 47131 -> 47147): action `refs` and `outline` taking an object.
- Landing page of the 3D help: the alias sentence ("Same words on every part: ...") moved from the route to the end of the parts section to stay under 10000 characters (9996 now).
