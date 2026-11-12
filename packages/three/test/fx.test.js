// F1 runtime effects: createFX / attachFX / createFXFromModel (instanced, no per-frame allocation, metres under a
// scaled node), createParticles, createFacetSky with an environment, attachGrade on a PostFX-like composer, and
// leaves from a volume. Neutral made-up inputs; the GPU side is drawn by the headless preview.
import { describe, expect, it } from 'vitest';
import { Group, Object3D, PerspectiveCamera, Scene } from 'three';
import { createFX, attachFX, createFXFromModel, FX_KIND_NAMES } from '../src/fx.js';
import { createParticles, particleVolume, particleCount, PARTICLE_KIND_NAMES } from '../src/particles.js';
import { createFacetSky, FACET_SKY_NAMES } from '../src/skyfacets.js';
import { attachGrade, resolvePost } from '../src/grade.js';
import { createLeaves } from '../src/leaves.js';

describe('createFX', () => {
  it('builds every kind, updates in place and disposes', () => {
    for (const kind of FX_KIND_NAMES) {
      const root = new Group();
      const fx = createFX(root, { kind, t: 0.04 });
      expect(root.children.length).toBe(1);
      const arr = fx.mesh.instanceMatrix.array;
      const live = fx.update(0.05);
      expect(live).toBeGreaterThan(0);
      expect(fx.mesh.instanceMatrix.array).toBe(arr);   // the same buffer every frame
      expect(fx.mesh.count + (fx.glow ? fx.glow.count : 0)).toBe(live);
      fx.dispose();
      expect(root.children.length).toBe(0);
    }
  });
  it('a burst ends and restart plays it again; the same clock gives the same matrices', () => {
    const fx = createFX(new Group(), { kind: 'flash' });
    expect(fx.update(1)).toBe(0);
    fx.restart(2);
    expect(fx.update(2.03)).toBeGreaterThan(0);
    const a = Array.from(fx.mesh.instanceMatrix.array.slice(0, 16));
    fx.update(2.05); fx.update(2.03);
    expect(Array.from(fx.mesh.instanceMatrix.array.slice(0, 16))).toEqual(a);
  });
  it('explosion splits glowing hot pieces from lit smoke', () => {
    const fx = createFX(new Group(), { kind: 'explosion' });
    fx.update(0.1);
    expect(fx.glow?.count).toBeGreaterThan(0);
    fx.update(1.4);
    expect(fx.mesh.count).toBeGreaterThan(0);
  });
  it('rejects a bad kind with the list', () => {
    expect(() => createFX(new Group(), { kind: 'fire' })).toThrow(/smoke, dust/);
  });
});

describe('attachFX / createFXFromModel', () => {
  it('binds by socket name (a group gives each socket a copy) and cancels the node scale', () => {
    const root = new Group(); root.scale.setScalar(1 / 32);
    for (const n of ['engine_l', 'engine_r']) { const o = new Object3D(); o.name = n; o.userData.socket = n; o.userData.socket_group = 'engine'; root.add(o); }
    const set = attachFX(root, { engine: { kind: 'exhaust' }, muzzle: { kind: 'flash' } });
    expect(set.effects.length).toBe(2);
    expect(set.missing).toEqual(['muzzle']);
    const mount = set.effects[0].group.parent;
    expect(mount?.scale.x).toBeCloseTo(32, 6);
    set.update(0.5);
    set.dispose();
    expect(root.children.every((c) => c.children.length === 0)).toBe(true);
  });
  it('plays the fx markers a model was exported with', () => {
    const root = new Group(), m = new Object3D();
    m.userData = { marker: 'fx', fx: { kind: 'smoke', size: [0.2, 0.9] }, dir: [0, 1, 0] };
    root.add(m);
    const set = createFXFromModel(root);
    expect(set.effects.length).toBe(1);
    expect(set.effects[0].spec.size).toEqual([0.2, 0.9]);
    set.dispose();
  });
});

describe('createParticles', () => {
  it('counts from the volume and the kind, wind updates, errors name the fix', () => {
    const vol = particleVolume({ center: [0, 5, 0], size: [10, 10, 10] });
    expect(vol.min).toEqual([-5, 0, -5]);
    expect(particleCount('snow', vol)).toBe(220);
    const root = new Scene();
    for (const kind of PARTICLE_KIND_NAMES) {
      const p = createParticles(root, { kind, volume: { min: [-5, 0, -5], max: [5, 10, 5] }, seed: 2 });
      expect(p.count).toBeGreaterThan(0);
      p.setWind({ direction: [0, 0, 1], wind: 2 });
      p.update(3);
      p.dispose();
    }
    expect(root.children.length).toBe(0);
    expect(() => createParticles(root, { kind: 'hail' })).toThrow(/embers/);
    expect(() => particleVolume(/** @type {any} */ ({ min: [0, 0] }))).toThrow(/min/);
  });
  it('leaves fall from a volume when there is no crown', () => {
    const l = createLeaves(new Group(), { kind: 'petals', volume: { min: [0, 2, 0], max: [4, 6, 4] } });
    expect(l.count).toBeGreaterThan(0);
    expect(l.sources).toBe(256);
    l.dispose();
    expect(createLeaves(new Group(), {}).count).toBe(0);   // unchanged without a volume
  });
});

describe('createFacetSky', () => {
  it('hides the environment dome, follows the camera, gives it back on dispose', () => {
    const env = /** @type {any} */ ({ params: { sun: { azimuth: 90, elevation: 10 } }, sky: { visible: true } });
    for (const name of FACET_SKY_NAMES) {
      const sky = createFacetSky(name, { environment: env });
      expect(env.sky.visible).toBe(false);
      const cam = new PerspectiveCamera(60, 1, 0.1, 1000); cam.position.set(3, 2, 1);
      sky.update(cam);
      expect(sky.group.position.toArray()).toEqual([3, 2, 1]);
      expect(sky.group.scale.x).toBeCloseTo(850, 6);
      expect(sky.info().triangles).toBeGreaterThan(500);
      sky.dispose();
      expect(env.sky.visible).toBe(true);
    }
  });
});

describe('attachGrade', () => {
  it('inserts before the output pass, off by default, detaches cleanly', async () => {
    const output = { name: 'out' }, passes = [{ name: 'render' }, output];
    const composer = { passes, insertPass(p, i) { passes.splice(i, 0, p); }, removePass(p) { passes.splice(passes.indexOf(p), 1); } };
    const fx = /** @type {any} */ ({ composer });
    const cam = new PerspectiveCamera();
    const g = await attachGrade(fx, { grade: 'dusk', vignette: 0.5, dof: { focus: 6 }, shafts: 0.4 }, { scene: new Scene(), camera: cam, sunDir: [0, 0, -1] });
    expect(passes.length).toBe(4);
    expect(passes[3]).toBe(output);
    expect(g.params?.grade.vignette).toBe(0.5);
    g.detach();
    expect(passes).toEqual([{ name: 'render' }, output]);
    expect(resolvePost(undefined)).toBe(null);
    await expect(attachGrade(fx, { dof: { focus: 2 } })).rejects.toThrow(/scene, camera/);
  });
});
