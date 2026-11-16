# T2b handover: the street SMG (NK-9), second pass for a small first-person game

Branch `wp/T2b-gun-pass-2` from `next/core3d` (merged again before the report). A use package:
nothing under `src/` or `test/` changed. No library added. Outputs: `C:\dev-overflow\claude-tmp\T2b\`
(builds `m\r1` to `m\r<n>`, sheets per round `sheets\r<n>\`, `final\`). The first pass's outputs in
`C:\dev-overflow\claude-tmp\T1b\` were only read. No reference picture was used.

## Files in `handover/T2b/`

- `shape.ts`, `design.ts`, `peek.ts`, `decals.json`: from T1b. Changed: the holo sight's emitter
  housing lowered under the sight line (v 36 to 48, was 59), the spine moved to the frame's left edge;
  decals moved to the new face names, the small ones raised to 3 to 3.2 mm, a moulded "NK" mark on
  the grip, a broken ring and a centre dot as the reticle.
- `soft.ts` (new): the soft bodies stated as cross-sections (rails bodies of a craft, P3.3n and
  P3.3o) in their own frames and moved into the gun's frame: the grip and the cheek rest.
- `build.ts <out>`: T1b's build with `R2` (the second pass's rounds). Writes `high/` and `plain/`
  as before; the soft bodies are concatenated after the hard ones into both (`softFrom` in the JSON).
- `look.ts <build> <out> clay|pass`: two map sets, corner normals, the new layers; with `FINAL=1` the
  views, hero, close-ups, the `.glb`, the load-back, the first-person picture and before | after.
- `glb.ts` (new): the game `.glb` writer and its load-back check.

RESULTS_PLACEHOLDER
