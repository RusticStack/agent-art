# FX1: effects and atmosphere tools (branch wp/FX1-effects-tools)

## Handover (keep at the top)
- State: A (faceted volume fx), B (particles), C (faceted sky), D (camera look / post) done and committed. E and F: see below.
- Shared maths: `packages/three/src/fxsim.js` (no three import). `src/fx3d/fxsim.js` is a byte-identical copy
  (test/fx3d.test.js checks it). Edit the package file, then copy it.
- Model side: part type `fx` (src/fx3d/part.js; registered in src/model/registry.js; lengths in src/model/style.js).
  Preview options fx_time / post / facet_sky (src/fx3d/preview.js; wired in src/modelops.js model_preview and
  src/preview3/model.js; drawn in web/preview/page.js with dynamic imports of /skyfacets and /grade).
- Runtime subpaths (packages/three/package.json): ./fxsim ./fx ./particles ./skyfacets ./grade; ./leaves gained `volume`.
- Help: art_help {topic:"3d", section:"fx3d"} (src/fx3d/help.js). Tool list unchanged (no schema or description text).

## Smoke render (looked at once)
`smoke-fx-sky-post.png`: smooth model with a box, two exhaust cones, an engine trail, flash, smoke trail along a path,
explosion, sparks, tracer, ripple, debris on a ground slab; preview facet_sky:"dusk", post {grade dusk, vignette 0.4,
shafts 0.6}. Shows: flat angular pink cloud shapes and a sun glow on the dome, the explosion's glowing puff cluster
(bloom), chunky grey smoke puffs behind the box, sparks, dark debris rocks, the star flash, a red tracer, blue exhaust
streaks; light shafts from the brightest pixels. Not visibly broken. Not tuned for looks (tools-only round).
First attempt showed ghost copies from the shaft shader (24 discrete samples, low threshold): fixed with 48 jittered
samples and an HDR threshold (luma 1.5..3). One-shot kinds showed nothing at the default t 0: the default still time of a
burst is now 0.2 x its life (flash 0.3).
