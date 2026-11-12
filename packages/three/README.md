# @rusticstack/agent-art-three

The three.js runtime for Agent Art assets: renderer setup, a `.glb` loader, lighting rigs, post-processing,
camera framing and WebGL context-loss handling, as plain ES modules with JSDoc types. No build step, no
framework, no dependency on `web/` or on Node: only a canvas and WebGL.

It is one renderer with three consumers, so an asset looks the same in all of them:

1. **The Agent Art web viewer** (`web/src/viewers/model/`): renderer, asset loading, the Rendered-mode rig and
   post-processing come from here. The viewer keeps its own modes, channel views, overlays, selection and status text.
2. **The headless preview** (P0.3, `art_model preview {renderer:"three"}`): the server drives a headless browser whose page
   (`web/preview/page.js` in the repository) loads the model with this package, lights it with a rig, renders through
   `createPostFX({ deterministic: true })`, waits for `whenIdle` and reads the pixels, so agents get a real render of what they made.
3. **Your game**: load the same `.glb` with the same lights. `examples/basic/` in the repository is a starting point (it is not part of the published package, see "Types, exports and the example").

Status: `0.0.0`, `private` (not published yet). The API names below are a contract for the packages built on it.

## Usage

```js
import { PerspectiveCamera, Scene, Box3 } from 'three';
import { createRenderer, loadAsset, createLightingRig, frameObject, whenIdle, markFrame } from '@rusticstack/agent-art-three';

const renderer = await createRenderer({ canvas: document.querySelector('canvas'), antialias: true });
const scene = new Scene(), camera = new PerspectiveCamera(45, 16 / 9);
const asset = await loadAsset('/models/rifle.glb', { renderer });   // URL | ArrayBuffer | Blob; { signal } aborts it
scene.add(asset.scene);
const rig = createLightingRig('studio', { renderer, scene, shadowCasters: asset.scene });   // studio | exterior_day | interior; the asset casts the key light's shadow
rig.update(new Box3().setFromObject(asset.scene));                  // fit the key light, shadows and ground to the asset
rig.apply();
frameObject(camera, asset.scene, { view: 'iso' });                  // the whole bounding box in view (fit: 'sphere' for the old framing)
renderer.setSize(1280, 720, false);
renderer.render(scene, camera); markFrame(renderer);
await whenIdle(renderer);                                           // the picture is final: read the canvas now
console.log(asset.meta.style, asset.meta.texel_density);            // from asset.extras
```

`packages/three/examples/basic/` is the same thing as a static page (`?glb=` query, `&nodes=1` for the node-material layer, no framework) and
`node packages/three/scripts/smoke.mjs` loads it in headless Chromium, plain and with nodes: it is the proof that the package works outside the web UI.

## API

All names are exported from the package root, except the environment (`/environment`, `/envpresets`, `/envhaze` only), the vista (`/vista`, `/vistapresets` only), the wind (`/wind` only), the water (`/water` only) and the paving (`/paving` only); the public modules are also importable on their own
(`/renderer`, `/state`, `/loader`, `/lighting`, `/postfx`, `/frame`, `/views`, `/dispose`, `/sun`, `/environment`, `/envpresets`, `/vista`, `/vistapresets`, `/wind`, `/water`, `/paving`). Nothing else is: the per-renderer
record (`registry.js`) and the AO noise helper (`aonoise.js`) are internal and not in the `exports` map.

