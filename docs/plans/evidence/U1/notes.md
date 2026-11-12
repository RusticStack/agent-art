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

All items implemented. Tests: `test/hud.test.js` (17 tests, neutral made-up layouts).
