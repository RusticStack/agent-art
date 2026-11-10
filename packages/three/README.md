# @rusticstack/agent-art-three

The three.js runtime for Agent Art assets: renderer setup, a `.glb` loader, lighting rigs, post-processing,
camera framing and WebGL context-loss handling, as plain ES modules with JSDoc types. No build step, no
framework, no dependency on `web/` or on Node: only a canvas and WebGL.

It is one renderer with three consumers, so an asset looks the same in all of them:

1. **The Agent Art web viewer** (`web/src/viewers/model/`): renderer, asset loading, the Rendered-mode rig and
   post-processing come from here. The viewer keeps its own modes, channel views, overlays, selection and status text.
2. **The headless preview** (P0.3): a Node script drives a headless browser that loads this package, waits for `whenIdle`
   and screenshots the canvas, so agents get a real render of what they made.
3. **Your game**: load the same `.glb` with the same lights. Copy `examples/basic/` as a starting point.

Status: `0.0.0`, `private` (not published yet). The API names below are a contract for the packages built on it.

## Usage

```js
import { PerspectiveCamera, Scene, Box3 } from 'three';
import { createRenderer, loadAsset, createLightingRig, frameObject, whenIdle, markFrame } from '@rusticstack/agent-art-three';

const renderer = await createRenderer({ canvas: document.querySelector('canvas'), antialias: true });
const scene = new Scene(), camera = new PerspectiveCamera(45, 16 / 9);
const asset = await loadAsset('/models/rifle.glb', { renderer });   // URL | ArrayBuffer | Blob
scene.add(asset.scene);
const rig = createLightingRig('studio', { renderer, scene });       // studio | exterior_day | interior
rig.update(new Box3().setFromObject(asset.scene));                  // fit the key light, shadows and ground to the asset
rig.apply();
frameObject(camera, asset.scene, { view: 'iso' });
renderer.setSize(1280, 720, false);
renderer.render(scene, camera); markFrame(renderer);
await whenIdle(renderer);                                           // the picture is final: read the canvas now
console.log(asset.meta.style, asset.meta.texel_density);            // from asset.extras
```

`packages/three/examples/basic/` is the same thing as a static page (`?glb=` query, no framework) and
`node packages/three/scripts/smoke.mjs` loads it in headless Chromium: it is the proof that the package works outside the web UI.

## API

All names are exported from the package root; every module is also importable on its own
(`@rusticstack/agent-art-three/lighting`, `/loader`, ...).

