# OPT2 + OPT3 handover: the workspace on demand

Lazy layer pixels, a canvas and model index, files read on first use, eviction of clean canvases. Replies and written files stay byte-identical (proof below). `AGENT_ART_EAGER=1` keeps the old path everywhere.

## What changed

- `src/doc.js`: `Doc.fromJSON(j, { lazy, canonical })`. With `lazy` a layer keeps its stored base64 PNG and decodes on the first read of `layer.data` (an accessor that replaces itself with the plain array). `toJSON` writes the stored bytes for a layer never read, but only when the index proved that re-encoding gives those same bytes (`canonical`); otherwise it re-encodes as before. New exports: `eagerPixels`, `layerPending`, `heldBytes`, `checkCanvasJSON`.
- `src/base/index.js` (new): `FileIndex` (per file size, mtime, sha1 and extracted fields, in `<home>/cache/*.json`; an entry is used only while size and mtime match, or the sha1 matches when only the mtime moved; else the file is read again) and `LazyMap` (a `Map` whose values can be stubs, read on `get`, `values`, `entries`, `forEach`; `keys`, `has`, `size` and order never read).
- `src/engine.js`: `engine.docs` is a `LazyMap` filled from `cache/canvas-index.json`. A new index entry is built by parsing the file and decoding every layer once (so a broken file is skipped at start exactly as before) and re-encoding it to set `canonical`. Saves update the index. `list`, project counts and `projectDocs` filtering read the index, not the files. `run()` counts running ops; when none runs, clean canvases (read but never changed in this process, no undo or redo, nothing unsaved) are dropped back to stubs, least recently used first, while the canvases held exceed `AGENT_ART_MEMORY_MB` (default 512). A reloaded canvas gets back its version and updated stamp.
- `src/modelops.js`: `engine.models` is a `LazyMap` filled from `cache/model-index.json` (name and listing row per file, same order and duplicate-name rule as before); `model_list` answers from the index for models not read.
- `src/activity.js` (iterates `engine.docs`): the version snapshot before a mutating op takes stub versions without reading files, and the change scan looks only at canvases already read (an unread canvas cannot have changed). This is the one tool-side file edited; others that iterate `engine.docs` (graph, assets, fp2d, cleanup lists) still read what they iterate, which is correct and only slower.

## Proof

- `node scripts/perf/corpus.mjs --check`: see the final report.
- `test/workspace-lazy.test.js`: a seeded 50-canvas home with two textured models; 41 tool calls over every family (list, project, info, read, view, critique, palette, draw, layer, canvas meta/duplicate/resize/delete/normal map, animation, undo, sheet, export, model list/render/preview/export, graph, review, cleanup, rig, fx, hud), run eager, lazy, and lazy with a near-zero memory budget (eviction after every op). Replies and every file of the home (except `cache/`) are compared byte for byte; the only normalisations are the run's home path and the random part of trash ids. A second test edits a canvas file behind the index and checks the new size, project and pixels are served.

## Harness additions (OPT1)

- Fixture `canvases-2000`: the kit models (built with a fixed clock, so `art_model list` replies are stable per build) plus 2,000 canvases with the `canvases-200` seed sequence, made 100 at a time in a side home and moved in (one home that grows to 2,000 slows every call). Building it takes about 30 minutes.
- Cases `canvases2000-model-list`, `kit2000-render-clip`, `kit-render-after-40` (the kit render after 40 earlier renders into fresh canvases).

## Notes for later packages

- First start on a home with no index decodes and re-encodes every canvas once (the old start cost in CPU, without keeping the pixels). After that, start reads only the index and stats.
- A canvas list sorted by `updated` now ties all unread canvases at engine start time and keeps folder order; before, the order depended on the millisecond each canvas happened to load in.
- OPT4 (shared undo layers) can use `layerPending` and the stored bytes.

## Same-session check of the small cases

The after pass ran slower on cases that never touch the workspace (grip compose, wear fit, planet: no Engine involved at all), so the machine was busier. Run back to back in one session, `AGENT_ART_EAGER=1` then lazy then again, 3 runs each, wall ms median:

| case | eager | lazy | eager | lazy |
|---|---|---|---|---|
| empty-model-list | 254 | 240 | 235 | 229 |
| fx-muzzle | 252 | 246 | 238 | 260 |
| kit-render-clip | 385 | 413 | 391 | 750 (570-811, a load spike) |
| audio-sfx | 281 | 266 | 248 | 334 (282-1036) |

Peak RSS was the same in every pair (within 1 MB).
