# Migration map: preview, runtime package, web UI (3D parts)

Area: `src/preview3/` (20 files), `packages/three/src/` (37 files), `web/preview/` (3 files), and the 3D parts of `web/src/` (grouped). Read-only survey against `architecture.md` section 7 and `README.md` R1 to R9, branch `next/3d` at `ae67d2d`.

## Summary

This area is the three.js side: the Node half of the headless preview (`src/preview3/`), the page it drives (`web/preview/`), the runtime package that page and the web viewer both render through (`packages/three/src/`), and the web UI's 3D viewer (`web/src/viewers/model/`).

Totals for the 60 files classified one by one (`web/src` is grouped and not counted here):

| verdict | files | lines |
|---|---|---|
| core (look / compare) | 20 | 2,325 |
| keep | 1 | 83 |
| split | 5 | 1,973 |
| park | 20 | 4,854 |
| remove (R5) | 14 | 2,652 |

`web/src` is keep: about 30,000 lines in groups. 3,593 of those lines are the 3D viewer (`web/src/viewers/model`).

Three biggest risks:
1. Looks bypass the neutral path. Every `look:` (`studio`, `hangar`, `dusk`, `showroom`, `bay`) becomes `env:{preset:look}` (`src/preview3/options.js` `withLook`). It is then drawn by the place-environment path of `web/preview/page.js`, which carries water, paving, holograms, leaves, lamps, vista, facet sky, sets, light rigs, glow, broad softbox and glare. Only calls with no look and no env use the plain lighting-rig path. The neutral studio has to be carved out of `page.js` (one 546-line file, two render functions), not just switched on.
2. Byte-identical pairs. `envpresets.js`, `stagepresets.js` and `vistapresets.js` exist both in `src/preview3/` and in `packages/three/src/`, and `fxsim.js` also exists in `src/fx3d/`. Tests keep each pair equal (`test/rl1-look.test.js`, `test/preview3-env.test.js`). Removing or reducing one copy breaks those tests unless both copies and the test change in one package.
3. Stored presentation reaches the export. `src/model/build.js` (`checkPresentation`) and `src/model/prespatch.js` (`withStage`, `withLook`, `envList`) store `{look, set, light}` on the model definition. That block is written into the exported glb's `asset.extras.presentation`, and `packages/three/src/stage.js` `stagePresentation` reads it back in a game. Removing R5 needs a migration for stored definitions and for the extras. It cannot be a plain file delete.

## How the headless preview is driven

- **Entry.** `art_model preview`, in `src/modelops.js` around line 1298:
  - It applies `withFxPreview(withKeyLight(withLook(withStage(a0, stored))))`.
  - `previewRenderer(def, a)` (`options.js`) then picks a renderer: three.js for smooth-style models or any `env`, the software rasterizer for pixel-style models.
  - It calls `threePreview(engine, def, a, THREE_HELPERS)` (`src/preview3/model.js`).
  - `previewRenderer` is the only caller of `threePreview` besides `matchPreview`; the `match` path (around line 1714) renders twice through it.
- **Plan in Node.** `model.js` `plan()` builds each model state as an in-memory `.glb`:
  - `meshGLB` uses `exportV2` with profile `three` and no tangents, falling back to plain `writeGLB`.
  - The states are rest, clip frames, pose, damage, level of detail and parts.
  - Place previews add a scale figure.
  - Cameras are fitted in Node by `cameras.js` `viewCameras`, `frameCamera` and `fixedCam`, in model units. They match the software preview's framing, with the default views `game`, `front`, `side`, `top`, `iso`.
- **Launch.** `service.js` `RenderService`, one per process (`previewService()`):
  - Playwright is optional and loaded lazily (`AGENT_ART_PLAYWRIGHT`, then `playwright`, `playwright-core`, `@playwright/test`).
  - Launch ladder: Chromium hardware GPU, then headless-shell with GPU flags, then SwiftShader.
  - `AGENT_ART_PREVIEW_BROWSER=none` turns the browser off and forces the software fallback.
  - The browser starts on the first render. It closes after `AGENT_ART_PREVIEW_IDLE_MS` (default 120 s), and `closePreview()` closes it at CLI exit.
  - At most `maxPages` pages run at once; the rest queue.
- **Transport.** There is no server and no port:
  - `page.js` (Node) answers requests to the made-up origin `http://agent-art.preview/` through Playwright request interception and aborts everything else.
  - The page code comes from one of two sources:
    - Published install: the bundle `dist/preview/page.js`, built by `vite.preview.config.js`.
    - Source checkout: `web/preview/page.js`, `packages/three/src` and three from `node_modules`, through an import map.
  - The glbs are served from memory at `/glb/<id>/<i>.glb`.
- **Request.** `service.render(glbs, job)` calls `page.evaluate(window.agentArtPreview.render(job))`. The job holds:
  - always: `cams`, `shots` (`[glbIndex, camIndex]` pairs), `width`, `height`, `lighting`, `ao`, `follow`, `fog`, `extras`, `fit`;
  - with `env`: `envs`, `set`, `lights`, `vista`, `catcher`, `glow`, `post`, `facet_sky`;
  - for effects: the `fx*` fields from `fxJob`.
- **Response.**
  - Per shot: premultiplied RGBA as base64, `drawn` (subject pixel count), `dark`, and `glare` warnings.
  - Per render: `info` (GL renderer string, hardware or software, rung), `ms`, `textureHits`, `lost`, `shaderErrors`, `idle`, and with env also `set`, `rig`, `vista` and `emissive`.
