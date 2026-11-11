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
  Material / Rendered look): the brushed-metal canister shows its brushed streaks and a dark environment reflection on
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

| | Hardware GPU (ANGLE D3D11) | SwiftShader |
| --- | --- | --- |
| Browser launch | 775 | 208 |
| Cold first preview (launch + first render, small model) | 1789 | 1467 |

| Model | Triangles | HW same | HW after edit | HW browser | SwiftShader same | SwiftShader after edit | SwiftShader browser | Software (after edit) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| small prop | 1,052 | **98** | **113** | 40 | 271 | 311 | 220 | 79 |
| gunship template | 37,784 | **406** | 953 | 321 | 1316 | 1496 | 1251 | 523 |
| 6-gunship layout | 226,704 | 759 | 1960 | 557 | 1706 | 3670 | 1574 | 1206 |

Raw data: `bench-hardware.json`, `bench-swiftshader.json`.

- Target "warm under 500 ms for small and medium on hardware": met for the small prop (98 / 113 ms) and for the
  gunship's render (406 ms for a repeated preview, 321 ms in the browser). **Not met for the gunship right after an
  edit (953 ms)**: about 600 ms of it is the Node build plus the "three"-profile .glb (tangents, extensions) that the
  export path does; the software preview pays the same build (523 ms total). Making the build faster is S6 / Phase 5
  work, not the render service's.
- SwiftShader is 3-4x slower in the browser (CPU rasterisation, 200k triangles ~1.6 s) but needs no GPU.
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
