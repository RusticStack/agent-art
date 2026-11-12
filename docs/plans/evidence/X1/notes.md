# X1: tester bugs (handover)

Branch `wp/X1-tester-bugs` from `next/3d` (c3aedc5, unchanged since). Tests: `test/x1-tester-bugs.test.js`, one test
per item (`X1 #<n>`), 16 tests.

## Status per item
- #1 fixed: hull rooms build panels / trims on the left and right lining (built flat, bent with `lining_wrap`,
  src/arch/liningwrap.js, sliced along z and y, normals turned), ribs as ring frames over sides and roof,
  `walls:[{side|edges, paths}]` (left / right bent, front / back on the bulkheads). src/arch/inhulldetail.js;
  build_place prefixes `lining_wrap.liner` (src/place/ops.js). Limits stated in help: no roof / bulkhead panels,
  ceiling.grid and floor zones plan-room only.
- #2 fixed: `walls[].edges` takes i, [i] or [i0, i1] (`wallEdges`, src/arch/room.js); other forms are a clear error.
- #3 fixed: `KIT_OPTIONS` (src/arch/kit.js): typed checks naming item + field + type, `mat:true` = default, unknown
  options are notes; the interior help lists every item's option types.
- #4 fixed: build_hull layers skip op:"decal" (note: linework builds them); `layers:{paths, views}` documented.
- #5 fixed: part `material:{color, ..}` lifts the colour (error when two colours differ); a blueprint role with
  `emissive` (own or library) glows on build_hull bodies and layers.
- #6 fixed: strip lights are area lights by default (`as:"points"` = before); `bulb:false`; fog_card / god_ray do not
  count toward size_m (`size_with_fx_m` does).
- #7 fixed: drawing compare scores only parts built from the drawing; `not_in_drawing` lists the others; `all:true`.
- #8 fixed: compare expands stamps.
- #9 fixed: perspective compare takes box / seed / tolerance / edge / backdrop / select (isolateObject, src/meshops.js)
  and passes a transparent-backdrop image to the fit (fit code untouched).
- #10 fixed: expand proposals validated against the drawing (validOnly), kept off holes, bolts capped by size class.
- #11 fixed: glyphs 6 and 9 redrawn; every glyph checked against a 5x7 reference table + look-alike IoU limits.
- #12 fixed: perspective overlay drawn at 1024 px (overlay:<px>) with region boxes; scores stay at the fit grid.
- #13 fixed: painted-metal wear textures carry `wearRoot`; form-wear variants are shared (no wear-of-wear materials).
- #14 fixed: create overwrite keeps the stored blueprint; round on a drawn hull path is noted; raised lines on round /
  shaped hosts are laid as bending decals (`wrapped_as_decals`); review warns first about parts buried in a round part.
- #15 partly: `background` colour or `{from, to, dir}` works with every look / env (sky left out, lighting kept;
  web/preview/page.js `job.backdrop`); env `sky:"#hex"` and `{top, bottom}` read. The dark floor turning light blue
  under "hangar" was NOT reproduced with a plain colour box (evidence pngs in this folder); not changed.
- #16 fixed: recesses on a steep flank (> 60 deg from the view) are named in the note; replies list `wear` per
  blueprint material and say build_hull skins take colour only. Also fixed: a library material role
  ({shell:"painted_metal"}) crashed build_hull ("No canvas painted_metal").
- Help: blueprint `next` names build_hull for masses drawn in top + side; `depth` wording; compare / image input /
  preview limits in the blueprint section; hull-room limits in the interior section.

## Evidence
look-hangar-before.png (no background) and look-hangar-gradient-background-after.png (gradient behind, same light).
