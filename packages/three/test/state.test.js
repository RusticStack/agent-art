// @vitest-environment jsdom
// Renderer creation and the renderer lifecycle state: context loss, frames, warm frames, idle, whenIdle, the nodes handler.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('three', async () => (await import('./fakes.js')).fakeThree());
vi.mock('three/addons/tsl/WebGLNodesHandler.js', async () => ({ WebGLNodesHandler: (await import('./fakes.js')).FakeNodesHandler }));
import { FakeRenderer } from './fakes.js';
import { createRenderer, disposeRenderer, mountNodes } from '../src/renderer.js';
import {
  contextState, idleReport, isIdle, markFrame, onContextLost, onContextRestored, registerBusy, warmFrames, whenIdle,
} from '../src/state.js';

/** @type {Array<() => void>} */
let rafQueue = [];
const flush = () => { const q = rafQueue; rafQueue = []; for (const f of q) f(); };
const lose = (/** @type {FakeRenderer} */ r) => { const e = new Event('webglcontextlost', { cancelable: true }); r.domElement.dispatchEvent(e); return e; };
const restore = (/** @type {FakeRenderer} */ r) => r.domElement.dispatchEvent(new Event('webglcontextrestored'));

beforeEach(() => {
  rafQueue = [];
  vi.stubGlobal('requestAnimationFrame', (/** @type {() => void} */ cb) => rafQueue.push(cb));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('createRenderer', () => {
  it('configures the renderer the way every consumer renders', async () => {
    const r = /** @type {FakeRenderer} */ (/** @type {unknown} */ (await createRenderer()));
    expect(r.opts).toEqual({ antialias: true, alpha: false, preserveDrawingBuffer: false });
    expect(r.outputColorSpace).toBe('srgb');
    expect(r.toneMapping).toBe(7);   // NeutralToneMapping
    expect(r.shadowMap.type).toBe(1);   // PCFShadowMap
    expect(r.setClearColor).toHaveBeenCalledWith(0x15171c, 1);
    expect(r.setPixelRatio).toHaveBeenCalledWith(1);
    expect(r.setNodesHandler).not.toHaveBeenCalled();   // nodes are opt-in
  });
  it('takes the canvas, pixel ratio, clear colour, tone mapping and drawing-buffer options', async () => {
    const canvas = document.createElement('canvas');
    const r = /** @type {FakeRenderer} */ (/** @type {unknown} */ (await createRenderer({ canvas, antialias: false, pixelRatio: 3, clearColor: 0x102030, clearAlpha: 0.5, toneMapping: 0, exposure: 2, preserveDrawingBuffer: true, alpha: true })));
    expect(r.opts).toEqual({ canvas, antialias: false, alpha: true, preserveDrawingBuffer: true });
    expect(r.setPixelRatio).toHaveBeenCalledWith(3);
    expect(r.setClearColor).toHaveBeenCalledWith(0x102030, 0.5);
    expect(r.toneMapping).toBe(0); expect(r.toneMappingExposure).toBe(2);
  });
});

describe('context loss', () => {
  it('prevents the default (so the browser restores), counts, notifies, and puts the clear colour back on restore', async () => {
    const r = /** @type {FakeRenderer} */ (/** @type {unknown} */ (await createRenderer({ clearColor: 0x123456 })));
    const onLost = vi.fn(), onRestored = vi.fn();
    onContextLost(/** @type {any} */ (r), onLost); onContextRestored(/** @type {any} */ (r), onRestored);
    expect(contextState(/** @type {any} */ (r))).toEqual({ lost: false, losses: 0, frames: 0 });
    expect(lose(r).defaultPrevented).toBe(true);
    expect(contextState(/** @type {any} */ (r))).toMatchObject({ lost: true, losses: 1 });
    expect(onLost).toHaveBeenCalledTimes(1);
    r.clear = { color: 0, alpha: 0 };   // what initGLContext() leaves behind: transparent black
    r.setClearColor.mockClear();
    restore(r);
    expect(r.setClearColor).toHaveBeenCalledWith(0x123456, 1);
    expect(contextState(/** @type {any} */ (r)).lost).toBe(false);
    expect(onRestored).toHaveBeenCalledTimes(1);
    lose(r); restore(r);
    expect(contextState(/** @type {any} */ (r)).losses).toBe(2);
  });
  it('unsubscribe functions work and disposeRenderer detaches the listeners', async () => {
    const r = /** @type {FakeRenderer} */ (/** @type {unknown} */ (await createRenderer()));
    const cb = vi.fn();
    const off = onContextLost(/** @type {any} */ (r), cb);
    off();
    lose(r);
    expect(cb).not.toHaveBeenCalled();
    disposeRenderer(/** @type {any} */ (r));
    expect(r.dispose).toHaveBeenCalledTimes(1); expect(r.forceContextLoss).toHaveBeenCalledTimes(1);
    expect(lose(r).defaultPrevented).toBe(false);   // not tracked any more
    expect(contextState(/** @type {any} */ (r)).losses).toBe(1);
    expect(isIdle(/** @type {any} */ (r))).toBe(false);   // a disposed renderer is never "final"
  });
});

describe('frames, warm frames and idle', () => {
  it('markFrame counts; a renderer not made by createRenderer reports zeros and is not idle', async () => {
    const r = /** @type {any} */ (await createRenderer());
    markFrame(r); markFrame(r);
    expect(contextState(r).frames).toBe(2);
    expect(contextState(/** @type {any} */ ({}))).toEqual({ lost: false, losses: 0, frames: 0 });
    expect(idleReport(/** @type {any} */ ({})).idle).toBe(false);
  });
  it('idle needs a live context, no pending warm frames and no busy source', async () => {
    const r = /** @type {any} */ (await createRenderer());
    expect(isIdle(r)).toBe(true);
    let working = true;
    const off = registerBusy(r, () => working, 'loading');
    expect(idleReport(r)).toEqual({ idle: false, reasons: ['loading'] });
    working = false;
    expect(isIdle(r)).toBe(true);
    lose(r);
    expect(idleReport(r).reasons).toEqual(['WebGL context lost']);
    restore(r);
    working = true; off();
    expect(isIdle(r)).toBe(true);   // unregistered
  });
  it('warmFrames asks for the first frame at once and one more per animation frame; not idle until all were asked', async () => {
    const r = /** @type {any} */ (await createRenderer());
    const request = vi.fn();
    warmFrames(r, 4, request);
    expect(request).toHaveBeenCalledTimes(1);
    expect(isIdle(r)).toBe(false);
    flush(); flush();
    expect(request).toHaveBeenCalledTimes(3);
    expect(isIdle(r)).toBe(false);
    flush();
    expect(request).toHaveBeenCalledTimes(4);
    expect(isIdle(r)).toBe(true);
    flush();
    expect(request).toHaveBeenCalledTimes(4);
    warmFrames(r, 0, request);
    expect(request).toHaveBeenCalledTimes(4);
  });
  it('disposing the renderer stops pending warm frames', async () => {
    const r = /** @type {any} */ (await createRenderer());
    const request = vi.fn();
    warmFrames(r, 4, request);
    disposeRenderer(r);
    flush(); flush();
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe('whenIdle', () => {
  beforeEach(() => { vi.stubGlobal('requestAnimationFrame', (/** @type {() => void} */ cb) => setTimeout(cb, 1)); });
  it('resolves once the picture is final on consecutive frames, with the frame and loss counts', async () => {
    const r = /** @type {any} */ (await createRenderer());
    markFrame(r);
    let busy = true;
    registerBusy(r, () => busy);
    setTimeout(() => { busy = false; }, 15);
    await expect(whenIdle(r, { timeout: 1000 })).resolves.toEqual({ frames: 1, losses: 0 });
  });
  it('rejects at the timeout and says why', async () => {
    const r = /** @type {any} */ (await createRenderer());
    registerBusy(r, () => true, 'model loading');
    await expect(whenIdle(r, { timeout: 30 })).rejects.toThrow('model loading');
  });
  it('the deadline is a real timer: it rejects with no animation frames at all (hidden tab), instead of hanging', async () => {
    vi.stubGlobal('requestAnimationFrame', () => 0);   // never fires
    const r = /** @type {any} */ (await createRenderer());
    registerBusy(r, () => true, 'stuck');
    await expect(whenIdle(r, { timeout: 40 })).rejects.toThrow('stuck');
  });
  it('disposing the renderer rejects a pending whenIdle at once, and a disposed renderer is refused', async () => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const r = /** @type {any} */ (await createRenderer());
    registerBusy(r, () => true);
    const p = whenIdle(r, { timeout: 60_000 });
    disposeRenderer(r);
    await expect(p).rejects.toThrow('disposed');
    await expect(whenIdle(r, { timeout: 60_000 })).rejects.toThrow('disposed');
  });
  it('refuses a renderer that was not made by createRenderer and targets it cannot watch', async () => {
    await expect(whenIdle(/** @type {any} */ ({ render() {}, domElement: {} }))).rejects.toThrow('not made by createRenderer');
    await expect(whenIdle(/** @type {any} */ ({}))).rejects.toThrow('cannot watch');
    await expect(whenIdle(/** @type {any} */ (null))).rejects.toThrow('cannot watch');
  });
  it('works on a viewer-like object: isIdle(), idle, debugInfo().idle', async () => {
    let n = 0;
    await expect(whenIdle({ isIdle: () => ++n > 3 }, { timeout: 1000 })).resolves.toBeDefined();
    await expect(whenIdle({ idle: true })).resolves.toBeDefined();
    await expect(whenIdle({ debugInfo: () => ({ idle: true }) })).resolves.toBeDefined();
    await expect(whenIdle({ idle: false }, { timeout: 20 })).rejects.toThrow('not idle');
  });
});

describe('nodes handler', () => {
  it('createRenderer({ nodes: true }) mounts WebGLNodesHandler once; mountNodes needs a runtime renderer', async () => {
    const r = /** @type {any} */ (await createRenderer({ nodes: true }));
    expect(r.setNodesHandler).toHaveBeenCalledTimes(1);
    await mountNodes(r);
    expect(r.setNodesHandler).toHaveBeenCalledTimes(1);
    await expect(mountNodes(/** @type {any} */ ({}))).rejects.toThrow('made by createRenderer');
  });
  it('node output is decided per render target: converted for the canvas, left alone while a target is bound; the cache key separates the two', async () => {
    const r = /** @type {any} */ (await createRenderer({ nodes: true }));
    const handler = r.setNodesHandler.mock.calls[0][0];
    expect(handler.getOutputCallback(5)).toEqual({ wrapped: 5 });
    expect(handler.customProgramCacheKeyCallback()).toBe('k|screen');
    r.setRenderTarget({});
    expect(handler.getOutputCallback(5)).toBe(5);
    expect(handler.customProgramCacheKeyCallback()).toBe('k|target');
    r.setRenderTarget(null);
    expect(handler.getOutputCallback(5)).toEqual({ wrapped: 5 });
  });
});
