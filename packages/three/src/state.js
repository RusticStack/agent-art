// @ts-check
// Renderer lifecycle state shared by every consumer of the runtime: WebGL context loss and recovery, the frame
// counter, and the "is the picture final" signal (isIdle / whenIdle). The per-renderer record lives in registry.js
// (internal); this module is the public face of it.
//
// What counts as "idle" (the convention P0.3's headless preview and the viewer's e2e specs wait for):
//   - the WebGL context is alive (not lost),
//   - no warm frames are pending (see warmFrames),
//   - no registered busy source says it is working (a load in flight, a render requested but not drawn yet,
//     an async rig.apply ...). The owner of a render loop registers one source with registerBusy().
// The viewer's S1 `idle` flag is this, with its own loop state registered as one busy source.
import { peekState } from './registry.js';

/** @typedef {import('three').WebGLRenderer} WebGLRenderer */

/**
 * Context state of a renderer made by createRenderer(): `lost` while the browser holds the context away,
 * `losses` how many times it did (software GL does it at page start), `frames` from markFrame().
 * @param {WebGLRenderer} renderer
 * @returns {{ lost: boolean, losses: number, frames: number }}
 */
export function contextState(renderer) {
  const s = peekState(renderer);
  return s ? { lost: s.lost, losses: s.losses, frames: s.frames } : { lost: false, losses: 0, frames: 0 };
}

/**
 * Run `fn` when the context is lost. Returns the unsubscribe function.
 * @param {WebGLRenderer} renderer @param {() => void} fn @returns {() => void}
 */
export function onContextLost(renderer, fn) {
  const s = peekState(renderer);
  s?.onLost.add(fn);
  return () => { s?.onLost.delete(fn); };
}

/**
 * Run `fn` after the context came back and the clear colour was set again. Lighting rigs and PostFX subscribe
 * themselves to drop and rebuild their GPU-bound resources (environment map, shadow map, render targets, passes);
 * a consumer only needs this to reload what it owns (the viewer reloads its model, a game re-applies its rig) and to
 * request frames.
 * @param {WebGLRenderer} renderer @param {() => void} fn @returns {() => void}
 */
export function onContextRestored(renderer, fn) {
  const s = peekState(renderer);
  s?.onRestored.add(fn);
  return () => { s?.onRestored.delete(fn); };
}

/** Count one drawn frame (the render loop calls this after each draw). @param {WebGLRenderer} renderer */
export function markFrame(renderer) {
  const s = peekState(renderer);
  if (s) s.frames++;
}

/**
 * Register a source of "not done yet" (a load in flight, a render requested and not drawn, async work). The
 * picture is final only while every source returns false. Returns the unregister function.
 * @param {WebGLRenderer} renderer @param {() => boolean} busy @param {string} [label] shown in whenIdle() timeouts
 * @returns {() => void}
 */
export function registerBusy(renderer, busy, label = 'busy') {
  const s = peekState(renderer);
  const entry = { fn: busy, label };
  s?.busy.add(entry);
  return () => { s?.busy.delete(entry); };
}

/**
 * Request `n` more frames, one per animation frame, through `requestRender`; the renderer is not idle until
 * they were all requested.
 *
 * Why this exists (S1, found with software GL): after a context restore the frames drawn while the model reloads
 * are not the final picture in the Rendered + AO path (SwiftShader: dark background until a later render; one
 * extra frame was not enough, four were), and on-demand rendering would stop with that picture on screen.
 * Ruled out: PMREM fromScene is synchronous on the WebGL path; resizing the composer; the composer being rebuilt
 * after a restore (its targets are rebuilt at the right size); shader readiness. Unconfirmed hypothesis: on the
 * restore path nothing resizes and only the model frames are drawn, whereas a first load also gets frames from
 * damping and the resize observer, which fits a SwiftShader canvas-presentation effect. Guarded by the viewer's
 * e2e/model-context-loss.spec.ts. Remove once the cause is known.
 * @param {WebGLRenderer} renderer @param {number} n @param {() => void} requestRender
 */
export function warmFrames(renderer, n, requestRender) {
  const s = peekState(renderer);
  if (!s || s.disposed || n <= 0) return;
  s.warm += n;
  const step = () => {
    if (s.disposed) { s.warm = 0; return; }
    requestRender();
    s.warm = Math.max(0, s.warm - 1);
    if (s.warm > 0) nextFrame(step);
  };
  step();   // the first request is immediate, the rest one per animation frame
}

