# B6c handover: references and overlay on the cpu path; the browser removed

Package B6c of the OPT18 plan (section B, the last step of B6). Branch `wp/B6c-render` from `wp/B6b-render`; `next/core3d` merged first (already up to date).

## Result in one line

References and the overlay draw on the cpu; nothing in the tools needs the browser, so the browser backend, the studio page, the set-up browser step and the three and playwright rows of `setup3d.json` are gone. `agent-art setup 3d` downloads no browser (the plan's B6 accept line).

## 1. References and overlay (`compose.ts`, `overlay.ts`, `sheet.ts`)

| piece | how |
|---|---|
| picture crop and scale | `referencePixels` (sheet.ts calls it before `cpuSheet`): sharp decodes the picture and applies its EXIF orientation (as `createImageBitmap`); `overlay.ts` `resampleCrop` scales the crop (fractions kept, as `drawImage`) with a separable **Mitchell-Netravali cubic (B = C = 1/3)**, pixel centres mapped exactly, widened by the scale on a downscale, on premultiplied alpha, edges clamped; then laid over the band colour and mirrored for `flip`. Plain TypeScript in f64, so the bytes do not depend on the machine. sharp's own resize (lanczos3, cubic, mitchell, linear) was tried first: its masks were one pixel off on a whole side (1,140 of 866,400 pixels), Mitchell in TypeScript matched the page to within 1 level and 0 mask pixels |
| row layout | studio.js `refRow` and the sheet size: W from the crop's aspect (free between 0.5 and 2.5 H without a scale), refW, refH, the key strip; the grid below. Every tile rectangle and sheet size equal to the page's in all 13 compare cases |
| model view | `drawView` (the old per-view loop body) takes the tile size, a fixed mpp and the `shift` of studio.js `placeCamera`; a fitted camera goes through `pictureCamera` at W x H |
| mask, gap, outline | the id pass (`idsOf`), `referenceMask` (studio.js, border median, sum above 60), `raster.gap` / `raster.outline` (B2 kernels) |
| near and far edges | the crease lines as 1 px lines in a scratch tile; near ones depth-tested against `surfaceDepth` (polygon offset 1, 1); faint (0.3), off or full |
| opacity mode | our tile over the picture where the model mask is |
| overlay ring, labels | antialiased ring r 16 w 3 in red; band labels as before (characters without a glyph become spaces) |
| outline labels | `drawOutlines`: the page's placement rules unchanged (inside, else beside with a leader, else number and key); lines 4 px black at 0.5 under 2 px colour, dashes 9 / 6 |

### Gap and outline numbers, browser against cpu (`compare/numbers.json`)

| case | browser gap px (at) | cpu gap px (at) |
|---|---|---|
| moved-7 | 7.368 (506.8, 100.0) | 7.368 (506.8, 100.0) |
| in-place | 0.526 (100.0, 99.5) | 0.526 (100.0, 99.5) |
| crop-at-flip | 0.382 (507.1, 99.7) | 0.382 (507.1, 99.7) |
| upscale (x7.6) | 0.395 (25.1, 24.6) | 0.395 (25.1, 24.6) |
| downscale (x0.475) | 12.632 (2010.5, 400.0) | 12.632 (2010.5, 400.0) |
| fractional-crop | 6.067 (105.3, 99.5) | 6.067 (105.3, 99.5) |
| camera-gap (perspective, fitted camera) | 52.086 (556.0, 358.0) | 52.010 (556.0, 359.0) |
| opacity 0.5 | 4.243 (503.7, 300.0) | 4.243 (503.7, 300.0) |
| hidden faint / off / full, outlines, no-overlay | none (no gap measured) | none |

Largest gap change 0.076 picture px (camera-gap: the model's own mask, cpu shading of the picture's subject), under B2's 0.5 px; border shift at most 1 px. The outline key is empty on both in every case.

### Every difference seen

- Feature edges in the overlay are 1 px lines without antialiasing: thinner and crisper than the page's (`hidden-*`).
- Outline labels are vector capitals (cap 10 px, weight 0.55) for the page's bold 14 px sans: widths differ, so a crowded label can take another of the eight places (the middle tile of `outlines`); polylines have round joins where canvas has mitre joins.
- Crop corners: the scale filter is Mitchell for the page's Chromium high-quality smoothing: up to 1 level apart on the cases above.
- The grid tile `front_left` in `moved-7` has mpp 0.00052863843 against the page's 0.00052863845 (the cpu framing of B5, not the reference row).

Pictures, browser left and cpu right (opened): `C:\dev-overflow\claude-tmp\B6c-render\compare\` (13 sheets and `numbers.json`); the scripts are in `C:\dev-overflow\claude-tmp\B6c-render\scripts\` (`compare.ts`, `filters.ts`).

## 2. Removal

- `src/core3d/backends/renderer.ts`: the wire types, `bytesOf`, the backend choice (`cpu` only; `AGENT_ART_RENDERER=browser` is refused with a note that it was removed) and a `Renderer` that hands out the CPU renderer. The browser, the page route, `holdRenderer`, `rendererState`, `hostScene` and `rasterCompare` are gone.
- `src/core3d/look/page/` (studio.html, studio.js) deleted. `sheet.ts`: glb, decode and encode in Node only; a sheet with a field no package draws is refused (`look: the sheet cannot be drawn: ...`).
- `src/setup3d.json`: no three, no playwright, no `browser` block; `src/setup3d.js`: no browser step (`STEPS` is libraries and models), `--check` prints no browser line.
- The web app's model viewer keeps three.js: it is a devDependency bundled into `dist/ui` by Vite at build (`scripts/check-ui-build.js`); playwright stays a devDependency for the web UI tests. Both stay in `package.json`.
- `scripts/build.mjs` copies no page; `package.json` `files` loses `dist/look/`; the standalone build copies no page, three or playwright files.
- `scripts/test3d-hold.mjs` and `scripts/perf/raster-compare.mjs` (both browser-only) deleted; `scripts/test3d.mjs` still runs the look folder in shared chunks.
- Tests: `renderer-warm.test.ts` deleted (the browser service); `renderer-backend.test.ts` rewritten (cpu only, browser refused, a sheet drawn again is byte-equal); `node-glb-picture.test.ts` pins the glb numbers that matched the page in B5 and checks decode against `src/base/png.js`; `raster-identity.test.ts` reads the page's measure functions from `test/3d/look/page-measures.js` (kept verbatim); `studio-sheet.test.ts` checks the refusal; `setup3d.test.js` checks there is no browser step.
- `THIRD-PARTY.md`: three and playwright rows out, libm 0.2.16 in, the addon sizes now (578.5 KiB, WASM 148.2 KiB).
- Docs: `identity.md`, `render-spec.md`, `technology.md`.

## 3. Memory, `npm run t3d -- test/3d/look`

Treepeak (`scripts/perf/treepeak.mjs`), 3 runs each, alternated, about 30.8 GB free. Before: `wp/B6b-render` (exported tree, the same node_modules and native files).

| run | wall s | tree peak MB | failures |
|---|---|---|---|
| before (wp/B6b-render) | 32.2, 31.3, 31.4 | 5,868, 5,934, 5,988 | 2 known (renderer-backend refusal; light-marks speed) |
| after | 31.8, 31.4, 32.0 | 2,285, 2,215, 2,173 | 1 known (light-marks speed: warm 8-view sheet 1,235 ms) |

Median 5,934 to 2,215 MB (minus 3,719 MB, 63 %); below B6's 5.6 GB. Before, chrome-headless-shell processes summed 8.6 to 9.8 GB of own peaks; after there is no browser process. The whole folder (37 files, every identity test in it: lit, surface, glb-surface, probe, raster, overlay) ran after the last code change.

## Identity

- `test/3d/look/overlay-identity.test.ts` (new): four reference rows (plain; opacity with a fractional crop, flip and `at`; full hidden edges without the gap; off with a turned view) are equal in PNG hash, tiles, overlay numbers and key on native 1, 4, 24 threads and WASM.
- Corpus `--check` and `--check --pow-legacy` (`PERF_DIR=C:/dev-overflow/claude-tmp/B6c-render/perf`): all cases same, the two 2000 cases included. No corpus case uses a reference.

## Tests

The whole `npm run t3d -- test/3d/look` (above), `test/base/boundary.test.js`, `test/base/modules.test.js`, `test/setup3d.test.js`, `test/v030-3d.test.js`, `test/ui.test.js`, `test/perf/test3d.test.mjs`: pass except `v030-3d` "line width", failing on the base already (status.md OPT12 row). `npm run check` and `npm run fmt -- --check` clean.