- **Failure handling.**
  - A lost context, a shader error or a page that never goes idle is retried once on a fresh page.
  - A timeout, or a second failure, throws `PreviewError`. `threePreview` then falls back to the software image with a note.
- **After the render, in Node.**
  - `blackShots` and `blackReply` (`renderguard.js`) flag black frames and name the suspect parts.
  - `shotImage` (`options.js`) puts each shot on the background.
  - `packImages` (`src/sheet.js`) packs the contact sheet.
  - The reply carries the image, a pixel count per view, `ao`, `renderer`, `ms`, and the stage, env and vista fields.
- **Two render paths in the page** (`web/preview/page.js`):
  - **Plain path.** Function `render`, roughly lines 200 to 290:
    - It uses `createLightingRig(job.lighting)` from `packages/three/src/lighting.js` (`studio`, `exterior_day` or `interior`) plus `createPostFX` with GTAO.
    - The rig turns with the camera only when `|azimuth| > 100` and `follow` is not false.
    - So front and side views share one light, while back and left views get a light rotated with the camera. That breaks "same light at every turntable angle"; see Notes.
  - **Env path.** Roughly lines 365 to 535, used by every `env` and every `look`:
    - It uses `createEnvironment` (`environment.js`: sky, sun, shadow, haze, bloom, softboxes) and an `envStage` scene with a contact `catcher`.
    - It optionally adds `stage.js` (set, light rig), `vista`, `water`, `paving`, `holo`, `leaves`, `lamps`, `glow`, `broadbox`, `skyfacets` and `grade`, and runs `glareGuard`.

## Which files implement looks, environments, sets, fixtures, softboxes, bloom and shadows

| concern | files | neutral studio needs it? |
|---|---|---|
| Look presets (`studio`, `hangar`, `dusk`, `showroom`, `bay`) | `envpresets.js` `LOOK_PRESETS` (both copies), `options.js` `withLook`, `tint.js`, `packages/three/src/studio.js` `createStudio`, `lookhelp.js` | No. One fixed neutral definition replaces them. `LOOK_PRESETS.studio` is the closest starting numbers. |
| Lighting rigs (key, fill, rim, room IBL, ground catcher, tone mapping) | `packages/three/src/lighting.js` (`studio` / `exterior_day` / `interior`), `sun.js` | Yes. The `studio` rig is the base, with a settable key (it already takes `rotate`) and a soft fill. Drop `exterior_day` / `interior` from the preview. |
| Time-of-day environments (sky, sun, haze, clouds, cloud sea) | `packages/three/src/environment.js`, `envpresets.js` `ENV_PRESETS`, `envhaze.js`, `shadowsoft.js`, `src/preview3/env.js` | No. Park with places. |
| Sets (floor, cove, pad, markings, walls, cloth) | `packages/three/src/stage.js` `createSet`, `stagepresets.js` `resolveSet`, `src/preview3/stage.js` (pulls in `bpdecal`, `vfont`, `marks`, `badges`, `cloth` for markings) | No. A plain backdrop and a shadow catcher are enough (the catcher already exists in `lighting.js`). |
| Fixtures (console, pillar, light strip...) | `stage.js` / `stagepresets.js` `FIXTURE_KINDS` | No. |
| Extra light rigs, key from view, key/sun merge | `stage.js` `createLightRig`, `stagepresets.js` `resolveLights`, `aimlight.js`, `keylight.js` | No. The one settable key direction belongs in the studio definition. |
| Softboxes | `environment.js` `softboxes()` (IBL panels), `broadbox.js` `applyBroadSoftbox` | Optional. A softbox in the IBL is what makes adjacent facets read in different values. If the studio uses `lighting.js` (RoomEnvironment), softboxes are not needed; decide by a side-by-side look. |
| Bloom | `environment.js` `attachBloom` (UnrealBloomPass, near-camera cap) | No. A neutral studio has nothing to bloom. Emissive parts can be shown unbloomed. |
| Shadows | `lighting.js` (soft PCF on key, ground catcher), `environment.js` + `shadowsoft.js` (16-tap PCF with tint) | Yes, the `lighting.js` version. |
| AO | `postfx.js` (GTAO), `aonoise.js` (seeded noise for determinism) | Yes. |
| Emissive pools, glass, holograms | `glow.js`, `glass.js`, `holo.js` | Glass: applied on load, keep with the loader. Glow / holo: no. |
| Grade, DoF, shafts | `grade.js`, `fxsim.js` `GRADE_PRESETS` | No. |
| Glare guard | `web/preview/glare.js` | No. It exists only for extra-light rigs. |
| Look matching (camera, light, tone from a photo) | `lookmatch.js`, `lightest.js`, `lightground.js`, `photocompare.js` | No, except `photocompare.js`'s image metrics, which may serve compare. |

## What `packages/three` ships

`package.json`: `"private": true`, version `0.0.0`, peer dependency `three >=0.184 <0.188`. The root `package.json` `files` list does not include `packages/`.

So the package is not published. Games get it only as described in help text (`src/docs.js` lines 725 to 741, `lookhelp.js`, `fx3d/help.js`, `dresshelp.js`, `bdocs.js`, `materials.js`). The server itself uses it in two ways: bundled into `dist/preview/page.js`, and imported from source by the web UI.

