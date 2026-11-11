// @vitest-environment jsdom
// Environment presets (pure data, overrides, time of day, tiers) and createEnvironment on the real three scene graph
// with a fake renderer and a fake PMREM. Pixels (sky, shadows, haze, bloom) are tested in the browser harness
// (scripts/browser-tests.mjs, scenarios env*).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('three', async () => (await import('./fakes.js')).fakeThree());
import { Box3, BoxGeometry, FogExp2, Mesh, MeshStandardMaterial, NeutralToneMapping, PerspectiveCamera, Scene, Vector3 } from 'three';
import { FakeRenderer, made } from './fakes.js';
import { createRenderer } from '../src/renderer.js';
import { createEnvironment } from '../src/environment.js';
import { ENV_NAMES, ENV_PRESETS, ENV_TIERS, applyOverrides, envTier, resolveEnvironment, timeOfDay } from '../src/envpresets.js';

describe('environment presets', () => {
  it('has the five presets, each a full plain-data set', () => {
    expect(ENV_NAMES).toEqual(['noon', 'golden_hour', 'pink_dusk', 'night', 'overcast']);
    const keys = Object.keys(ENV_PRESETS.noon).sort();
    for (const n of ENV_NAMES) {
      expect(Object.keys(ENV_PRESETS[n]).sort()).toEqual(keys);
      expect(JSON.parse(JSON.stringify(ENV_PRESETS[n]))).toEqual(ENV_PRESETS[n]);   // JSON-safe: a manifest can carry it
    }
    // the moods differ where they should: the night is dark and leans on emissives, dusk is pink and low
    expect(ENV_PRESETS.night.emissive).toBeGreaterThan(ENV_PRESETS.noon.emissive);
    expect(ENV_PRESETS.pink_dusk.sun.elevation).toBeLessThan(10);
    expect(ENV_PRESETS.noon.sun.elevation).toBeGreaterThan(45);
  });

  it('resolves a name or { preset, ...overrides }, replacing single fields', () => {
    const p = resolveEnvironment('pink_dusk');
    expect(p.name).toBe('pink_dusk');
    expect(p.sky).toEqual(ENV_PRESETS.pink_dusk.sky);
    const q = resolveEnvironment({ preset: 'pink_dusk', sun: { elevation: 8 }, haze: { color: '#ffffff' }, exposure: 1.3 });
    expect(q.sun).toEqual({ ...ENV_PRESETS.pink_dusk.sun, elevation: 8 });
    expect(q.haze).toEqual({ ...ENV_PRESETS.pink_dusk.haze, color: '#ffffff' });
    expect(q.exposure).toBe(1.3);
    expect(ENV_PRESETS.pink_dusk.sun.elevation).toBe(4);   // the preset itself is untouched
    expect(resolveEnvironment().name).toBe('noon');
    expect(applyOverrides(p, { stars: 0.5 }).stars).toBe(0.5);
  });

  it('refuses unknown names and fields, naming the valid ones', () => {
    expect(() => resolveEnvironment('pink_dask')).toThrow(/did you mean "pink_dusk"/);
    expect(() => resolveEnvironment({ preset: 'noon', sun: { elev: 3 } })).toThrow(/sun has no "elev".*elevation/);
    expect(() => resolveEnvironment({ preset: 'noon', fogg: {} })).toThrow(/has no "fogg"/);
    expect(() => resolveEnvironment({ preset: 'noon', sky: { zenith: 'blue' } })).toThrow(/colour like/);
    expect(() => resolveEnvironment({ preset: 'noon', exposure: 'high' })).toThrow(/must be a number/);
    expect(() => resolveEnvironment({ preset: 'noon', tone: 'filmic' })).toThrow(/neutral, aces, agx or none/);
    expect(() => resolveEnvironment({ preset: 'noon', time: 9 })).toThrow(/not both/);
    expect(() => envTier('ultra')).toThrow(/low, medium or high/);
  });

  it('timeOfDay blends the presets by the hour and places the sun by it', () => {
    const noon = timeOfDay(12);
    expect(noon.sky).toEqual(ENV_PRESETS.noon.sky);
    expect(noon.sun.elevation).toBeGreaterThan(55);
    expect(noon.sun.azimuth).toBeCloseTo(0, 5);   // south at noon
    expect(timeOfDay(19).sky).toEqual(ENV_PRESETS.pink_dusk.sky);
    expect(timeOfDay(2).sky).toEqual(ENV_PRESETS.night.sky);
    expect(timeOfDay(26).name).toBe(timeOfDay(2).name);   // wraps
    expect(timeOfDay(8).sun.azimuth).toBeGreaterThan(45);   // morning: east
    expect(timeOfDay(16).sun.azimuth).toBeGreaterThan(270 - 90);   // afternoon: west
    const mid = timeOfDay(18.3);   // between golden hour and pink dusk
    expect(mid.sky.horizon).not.toBe(ENV_PRESETS.golden_hour.sky.horizon);
    expect(mid.sky.horizon).not.toBe(ENV_PRESETS.pink_dusk.sky.horizon);
    expect(resolveEnvironment({ time: 12, exposure: 2 }).exposure).toBe(2);
  });

  it('tiers grow in cost: shadow map, bloom, cloud layers', () => {
    expect(ENV_TIERS.low.shadowMapSize).toBeLessThan(ENV_TIERS.medium.shadowMapSize);
    expect(ENV_TIERS.medium.shadowMapSize).toBeLessThan(ENV_TIERS.high.shadowMapSize);
    expect(ENV_TIERS.low.bloom).toBe(false);
    expect(ENV_TIERS.high.cloudLayers).toBeGreaterThan(ENV_TIERS.low.cloudLayers);
    expect(envTier()).toBe(ENV_TIERS.medium);
  });
});

