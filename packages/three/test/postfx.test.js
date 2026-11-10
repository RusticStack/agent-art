// @vitest-environment jsdom
// createPostFX on fake composer passes: pass order, AO settings, size, dispose, deterministic seeding, the nodes workaround.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('three', async () => (await import('./fakes.js')).fakeThree());
vi.mock('three/addons/tsl/WebGLNodesHandler.js', async () => ({ WebGLNodesHandler: (await import('./fakes.js')).FakeNodesHandler }));
vi.mock('three/addons/postprocessing/EffectComposer.js', async () => ({ EffectComposer: (await import('./fakes.js')).FakeComposer }));
vi.mock('three/addons/postprocessing/RenderPass.js', async () => ({ RenderPass: (await import('./fakes.js')).FakePass }));
vi.mock('three/addons/postprocessing/GTAOPass.js', async () => ({ GTAOPass: (await import('./fakes.js')).FakeGTAO }));
vi.mock('three/addons/postprocessing/OutputPass.js', async () => ({ OutputPass: (await import('./fakes.js')).FakeOutputPass }));
import { PerspectiveCamera, Scene } from 'three';
import { made } from './fakes.js';
import { createRenderer } from '../src/renderer.js';
import { createPostFX, withSeededRandom } from '../src/postfx.js';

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

  it('deterministic mode builds the AO pass with a seeded Math.random (same every time, restored after); the default leaves Math.random alone', () => {
    const real = Math.random;
    createPostFX({ renderer, scene, camera, deterministic: true, width: 10, height: 10, pixelRatio: 1 });
    createPostFX({ renderer, scene, camera, deterministic: true, width: 10, height: 10, pixelRatio: 1 });
    createPostFX({ renderer, scene, camera, deterministic: true, seed: 7, width: 10, height: 10, pixelRatio: 1 });
    createPostFX({ renderer, scene, camera, width: 10, height: 10, pixelRatio: 1 });
    createPostFX({ renderer, scene, camera, width: 10, height: 10, pixelRatio: 1 });
    const [a, b, c, d, e] = made.gtao.map((g) => g.randoms);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(d).not.toEqual(e);
    expect(a).not.toEqual(d);
    expect(Math.random).toBe(real);
  });

  it('withSeededRandom is repeatable, ranges over [0, 1) and restores Math.random when fn throws', () => {
    const real = Math.random;
    const run = (seed) => withSeededRandom(seed, () => Array.from({ length: 200 }, () => Math.random()));
    expect(run(1)).toEqual(run(1));
    expect(run(1)).not.toEqual(run(2));
    expect(run(3).every((v) => v >= 0 && v < 1)).toBe(true);
    expect(() => withSeededRandom(1, () => { throw new Error('x'); })).toThrow('x');
    expect(Math.random).toBe(real);
  });

  it('with the nodes handler mounted, a PostFX makes node materials output linear until it is disposed', async () => {
    const r = await createRenderer({ nodes: true });
    const handler = r.setNodesHandler.mock.calls[0][0];
    const fx = createPostFX({ renderer: r, scene, camera, width: 10, height: 10, pixelRatio: 1 });
    expect(handler.getOutputCallback(1)).toBe(1);
    fx.dispose();
    expect(handler.getOutputCallback(1)).toEqual({ wrapped: 1 });
  });
});