The root export (`index.js`) holds only renderer, state, loader, glass, sockets, lighting, postfx, frame, dispose and sun. Every other module is a subpath export.

| module | kind |
|---|---|
| `loader.js`, `dispose.js`, `glass.js` (applied by `loadAsset`), `sockets.js` | asset-loading helpers |
| `renderer.js`, `state.js`, `registry.js` (internal) | renderer / lifecycle |
| `lighting.js`, `postfx.js`, `aonoise.js`, `frame.js`, `views.js`, `sun.js` | look helpers (viewer and preview) |
| `environment.js`, `envpresets.js`, `envhaze.js`, `shadowsoft.js`, `studio.js`, `stage.js`, `stagepresets.js`, `broadbox.js`, `glow.js` | scene / look helpers |
| `wind.js`, `water.js`, `paving.js`, `leaves.js`, `lamps.js`, `interior.js`, `holo.js`, `vista.js`, `vistapresets.js` | scene helpers for places, plants and rooms (they read exporter extras: `_WIND`, `_WATER`, `extras.pave`, `light_<n>`, `extras.hologram`, interior markers) |
| `fx.js`, `fxsim.js`, `particles.js`, `skyfacets.js`, `grade.js` | effects / camera look |

## Bundle sizes and caps

| bundle | cap | where the cap is set | measured |
|---|---|---|---|
| Headless preview bundle `dist/preview` | 0.95 x 1024 kB raw (`previewRaw`) | `scripts/check-ui-build.js` | 890.6 kB (per the comment in `check-ui-build.js`) |
| Headless preview bundle `dist/preview` | 0.9 x 972.8 kB, about 875 kB | `test/x4-bundle.test.js` line 30 | — |
| Web UI lazy `three` chunk (three + addons + the runtime root) | 225 kB gzip | `check-ui-build.js` | 223.8 kB |
| Optional node-material chunk | 85 kB gzip | `check-ui-build.js` | — |
| Initial JS | 116 kB gzip | `check-ui-build.js` | — |
| Any lazy viewer chunk | 15 kB gzip | `check-ui-build.js` | — |
| Whole `dist` | 1.8 MB raw | `check-ui-build.js` | — |

Notes on the caps:
- The two preview caps disagree. The test's cap (about 875 kB) is below the measured 890.6 kB quoted in the script's comment; one of them is stale (see Notes).
- `vite.preview.config.js` sets a `chunkSizeWarningLimit` of 1200, and `web/preview/no-nodes.js` stubs out about 330 kB of node-material code.
- Removing the env path's imports (water, paving, vista, holo, leaves, lamps, glow, broadbox, stage, skyfacets, grade, fx, particles) from the page will shrink the preview bundle a lot.
- The web viewer's chunk does not change, because it imports only the package root.

## What the web UI shows for 3D models (must keep being fed)

- **3D viewer** (`web/src/viewers/model/ModelViewer.ts`, opened through `viewers/registry.ts` kind `model`). It takes:
  - `GET /api/model/<name>/glb?snap&profile=three&bake&download` (`src/server.js` around line 279, `assembleGLB(engine, def, {args})`, retried with `profile:"three"`);
  - `GET /api/model/<name>/thumb.png?v&size&snap` (`modelThumbnail`, the software preview; also used as the fallback image without WebGL);
  - `/api/snapshot/<id>`;
  - exported `.glb` files from `exports/` (through `ExportViewer`, which routes to the model viewer).
- **What it reads from the glb:**
  - node names and `extras.socket` (socket axes);
  - node origins (pivots);
  - animations (clip list and playback);
  - materials v2 channels (`channels.ts`: base colour, normal, roughness and so on; with `bake=1` it also reads lightmap, AO, bent normals and `TEXCOORD_1`);
  - triangle and node stats, through `loadAsset`, `readMeta` and `instanceStats` from the runtime.
