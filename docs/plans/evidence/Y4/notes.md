# Y4 render, lights, cloth, marks, surface: running handover

Branch `wp/Y4-render-marks` from `next/3d` e6fa451. Scratch and AGENT_ART_HOME under `C:\dev-overflow\claude-tmp\y4\`.
Stopped at the context limit after items 1-4 and 7. Items 5, 6, 8, 9, 10 are NOT started: nothing of them is in the
tree, so another package can take them whole.

## Status by item

1. Black frame: DONE. Test `test/y4-black.test.js`.
   - Root cause: the preview .glb carries no tangents. three then derives the tangent frame from UV derivatives. A
     flat-colour face has none, so the anisotropic highlight (dark_anodised, brushed_metal: any `anisotropy`) divides
     by zero at some view angles. The non-finite pixels spread over the frame through bloom and AO.
   - Fix: `src/materials.js` writes vertex tangents for every anisotropic material, also in the preview.
   - The guard never fired on real shots: it read the page's base64 string as bytes. It now decodes it, and also
     fires when the subject alone is black (the page counts the model's dark pixels: `dark` of `drawn`).
   - Measured (mean sheet level, plate in `#26282c`): before 0.0 (black), after 28.5; the same plate without
     anisotropy 28.7.
   - Smoke: `black-aniso-studio.png`.

2. One light, shadow and falloff: DONE except the stepping, which did not reproduce. Test `test/y4-light.test.js`.
   - Root causes: (a) with the look's sun off, `renderer.shadowMap.enabled` went false, so a rig light cast nothing;
     (b) a local light's shadow camera kept three's 0.5 m near and 500 m far planes (no shadow under 0.5 m, no depth
     precision beyond); (c) shadow cameras were at least 2 m across whatever the model's size.
   - New: `key:true` on a spot / point / pool light (the look's sun goes off, its shadow is on, `level` 3);
     `level` (strength at the aim point on the directional scale); `shadow:{tint}` on a light and
     `env.shadow.tint` (one tint per render); 16-tap soft shadow filter (`packages/three/src/shadowsoft.js`);
     reply `light_shadows` (which lights got a map; cap 2 rig lights, 2048 px, a point light 6 x 1024 px).
   - Measured on a mid-grey card, shadow : lit (linear luminance): spot 0.263, point 0.306, pool 0.284 (before: no
     shadow at all with the sun off). Tinted shadow rgb 93,80,78 against plain 75,76,77; soft 10 keeps 0.233.
   - Stepping at grazing light: NOT reproduced. A 3 cm prop's shadow edge measured 0.13 px rms off a straight line
     with the old shadow size and 0.12 px with the new one. The tester's steps sit on stepped marks under the shadow.
     The model-sized shadow map and the 16 taps stay as improvements; the test is a guard only.
   - Smoke: `lights-sheet.png` (spot, point, pool as the key; a warm soft shadow).

3. Look defaults: DONE. Shadow : lit ground per look, defaults only: studio 0.329 (was 0.403), hangar 0.348,
   dusk 0.245 (was 0.448), showroom 0.268, bay 0.145. New env field `ibl_diffuse` (how much of the IBL lights matt
   surfaces). The render-look help lists every env field, the bloom fields, a hard-key recipe and which lights cast.
   Default bloom halo round a white hull: 0.00 levels; `bloom:{strength:0.12, threshold:0.97}`: 15.4 levels, and the
   reply now carries `bloom_note`.
   - The tester's faint shadows came mostly from item 4 (the broad softbox haze filled them) and from 2 (a).

4. `softbox.broad`: DONE. A rough dark ground changed by 1245 % (rgb 93,33,36 -> 193,181,181) with broad 14; now
   0.0 %. The box fades out between roughness 0.55 and 0.75. `contrast` scaling a user fill: NOT reproduced (a fill
   of 0.9 adds 0.0544 at contrast 1.5 and 0.0524 at contrast 6); the test guards it.

7. Patch and errors: DONE. Test `test/y4-patch.test.js`. `presentation {patch}` aims `from_view` on added and named
   lights and on env.sun; env errors come all at once; a rod with `[u,v,d]` ends and collars builds (collars become
   clips); the glare warning names the nearest part / mass id and the material.

5, 6, 8, 9, 10: NOT DONE.

## Coordinator item: `test/x6-weapon-scene.test.js`

- "item 1: preview match reads the key light": passes on this branch (14 of 15 pass).
- "item 8: edge_highlight bevel catches a bright rim": STILL FAILS, not fixed. Cause: the X13 broad softbox lifts a
  plain dark bevel to 217 of 255 in showroom, so a highlighted bevel (221) cannot be 1.4 x brighter. Tried: a lower
  ceiling for the box (0.3: plain 166, highlight 181; `test/x13-chamfer.test.js` then fails in bay and hangar, which
  need the plain chamfer at least as bright as the card), and a higher ceiling for lighter tones (the highlight goes
  over the bloom threshold and blooms over the faces). The two tests want opposite things from the same ceiling; it
  needs a way to tell an edge_highlight bevel from a plain one in the shader (a material flag from the builder).

## Defaults changed (old behaviour in brackets)

- look `studio`: sun 2.5, ibl_diffuse 0.7 (`env:{ibl_diffuse:1, sun:{intensity:2.4}}`).
- look `dusk`: sun 4.0, ibl_diffuse 0.5 (`env:{ibl_diffuse:1, sun:{intensity:3.6}}`).
- `softbox.broad` no longer reaches surfaces rougher than 0.55-0.75 (no option: it was a defect).
- Every three.js preview: 16-tap shadow filter with an S-curve; a model under 2 m gets a shadow map its own size
  (sharper contact, same softness in metres down to a quarter); depth range fitted to the model.
- Anisotropic materials carry tangents in every export (they rendered black without).
- An env override with several wrong fields lists them all; one wrong field reads as before.