describe('createEnvironment', () => {
  /** @type {FakeRenderer} */ let renderer;
  /** @type {Scene} */ let scene;
  beforeEach(async () => { made.reset(); renderer = /** @type {any} */ (await createRenderer()); scene = new Scene(); });
  afterEach(() => vi.restoreAllMocks());

  const model = () => {
    const m = new Mesh(new BoxGeometry(2, 2, 2), new MeshStandardMaterial({ emissive: 0x40e0ff, emissiveIntensity: 1 }));
    const plain = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
    const g = new Scene(); g.add(m, plain);
    return { root: g, m, plain };
  };

  it('apply puts sky, sun, fill, haze, IBL and tone mapping on; dispose gives everything back', () => {
    const { root, m, plain } = model();
    scene.add(root);
    renderer.toneMapping = 0; renderer.toneMappingExposure = 1;
    const env = createEnvironment('night', { tier: 'low' });
    env.apply(scene, /** @type {any} */ (renderer), new PerspectiveCamera(), { shadowCasters: root });
    expect(scene.children).toContain(env.group);
    expect(scene.fog).toBeInstanceOf(FogExp2);
    expect(scene.fog).toBe(env.fog);
    expect(env.fog.density).toBe(ENV_PRESETS.night.haze.density);
    expect(scene.environment).toBeTruthy();
    expect(scene.environmentIntensity).toBe(ENV_PRESETS.night.ibl);
    expect(renderer.toneMapping).toBe(NeutralToneMapping);
    expect(renderer.toneMappingExposure).toBe(ENV_PRESETS.night.exposure);
    expect(renderer.shadowMap.enabled).toBe(true);
    expect(env.sun.castShadow).toBe(true);
    expect(env.sun.shadow.mapSize.x).toBe(ENV_TIERS.low.shadowMapSize);
    expect(m.castShadow && m.receiveShadow && plain.receiveShadow).toBe(true);
    expect(m.material.emissiveIntensity).toBe(ENV_PRESETS.night.emissive);   // the emissive boost
    expect(plain.material.emissiveIntensity).toBe(1);   // not emissive: untouched
    expect(m.material.customProgramCacheKey()).toMatch(/agent-art-haze/);
    expect(env.info()).toMatchObject({ name: 'night', tier: 'low', shadows: true, bloom: false, cloudLayers: 1, cloudSea: true, patched: 2 });
    env.apply(scene, /** @type {any} */ (renderer));   // idempotent
    expect(m.material.emissiveIntensity).toBe(ENV_PRESETS.night.emissive);
    env.dispose();
    expect(scene.children).not.toContain(env.group);
    expect(scene.fog).toBe(null);
    expect(scene.environment).toBe(null);
    expect(renderer.toneMapping).toBe(0);
    expect(renderer.shadowMap.enabled).toBe(false);
    expect(m.material.emissiveIntensity).toBe(1);
    expect(m.castShadow).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(m.material, 'onBeforeCompile')).toBe(false);
  });

  it('set() changes fields; untrack() gives a model back; one scene per environment', () => {
    const { root, m } = model();
    scene.add(root);
    const env = createEnvironment({ preset: 'noon', sun: { elevation: 30 } });
    expect(env.params.sun.elevation).toBe(30);
    env.apply(scene, /** @type {any} */ (renderer));
    env.set({ haze: { density: 0.01 }, emissive: 2 });
    expect(env.fog.density).toBe(0.01);
    expect(m.material.emissiveIntensity).toBe(2);
    expect(() => env.set({ haze: { thickness: 1 } })).toThrow(/haze has no "thickness"/);
    env.untrack(root);
    expect(m.material.emissiveIntensity).toBe(1);
    expect(env.info().patched).toBe(0);
    expect(() => env.apply(new Scene(), /** @type {any} */ (renderer))).toThrow(/another scene/);
    env.dispose();
  });

  it('the shadow fits given bounds, or follows the camera; the light stays above 15 degrees at dusk', () => {
    const env = createEnvironment('pink_dusk');
    env.fit(new Box3(new Vector3(-10, 0, -10), new Vector3(10, 5, 10)));
    const cam = env.sun.shadow.camera;
    const half = new Vector3(20, 5, 20).length() / 2;
    expect(cam.right).toBeCloseTo(half, 5);
    const dir = env.sun.position.clone().sub(env.sun.target.position).normalize();
    expect(Math.asin(dir.y) * 180 / Math.PI).toBeCloseTo(15, 3);
    expect(env.sun.shadow.normalBias).toBeCloseTo((2 * half / 2048) * 1.25, 6);
    // follow: an aerial camera looking down at a point 50 m away centres the shadow there
    env.fit(null);
    const c = new PerspectiveCamera(50, 1, 0.1, 1000);
    c.position.set(30, 40, 0); c.lookAt(0, 0, 0); c.updateMatrixWorld();
    env.update(0.5, c);
    expect(env.sun.target.position.distanceTo(new Vector3(0, 0, 0))).toBeLessThan(1);
    env.dispose();
  });

  it('attachBloom puts an UnrealBloomPass before the last pass (colour only, alpha untouched); detachBloom takes it off', async () => {
    const passes = ['render', 'output'];
    const composer = { passes, renderTarget1: { width: 64, height: 48 }, insertPass: (/** @type {any} */ p, /** @type {number} */ i) => passes.splice(i, 0, p), removePass: (/** @type {any} */ p) => passes.splice(passes.indexOf(p), 1) };
    const fx = /** @type {any} */ ({ composer });
    const env = createEnvironment('night');
    const pass = /** @type {any} */ (await env.attachBloom(fx));
    expect(passes).toEqual(['render', pass, 'output']);
    expect(pass.strength).toBe(ENV_PRESETS.night.bloom.strength);
    expect(pass.threshold).toBe(ENV_PRESETS.night.bloom.threshold);
    expect([pass.blendMaterial.blendSrcAlpha, pass.blendMaterial.blendDstAlpha]).toEqual([200 /* ZeroFactor */, 201 /* OneFactor */]);
    env.set({ bloom: { strength: 0.2 } });
    expect(pass.strength).toBe(0.2);
    env.detachBloom(fx);
    expect(passes).toEqual(['render', 'output']);
    env.dispose();
  });

  it('a tier without bloom attaches none; overcast hides the sun disc; the cloud sea can be off', async () => {
    const env = createEnvironment({ preset: 'overcast', cloud_sea: { on: false } }, { tier: 'low' });
    expect(await env.attachBloom(/** @type {any} */ ({ composer: { passes: [] } }))).toBe(null);
    expect(env.cloudSea.visible).toBe(false);
    expect(/** @type {any} */ (env.sky.material).uniforms.uSunDisc.value).toBe(0);
    env.dispose();
  });
});
