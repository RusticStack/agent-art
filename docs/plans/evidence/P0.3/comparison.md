# P0.3 evidence: software preview vs three.js preview

Machine: Windows 11, AMD Radeon RX 9070 XT, Node 26, Playwright 1.65 (Chromium 158), three 0.187. Date 2026-11-11.
Reproduce: `AGENT_ART_HOME=<temp> node docs/plans/evidence/P0.3/sheets.mjs` (images, `sheets.json`) and
`AGENT_ART_HOME=<temp> node docs/plans/evidence/P0.3/bench.mjs hardware|swiftshader --json out.json` (timings).

## Sheets (same call, `renderer:"software"` then `renderer:"three"`)

| Model | Software (before) | three.js (after) |
| --- | --- | --- |
| Crate (textured, bevelled, metal posts), default 5-view sheet | ![](crate-software.png) | ![](crate-three.png) |
| Rifle (`fp_rifle` template), default sheet | ![](rifle-software.png) | ![](rifle-three.png) |
| Canister (materials v2: `brushed_metal`, `painted_hull`), iso 384 | ![](canister-iso384-software.png) | ![](canister-iso384-three.png) |
| Gunship template (37,784 tris), default sheet | ![](gunship-software.png) | ![](gunship-three.png) |
| Gunship, `views:["game"], size:512` | ![](gunship-game512-software.png) | ![](gunship-game512-three.png) |

What changes for the agent:

- **Shadows.** The key light casts onto the model and onto a ground catcher: the crate's posts shadow its faces, the
  gunship's wings and nacelles throw shadows on the ground, so height above the ground and contact read at once. The
  software preview has no shadows at all.
- **Materials.** The three.js image uses the export's PBR materials with the "three" profile (the web viewer's
  Material / Rendered look; the preview's .glb skips the profile's tangent generation, three derives the normal-map
  frame per pixel, which moves 0.07 % of the gunship sheet's channels by more than 8 levels): the brushed-metal canister shows its brushed streaks and a dark environment reflection on
  its metal sides, and casts its shadow on the painted plate; the software preview draws both as flat grey Lambert.
- **AO and tone mapping.** Deterministic GTAO darkens creases (crate edges, ship panel joints); Neutral tone mapping and
  sRGB output match the viewer.
- **Same framing.** Cameras are fitted in Node with the software rules (shared orthographic scale, 6 % margins, the
  38° "game" perspective), and the shots are packed by the same `packImages`: same layout, labels and pixel size.
  The view background is transparent like the software views (the sheet colour shows through); `background` sets one.
