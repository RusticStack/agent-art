# U1 notes: HUD / UI tools (art_hud)

Branch `wp/U1-hud-tools` from `next/3d`. Tools only (owner order: build all tools first, test after): no recreation of any target, no skills, no weak-model trials. The owner's HUD target image was looked at once for the destination (objective list panel, portrait frame with name tag, big ammo digits and pip rows, status percentages, compass strip, thin angular lines, translucent teal panels with one highlight colour) and is not reproduced.

## Design

- One new tool, `art_hud` (`src/hud/index.js`), nine actions: set, put, remove, get, list, check, render, export, guide. Ops are `hud_<action>` (`src/hud/ops.js`), mounted in `src/engine.js` with one import and one name in the `Object.assign`. HUDs are JSON files in `<home>/huds/<name>.json`.
- `src/hud/runtime/` is a dependency-free runtime (no imports outside the folder, no Node or DOM APIs; a test enforces it). It holds layout (anchors with inward offsets, pivot, percent sizes, stacks, safe margins, scale by height / width / min), data binding, the built-in stroke font and icons, the element builders and a canvas 2D backend. Everything draws into a display list of plain primitives (fill / stroke / image / ctext).
- `src/hud/raster.js` draws the same display list to RGBA: exact horizontal coverage x 16 sub-scanlines, stroker with miter / bevel / round joins and caps, glow as a blurred mask, transparent output. `check.js` reviews a document, `export.js` writes layout JSON + boxes + atlas + runtime copy + demo page, `guide.js` is the first-person composition guide.
- Shared files touched: `src/engine.js` (import + op registration), `src/mcp.js` (tool in the list, INSTRUCTIONS sentence, `art_hud` in the review-hint skip list), `src/docs.js` (topic `hud` + sections), `test/quality.test.js` (cap 45766 -> 45910, +144).

## Items

- A blueprint: elements panel, group, frame, line, rule, text, icon (24 built-in), path (custom icons via `icons`), bar (continuous, segmented, low colour, label), pips, counter (ghost zeros, fixed-width digits), list (rows with state), portrait, compass (scrolling, markers, readout), crosshair; theme tokens; `{path}` bindings with sample data.
- B check: overflow, off screen, safe margin, overlap, children outside panel, contrast (panel behind or screenshot behind), min text size, inconsistent sizes / weights / lines / cuts / palette, unknown names, glyphs, bindings, duplicate ids; each with a concrete fix.
- C render: any size or several, transparent or over a screenshot / gradient / colour, debug boxes; the reply image is downscaled.
- D export: `<name>.hud.json`, boxes per size, `<name>.atlas.png/json` (panels with 9-slice hint, frames, rules, tintable icons), `hud-runtime/`, `<name>.demo.html`.
- E guide: thirds, reticle zone, weapon / hands / HUD zones, sight line; metrics: weapon area, reticle and centre-third coverage, outside-zone share, per-HUD-element coverage, sight offset.

## Status

All items A-E implemented and committed. Nothing outstanding in scope.

Validation: `test/hud.test.js` 17 tests (neutral made-up layouts: geometry, exact coverage of fractional rects, layout at several sizes and aspect ratios, bindings, every check, ops, export, the exported runtime imported from the export folder and compared with the in-process display list, guide metrics); `test/quality.test.js` (cap 46463, tool list +697 with a real schema); `test/style.test.js` 68 pass; `test/llms.test.js` (README rows, topic line, llms-full regenerated); full suite minus limits: 1137 of 1140 pass (one fixed afterwards: README / llms.txt rows; one is the known "ui token" flake needing `npm run build:ui`; one skipped). Limits golden by name: 1 of 1 pass.

Smoke renders looked at once (not iterated): a neutral sample layout at 1920x1080 over a gradient backdrop (text crisp, glow, cut corners, bars, counter, list, portrait placeholder, compass), the guide overlay on a synthetic weapon block, and the atlas sheet. Files are in `C:\dev-overflow\claude-tmp\u1\` (smoke2.png, render3.png, guide3.png), not committed.

## Known gaps (also in the help topic, section limits)

- No animation: a HUD is a still layout. Games animate by changing data values per frame; no tweens or curves in the document.
- No localisation tooling; the built-in font is Latin only (capitals, digits, punctuation, accents). Other scripts need a CSS font, which only canvas / DOM draws; PNG previews and the atlas show boxes.
- Flat panels: rotate / skew only, no perspective tilt, no blur-behind, no 9-slice for notched panels, JPG inputs must be PNG.
- The guide measures a weapon layer with a transparent background; it needs art_fp composite output (or any RGBA PNG), it does not render the weapon itself.
- The atlas stores static pieces only (panels, portrait frames, frames up to 640 px, rules, icons); text, counters, bars, pips and the compass are drawn at runtime.
