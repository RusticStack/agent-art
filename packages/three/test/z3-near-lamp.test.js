// @vitest-environment jsdom
// Z3 (limit P4): the lamp nearest the camera no longer blooms into a flare. Two causes, two fixes:
//  - the real light of a lamp stood 0.15 m under its own head (the head and arm took about 1000 x the floor's light);
//  - an emissive surface right at the camera covers much of the frame far over the bloom threshold.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('three', async () => (await import('./fakes.js')).fakeThree());
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PerspectiveCamera, Scene } from 'three';
import { FakeRenderer, made } from './fakes.js';
import { createRenderer } from '../src/renderer.js';
import { createEnvironment } from '../src/environment.js';
import { ENV_PRESETS, resolveEnvironment } from '../src/envpresets.js';
import { createLamps } from '../src/lamps.js';

/** A deck with one lamp 5 m up: its head 7 cm over the light point. */
function lampPlace() {
  const root = new Group();
  const deck = new Mesh(new BoxGeometry(20, 0.4, 20), new MeshStandardMaterial()); deck.position.y = -0.2;
  const L = new Object3D(); L.name = 'light_0'; L.position.set(0, 5, 0);
  L.userData.light = { type: 'point', color: '#ffc080', intensity: 1.2, range: 13 };
  const head = new Mesh(new BoxGeometry(0.5, 0.1, 0.5), new MeshStandardMaterial()); head.position.set(0, 5.12, 0);
  root.add(deck, L, head);
  return root;
}
const cam = () => { const c = new PerspectiveCamera(); c.position.set(1, 1.7, 1); c.updateMatrixWorld(); return c; };
/** Irradiance (three's units, decay 2) of a point light at height y straight over or under it. */
const irr = (/** @type {any} */ pl, /** @type {number} */ y) => pl.intensity / (pl.position.y - y) ** 2;

describe('Z3 P4: the lamp nearest the camera', () => {
  it('lights the floor as before and its own head some hundred times less', () => {
    const now = createLamps(lampPlace(), { tier: 'low', camera: cam() });
    const old = createLamps(lampPlace(), { tier: 'low', camera: cam(), .../** @type {any} */ ({ drop: 0.15 }) });
    const a = /** @type {any} */ (now.group.children.find((c) => /** @type {any} */ (c).isPointLight));
    const b = /** @type {any} */ (old.group.children.find((c) => /** @type {any} */ (c).isPointLight));
    expect(b.position.y).toBeCloseTo(4.85, 5);            // the old place: 0.15 m under the head
    expect(a.position.y).toBeCloseTo(3.75, 5);            // a quarter of the way down
    // the floor under the lamp: the same light either way (about 0.5 x the lamp's intensity)
    expect(irr(a, 0)).toBeCloseTo(0.45 * 1.2, 5);
    expect(irr(b, 0) / irr(a, 0)).toBeGreaterThan(0.9);
    expect(irr(b, 0) / irr(a, 0)).toBeLessThan(1.1);
    // the underside of its own head (5.07): over 250 before, under 5 now
    expect(irr(b, 5.07)).toBeGreaterThan(250);
    expect(irr(a, 5.07)).toBeLessThan(5);
    // a low bollard light (0.9 m up) keeps its place: there is no room to drop it
    const low = lampPlace(); /** @type {any} */ (low.children[1]).position.y = 0.6;
    const c = /** @type {any} */ (createLamps(low, { tier: 'low', camera: cam() }).group.children.find((x) => /** @type {any} */ (x).isPointLight));
    expect(c.position.y).toBeCloseTo(0.45, 5);
  });

  describe('the emissive cap near the camera', () => {
    /** @type {FakeRenderer} */ let renderer;
    beforeEach(async () => { made.reset(); renderer = /** @type {any} */ (await createRenderer()); });
    const FRAG = '#include <common>\n#include <fog_pars_fragment>\nvoid main() {\n#include <emissivemap_fragment>\n#include <opaque_fragment>\n#include <fog_fragment>\n}';
    const VERT = '#include <fog_pars_vertex>\nvoid main() {\n#include <fog_vertex>\n}';
    const compile = (/** @type {any} */ m) => { const sh = { uniforms: {}, vertexShader: VERT, fragmentShader: FRAG }; m.onBeforeCompile(sh, renderer); return sh; };

    it('holds an emissive fragment within 2.5 m at 1.15 bloom thresholds and gives it back by 12 m; near_cap 0 = off', () => {
      const scene = new Scene();
      const lamp = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ emissive: 0xffcc66, emissiveIntensity: 3 }));
      const flat = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());
      scene.add(lamp, flat);
      const env = createEnvironment('night', { tier: 'medium' });
      env.apply(scene, /** @type {any} */ (renderer), new PerspectiveCamera());
      const sh = compile(lamp.material);
      const u = /** @type {any} */ (sh.uniforms).uAaEmCap;
      expect(u.value).toBeCloseTo(1.15 * ENV_PRESETS.night.bloom.threshold, 6);
      expect(sh.fragmentShader).toMatch(/uniform float uAaEmCap;/);
      // only what emits is capped (a sunlit wall is not), by the distance to the camera, before the output
      expect(sh.fragmentShader).toMatch(/totalEmissiveRadiance\.b\)\) > 0\.0/);
      expect(sh.fragmentShader).toMatch(/smoothstep\(2\.5, 12\.0, length\(vAaHazeRel\)\)/);
      expect(sh.fragmentShader.indexOf('outgoingLight *=')).toBeLessThan(sh.fragmentShader.indexOf('#include <opaque_fragment>'));
      expect(lamp.material.customProgramCacheKey()).toMatch(/emnear/);
      // a material without an emissive term compiles the block away
      expect(compile(flat.material).fragmentShader).toMatch(/defined\( STANDARD \)/);
      env.set({ near_cap: 0 });
      expect(u.value).toBe(0);
      env.set({ near_cap: 2, bloom: { threshold: 3.5 } });
      expect(u.value).toBeCloseTo(7, 6);
      env.set({ bloom: { strength: 0 } });   // no bloom: nothing to hold down
      expect(u.value).toBe(0);
      env.dispose();
    });
    it('near_cap is an environment field of every preset and look', () => {
      expect(resolveEnvironment('night').near_cap).toBe(1.15);
      expect(resolveEnvironment({ preset: 'pink_dusk', near_cap: 0 }).near_cap).toBe(0);
    });
  });
});