/** @param {() => void} fn */
const nextFrame = (fn) => { if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => fn()); else setTimeout(fn, 16); };

/**
 * Why a renderer is not idle: the context, pending warm frames and the labels of the busy sources that say so.
 * @param {WebGLRenderer} renderer
 * @returns {{ idle: boolean, reasons: string[] }}
 */
export function idleReport(renderer) {
  const s = peekState(renderer);
  if (!s || s.disposed) return { idle: false, reasons: [s ? 'renderer disposed' : 'renderer not made by createRenderer()'] };
  const reasons = [];
  if (s.lost) reasons.push('WebGL context lost');
  if (s.warm > 0) reasons.push(`${s.warm} warm frame(s) pending`);
  for (const b of s.busy) if (b.fn()) reasons.push(b.label);
  return { idle: reasons.length === 0, reasons };
}

/** True when the picture on the canvas is final (see the header). @param {WebGLRenderer} renderer */
export const isIdle = (renderer) => idleReport(renderer).idle;

/**
 * Resolve when the picture is final: `target` is a renderer from createRenderer(), or any viewer-like object with
 * `isIdle()`, a boolean `idle`, or `debugInfo().idle`. The check must hold on `stable` consecutive animation frames
 * (default 2), so a render requested between two checks is not missed.
 *
 * It never hangs: the deadline is a real timer (it fires with no animation frames too, as in a hidden tab), so it
 * rejects after `timeout` ms (default 15000) with the reasons; disposing the renderer rejects it at once; a renderer
 * that was not made by createRenderer(), or an object it cannot watch, is refused with an error. P0.3's headless
 * preview awaits this before it reads the canvas.
 * @param {WebGLRenderer | { isIdle?: () => boolean, idle?: boolean, debugInfo?: () => unknown }} target
 * @param {{ timeout?: number, stable?: number }} [opts]
 * @returns {Promise<{ frames: number, losses: number }>}
 */
export function whenIdle(target, opts = {}) {
  const timeout = opts.timeout ?? 15000, stable = Math.max(1, opts.stable ?? 2);
  const t = /** @type {any} */ (target);
  const s = t && typeof t === 'object' ? peekState(t) : undefined;
  if (!s) {
    if (t && typeof t.render === 'function' && t.domElement) return Promise.reject(new Error('whenIdle: this renderer was not made by createRenderer(), so its state is not tracked (use createRenderer, or pass a viewer-like object with isIdle())'));
    const watchable = t && (typeof t.isIdle === 'function' || typeof t.debugInfo === 'function' || typeof t.idle === 'boolean');
    if (!watchable) return Promise.reject(new TypeError('whenIdle: cannot watch this target (pass a renderer from createRenderer(), or an object with isIdle(), a boolean idle, or debugInfo().idle)'));
  }
  /** @returns {{ idle: boolean, reasons: string[] }} */
  const check = () => {
    if (s) return idleReport(t);
    if (typeof t.isIdle === 'function') return { idle: !!t.isIdle(), reasons: ['isIdle() is false'] };
    if (typeof t.debugInfo === 'function') return { idle: !!(/** @type {any} */ (t.debugInfo())?.idle), reasons: ['debugInfo().idle is false'] };
    return { idle: !!t.idle, reasons: ['idle is false'] };
  };
  return new Promise((resolve, reject) => {
    let done = false, ok = 0, timer = 0, reasons = /** @type {string[]} */ ([]);
    const disposed = () => finish(() => reject(new Error('whenIdle: the renderer was disposed')));
    /** @param {() => void} settle */
    const finish = (settle) => { if (done) return; done = true; clearTimeout(timer); s?.onDispose.delete(disposed); settle(); };
    if (s?.disposed) { disposed(); return; }
    s?.onDispose.add(disposed);
    timer = /** @type {any} */ (setTimeout(() => finish(() => reject(new Error(`whenIdle: not idle after ${timeout} ms (${reasons.join('; ') || 'unknown'})`))), timeout));
    const tick = () => {
      if (done) return;
      const r = check();
      reasons = r.reasons;
      ok = r.idle ? ok + 1 : 0;
      if (ok >= stable) { const c = s ? contextState(t) : { frames: 0, losses: 0 }; finish(() => resolve({ frames: c.frames, losses: c.losses })); return; }
      nextFrame(tick);
    };
    tick();
  });
}