| Function | What it does |
| --- | --- |
| `createRenderer({ canvas?, antialias?, pixelRatio?, nodes?, alpha?, preserveDrawingBuffer?, clearColor?, clearAlpha?, toneMapping?, exposure? })` -> `Promise<WebGLRenderer>` | sRGB output, Neutral tone mapping, soft PCF shadows, a clear colour that survives context restore, context-loss tracking. `nodes: true` also mounts the node-material layer (see below). Async because of that. |
| `loadAsset(source, { renderer?, onProgress?, anisotropy?, basePath? })` -> `Promise<{ scene, animations, meta, gltf, dispose(extraTextures?, skip?) }>` | GLTFLoader plus what the file says about itself (`meta`: `style`, `class`, `texel_density`, `units`, raw `extras`). `dispose()` frees every geometry, material and texture once. |
| `createLightingRig(name, { renderer, scene })` -> `{ apply(params?), update(box \| bounds), resetGpu(), dispose(), info(), environment, keyLight }` | `studio` (what the viewer's Rendered mode shows), `exterior_day`, `interior`. `apply` is idempotent. |
| `createPostFX({ renderer, scene, camera, ao?, deterministic?, seed?, width?, height?, pixelRatio?, samples?, aoOptions? })` -> `{ render(), setSize(w, h, pr?), setAO(opts), dispose(), composer, aoPass }` | RenderPass, optional GTAO, OutputPass (tone mapping and sRGB happen there). |
| `frameObject(camera, objectOrBox3, { view?, fov?, margin?, aspect? })` -> `{ target, position, distance, radius }` | Put the camera where the whole object is in view. `view`: `iso` (default), `front`, `back`, `side`/`right`, `left`, `top`, `bottom`. |
| `whenIdle(rendererOrViewer, { timeout?, stable? })` -> `Promise<{ frames, losses }>` | Resolves when the picture is final. See "Idle". |
| `contextState`, `onContextLost`, `onContextRestored`, `warmFrames`, `markFrame`, `registerBusy`, `isIdle`, `idleReport` | The pieces behind `whenIdle` and the context-loss recovery. |
| `disposeModel`, `disposeObject`, `sunDirection`, `sunVector`, `readMeta`, `isLinearFiltered`, `withSeededRandom`, `mountNodes`, `disposeRenderer`, `RIG_NAMES` | Helpers. |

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

## Behaviour worth knowing

**Texture filters: obey the file.** `loadAsset` changes no filter, wrap mode or mipmap setting. Agent Art writes NEAREST
samplers for the pixel style, so those render crisp; smooth-style files carry LINEAR samplers and render smooth. The
only addition is anisotropic filtering (default 8, capped by the GPU), and only on textures whose sampler is linear;
pass `anisotropy: 1` to leave them alone. The viewer used to have no forcing at load either; the NEAREST it does apply is
its own (the UV checker texture and the matcap twins, which share the model's texture objects).

**Deterministic post-processing.** `GTAOPass` fills its denoise noise texture from `Math.random`, so two runs
differ by up to about 29 levels per channel. `createPostFX({ deterministic: true })` builds the pass with `Math.random`
temporarily replaced by a seeded generator (mulberry32, `seed` default 1) for the length of the synchronous constructor,
and restores it in a `finally`. The noise texture is then identical every time. The rest of the pipeline is deterministic on
software GL (S2). The default is off, so the web viewer keeps three's own behaviour.

**Context loss.** `createRenderer` keeps the `webglcontextlost` / `webglcontextrestored` listeners: it prevents the default
(otherwise the browser never restores), counts losses, puts the clear colour back after a restore, and tells the lighting
rig to drop its GPU-bound resources (environment map, shadow target). After a restore the owner of the render loop reloads
what it owns and calls `warmFrames(renderer, 4, requestRender)`; four extra frames were needed (S1, software GL) for the
Rendered + AO picture to settle. UI text such as "context lost" stays in the viewer (`onContextLost` / `onContextRestored`).

**Idle.** `isIdle(renderer)` is true when the context is alive, no warm frames are pending and no registered busy source
says it is working. A render loop registers one source: `registerBusy(renderer, () => loading || needsRender)`.
`whenIdle` polls it on animation frames and resolves after it held for 2 consecutive frames; it also accepts a viewer-like
object with `isIdle()`, an `idle` boolean or `debugInfo().idle`, so one call serves headless preview, e2e specs and games.
The web viewer's `debugInfo().idle` is this function.

**Node materials (opt-in).** `createRenderer({ nodes: true })` mounts three's `WebGLNodesHandler`. It is loaded with a
dynamic `import()` only then: it pulls in `three/webgpu` and `three/tsl` (about 2.4 MB unminified, 269 kB / 77 kB gzip in
the viewer's build as its own chunk), so the default viewer bundle never contains them and never fetches that chunk.
Side effects, all in the comment above `mountNodes` in `src/renderer.js`: it sets `onBeforeRender` and
`customProgramCacheKey` on node materials, increments `renderer.info.render.frame` per node draw, and node materials apply
tone mapping and sRGB themselves, so with post-processing the output is applied twice unless the handler's
`getOutputCallback` is the identity. `createPostFX` does that while a PostFX is alive (S2's one-line workaround).

**Extension points** (comments only, nothing is registered): KTX2 and meshopt decoders in `loader.js` (R5), upgrading
standard materials to node materials in `loader.js` (R2).

## Layout

```
src/index.js      public API
src/renderer.js   createRenderer, mountNodes, disposeRenderer
src/state.js      context loss, frames, warm frames, idle, whenIdle
src/loader.js     loadAsset, readMeta
src/lighting.js   createLightingRig (studio, exterior_day, interior)
src/postfx.js     createPostFX, withSeededRandom
src/frame.js      frameObject
src/views.js      pure camera maths (presets, spherical, framing distance); no three import
src/dispose.js    disposeModel, disposeObject
src/sun.js        sunDirection, sunVector
examples/basic/   static example page
scripts/smoke.mjs headless-browser smoke test of the example
test/             vitest tests (run by the repo's `npm run test:ui`)
```

MIT licence.
