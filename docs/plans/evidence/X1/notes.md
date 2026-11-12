# X1: tester bugs (handover)

Branch `wp/X1-tester-bugs` from `next/3d`. Tests: `test/x1-tester-bugs.test.js` (one test per item, named `X1 #<n>`).

## Status
- #1 fixed: hull rooms build panels / trims on the left and right lining (bent with `lining_wrap`, src/arch/liningwrap.js),
  ribs as ring frames over sides and roof, `walls:[{side|edges, paths}]` (left / right bent, front / back on the
  bulkheads). New: src/arch/inhulldetail.js; build_place prefixes `lining_wrap.liner` (src/place/ops.js).
- #2 fixed: `walls[].edges` takes i, [i] or [i0, i1] (`wallEdges` in src/arch/room.js), clear error otherwise.
- #3 fixed: `KIT_OPTIONS` table in src/arch/kit.js: typed checks naming item + field + type, `mat:true` = default,
  unknown options are notes; help lists the table (src/arch/bdocs.js).
- #4 fixed: build_hull layers skip op:"decal" (note says linework builds them); `layers:{paths}` documented.
- #5 fixed: part `material:{color, ..}` lifts the colour (src/model/surfaces.js partForSpec); a blueprint role with
  `emissive` glows on build_hull bodies and layers (glowRef in src/model/buildhull.js).

- #6 fixed: strip lights = area lights by default (as:"points" = old), bulb:false, fog_card / god_ray out of size_m (size_with_fx_m).
- #7 fixed: drawing compare scores only drawn parts (drawingSplit / subMesh in src/model/compare.js), not_in_drawing lists the rest, all:true = old.
- #8 fixed: compare expands stamps. #9 fixed: perspective compare box / seed / tolerance / edge / backdrop / select mask (isolateObject in src/meshops.js).
- #10 fixed: expand proposals validated (validOnly), off holes, bolt caps by size class. #11 fixed: glyphs 6 and 9 redrawn; reference table test.
- #12 fixed: perspective overlay 1024 px with region boxes (scores stay at the fit grid). #13 fixed: wearRoot shares form-wear variants.
- #14 fixed: overwrite keeps blueprint; round note; lines on round hosts become bending decals; review warns about buried parts.
- help: route-aware blueprint next (build_hull), depth wording, compare + image + preview limits in the blueprint section.

## Next
#15, #16, then validation (see brief).
