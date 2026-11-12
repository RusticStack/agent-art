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

## Next
#6 .. #16 and help items, then validation (see brief).