- **Shading modes** (`shading.ts`, `shadingRig.ts`): Wireframe; Solid (MatCap, Studio, Flat); Material preview (RoomEnvironment); Rendered (the runtime's `studio` rig, PCF shadows, ground catcher, GTAO, baked maps, probes).
- **Overlays:** clusters (Morton runs of 128), vertex normals, UV checker, grid, axis gizmo, view presets (`views.ts`, from `packages/three/src/views.js`), the `Z` shading pie.
- **What the UI does not have:** any view of references, reference sets, traced regions, per-view compare, figures or turntable sheets.
  - Side-by-side compare (`components/viewers`, `viewers/canvas/compare.ts` `compareToolsShown`) is only for two canvas targets.
  - Contact sheets from `art_model preview` reach the UI only as images in the activity feed / inspector (`components/inspector/PreviewCanvas.svelte`).
- **What the new tools must keep feeding:** the model glb endpoint (every new asset document must assemble to a glb with the same extras, sockets, clips and v2 materials), the thumbnail endpoint, snapshots, and `asset` / `graph` index entries of kind `model`.
- **Gap the plan should decide on:** showing the asset document's references and compare sheets in the UI.

## Files

Abbreviations in the depends-on column: `pkg` = `packages/three/src`; R-numbers are the drops in `README.md` section 3.

### src/preview3/

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| src/preview3/service.js | 306 | Warm headless Chromium render service: Playwright resolve, launch ladder, page pool, retry, idle close, `render(glbs, job)` | core | look | page.js (kept) | modelops.js (`threePreview` via model.js), CLI `closePreview`, tests | Keep as is; it is renderer-agnostic about job content. |
| src/preview3/page.js | 69 | Serves the page bundle or sources plus the in-memory glbs on a fake origin (request interception, import map) | core | look | dist/preview or web/preview + pkg | service.js | The import map lists every pkg subpath (environment, vista, water, paving, holo, leaves, lamps, glow, broadbox, skyfacets, grade, stage, fx, particles): shrink with the page. |
| src/preview3/model.js | 436 | `threePreview`: plans states into glbs (rest / clip / pose / damage / lod / parts), fits cameras, calls the service, packs the sheet, black guard; also place, vista, env, fx and stage branches | split | look | kept: glb.js, matops.js `exportV2`, sheet.js, skinops, modelrig, damageops, modelexport, cameras.js, options.js, service.js, renderguard.js. Park/remove: placeview.js (`wantsPlace`, `placeSetup`, `figureDef`...), env.js, vistapresets.js, fx3d/preview.js `fxJob`, stage.js `stageJob` / `stageReply` | modelops.js (preview, match) | Keep `meshGLB`, `plan` views / states, `restKey`, `groundTop`, the render call, packing. Remove `placePlan`, `vistaShot`, `inFrame`, `envPlan`, the stage and floor reply, `partCentres` (glare only) and `softwareEnvPreview`. |
| src/preview3/cameras.js | 135 | Fits orthographic / perspective / fixed cameras in Node the way the software preview does (`viewCameras`, `frameCamera`, `fixedCam`, `boundsOf`) | core | look | raster3d.js `resolveView`, model3d.js | model.js | The turntable and close-ups (named-region framing) are built on this. |
| src/preview3/options.js | 151 | Renderer choice, `withLook`, `threeOptions` (lighting / ao / background), background gradients, `shotImage`, size clamp, tile budget, view options (size / frame) | split | look | color.js; envpresets.js `LOOK_NAMES`, tint.js (removed) | modelops.js, model.js, prespatch.js | Keep `defaultPreviewRenderer`, `previewRenderer`, `softwareOnly`, `threeOptions` (reduced to studio), `backgroundOf` / `backgroundAt`, `threeSize`, `shotImage`, `tileBudget`, `previewViewOpts`. Remove `withLook` (R5) and the `exterior_day` / `interior` entries of `LIGHTINGS`. |
| src/preview3/renderguard.js | 69 | Black-frame detection and naming non-finite geometry by part | core | look | none | model.js | — |
| src/preview3/fitframe.js | 39 | Fitted-camera view keeps the reference aspect; letterbox | core | reference / look | png.js | modelops.js (`fitViews`, ~2103) | A perspective reference's fitted camera stays (R5 keeps it for shape compare). |
| src/preview3/photocompare.js | 99 | Render vs full-frame photo inside the silhouette: tone per 4x3 cell, edge f1, outline placement and shift | core | compare | none (pure) | modelops.js `match` only | Its only caller (look match) is removed. The metrics (edge f1, outline shift) are usable by per-view compare; re-home there, or remove if compare does not adopt it. |
| src/preview3/env.js | 138 | The `env` option: time-of-day list, place options (vista, catcher), software mood fallback, notes | park | — | envpresets.js | model.js, modelops.js, prespatch.js | Places environment. |
| src/preview3/envpresets.js | 420 | Byte copy of pkg envpresets: `ENV_PRESETS` (time of day), `LOOK_PRESETS` (studio, hangar, dusk, showroom, bay), tiers, `resolveEnvironment` | split | look | none | options.js, env.js, stage.js, modelops.js, scene/expand.js | `LOOK_PRESETS` other than the neutral numbers: remove (R5). `ENV_PRESETS`, `timeOfDay`, `resolveEnvironment`: park (scene/expand.js uses them). Byte-copy test. |
| src/preview3/tint.js | 25 | Neutral vs cool fill colours per look | remove | — | none | options.js, stage.js | R5. The neutral studio states its colours once. |
| src/preview3/keylight.js | 50 | Merges the light rig's first shadow-casting key with the env sun | remove | — | none | modelops.js | R5. |
| src/preview3/aimlight.js | 112 | Aims a light from image terms through a fitted camera (shadow tip / base, side words) | remove | — | model/formcam.js | modelops.js (~1454-1460) | R5 (light matching of a photo). |
| src/preview3/lightest.js | 276 | Estimates a reference's key light from cast shadow and facet shading; triangle rasteriser (`rasterFaces`, `trisWithGroups`) | remove | — | model/formcam.js | lightground.js, modelops.js match | R5. `rasterFaces` / `trisWithGroups` (CPU raster of triangle ids) are also used for the match mask; reuse is possible for compare masks (see Reusable). |
| src/preview3/lightground.js | 151 | Key light from a ground receiver's falloff | remove | — | lightest.js | modelops.js | R5. |
| src/preview3/lookmatch.js | 347 | `preview {match}`: estimates backdrop / exposure / kelvin / light from a reference, renders before and after | remove | — | png.js, formcam.js | modelops.js | R5 ("scene camera matching"). `histDistance`, `regionDistance` and `lookDifference` are generic image diffs. |
| src/preview3/lookhelp.js | 36 | Help text section render-look (looks, sets, markings, fixtures, runtime stage) | remove | — | none | docs.js | R5. Take it off the help route first. |
| src/preview3/stage.js | 154 | `set` / `light` options: resolves, expands text markings to strokes, cloth, job and reply | remove | — | stagepresets.js, envpresets.js, model/bpdecal.js, vfont.js, marks.js, badges.js, cloth.js, tint.js | modelops.js, model.js, model/build.js, model/prespatch.js | R5. Kept modules depend on it: build.js (`checkPresentation`) and prespatch.js (`withStage`). |
| src/preview3/stagepresets.js | 340 | Byte copy: set kinds, fixtures, markings, light rig validation, `LOOK_STAGES`, `resolvePresentation` | remove | — | none | stage.js | R5. Byte-copy test `test/rl1-look.test.js`. |
| src/preview3/vistapresets.js | 376 | Byte copy: far vista of a place (clouds, skyline, traffic), seeded layout | park | — | none | model.js, scene/expand.js | Places. |

### packages/three/src/

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| packages/three/src/index.js | 39 | Root exports (renderer, state, loader, glass, sockets, lighting, postfx, frame, dispose, sun) | core | look | the listed modules | web viewer (`three.ts`), preview page, testFakes | Root already holds only kept modules. |
| packages/three/src/renderer.js | 103 | `createRenderer` (sRGB, Neutral tone mapping, PCF soft shadows, optional node layer), `disposeRenderer` | core | look | registry.js | page, viewer | Renderer / lifecycle. |
| packages/three/src/state.js | 164 | Context loss / restore, frame counter, `whenIdle` | core | look | registry.js | page, viewer, lighting, postfx, environment | — |
| packages/three/src/registry.js | 81 | Internal per-renderer WeakMap record | core | look | — | renderer, state, loader, envhaze | — |
| packages/three/src/loader.js | 241 | `loadAsset` (GLTFLoader, extras, dispose), `readMeta`, `instanceStats` | core | look | dispose.js, registry.js, glass.js | page, viewer | Asset-loading helper. |
| packages/three/src/dispose.js | 71 | Frees geometry / material / texture once | core | look | — | loader, viewer types | Asset-loading helper. |
| packages/three/src/glass.js | 54 | Material `extras.glass`: raises env reflection, streak, no depth write | core | look | — | loader.js | Asset material on load. Its streak assumes strip lights of sets (R5); in the neutral studio only the reflection lift matters. |
| packages/three/src/sockets.js | 83 | `findSocket` / `findSockets` / `listSockets` by `extras.socket` or node name | keep | — | — | fx.js (park), root export | Asset-loading helper for games. The viewer has its own socket reading (ModelViewer.ts ~680): duplicate. |
| packages/three/src/lighting.js | 412 | Lighting rigs `studio` / `exterior_day` / `interior`: key / fill / rim, Room or sky IBL, fitted shadow, ground catcher, exposure | core | look | state.js, sun.js, RoomEnvironment | page (plain path), viewer Rendered / Material modes | Base of the neutral studio. The `studio` key takes `{clock:true}` (time-of-day) and `rotate`. Needs a fixed, settable key azimuth and elevation. |
| packages/three/src/postfx.js | 180 | EffectComposer, optional GTAO, OutputPass, deterministic seeded noise | core | look | state.js, aonoise.js | page, viewer, environment bloom, grade | — |
| packages/three/src/aonoise.js | 46 | Seeded GTAO denoise texture | core | look | — | postfx.js | — |
| packages/three/src/frame.js | 84 | `frameObject`: perspective camera fitted to an object from a named view | core | look | views.js | root export | The preview fits cameras in Node (cameras.js). This is the game / viewer side. |
| packages/three/src/views.js | 89 | Pure spherical view maths, presets, fit distance | core | look | — | frame.js, web viewer `views.ts` | — |
| packages/three/src/sun.js | 34 | Sun direction from time / azimuth / elevation | core | look | — | lighting, environment, vista | — |
| packages/three/src/envpresets.js | 420 | Original of the env and look presets (see the src copy) | split | look | — | environment, studio, vista, page | Same split as src/preview3/envpresets.js; both copies must change together. |
| packages/three/src/environment.js | 750 | Sky dome, sun with camera-following shadow, haze, clouds, cloud sea, IBL softboxes, emissive boost, bloom (`attachBloom`) | park | — | state, sun, envpresets, shadowsoft | page env path, studio.js, stage.js, vista | Every look renders through it today. Park with places once the neutral studio is on `lighting.js`. If the softbox IBL is wanted for facet read, lift `softboxes()` into the studio. |
| packages/three/src/shadowsoft.js | 57 | 16-tap PCF and tinted shadow shader patch | park | — | — | environment.js only | Follows environment. |
| packages/three/src/envhaze.js | 76 | Haze for node materials (TSL) | park | — | registry.js | subpath only | — |
| packages/three/src/studio.js | 95 | `createStudio(look)`: a game-side presentation look (backdrop, key / fill / rim, softboxes, catcher, bloom, AO) | remove | — | environment, envpresets | stage.js, help text | R5 (looks beyond neutral, runtime helper for a game). |
| packages/three/src/stage.js | 548 | `createSet` (floors, coves, walls, fixtures, markings, cloth), `createLightRig`, `stagePresentation` (reads glb extras) | remove | — | stagepresets, studio | page env path | R5. |
| packages/three/src/stagepresets.js | 340 | Original of the stage presets | remove | — | — | stage.js | R5; byte pair. |
| packages/three/src/broadbox.js | 115 | Broad specular-only softbox for dark chamfers | remove | — | — | page env path | R5 (X13 staged-shot tuning). |
| packages/three/src/glow.js | 116 | Point lights per emissive cluster | park | — | — | page (both paths, `job.glow`), interior.js | Interior (park) imports it. Drop its call from the neutral studio (R5). |
| packages/three/src/holo.js | 184 | Hologram / screen shader from material extras | park | — | — | page env path | Set dressing. |
| packages/three/src/wind.js | 261 | Plant sway from `_WIND` | park | — | — | help only | Plants. |
| packages/three/src/water.js | 243 | Water surface patch from `_WATER` | park | — | — | page env path | Places. |
| packages/three/src/paving.js | 70 | Polygon offset for paving strips | park | — | — | page env path | Places. |
| packages/three/src/leaves.js | 146 | Falling petals and leaves | park | — | — | page env path | Plants. |
| packages/three/src/lamps.js | 217 | Lamps of places, night pools | park | — | — | page env path | Places. |
| packages/three/src/interior.js | 182 | Area lights, per-room fog, doors | park | — | glow.js | help only | Rooms. |
| packages/three/src/vista.js | 617 | Far vista drawing | park | — | envpresets, sun, vistapresets | page env path | Places. |
| packages/three/src/vistapresets.js | 376 | Original of the vista presets | park | — | — | vista.js | Byte pair. |
| packages/three/src/skyfacets.js | 80 | Faceted sky dome | park | — | fxsim.js | page env path (`facet_sky`) | Effects / sky. |
| packages/three/src/fx.js | 179 | Faceted 3D effects at runtime | park | — | sockets, fxsim | page (`fxJob`) | Effects (parked). |
| packages/three/src/fxsim.js | 511 | Effect / sky / grade data and simulation | park | — | — | fx, skyfacets, grade; byte copy in src/fx3d | Effects. |
| packages/three/src/particles.js | 143 | Ambient particles | park | — | — | page import map | Effects. |
| packages/three/src/grade.js | 132 | DoF, shafts, streaks, vignette, colour grade | park | — | fxsim, state | page (`job.post`) | Effects / camera look. |

### web/preview/

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| web/preview/page.js | 546 | `window.agentArtPreview.init / render`: texture cache plugin, plain lighting-rig path, env path with every scene helper, mask counts, readback | split | look | kept: pkg root, lighting, postfx. Park/remove: environment, water, paving, vista, holo, leaves, lamps, glow, broadbox, stage, skyfacets, grade, glare.js | service.js via page.js, vite.preview.config.js | Keep `textureCachePlugin`, `contentHash`, `stage` (rig scene cache), `postfx`, `place` (camera placement), `maskCount`, `b64`, the plain `render` path, `loseContext`. Remove or park `envStage`, `addWater` and the env render path (lines ~365-535). Fix the rig turn (see Notes). |
| web/preview/glare.js | 63 | Per-mesh clipped-highlight warning naming the brightest extra light | remove | — | three | page.js env path | R5 (glare tuning for staged shots). |
| web/preview/no-nodes.js | 10 | Stub for WebGLNodesHandler in the preview bundle | core | look | — | vite.preview.config.js alias | Bundle-size guard. |

### web/src/ (grouped)

| group | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| web/src/viewers/model/ (ModelViewer.ts 1063, shadingRig.ts 461, shading.ts 196, three.ts 47, channels.ts 71, clusters.ts 67, pie.ts 77, status.ts 59, views.ts 23, shaders.ts 26, gpuFakes.ts 78, testFakes.ts 18 + 8 test files) | 3,593 | The 3D viewer: glb from server or exports, orbit, shading modes, overlays, sockets, clips, material channels | keep | — | pkg root (loader, lighting `studio`, postfx, state, renderer), pkg views / dispose types; server `/api/model/*/glb`, `thumb.png`, snapshots | registry kind `model`, ExportViewer | It uses only kept pkg modules, so nothing in the package removal touches it. `three` chunk cap 225 kB gzip. |
| web/src/viewers/export/ | 145 | Routes `.glb` exports to the model viewer | keep | — | — | shell | — |
| web/src/viewers/rig/, anim/, sheet/ | 1,974 | 2D rig, animation and sprite-sheet viewers (sockets shown as anchors from the server) | keep | — | server images | shell | 2D only; no figure or 3D rig view. |
| web/src/components/inspector/ (incl. PreviewCanvas.svelte, logic.ts) | 1,423 | Asset inspector, thumbnails (`modelThumb`), review cards | keep | — | `lib/api/urls.ts` | shell | It shows the model thumbnail; it must keep being fed. |
| web/src/lib/api/ (urls.ts: `modelGlb`, `modelThumb`, `snapshotPng`) | 800 | API URL builders and client | keep | — | server routes | viewers, inspector | The URL contract the new asset document must serve. |
| web/src/viewers/canvas/ (compare.ts) and components/viewers/ | 1,368 | Two-slot compare with overlay; canvas targets only | keep | — | — | shell | No 3D compare or reference view exists. |
| everything else in web/src (App, main, state, components/browser, dialogs, shell, timeline, ui, styles, test, viewers/audio, graph, layers, pixel, project, base / registry / types / controls) | ~18,900 | Svelte shell and 2D / audio / graph viewers | keep | — | — | — | Not 3D. |

## Entanglements

Kept files that call removed or parked code, in removal order:

- **`src/modelops.js` (kept, preview action) calls removed code:**
  - `withKeyLight` (keylight.js), `withLook` (options.js), `withStage` / `checkPresentation` / `presentationUse` / `stageSoftwareNote` (stage.js);
  - `matchPreview` (lookmatch.js), `estimateLight` / `trisWithGroups` / `rasterFaces` (lightest.js), `lightFromReceiver` / `receiverPlane` (lightground.js), `aimLights` (aimlight.js), `photoCompare`;
  - `envList` (env.js, park), `resolveEnvironment` (envpresets.js);
  - `softwareEnvPreview` (model.js), `withFxPreview` (fx3d).
  - The wrapper chain on line 1304 / 1714 must lose `withKeyLight(withLook(withStage(...)))` before those files go.
- **`src/model/build.js` (kept?)** imports `checkPresentation` (stage.js).
- **`src/model/prespatch.js`** imports `withStage` (stage.js), `withLook` (options.js) and `envList` (env.js). The stored-presentation patch has to be retired or reduced to "studio key direction" before stage.js / options `withLook` go.
- **`src/preview3/model.js` (split)** calls:
  - placeview.js (`wantsPlace`, `placeGuard`, `placeSize`, `placeViews`, `figureDef`, `placeSetup`, `planScale`, `drawPlanOverlay`, `overBackground`): park, plus R1 for `figureDef`, the scale figure built from the figure toolset;
  - env.js (`envList`, `envReply`, `envWithPlaceOptions`, `envSoftwareArgs`, `envSoftwareNote`, `envNightNote`), vistapresets.js (`resolveVista`, `vistaLayout`, `VISTA_KINDS`), fx3d/preview.js (`fxJob`, `fxReply`), stage.js (`stageJob`, `stageReply`, `stageSoftwareNote`).
  - Also from raster3d.js `skyImage` / `cameraPitch` (sky backdrop for places).
- **`src/preview3/options.js` (split)** imports `LOOK_NAMES` (envpresets.js) and `applyTint` (tint.js).
- **`src/preview3/stage.js` (remove)** imports kept decal / lettering code (`model/bpdecal.js` `textStrokes`, `model/vfont.js` `vfontLoops`, `model/marks.js` `markLoops`, `model/badges.js` `expandMark`) and `model/cloth.js` `clothSurface` (R5). Removing stage.js leaves cloth.js with no caller in this area; check its other callers.
- **`src/scene/expand.js` (park)** imports `resolveEnvironment` (envpresets.js) and `checkVista` (vistapresets.js). It keeps the src copies of both alive.
- **`web/preview/page.js` (split)** statically imports environment, water, paving, vista, holo, leaves, lamps, glow, broadbox and glare.js, and dynamically imports stage, grade and skyfacets. The plain path itself also calls `createGlowLights` (`job.glow`). Remove that call when the env path goes.
- **`src/preview3/page.js` (core)** import map names every parked / removed subpath; update with page.js.
- **`packages/three/src/loader.js` (core)** calls `applyGlass` (glass.js). Glass's streak assumes the set's strip lights; harmless.
- **`packages/three/src/interior.js` (park)** imports `createGlowLights` (glow.js), so glow.js stays as long as interior stays.
- **`packages/three/src/fx.js` (park)** imports `findSockets` (sockets.js, keep).
- **Byte pairs** (must change together, guarded by tests):
  - `src/preview3/envpresets.js` = `packages/three/src/envpresets.js`;
  - `src/preview3/stagepresets.js` = `packages/three/src/stagepresets.js`;
  - `src/preview3/vistapresets.js` = `packages/three/src/vistapresets.js`;
  - `src/fx3d/*` copy of `packages/three/src/fxsim.js`.
- **Help text names removed runtime helpers:** `src/docs.js` lines 725-741 (`createStudio`, environment), `lookhelp.js` (`stagePresentation`), `src/materials.js` (holo / glass docs), `src/fx3d/help.js`, `src/scene/dresshelp.js`, `src/arch/bdocs.js`. They must go off the help route with the code.
- **Shared helpers used by several verdict groups:**
  - `model/formcam.js` `camOf` (aimlight, lightest, lightground, lookmatch: all removed; also kept reference code outside this area);
  - `png.js` `decodePNG` / `encodePNG`;
  - `raster3d.js` `resolveView` (cameras.js, kept) and `skyImage` (places);
  - `sun.js` (lighting kept, environment / vista parked).

## Reusable for the core

- **Preview rendering / look service:**
  - `src/preview3/service.js` `RenderService` (warm browser, pool, retry, fallback). Limit: one job = one batch of shots; no streaming. Pages are single-job.
  - `src/preview3/model.js` `meshGLB` and `plan()`. Its states (rest, clip frame, pose, damage, lod, parts) are exactly the turntable inputs. Limit: built from the old `def` / `built` mesh groups (px units, `scale`). It must take the kernel's mesh / asset document instead.
  - `src/preview3/cameras.js` `viewCameras` / `frameCamera` / `fixedCam` / `boundsOf`. Limit: views come from raster3d `resolveView` names. There is no "frame this named region" close-up, but `previewViewOpts` `frame:[part ids]` is the start of it.
  - `web/preview/page.js` `render` (plain path) with `packages/three/src/lighting.js` `createLightingRig('studio')` + `postfx.js` GTAO. Limit: the rig turns for back / left views only; key direction is a preset, not a parameter; no clay override material. Clay mode would be a material swap; the web viewer's Solid / MatCap twins in `shadingRig.ts` already do one.
  - `src/preview3/renderguard.js` (black frames) and `maskCount` in page.js (subject pixel counts per shot, the start of silhouette masks).
  - `src/preview3/options.js` `shotImage` + `src/sheet.js` `packImages` for the one-sheet reply. Limit: labels only; no reference image beside a shot. A reference column and overlay would be new.
- **Compare:**
  - `src/preview3/photocompare.js` `photoCompare`: edges f1, outline placement and shift inside a mask, tone per cell. Limit: one mask, a 4x3 grid, not per named region.
  - `lookmatch.js` `histDistance` / `regionDistance` / `resample` are generic image diffs.
  - `lightest.js` `rasterFaces` / `trisWithGroups` / `fillTri` give a CPU id-buffer raster of the mesh through a fitted camera: a region mask per view without the browser. Limit: flat triangles, no depth test beyond nearest-id.
- **Reference:** `src/preview3/fitframe.js` `fitFrame` / `letterboxPNG` (fitted perspective view at the reference's aspect). Limit: takes a form-camera id from `model/formcam.js`.
- **Export (runtime side):**
  - `packages/three/src/loader.js` `readMeta` / `instanceStats` and `sockets.js` are the reader of what export writes; useful for export validation round trips.
  - The web viewer's channels (`channels.ts`) show what v2 materials must contain.

## Duplicates

- **Three copies of the preset data** (envpresets, stagepresets, vistapresets: `src/preview3` and `packages/three/src`), plus fxsim (`packages/three/src` and `src/fx3d`).
- **Three studio / light definitions:**
  - `lighting.js` `PRESETS.studio` (plain preview path and web viewer);
  - `envpresets.js` `LOOK_PRESETS.studio` (env path, also showroom / bay / hangar / dusk);
  - `studio.js` `createStudio`.
  - The neutral studio must be one of these.
- **Two preview render paths in one page:** `render` (rig) and the env render (environment). They are separate implementations of key, shadow, catcher and AO.
- **Two shadow implementations:** `lighting.js` (three's PCF soft) and `environment.js` + `shadowsoft.js` (16-tap tinted PCF).
- **Two socket readers:** `packages/three/src/sockets.js` and `web/src/viewers/model/ModelViewer.ts` (~680, node names / extras).
- **Two light-estimation paths for matching:** `lightest.js` (shadow / facets) and `lightground.js` (receiver), both feeding `lookmatch.js`, plus `aimlight.js` for manual aiming.
- **Two camera fitters:**
  - Node: `cameras.js`, mirroring `raster3d.js` `makeCamera` / `renderViews`, which is itself a third copy in the software preview;
  - runtime: `frame.js` / `views.js`, used by the web viewer.
  - View names differ: Node uses `game` / `front` / `side` / `top` / `iso`; `views.js` uses `front` / `back` / `right` / `left` / `top` / `bottom` + `ISO`.

## Notes for the plan

- **"Same light at every turntable angle" is ambiguous, and today's behaviour is neither reading.**
  - The rig is fixed for front, side and right, and turns with the camera only past 100 degrees azimuth (page.js line 252, `job.follow`).
  - Fixed in world: every angle shows the same lit side. Camera-relative: every angle looks lit the same way.
  - The design must say which; for comparing rotations against references, fixed in world matches photographs.
- **The default `studio` rig keys from a clock time** (`key:{clock:true}` in `lighting.js`). The key direction is not a parameter of the job. "A key direction that can be set" needs a new job field and a stored per-asset value, replacing the stored `presentation` block.
- **No clay mode exists in the headless preview.** The web viewer has MatCap / Studio / Flat in `shadingRig.ts`, which is a working reference for a material override.
- **Nothing in the preview draws a reference beside or over the model.** The overlay compare exists only for 2D canvases in the web UI. This is new work for the look service and for the UI.
- **The design does not mention the web UI at all.** Today it can show a model glb, a thumbnail and exports, but not references, traced regions, compare sheets or turntables. Decide whether the asset document gets a UI view (the owner leaves review notes in the UI, so it matters).
- **`packages/three` is private and not published**, yet help text tells games to import it. Section 1 says runtime helpers for a game are out of scope. Decide whether the package stays as the shared renderer for viewer and preview only (core + keep files, about 1,700 lines) and stop documenting it for games, or keep publishing promises.
- **The R5 drop and the parking of places split `environment.js`.** Looks need none of it, but parked places do, so it stays (parked). The neutral studio must not depend on it.
- **Bundle caps disagree.** `test/x4-bundle.test.js` caps the preview bundle at about 875 kB, `scripts/check-ui-build.js` at 972.8 kB, with 890.6 kB measured. One is stale. After the env path leaves the page, both should be re-set once (the README asks for one deliberate re-set).
- **Removing `figureDef` (R1) breaks place previews** (scale figure) inside model.js. Since places are parked, the place branch must keep a figure or drop the scale figure. Decide before R1 removal.
- **Scale and units:**
  - The preview works in model px / `scale`; the glb is in units.
  - The asset document (metres) can drop that conversion. `cameras.js` and `model.js` are where that change lands.

## Not covered

None in this area. `web/src` non-3D files are covered by group rows, not one row per file, as the brief allowed.