| Function | What it does |
| --- | --- |
| `createRenderer({ canvas?, antialias?, pixelRatio?, nodes?, alpha?, preserveDrawingBuffer?, clearColor?, clearAlpha?, toneMapping?, exposure? })` -> `Promise<WebGLRenderer>` | sRGB output, Neutral tone mapping, soft PCF shadows, a clear colour that survives context restore, context-loss tracking. `nodes: true` also mounts the node-material layer (see below). Async because of that. |
| `loadAsset(source, { renderer?, signal?, onProgress?, anisotropy?, basePath?, fetch? })` -> `Promise<{ scene, animations, meta, gltf, dispose(extraTextures?, skip?) }>` | GLTFLoader plus what the file says about itself (`meta`: `style`, `class`, `texel_density`, `units`, raw `extras`). `dispose()` frees every geometry, material and texture once. `signal` aborts the load (rejects with an `AbortError`). A URL is read with `fetch()` (three's FileLoader cannot be aborted), so `THREE.Cache`, a `LoadingManager` and GLTFLoader's `setRequestHeader` / `setWithCredentials` do not apply to it: pass headers and credentials as `fetch` (a `RequestInit`). A renderer disposed while the load is in flight rejects it too, and whatever was parsed is freed, never handed out. |
| `findSocket(root, name)` -> `Object3D | null`, `findSockets(root, name)` -> `Object3D[]`, `listSockets(root)` -> `{ name, group, node }[]` | A socket (muzzle, grip, hardpoint) by `"muzzle"` or `"socket_muzzle"`, whichever the file uses: smooth-style files name the node exactly, pixel-style files `socket_<name>`; both carry `extras.socket` (`userData.socket`). A node with exactly the name asked wins; only socket nodes count (a part called `muzzle` or a mesh called `socket_sight` is not one); repeated sockets are told apart by node name (`engine_l`, `engine_r`, `engine_2`) and share `extras.socket_group` (`engine`): `findSocket(root, "engine")` returns the first of the group (`_l` before `_r`, then by name), `findSockets(root, "engine")` all of them in that order, and `listSockets` reports each node's `group`. |
| `createLightingRig(name, { renderer, scene, shadowCasters? })` -> `{ apply(params?), update(box \| bounds \| object3d), setShadowCasters(objects \| null), resetGpu(), dispose(), info(), environment, keyLight }` | `studio` (what the viewer's Rendered mode shows), `exterior_day`, `interior`. `apply` is idempotent. `shadowCasters` (an Object3D or an array, also `rig.setShadowCasters()`) are the objects whose meshes cast and receive the key light's shadow; without it the rig lights but does not edit your meshes, and the ground catcher is the only receiver. Call `update()` with the asset first; an `apply()` before any `update()` fits the lights to the shadow casters (else to what the scene holds) rather than to a unit sphere at the origin. See "Rig ownership". |
| `createPostFX({ renderer, scene, camera, ao?, deterministic?, seed?, clearSpace?, width?, height?, pixelRatio?, samples?, aoOptions? })` -> `{ render(), setSize(w, h, pr?), resize(), setAO(opts), dispose(), composer, aoPass }` | RenderPass, optional GTAO, OutputPass (tone mapping and sRGB happen there). `resize()` sizes the targets from the renderer's size and pixel ratio. `composer` and `aoPass` are getters: after a context restore they are the rebuilt ones. |
| `frameObject(camera, objectOrBox3, { view?, fov?, margin?, aspect?, fit? })` -> `{ target, position, distance, radius, fit }` | Put the camera where the whole object is in view. `view`: `iso` (default), `front`, `back`, `side`/`right`, `left`, `top`, `bottom`. `fit`: `'box'` (default) is the nearest distance at which all eight corners of the bounding box are in the frustum from that view, so a long asset fills the frame; `'sphere'` is the old view-independent bounding-sphere fit (a 10 x 1 x 1 asset fills about 45 % of the width). The web viewer does not use `frameObject` (it has its own 1.05 sphere fit), so its framing is unchanged. |
| `whenIdle(rendererOrViewer, { timeout?, stable? })` -> `Promise<{ frames, losses }>` | Resolves when the picture is final. See "Idle". |
| `contextState`, `onContextLost`, `onContextRestored`, `warmFrames`, `markFrame`, `registerBusy`, `isIdle`, `idleReport` | The pieces behind `whenIdle` and the context-loss recovery. |
| `applyWind(root, { strength?, flutter?, speed?, direction?, tsl? })` -> `{ update(seconds), set(opts), setDirection(dir), refresh(), dispose(), meshes, materials }` (from `/wind`) | Gentle sway for plants exported with `wind: true`. See "Wind". |
| `applyWater(root, { tier?, environment?, sky?, shallow?, deep?, strength?, speed?, reflect?, fresnel? })` -> `{ update(seconds), set(opts), dispose(), meshes, materials }` (from `/water`) | Calm water for surfaces exported with `extras.water`: depth colour, fresnel tint, ripples, sky reflection by tier. See "Water". |
| `applyPaving(root, { factor?: 0, units?: -2 })` -> `{ dispose(), materials, meshes }` (from `/paving`) | A polygon offset for the materials a paving part exports with `extras.pave` (1 = the plate, 2 = the pattern strips), so they never flicker against the surface under them at distance. Idempotent; `dispose()` restores the old values. See "Paving". |
| `createEnvironment(preset \| { preset?, time?, ...overrides }, { tier?, time? })` (`/environment`) -> `{ apply(scene, renderer, camera?, { shadowCasters?, sky?, cloudSea? }), update(dt, camera?), set(overrides \| { time }), fit(box \| null), attachBloom(postfx), detachBloom(postfx), setCloudLayer(mesh \| null), track(root), untrack(root), info(), dispose(), params, sky, cloudSea, sun, fill, fog, group, hazeTerms, hazeUniforms }`, `HAZE_CHUNKS` | Sky, sun, shadow, haze, clouds, cloud sea, tone mapping, emissive boost and bloom for a time of day. See "Environment". |
| `mountNodeHaze(env, renderer)`, `hazeColorFactor(env)`, `hazeFogNode(env)` (`/envhaze`) | The environment's haze for TSL node materials (renderer with `nodes: true`). |
| `ENV_PRESETS`, `ENV_NAMES`, `ENV_TIERS`, `resolveEnvironment`, `applyOverrides`, `timeOfDay`, `envTier` (`/envpresets`) | The presets as plain data and the rules that resolve and check them (`/envpresets`, no three import). |
| `createVista(scene, env?, { seed?, clear?, clouds?, skyline?, traffic?, tier?, bounds?, time? })` (`/vista`) -> `{ update(dt), info(), dispose(), params, layout, group, tier }` | The far view of a place: cloud banks, cumulus, a skyline of distant platforms and towers, traffic lights. See "Vista". |
| `VISTA_DEFAULTS`, `VISTA_TIERS`, `VISTA_KINDS`, `resolveVista`, `checkVista`, `vistaDefaults`, `vistaLayout`, `vistaIntrusions`, `vistaTier` (`/vistapresets`) | The vista description, its checks, defaults per time of day and the seeded layout as plain data (no three import). |
| `disposeModel`, `disposeObject`, `sunDirection`, `sunVector`, `readMeta`, `isLinearFiltered`, `mountNodes`, `disposeRenderer`, `RIG_NAMES` | Helpers. |

## Environment

`createEnvironment` (subpath `@rusticstack/agent-art-three/environment`, not the root: the web viewer loads the root as one lazy namespace, and this module stays out of its chunk) makes a place look like a game at a time of day. Ten lines for a game:

```js
import * as THREE from 'three';
import { createRenderer, loadAsset, createPostFX } from '@rusticstack/agent-art-three';
import { createEnvironment } from '@rusticstack/agent-art-three/environment';
const renderer = await createRenderer({ canvas: document.querySelector('canvas') });
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 3000);
const place = await loadAsset('plaza.glb', { renderer });   // a scene exported by Agent Art
scene.add(place.scene);
const env = createEnvironment(place.meta.scene?.environment ?? 'pink_dusk', { tier: 'medium' });
env.apply(scene, renderer, camera, { shadowCasters: place.scene });
const fx = createPostFX({ renderer, scene, camera, ao: false }); await env.attachBloom(fx);
renderer.setAnimationLoop(() => { env.update(1 / 60, camera); fx.render(); });
```

What it adds and changes (all of it given back by `dispose()`):

- **Sky dome**: zenith / horizon / ground gradient, a sun disc with a glow, two or three layers of drifting clouds
  (value-noise fbm projected on a sky plane, lit toward the sun) and stars at night. One `ShaderMaterial`, drawn first at the
  far plane, never writing depth, never clipped by the near plane. It follows the camera; `apply(.., { sky: false })` hides it.
- **Sun**: a `DirectionalLight` with one shadow map, not cascades. It covers `fit(box)` (a whole place; crisp up to about
  200 m across) or follows the camera (`fit(null)`, the default). Following: looking down, it centres on where the view
  ray meets the ground (y = 0) and grows with that distance in steps of 1.5x from 5 m (so the texel grid holds on a dolly)
  up to 300 m across; looking level, it centres on the camera's footprint a little ahead. The depth range always reaches
  from above the camera down to the ground, so a 400 m flyover or a 5 km overview still gets shadows around the look
  point. The centre is snapped to whole shadow texels so shadows do not shimmer when the camera moves. Soft PCF edges
  (`shadow.softness` texels), `normalBias` of 1.25 texels and a tiny depth bias, so flat low-poly faces at grazing
  angles do not acne. The light never goes below 15 degrees even when the sun disc does (dusk shadows stay readable,
  not 50 m long).
- **Fill**: a `HemisphereLight` (`ambient`) and image-based light made from the same sky (PMREM, no disc, no clouds), so
  PBR materials pick up the time of day.
- **Haze**: `scene.fog` is a `FogExp2` in the haze colour; built-in materials get three extra terms through
  `onBeforeCompile` (their cache key gains `|agent-art-haze`): no haze nearer than `haze.start`, thinning with height
  above `haze.height` (`falloff` per metre, the exact integral along the view ray) and a glow toward the sun
  (`scatter`). Node materials: `mountNodeHaze(env, renderer)` from `/envhaze` (renderer made with `nodes: true`) gives
  them the same haze through the node layer's fog hook; `hazeColorFactor(env)` returns the TSL nodes for an
  `outputNode` of your own. A `ShaderMaterial` of your own: `HAZE_CHUNKS` (GLSL) with `env.hazeUniforms`.
- **Cloud sea**: a disc at `cloud_sea.height` (default -60 m) under the place, scrolling billows lit by the sun colour, soft
  edges, fading into the horizon. Transparent, depth-tested, so an under-structure dips into it.
- **Tone mapping and exposure** (`tone`, `exposure`), and an **emissive boost** (`emissive`, a multiplier on every
  emissive material's intensity; night uses 2.2 so signs, lamps and windows carry the scene).
- **Bloom** (`attachBloom(postfx)`): three's `UnrealBloomPass`, loaded with a dynamic `import()` on first use and
  inserted before the PostFX's OutputPass; its glow is added to the colour only (the alpha channel stays the scene's).
  Chosen over a hand-made glow because it is already in three's addons, costs nothing until used and stays out of the
  viewer's bundle; tier `low` has no bloom and relies on the emissive boost alone. `detachBloom(postfx)` frees it before
  you dispose that PostFX.

**Presets** (`ENV_PRESETS`, plain JSON): `noon`, `golden_hour`, `pink_dusk`, `night`, `overcast`. Override field by
field: `{ preset: 'pink_dusk', sun: { elevation: 8 }, haze: { density: 0.004 } }`; `{ time: 18.5 }` blends the presets
by the hour (0-24): the sun follows its own elevation path from 5 to 20 h and the moon the rest of the night, and they
hand over 4 degrees below the horizon (the light fades in over -4 to +4 degrees), so light, colour and direction change smoothly all day, midnight included.
`env.set({ time })` is a live day cycle: it updates uniforms, lights, fog, exposure and the emissive boost (no scene walk,
no allocation); the sky lighting (PMREM, about 1-3 ms on a desktop GPU) is re-filtered by `update()` only when the sky
moved past a small threshold and at most once per `iblInterval` seconds (option, default 1). Unknown names and fields throw, naming the valid ones. Lengths are metres.
Colours are `'#rrggbb'`. The same file is the tool's (`src/preview3/envpresets.js` is a checked copy), so
`art_model preview {env:"pink_dusk"}` shows what this function shows, and a scene's `environment` block
(`<name>.scene.json` and the glb's `asset.extras.scene.environment`, read into `asset.meta.scene.environment`) is the
argument to pass.

**Tiers** (`ENV_TIERS`): `low` = 1024 shadow map, no bloom, at most one cloud layer, 3 noise octaves; `medium` (default) =
2048, bloom, at most two layers, 4 octaves; `high` = 4096, bloom, three layers, 5 octaves. `clouds.layers` sets the count
(the presets ask for 3; the tier caps it). Measured with
`node packages/three/scripts/browser-tests.mjs --only envPerf --perf [--gpu]` (a ~100k-triangle place, 1280 x 720,
`pink_dusk`, PostFX without AO, median of 30 frames each followed by a 1-pixel read):

| | baseline (exterior_day rig, no PostFX) | low | medium | high |
| --- | --- | --- | --- | --- |
| AMD RX 9070 XT (ANGLE D3D11) | 1.2 ms | 1.2 ms | 1.8 ms | 1.3 ms |
| SwiftShader (software GL, CPU) | 76-81 ms | 77-84 ms | 134 ms | 144-156 ms |

On the desktop GPU every tier is within noise of the baseline. Software GL is a stand-in for a weak GPU: there `medium`
costs about 1.7 times the baseline and `high` about 1.9 times (bloom and the bigger shadow map). No integrated GPU was
measured; `medium` is the default because its work (a 2048 shadow map, a half-resolution bloom chain) is what WebGL 2
on integrated graphics runs comfortably; drop to `low` on a mobile floor.

**Extension point for volumetric clouds (X2)**: `setCloudLayer(mesh)` turns the dome's own cloud layer off and adds your
mesh to the environment's group; `setCloudLayer(null)` puts the built-in layer back.

Known gaps:
- No real reflections: water materials exported by Agent Art parts get the water helper (`/water`), and its high tier reflects the sky only; there are still no planar or screen-space reflections, and glass reflects only the sky's IBL.
- Clouds are 2D noise layers (the sky layer and the cloud sea); volumetric clouds are package X2.
- Contact shadows are faint: no AO beyond the PostFX's screen-space GTAO, no baked AO here.
- The cost on integrated GPUs is not measured (only a desktop GPU and software GL above).
- Night needs emissive materials in the place (lamps, signs, windows): the boost strengthens them, it does not invent them.
- No volumetric light shafts; no WebGPURenderer path (the sky and sea are `ShaderMaterial`s; a TSL port is needed there).

## Studio looks

`@rusticstack/agent-art-three/studio` shows one model the way a beauty render does. It is the setup behind the tool's
`preview {look:"studio" | "hangar" | "dusk"}`.

```js
import { createPostFX } from '@rusticstack/agent-art-three';
import { createStudio } from '@rusticstack/agent-art-three/studio';
const studio = createStudio('hangar');                       // or { preset: 'hangar', rim: { intensity: 3 } }
studio.stage(scene, renderer, { models: ship, camera });     // backdrop, key / fill / rim, softbox IBL, shadows, catcher
const fx = createPostFX({ renderer, scene, camera });
await studio.attach(fx);                                     // bloom on emissives, AO radius fitted to the model
renderer.setAnimationLoop(() => { studio.update(1 / 60, camera); fx.render(); });
```

- A look is an environment preset (`LOOK_PRESETS` in `envpresets.js`): a dark gradient backdrop, the sun as a key light
  with soft shadows and no disc, a hemisphere fill, a rim light from behind, softbox panels in the IBL (a large one above
  toward the key, two side strips, a low kicker), no haze or clouds, bloom only above HDR 3 to 3.5 (emissives, the hottest highlights).
- `rim` {color, intensity, azimuth, elevation} and `softbox` {color, intensity} are environment fields; the time-of-day
  presets keep them at intensity 0, so their renders do not change. `createEnvironment('hangar')` works too.
- `studio.catcher` is a shadow-only plane under the model (strength `createStudio(look, { catcher: 0.45 })`).

## Vista

`createVista` (subpath `@rusticstack/agent-art-three/vista`, not the root: it stays out of the web viewer's chunk) gives a
place a far view, so it does not end at the edge of the deck:

```js
import { createVista } from '@rusticstack/agent-art-three/vista';
const vista = createVista(scene, env, { ...place.meta.scene?.vista, tier: 'medium', bounds: place.scene });
renderer.setAnimationLoop(() => { vista.update(1 / 60); env.update(1 / 60, camera); fx.render(); });
// camera.far must pass vista.info().reach (about 1.8-2 km from the place's centre with the defaults)
vista.dispose();   // the scene is as it was
```

What it adds (one `Group`, everything real geometry at its true distance, so parallax is right from any camera):

- **Why geometry, not impostors**: the plan row says "impostors and low LODs"; the package uses real instanced low-poly
  geometry instead. A structure is a few hundred triangles, so one instanced mesh per kind costs one draw call for all of
  them, the same as an impostor atlas would; geometry keeps correct parallax and lighting from every camera (a free
  camera can fly 200 m sideways and the view stays right), needs no baked textures (nothing to keep in step with the
  project's colours or the time of day), and lights windows per floor at night. Impostors would only win at thousands
  of structures, which no tier draws.
- **Skyline**: distant floating platforms, canopy decks, glass towers, twin towers and spires, in the same design
  language as Agent Art's architecture parts (a rounded deck with an accent band inset under its lip, a short faceted
  keel with a lit ring, glass shafts with white fins and crowns, a sweeping roof). Five kinds, one instanced mesh each.
  Every structure has its own proportions (taller or squatter above the deck, a deck stretched one way, per-instance
  attributes in the vertex shader), and two neighbours in the near band never share a kind, so none read as copies.
  Placement guarantees every 45-degree sector a share of the skyline on every tier (at least 2 structures on `low`,
  3 on `medium`), then gathers the rest in five districts; three depth bands (`near` to `far` metres beyond the place's
  edge) and three height layers (a quarter well above the place, most round its floor, some low over the sea), so the
  view has layers rather than one strip on the horizon. Colours from `skyline.colors` (`base`, `secondary` (keels, lifted
  toward the base), `accent`, `glass`, `window`); a scene in an Agent Art project exports its project roles there.
  Windows and accent bands light up with `lights` (0..1, default from the environment: noon 0, golden hour 0.4, pink
  dusk 0.8, night 1); windows are averaged where they get smaller than a pixel (no shimmer). Accents are inset or proud
  by at least 3-4 % of the structure's scale, never coplanar: no depth fighting at a kilometre with near 0.1 m.
- **Clouds**: banks sunk in the cloud sea (their base melts into the sea colour, so there is no contact line) and tall
  cumulus on the horizon, beyond the farthest structure. Each is many small overlapping squashed icospheres with a
  low-frequency wobble (a broken outline), smooth normals, wrap lighting from the sun, a silver lining toward it, and
  edges that melt into the sky behind them. At night their shade is lifted toward the sky colour and their rims are
  moonlit. They drift round the place at `clouds.drift` m/s on circles that never cross a structure: sea-bank tops
  stay 6 m below every keel, cumulus stand outside the skyline's outer radius.
- **Traffic and beacons**: short streaks along `traffic.lanes` lanes round the place (white ahead, red behind, a few
  cyan; 6-14 px, drawn along the direction of travel on screen, so they do not read as stars), and blinking beacons on
  the tallest tops; one `Points` draw.
- **Depth**: every piece fades with distance into the sky colour behind it (the environment's own sky formula and
  haze colour, at about 0.4 of its haze density), so the far band reads as silhouettes and the near band as solid.

**Render order**: every vista mesh is opaque and writes depth, so it is drawn in three's opaque pass and never sorts
against the place's glass, water or plants. The only transparent piece is the traffic and beacon points: additive,
depth-tested, no depth write, so their order among other transparent objects does not change the picture. GTAO hides
points (three's `GTAOPass`), the environment's cloud sea (transparent, depth-tested) covers the bottoms of the sea banks.
Every vista object carries `userData.helper`, so `env.apply(.., { shadowCasters: scene })` and `env.track()` leave it alone.

**With or without `createEnvironment`**: pass the environment and the vista shares its sky uniforms and follows
`env.set()` (a day cycle turns the windows on, `lights` given explicitly stays fixed). Pass a preset name or resolved
parameters instead (or nothing: `noon`) and it lights itself from them; there is then no flat cloud sea, only the banks.
`update(dt)` ignores a step that is not a finite number (a paused tab's clock).

**Description** (`scene.vista` in an Agent Art scene, exported to `<name>.scene.json` and `asset.extras.scene.vista`,
read into `asset.meta.scene.vista`): `true`, or `{ seed, tier: 'medium', clear: 40, clouds: { banks: 'auto', cumulus: 6,
near: 120, far: 1500, scale: 1, drift: 3 } | false, skyline: { count: 44, near: 160, far: 1150, height: 200, lights:
'auto', colors } | false, traffic: { lanes: 3, count: 'auto', speed: 45, near: 90, far: 650 } | false }`. Lengths are
metres. `tier` is the tier the Agent Art preview draws and createVista's default; the `tier` option wins. Unknown
fields throw with the nearest name. `bounds` (a `Box3`, an `Object3D` or `{ min, max }`) is the place: nothing of the vista
comes inside it grown by `clear` (`vistaIntrusions` checks a layout); without it the scene's own content (helpers and the
environment left out) is measured. Same description, bounds and tier: the same layout and the same pixels.

**Tiers** (`VISTA_TIERS`, the most each tier draws; a lower tier's skyline is a subset of a higher one's):

| tier | structures | cloud banks | cumulus | traffic lights | lobes per cloud | lobe detail | draws | triangles (defaults) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| low | 20 | 10 | 3 | 16 | 6 | icosphere 0 (20 tris) | 7-8 | about 9k |
| medium | 48 | 22 | 6 | 48 | 10 | icosphere 1 (80 tris) | 8 | about 37k |
| high | 80 | 36 | 10 | 96 | 14 | icosphere 2 (320 tris) | 8 | about 87k |

Draw calls are at most 8 (five skyline kinds, two cloud sets, one points draw), so the tiers differ in vertex work, not
in calls. Fill cost: the skyline and clouds cover only the band round the horizon and are opaque (each pixel shaded
once, no overdraw from blending); their fragment shaders evaluate the sky gradient once or twice and, on glass, a window
hash; the streaks are a few pixels each. Measured with
`node packages/three/scripts/browser-tests.mjs --only vistaPerf --perf [--gpu]` (the ~100k-triangle place, 1280 x 720,
`pink_dusk`, PostFX with bloom, no AO, median of 30 frames each followed by a 1-pixel read), 2026-11-11, on a busy machine
(other packages' test suites running):

| | no vista | low | medium | high |
| --- | --- | --- | --- | --- |
| AMD RX 9070 XT (ANGLE D3D11) | 2.5 ms | 2.3 ms | 2.2 ms | 2.4 ms |
| SwiftShader (software GL, CPU) | 98.3 ms | 97.8 ms | 93.3 ms | 103.8 ms |

On both every tier is within the run-to-run noise of no vista (an earlier, quieter run: GPU 0.9 ms for all, SwiftShader
66-70 ms). No integrated or mobile GPU was measured.

Known gaps:
- Clouds are opaque low-poly shapes, not volumes: no light through thin edges, no flying into them (X2's volumetric layer
  is the follow-up). Up close the cumulus read as clustered puffs. A camera inside a bank sees its inside faces culled.
- The skyline is generated, not modelled: five kinds with per-instance proportions; nothing of it is walkable or collides.
- Traffic moves on circles round the place; it does not avoid structures.
- No integrated or mobile GPU measured.

## Interiors

`@rusticstack/agent-art-three/interior` (separate, not in the index or the viewers) makes the room exports live:

```js
import { createInterior } from '@rusticstack/agent-art-three/interior';
const inside = createInterior(scene, { root: gltf.scene, tier: 'medium', volumes: true, groups: [{ match: /shutter/, axis: 'x', angle: -80 }] });
inside.open(/door/, 1);            // every door leaf opens (eased in update)
// each frame
inside.update(camera, dt);         // the fog of the room the camera stands in; movers ease to their targets
inside.dispose();                  // lights and haze boxes removed, scene fog and movers put back
```

- Area lights: `light_<n>` nodes with `extras.light.type` "area" become `RectAreaLight`s of the exported size, facing
  the exported `dir` (brightest first: low 4, medium 12, high 32). They light MeshStandard / Physical materials only.
- Rooms: `interior_<n>` markers (`extras.marker` "interior", `box`, `haze`) set `scene.fog` to a `FogExp2` of the room's
  haze while the camera is inside; outside every room the scene's own fog comes back. `volumes:true` adds a faint
  additive haze box per room.
- Movers: door leaves (`..._door<k>_<j>`) and any drawn group named in `groups` turn about their node origin (the
  exported pivot), or slide by `slide:[x,y,z]`.

## Why `three >=0.184 <0.188`

The range is a peer dependency and it is tight on purpose. 0.184 is the first release with `WebGLNodesHandler`
(TSL node materials on the classic `WebGLRenderer`), which R2's layer-blend and decal materials will use; the handler is
young and its internals changed between releases, so the upper bound moves only after the package's tests, the
viewer's e2e specs and the screenshot comparison pass on the new release. The viewer pins three exactly in
`package.json`; this range is what a game may install next to it.

## How the repo consumes it, and why

From source, through a path alias, with no npm workspace:

- `vite.config.js` aliases `@rusticstack/agent-art-three` (and `@rusticstack/agent-art-three/<module>`) to
  `packages/three/src`; `tsconfig.json` has the same `paths` with `allowJs`, so `svelte-check` reads the types from the JSDoc.
- Why not a workspace: it would change `package-lock.json`, make `npm ci` link a package into `node_modules`, and
  put a second `package.json` in the packaged tarball's path. Nothing needs that while the package is `private`.
  When it is published, the viewer can depend on the published version; the alias is the only thing to remove.
- The root package's `files` list is unchanged: the package source is bundled into `dist/ui/` (it lands in the lazy
  `three` chunk), so `packages/` is not shipped with the root package.
- `npm run check:ui` also runs `tsc -p packages/three/tsconfig.json --noEmit`; `npm run test:ui` runs
  `packages/three/test/*.test.js` with the viewer's tests; `scripts/check-ui-build.js` gives the node-material chunk its own budget.

## Types, exports and the example

- TypeScript: `types/*.d.ts` are generated from the JSDoc (`npm run types` in `packages/three`, `tsc --declaration`) and
  committed; the `exports` map points `types` at them for the root and every public subpath, so `import { createPostFX } from
  '@rusticstack/agent-art-three/postfx'` compiles in a strict TS app (both `bundler` and `nodenext` resolution). `@types/three`
  is an optional peer for the three types they reference. `node packages/three/scripts/check-types.mjs` proves it: it checks
  that `types/` has not drifted from `src/`, compiles a tiny consumer installed like from npm, and checks that internals
  (`/registry`, `/aonoise`) do not resolve in TypeScript or at runtime.
- The `exports` map is explicit (no `./*` wildcard): the root, the public subpaths and `package.json`.
- `examples/` is **not** in the package's `files`: its import map points at the repository's `node_modules`, so it can only
  run from a checkout (and it does: `smoke.mjs`, plain and with `&nodes=1`). An installed app maps `three`, `three/addons/`,
  `three/webgpu`, `three/tsl` and the package itself in its own import map or bundler config, as the example's comment says.

## Behaviour worth knowing

**Texture filters: obey the file.** `loadAsset` changes no filter, wrap mode or mipmap setting. Agent Art writes NEAREST
samplers for the pixel style (`src/glb.js` has one NEAREST sampler for every texture), so those render crisp; a file with
LINEAR samplers renders smooth. The only addition is anisotropic filtering (default 8, capped by the GPU), and only on
textures whose sampler is linear; pass `anisotropy: 1` to leave them alone. The web viewer passes nothing, so it uses the same
default as every other consumer: pixel-style output cannot depend on it (there is no linear texture to touch), which is why the
viewer no longer overrides it. The NEAREST the viewer does apply is its own (the UV checker texture and the matcap twins, which
share the model's texture objects).

**Deterministic post-processing.** `GTAOPass` fills its denoise noise texture from `Math.random`, so two runs
differ by up to about 29 levels per channel. `createPostFX({ deterministic: true })` replaces that texture right after the
pass is built with one made from `new SimplexNoise(seededGenerator)` (the same algorithm and texture layout as three 0.187's
`GTAOPass._generateNoise`, a mulberry32 source, `seed` default 1) and points the denoise material at it. `Math.random` is
never touched, so three's UUID generator keeps running on it (two noise textures do not share a UUID, nothing else is
disturbed), and the picture is identical across fresh browser launches. The rest of the pipeline is deterministic on
software GL (S2). The default is off, so the web viewer keeps three's own behaviour. The replacement reads three's
source, which is one more reason for the tight peer range.

**Post-processing background (and why S1 needed "warm frames").** three's `RenderPass` calls `renderer.clear()` before it
renders into the scene target, with whatever clear colour the GL state holds, and that was set by the previous draw: the
OutputPass's full-screen quad (a draw to the canvas, colour encoded as sRGB numbers) from the second frame on, a PMREM or
shadow pass (a draw to a target, linear) before the first. So frame 1 and frame 2+ had different backgrounds (`0x15171c` =
[21, 23, 28] read [1, 5, 14], then [58, 63, 75]), and a context restore, which draws new frames, "changed the picture". That was the
dark background S1 saw until a later render. `PostFX.render()` now primes the clear colour before every composer run, so
every frame is the same. `clearSpace: 'screen'` (default) is the value three settles on from frame 2 (what the web viewer
always showed, so its pixels are unchanged); `'linear'` is the colour-managed value. Either way the OutputPass tone-maps the clear
colour, so the background never reads as the colour it has without PostFX: pick the clear colour for the look you want when it
matters.

**Rig ownership.** One live rig per scene (a second `createLightingRig` on a scene that has one throws; `dispose()` the first).
A rig only undoes what it set: it takes off the environment it put on the scene (not one the host replaced it with), keeps
`renderer.shadowMap.enabled` on while any rig on that renderer wants shadows, gives mesh shadow flags back, and the last
rig to go restores the tone mapping and exposure the renderer had before the first one (unless somebody changed them since).
Applying a new rig before disposing the old one, on different scenes, is therefore safe.

**Context loss.** `createRenderer` keeps the `webglcontextlost` / `webglcontextrestored` listeners: it prevents the default
(otherwise the browser never restores), counts losses, puts the clear colour back after a restore, and tells the lighting
rig to drop its GPU-bound resources (environment map, shadow target) and the PostFX to dispose and rebuild its targets and passes (same
size, same AO settings, same deterministic noise). After a restore the owner of the render loop reloads
what it owns and calls `warmFrames(renderer, 4, requestRender)`; four extra frames were needed (S1, software GL) for the
Rendered + AO picture to settle. UI text such as "context lost" stays in the viewer (`onContextLost` / `onContextRestored`).

**Idle.** `isIdle(renderer)` is true when the context is alive, no warm frames are pending and no registered busy source
says it is working. A render loop registers one source: `registerBusy(renderer, () => loading || needsRender)`.
`whenIdle` polls it on animation frames and resolves after it held for 2 consecutive frames; it also accepts a viewer-like
object with `isIdle()`, an `idle` boolean or `debugInfo().idle`, so one call serves headless preview, e2e specs and games.
It cannot hang: the deadline is a real timer (it fires with no animation frames, as in a hidden tab), disposing the renderer
rejects it at once, and a renderer that was not made by `createRenderer` is refused with an error instead of waiting.
The web viewer's `debugInfo().idle` is this function.

**Node materials (opt-in).** `createRenderer({ nodes: true })` mounts three's `WebGLNodesHandler`. It is loaded with a
dynamic `import()` only then: it pulls in `three/webgpu` and `three/tsl` (about 2.4 MB unminified, its own lazy chunk in
the viewer's build), so the default viewer bundle never contains them and never fetches that chunk.
Side effects, all in the comment above `mountNodes` in `src/renderer.js`: it sets `onBeforeRender` and
`customProgramCacheKey` on node materials and increments `renderer.info.render.frame` per node draw. Node materials apply
tone mapping and sRGB themselves, which is right for the canvas and wrong for a render target (the OutputPass does it once, at
the end). The package decides that per draw, the way three does for its own materials: conversion only while
`renderer.getRenderTarget()` is null, and that flag is part of the handler's program cache key (separate programs, no
`needsUpdate`). So a plain `renderer.render()` is right while a PostFX exists, and the composer's scene pass is right too.

**Water (opt-in).** A water surface is a glTF material with `extras.water: true` (`material.userData.water`; a standard material, alpha blended, `userData.opacity` the authored opacity) on a flat mesh whose `_WATER` attribute (GLTFLoader reads it as `_water`) is 0 at the shore and 1 at the deepest point; a mesh without it is read as 0.5. `import { applyWater } from '@rusticstack/agent-art-three/water'`, then `const water = applyWater(asset.scene, { tier: 'medium', environment: env })` and `water.update(clock.getElapsedTime())` each frame. Only materials with `userData.water` change: each gets a clone (one per original, shared by the meshes that shared it; a patched fragment shader with its own program cache key) and nothing else is edited, so the original materials and geometries come back with `dispose()`. Tiers: `low` is the depth colour (shallow to deep, alpha rising with depth), a fresnel tint toward the horizon colour and one slow sine in the colour, no normal work; `medium` adds two scrolling layers of value noise that tilt the normal a few degrees (the sun's glint then comes from the material's own lighting) and reflects the sky gradient by fresnel (`reflect`, 0.35); `high` adds a third, finer layer and a soft sun glow in the reflection (`reflect`, 0.6). Every tier is meant to look like a calm, clean pool; there are no textures, render targets or extra passes. Options: `tier`, `environment` (an environment: sky horizon and zenith, sun direction and colour are read live at `update()`, so a time-of-day change shows), `sky: { horizon?, zenith?, sun?, sunColor? }` (explicit values win), `shallow` / `deep` (colours; by default derived from the material colour), `strength` (0..2 ripples, 1), `speed` (1), `reflect` (0..1), `fresnel` (1); `set()` changes all but the tier. Pass `environment` (or call `env.apply()` / `env.track(root)` after `applyWater`) so the environment's haze reaches the clones: the water patch does not keep an `onBeforeCompile` of the original, and a haze patch applied twice would not compile, so the haze is always added by the environment to the clone. Works on `Mesh` and `InstancedMesh`. Node materials are skipped with a `console.warn`. Not re-exported from the package root, so the web viewer, which never asks for water, does not bundle it; the headless preview applies it at the medium tier with a fixed clock. The browser harness runs it on a GPU at every tier, instanced, and with an environment applied before and after. The clock is ABSOLUTE: `water.update(clock.getElapsedTime())`, not a delta; calling it twice with the same time changes nothing, and a NaN or Infinity is ignored (`set()` and the initial options clamp every value to its range), so a bad frame time never reaches the shader.

**Paving (opt-in).** A paving part exports its plate with `extras.pave: 1` (`material.userData.pave`) and its border, bands, accent line and joints with `extras.pave: 2`; they lie millimetres above the surface, which a depth buffer cannot resolve at 50 m or more. `import { applyPaving } from '@rusticstack/agent-art-three/paving'`, then `const paving = applyPaving(asset.scene)` once after loading (a polygon offset of `factor * level` / `units * level`, so the strips win over the plate and the plate over the platform); `paving.dispose()` gives the original values back. It touches nothing without the mark. The web preview calls it. The offset is small on purpose (units only, no slope term: `factor` 0, `units` -2 per level): the pull grows with the square of the distance, so anything lying only a few centimetres above a strip (a deck laid straight on the paving) can still show it through at 100 m or more; give such things at least 10 cm of height, or lower `units`.

**Wind (plants, opt-in).** `art_model export {name, wind: true}` writes a `_WIND` attribute (x: sway weight, 0 at the base of a plant and 1 at its top; y: flutter, 0 trunk and 1 leaves) on plant primitives; GLTFLoader reads it as `_wind`. `import { applyWind } from '@rusticstack/agent-art-three/wind'`, then `const wind = applyWind(asset.scene)` and `wind.update(clock.getElapsedTime())` each frame. Only meshes with `_wind` change: each gets a clone of its material (the vertex shader is patched after `<begin_vertex>`, with its own program cache key) and a new geometry that shares every attribute and adds `_winddir` (vec4: the world wind direction in the mesh or instance's local space, so scattered and turned trees bend the same way, and a phase from the world position, so neighbours do not move in step). An `InstancedMesh` gets it per instance. Node materials need the TSL module: `applyWind(root, { tsl: await import('three/tsl') })` sets the clone's `positionNode`. `dispose()` puts the original materials and geometries back. It is not re-exported from the package root, so the web viewer, which never asks for wind, does not bundle it. Falling petals are a later package (X1); the emit points are the vertices of the `plant_blossom_*` and `plant_leaf_*` materials, weighted by `_wind.x`. The browser harness (`npm run test:three:browser`) runs it on a GPU: standard and node materials, wind applied before the first frame, a plain mesh, and a scattered, instanced grove exported by the repo.

**Extension points** (comments only, nothing is registered): KTX2 and meshopt decoders in `loader.js` (R5), upgrading
standard materials to node materials in `loader.js` (R2).

## Layout

```
src/index.js      public API
src/renderer.js   createRenderer, mountNodes, disposeRenderer
src/state.js      context loss, frames, warm frames, idle, whenIdle
src/loader.js     loadAsset, readMeta
src/sockets.js    findSocket, findSockets, listSockets
src/lighting.js   createLightingRig (studio, exterior_day, interior)
src/postfx.js     createPostFX
src/frame.js      frameObject
src/views.js      pure camera maths (presets, spherical, framing distance); no three import
src/dispose.js    disposeModel, disposeObject
src/sun.js        sunDirection, sunVector
src/environment.js createEnvironment (sky, sun, haze, clouds, cloud sea, bloom)
src/envpresets.js  ENV_PRESETS, resolveEnvironment, timeOfDay, tiers (pure data, no three import)
src/envhaze.js     mountNodeHaze, hazeColorFactor, hazeFogNode: the haze for node materials (imports three/tsl)
src/registry.js   INTERNAL: per-renderer record (not exported)
src/aonoise.js    INTERNAL: seeded AO noise texture (not exported)
types/            generated .d.ts of src/ (npm run types; checked for drift)
examples/basic/   static example page (repository only, not published)
scripts/smoke.mjs headless-browser smoke test of the example (plain and nodes)
scripts/check-types.mjs    outside-TypeScript-consumer + exports-map check
scripts/browser-tests.mjs  headless-browser tests of what needs a real GL context
test/             vitest tests (run by the repo's `npm run test:ui`); test/browser/ is the page browser-tests.mjs drives
```

MIT licence.
