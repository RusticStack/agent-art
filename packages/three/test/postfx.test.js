// @vitest-environment jsdom
// createPostFX on fake composer passes: pass order, AO settings, size, dispose, deterministic seeding, the nodes workaround.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('three', async () => (await import('./fakes.js')).fakeThree());
vi.mock('three/addons/tsl/WebGLNodesHandler.js', async () => ({ WebGLNodesHandler: (await import('./fakes.js')).FakeNodesHandler }));
vi.mock('three/addons/postprocessing/EffectComposer.js', async () => ({ EffectComposer: (await import('./fakes.js')).FakeComposer }));
vi.mock('three/addons/postprocessing/RenderPass.js', async () => ({ RenderPass: (await import('./fakes.js')).FakePass }));
vi.mock('three/addons/postprocessing/GTAOPass.js', async () => ({ GTAOPass: (await import('./fakes.js')).FakeGTAO }));
vi.mock('three/addons/postprocessing/OutputPass.js', async () => ({ OutputPass: (await import('./fakes.js')).FakeOutputPass }));
import { Color, PerspectiveCamera, Scene } from 'three';
import { made } from './fakes.js';
import { createRenderer } from '../src/renderer.js';
import { createPostFX } from '../src/postfx.js';

let renderer, scene, camera;
beforeEach(async () => {
  made.reset();
  renderer = await createRenderer();
  scene = new Scene(); camera = new PerspectiveCamera();
});
afterEach(() => vi.restoreAllMocks());

