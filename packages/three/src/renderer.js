// @ts-check
// Renderer creation: a WebGLRenderer configured the way every consumer of the runtime renders (sRGB output,
// Neutral tone mapping, soft PCF shadows, a clear colour that survives a context restore), optionally with
// three's node-material layer mounted (TSL materials on WebGLRenderer, S2 decision C).
import { WebGLRenderer, SRGBColorSpace, NeutralToneMapping, PCFShadowMap } from 'three';
import { attachRenderer, detachRenderer, peekState } from './state.js';

/**
 * @typedef {object} RendererOptions
 * @property {HTMLCanvasElement | OffscreenCanvas} [canvas] Draw into this canvas (default: a new one, renderer.domElement).
 * @property {boolean} [antialias] MSAA on the default framebuffer. Default true.
 * @property {number} [pixelRatio] Default min(devicePixelRatio, 2).
 * @property {boolean} [nodes] Mount WebGLNodesHandler so TSL node materials render on this WebGLRenderer. Loads
 *   three/webgpu and three/tsl (about 2.4 MB unminified) on demand; leave it off unless a model needs them. Default false.
 * @property {boolean} [alpha] Transparent canvas. Default false.
 * @property {boolean} [preserveDrawingBuffer] Needed to read the canvas back after the frame (toDataURL, drawImage,
 *   screenshots of a canvas that is not being redrawn). Default false.
 * @property {number} [clearColor] Default 0x15171c. Put back by the runtime after a context restore.
 * @property {number} [clearAlpha] Default 1.
 * @property {import('three').ToneMapping} [toneMapping] Default NeutralToneMapping. A lighting rig sets its own on apply().
 * @property {number} [exposure] Default 1.
 */

/**
 * Create the renderer. Resolves with a WebGLRenderer whose canvas is `renderer.domElement`.
 * It is async because `nodes: true` imports the node-material layer on demand; without it nothing is awaited
 * and the renderer is built synchronously inside the call.
 *
 * Context loss is handled for every consumer: the runtime keeps the canvas listeners (webglcontextlost is
 * prevented so the browser can restore), re-applies the clear colour on restore and tells the lighting rigs and
 * PostFX to drop their GPU-bound resources. See contextState / onContextRestored / warmFrames in state.js.
 * Throws when WebGL is unavailable (three's own error).
 * @param {RendererOptions} [opts]
 * @returns {Promise<WebGLRenderer>}
 */
export async function createRenderer(opts = {}) {
  const renderer = new WebGLRenderer({
    ...(opts.canvas ? { canvas: opts.canvas } : {}),
    antialias: opts.antialias ?? true,
    alpha: opts.alpha ?? false,
    preserveDrawingBuffer: opts.preserveDrawingBuffer ?? false,
  });
  const dpr = typeof globalThis.devicePixelRatio === 'number' ? globalThis.devicePixelRatio : 1;
  renderer.setPixelRatio(opts.pixelRatio ?? Math.min(dpr || 1, 2));
  const clearColor = opts.clearColor ?? 0x15171c, clearAlpha = opts.clearAlpha ?? 1;
  renderer.setClearColor(clearColor, clearAlpha);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = opts.toneMapping ?? NeutralToneMapping;
  renderer.toneMappingExposure = opts.exposure ?? 1;
  renderer.shadowMap.type = PCFShadowMap;   // soft since r182; shadowMap.enabled is the lighting rig's to switch
  attachRenderer(renderer, { clearColor, clearAlpha });
  if (opts.nodes) await mountNodes(renderer);
  return renderer;
}

/**
 * Mount three's WebGLNodesHandler (TSL node materials on WebGLRenderer, added in r184; the peer range of this
 * package starts there). createRenderer({ nodes: true }) calls this; call it yourself for a renderer you made.
 *
 * Side effects of the handler, all verified in S2 (docs/plans/spikes/S2.md) against three 0.187:
 *  - It sets `material.onBeforeRender` and `material.customProgramCacheKey` on every node material it draws: do
 *    not use those two hooks on node materials.
 *  - It increments `renderer.info.render.frame` once per node-material draw: never use it as a frame counter
 *    (use contextState(renderer).frames with markFrame()).
 *  - Node materials are tone-mapped and sRGB-encoded inside the material, also when WebGLRenderer draws into a
 *    render target. With EffectComposer + OutputPass that happens twice. createPostFX() overrides the handler's
 *    getOutputCallback with the identity while a PostFX is alive (the S2 one-line workaround); node materials
 *    compiled before the override changed need `material.needsUpdate = true`.
 *  - Limits stated by the handler: no VSM shadows, no MRT, no transmission, no storage textures, instanced mesh
 *    geometry cannot be shared; fog and environment do not update by themselves (call the handler's dispose).
 *  - It imports `three/webgpu` and `three/tsl` (about 2.4 MB unminified): this function is the only place that does.
 * @param {WebGLRenderer} renderer a renderer from createRenderer()
 * @returns {Promise<void>}
 */
export async function mountNodes(renderer) {
  const s = peekState(renderer);
  if (!s) throw new Error('mountNodes: pass a renderer made by createRenderer()');
  if (s.nodesHandler) return;
  const { WebGLNodesHandler } = await import('three/addons/tsl/WebGLNodesHandler.js');
  const handler = /** @type {any} */ (new WebGLNodesHandler());   // getOutputCallback is an instance property the typings omit
  s.nodesOutput = handler.getOutputCallback;
  renderer.setNodesHandler(handler);
  s.nodesHandler = handler;
  syncNodesOutput(renderer);
}

/**
 * A PostFX came or went on this renderer: while one is alive, node materials must output linear colour (the
 * OutputPass does tone mapping and sRGB), like three's built-in materials do when drawing into a render target.
 * @param {WebGLRenderer} renderer @param {number} delta +1 / -1
 */
export function noteComposer(renderer, delta) {
  const s = peekState(renderer);
  if (!s) return;
  s.composers = Math.max(0, s.composers + delta);
  syncNodesOutput(renderer);
}

/** @param {WebGLRenderer} renderer */
function syncNodesOutput(renderer) {
  const s = peekState(renderer);
  if (!s?.nodesHandler || !s.nodesOutput) return;
  s.nodesHandler.getOutputCallback = s.composers > 0 ? (/** @type {any} */ o) => o : s.nodesOutput;
}

/**
 * Release the renderer: stop tracking it (listeners, subscribers), free its GPU memory and, by default, give
 * the WebGL context back to the browser. Removing the canvas from the page is the caller's business.
 * @param {WebGLRenderer} renderer
 * @param {{ forceContextLoss?: boolean }} [opts]
 */
export function disposeRenderer(renderer, opts = {}) {
  detachRenderer(renderer);
  renderer.dispose();
  if (opts.forceContextLoss ?? true) renderer.forceContextLoss();
}