- Pixel-style textures stay crisp (the file's NEAREST samplers are obeyed).

## Timings (ms; whole `art_model preview` op as the agent waits for it: build, .glb, render, PNG)

Default preview (5 views at 192 px). "same" = a second preview of an unchanged model (its .glb is cached: other views,
size or lighting); "after edit" = after an `update` (the model is rebuilt, as the software preview always does);
"browser" = the page's own render time inside "same". Medians of 5 (software: of 3, after an edit).

### After the review round (preview-only export path, texture cache in the page)

The preview's .glb is now built for the preview only: rest pose without clip baking, the "three" profile's materials
without its tangent generation. The page keeps decoded textures across renders keyed by a hash of their bytes (an edit
that leaves a texture alone does not decode or upload it again). The machine was shared with other work during these
runs (CPU ~70 % busy before the bench started), so read the three columns next to the software column of the same run.

| | Hardware GPU (ANGLE D3D11) | SwiftShader |
| --- | --- | --- |
| Browser launch | 694 | 851 |
| Cold first preview (launch + first render, small model) | 1579 | 2560 |

| Model | Triangles | HW same | HW after edit | HW browser | SwiftShader same | SwiftShader after edit | SwiftShader browser | Software (after edit), HW run |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| small prop | 1,052 | **102** | **115** | 34 | 592 | 586 | 484 | 88 |
| gunship template | 37,784 | **287** | **491** | 222 | 2328 | 2925 | 2248 | 464 |
| 6-gunship layout | 226,704 | 533 | 2616 | 373 | 3010 | 5075 | 2805 | 6232 |

Where an after-edit preview goes on hardware (medians, ms; `after_edit_parts_ms` in the JSON):

| Model | Node build + .glb | Render round trip | of which page load (parse, textures) | page draw (5 views) | Node unpack + PNG | Texture cache hits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| small prop | 16 | 50 | 3 | 29 | 40 | 1 |
| gunship template | 275 | 183 | 35 | 132 | 35 | 104 |
| 6-gunship layout | 2188 | 384 | 199 | 157 | 45 | 104 |

Raw data: `bench-hardware.json`, `bench-swiftshader.json` (this round); `bench-hardware-loaded.json` is a second hardware
run taken while the machine was busier (the unchanged software preview of the gunship took 2306 ms in it, against
464 ms here): it shows the noise, not the code.

### Before (the first P0.3 commit)

| Model | HW same | HW after edit | HW browser | SwiftShader same | SwiftShader after edit | SwiftShader browser | Software (after edit) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| small prop | 98 | 113 | 40 | 271 | 311 | 220 | 79 |
| gunship template | 406 | 953 | 321 | 1316 | 1496 | 1251 | 523 |
| 6-gunship layout | 759 | 1960 | 557 | 1706 | 3670 | 1574 | 1206 |

Launch 775 / 208 ms, cold first preview 1789 / 1467 ms (hardware / SwiftShader). Raw data: `bench-hardware-before.json`,
`bench-swiftshader-before.json`.

### Reading it

- Target "warm under 500 ms for small and medium on hardware": **met** for the small prop (102 / 115 ms) and now also
  for the gunship right after an edit (491 ms, was 953 ms: next to the software preview of the same run it went from
  1.8x to 1.06x the software time). A repeated gunship preview takes 287 ms (was 406).
- The gunship's after-edit time is now mostly the model build in Node (275 ms, the same build the software preview
  does); the render round trip is 183 ms, of which drawing five views with shadows and GTAO is 132 ms.
- The 6-gunship layout (227k triangles) stays over 500 ms after an edit, and the time is the model build: 2188 ms of
  2616. Building that layout's .glb with no export options at all takes as long (2.3-2.5 s, measured separately with
  `assembleGLB` alone); the tangents the preview no longer asks for would add ~0.3-0.5 s and 5 MB of .glb. The
  software preview pays the same build. Making the build faster (caching built parts) is S6 / Phase 5 work, out of
  scope here. A repeated preview of the layout (cached .glb) takes 533 ms (was 759).
- SwiftShader draws on the CPU, so its columns move with machine load more than the others (the software preview of the
  small prop took 118 ms in that run against 79 before); it stays 4-10x slower than hardware but needs no GPU.
- First use of a model's materials in a page costs a shader compile (the cold column, and the warm-up in the bench).

## Image size and token cost

Every three.js reply image has exactly the pixel size of the software image for the same call (the same sheet layout:
tested), so the image token cost (by pixel size) does not change. The PNG files are larger (more colours: shading,
shadows, AO): crate sheet 41 kB vs 10 kB, gunship sheet 84 kB vs 62 kB, gunship game view 123 kB vs 92 kB.

## Determinism

- Same model and options: identical PNG bytes across calls and across fresh browser launches on the same machine and
  GPU kind (tested in `test/preview3-browser.test.js`, on hardware and on SwiftShader). Fixed pixel ratio 1, fixed
  size, seeded GTAO noise (`createPostFX({ deterministic: true })`), no clock, frames read after `whenIdle`.
- Hardware and SwiftShader images differ slightly from each other: on the gunship sheet 44,284 of 1,046,400 channels
  differ, 7,872 by more than 8 levels (max 193, at shadow and silhouette edges: different shadow-map filtering and
  MSAA resolve). The reply says which one drew the image: `three (GPU)` or `three (software GL)`.