describe('createPostFX', () => {
  it('render pass, GTAO, output pass in that order; tone mapping and sRGB happen in the output pass; AO off drops the GTAO pass', () => {
    const fx = createPostFX({ renderer, scene, camera, width: 400, height: 300, pixelRatio: 2, samples: 4 });
    const c = made.composers[0];
    expect(c.passes).toEqual([made.renderPasses[0], made.gtao[0], made.output[0]]);
    expect(c.target.samples).toBe(4);
    expect([c.target.width, c.target.height]).toEqual([800, 600]);
    expect(c.setPixelRatio).toHaveBeenCalledWith(2); expect(c.setSize).toHaveBeenCalledWith(400, 300);
    expect(made.gtao[0].output).toBe(0);   // GTAOPass.OUTPUT.Default
    expect(fx.aoPass).toBe(made.gtao[0]);
    fx.render();
    expect(c.render).toHaveBeenCalledTimes(1);
    fx.setSize(200, 100, 1);
    expect(c.setPixelRatio).toHaveBeenLastCalledWith(1); expect(c.setSize).toHaveBeenLastCalledWith(200, 100);
    const noAo = createPostFX({ renderer, scene, camera, ao: false, width: 10, height: 10, pixelRatio: 1 });
    expect(noAo.aoPass).toBeNull();
    expect(made.composers[1].passes).toHaveLength(2);
    noAo.setAO({ strength: 1 });   // no-op without the pass
  });

  it('setAO only rebuilds the AO shaders when a shader setting changed; strength is always applied', () => {
    const fx = createPostFX({ renderer, scene, camera, width: 10, height: 10, pixelRatio: 1 });
    const g = made.gtao[0];
    expect(g.updateGtaoMaterial).not.toHaveBeenCalled();   // GTAOPass defaults stand until asked
    fx.setAO({ strength: 1.5, radius: 0.3, samples: 8, pdSamples: 8 });
    expect(g.updateGtaoMaterial).toHaveBeenCalledWith({ radius: 0.3, distanceFallOff: 1, thickness: 1, samples: 8 });
    expect(g.updatePdMaterial).toHaveBeenCalledWith({ samples: 8, rings: 2 });
    expect(g.blendIntensity).toBe(1.5);
    fx.setAO({ strength: 0.5, radius: 0.3, samples: 8, pdSamples: 8 });
    expect(g.updateGtaoMaterial).toHaveBeenCalledTimes(1);
    expect(g.blendIntensity).toBe(0.5);
    fx.setAO({ radius: 0.4, samples: 8, pdSamples: 8 });
    expect(g.updateGtaoMaterial).toHaveBeenCalledTimes(2);
  });

  it('dispose releases passes and composer once and turns the rest into no-ops', () => {
    const fx = createPostFX({ renderer, scene, camera, width: 10, height: 10, pixelRatio: 1 });
    fx.dispose(); fx.dispose();
    for (const d of [made.gtao[0].dispose, made.output[0].dispose, made.renderPasses[0].dispose, made.composers[0].dispose]) expect(d).toHaveBeenCalledTimes(1);
    fx.render(); fx.setSize(1, 1);
    expect(made.composers[0].render).not.toHaveBeenCalled();
  });

  it('deterministic mode swaps in a seeded noise texture (same every time, per seed) and never touches Math.random', () => {
    const real = Math.random;
    const mk = (opts) => createPostFX({ renderer, scene, camera, width: 10, height: 10, pixelRatio: 1, ...opts });
    mk({ deterministic: true }); mk({ deterministic: true }); mk({ deterministic: true, seed: 7 }); mk({});
    const data = (g) => Array.from(g.pdNoiseTexture.image.data);
    const [a, b, c, d] = made.gtao;
    expect(Math.random).toBe(real);                  // the global generator is never replaced, not even while building
    expect(data(a)).toEqual(data(b));
    expect(data(a)).not.toEqual(data(c));
    expect(data(a)).toHaveLength(64 * 64 * 4);
    expect(a.pdMaterial.uniforms.tNoise.value).toBe(a.pdNoiseTexture);   // the denoise shader samples the new one
    expect(d.pdNoiseTexture.image.width).toBe(1);   // default: three's own texture stays
    expect(a.pdNoiseTexture.uuid).not.toBe(b.pdNoiseTexture.uuid);   // UUIDs still come from the untouched Math.random
  });

  it('with the nodes handler mounted, node materials are converted for the canvas and left linear while a render target is bound (PostFX or not)', async () => {
    const r = await createRenderer({ nodes: true });
    const handler = r.setNodesHandler.mock.calls[0][0];
    expect(handler.getOutputCallback(1)).toEqual({ wrapped: 1 });       // canvas: the handler's own conversion
    expect(handler.customProgramCacheKeyCallback()).toBe('k|screen');
    const fx = createPostFX({ renderer: r, scene, camera, width: 10, height: 10, pixelRatio: 1 });
    expect(handler.getOutputCallback(1)).toEqual({ wrapped: 1 });       // a PostFX existing changes nothing for a plain render()
    r.setRenderTarget({});                                              // what EffectComposer does around the scene pass
    expect(handler.getOutputCallback(1)).toBe(1);
    expect(handler.customProgramCacheKeyCallback()).toBe('k|target');   // separate programs, no needsUpdate
    r.setRenderTarget(null);
    expect(handler.getOutputCallback(1)).toEqual({ wrapped: 1 });
    fx.dispose();
  });

  it('context restore: the targets and passes of the lost context are disposed and rebuilt (same size and AO settings)', () => {
    const fx = createPostFX({ renderer, scene, camera, width: 400, height: 300, pixelRatio: 2, samples: 4, aoOptions: { strength: 1.4, radius: 0.5 } });
    const before = { composer: made.composers[0], gtao: made.gtao[0], output: made.output[0], pass: made.renderPasses[0] };
    renderer.domElement.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(made.composers).toHaveLength(1);   // nothing is rebuilt while the context is away
    renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
    expect(made.composers).toHaveLength(2);
    for (const d of [before.composer.dispose, before.gtao.dispose, before.output.dispose, before.pass.dispose]) expect(d).toHaveBeenCalledTimes(1);
    const c = made.composers[1];
    expect(fx.composer).toBe(c); expect(fx.aoPass).toBe(made.gtao[1]);
    expect([c.target.width, c.target.height, c.target.samples]).toEqual([800, 600, 4]);
    expect(c.passes).toEqual([made.renderPasses[1], made.gtao[1], made.output[1]]);
    expect(made.gtao[1].blendIntensity).toBe(1.4);
    expect(made.gtao[1].updateGtaoMaterial).toHaveBeenCalledWith(expect.objectContaining({ radius: 0.5 }));
    fx.render();
    expect(c.render).toHaveBeenCalledTimes(1); expect(before.composer.render).not.toHaveBeenCalled();
    fx.setAO({ strength: 0.7 });   // later setAO() calls reach the new pass
    expect(made.gtao[1].blendIntensity).toBe(0.7);
    fx.dispose();
    renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
    expect(made.composers).toHaveLength(2);   // disposed: no rebuild
  });

  it('a deterministic PostFX is deterministic again after a restore', () => {
    createPostFX({ renderer, scene, camera, deterministic: true, width: 10, height: 10, pixelRatio: 1 });
    renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
    expect(Array.from(made.gtao[1].pdNoiseTexture.image.data)).toEqual(Array.from(made.gtao[0].pdNoiseTexture.image.data));
  });

  it('resize() follows the renderer size and pixel ratio', () => {
    const fx = createPostFX({ renderer, scene, camera, width: 10, height: 10, pixelRatio: 1 });
    renderer.getSize = (t) => t.set(300, 200);
    renderer.getPixelRatio = () => 2;
    fx.resize();
    const c = made.composers[0];
    expect(c.setPixelRatio).toHaveBeenLastCalledWith(2); expect(c.setSize).toHaveBeenLastCalledWith(300, 200);
    renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));   // the rebuilt targets use the new size too
    expect([made.composers[1].target.width, made.composers[1].target.height]).toEqual([600, 400]);
  });

  it('render() primes the GL clear colour for the right target before the composer runs (frame 1 = frame 2 = after a restore)', () => {
    const order = [];
    const seen = [];
    renderer.setClearColor = vi.fn((c, a) => { seen.push({ target: renderer.getRenderTarget(), hex: new Color(c).getHex(), a }); });
    const fx = createPostFX({ renderer, scene, camera, width: 10, height: 10, pixelRatio: 1 });
    made.composers[0].render.mockImplementation(() => order.push('composer'));
    fx.render(); fx.render();
    expect(seen).toHaveLength(2);
    expect(seen.every((x) => x.target === null && x.hex === 0x15171c && x.a === 1)).toBe(true);   // "screen": bound to the canvas
    expect(renderer.getRenderTarget()).toBeNull();   // the target that was bound is bound again
    expect(order).toEqual(['composer', 'composer']);
    fx.dispose();

    seen.length = 0;
    const lin = createPostFX({ renderer, scene, camera, width: 10, height: 10, pixelRatio: 1, clearSpace: 'linear' });
    const c = made.composers[1];
    c.readBuffer = { name: 'readBuffer' };
    lin.render();
    expect(seen).toHaveLength(1);
    expect(seen[0].target).toBe(c.readBuffer);   // "linear": recomputed for the scene target
    expect(renderer.getRenderTarget()).toBeNull();
  });
});
