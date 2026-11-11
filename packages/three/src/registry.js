// @ts-check
// INTERNAL: the per-renderer record behind state.js, renderer.js, lighting.js and loader.js. Not part of the public
// API and not in the package's `exports` map (the root and the public subpaths re-export only what is documented).
// One WeakMap entry per renderer made by createRenderer(); nothing is stored on the renderer itself.
import { Color } from 'three';

/**
 * @typedef {import('three').WebGLRenderer} WebGLRenderer
 * @typedef {object} RendererState
 * @property {boolean} lost The browser took the WebGL context away and has not given it back.
 * @property {number} losses How many times that happened.
 * @property {number} frames Frames reported with markFrame().
 * @property {number} warm Warm frames still to request.
 * @property {boolean} disposed
 * @property {{ color: number, alpha: number }} clear Clear colour to put back after a restore.
 * @property {Set<() => void>} onLost
 * @property {Set<() => void>} onRestored
 * @property {Set<{ fn: () => boolean, label: string }>} busy
 * @property {Set<() => void>} onDispose Called once when the renderer is disposed (whenIdle waiters reject, loads give up).
 * @property {object | null} nodesHandler The mounted WebGLNodesHandler, if any.
 * @property {() => void} detach Remove the canvas listeners.
 */

/** @type {WeakMap<object, RendererState>} */
const states = new WeakMap();

/** @param {WebGLRenderer} renderer @returns {RendererState | undefined} */
export const peekState = (renderer) => states.get(renderer);

/**
 * Track a renderer: context events on its canvas, counters, subscribers. Called by createRenderer().
 * @param {WebGLRenderer} renderer
 * @param {{ clearColor?: number, clearAlpha?: number }} [opts]
 * @returns {RendererState}
 */
export function attachRenderer(renderer, opts = {}) {
  const old = states.get(renderer);
  if (old) return old;
  const canvas = renderer.domElement;
  /** @type {RendererState} */
  const s = {
    lost: false, losses: 0, frames: 0, warm: 0, disposed: false,
    clear: { color: opts.clearColor ?? 0x000000, alpha: opts.clearAlpha ?? 1 },
    onLost: new Set(), onRestored: new Set(), busy: new Set(), onDispose: new Set(), nodesHandler: null, detach: () => {},
  };
  const lost = (/** @type {Event} */ e) => {
    e.preventDefault();   // without this the browser never restores the context
    s.lost = true;
    s.losses++;
    // keep the live clear colour: initGLContext() on restore rebuilds the background and it goes back to transparent black
    try { const c = new Color(); renderer.getClearColor(c); s.clear = { color: c.getHex(), alpha: renderer.getClearAlpha() }; } catch { /* fake renderer: keep the creation value */ }
    for (const cb of [...s.onLost]) cb();
  };
  const restored = () => {
    s.lost = false;
    // runs after three's own onContextRestore (registered first, in the WebGLRenderer constructor): GL state is rebuilt,
    // so everything the constructor path set on the GL side must be set again. A black ground hides a black shadow catcher.
    renderer.setClearColor(s.clear.color, s.clear.alpha);
    for (const cb of [...s.onRestored]) cb();
  };
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restored);
  s.detach = () => { canvas.removeEventListener('webglcontextlost', lost); canvas.removeEventListener('webglcontextrestored', restored); };
  states.set(renderer, s);
  return s;
}

/**
 * Stop tracking (renderer disposed): remove the listeners and subscribers, tell whoever waits on it.
 * @param {WebGLRenderer} renderer
 */
export function detachRenderer(renderer) {
  const s = states.get(renderer);
  if (!s || s.disposed) return;
  s.disposed = true;
  s.detach();
  s.onLost.clear(); s.onRestored.clear(); s.busy.clear();
  const waiting = [...s.onDispose];
  s.onDispose.clear();
  for (const cb of waiting) { try { cb(); } catch { /* a waiter must not stop the others */ } }
}
