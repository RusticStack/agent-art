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

  /** Is the ground point under the look point inside the sun's shadow camera (depth range and lateral box)? */
  const covers = (env, pos, look) => {
    const c = new PerspectiveCamera(50, 1, 0.1, 5000);
    c.position.set(...pos); c.lookAt(...look); c.updateMatrixWorld();
    env.update(0, c);
    const s = env.sun.shadow.camera, sp = env.sun.position, dir = sp.clone().sub(env.sun.target.position).normalize();
    const g = new Vector3(look[0], 0, look[2]);
    const depth = sp.clone().sub(g).dot(dir);
    // lateral: the ground point in the light's frame, against the half-width
    const up = Math.abs(dir.y) > 0.99 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const lx = new Vector3().crossVectors(up, dir).normalize(), ly = new Vector3().crossVectors(dir, lx);
    const d = g.clone().sub(env.sun.target.position);
    return { depth: depth >= s.near && depth <= s.far, lateral: Math.abs(d.dot(lx)) <= s.right && Math.abs(d.dot(ly)) <= s.top, half: s.right };
  };

  it('review 1: the camera-following shadow reaches the ground from eye level to a 5 km overview', () => {
    const env = createEnvironment('noon');
    for (const [label, pos, look] of [['eye', [0, 1.7, 20], [0, 1.7, 0]], ['game', [0, 18, 24], [0, 0, 0]], ['E1 aerial', [53.1, 42.2, 57.8], [10.3, 1.25, 0]],
      ['200 m', [0, 200, 200], [0, 0, 0]], ['400 m flyover', [0, 400, 400], [0, 0, 0]], ['5 km overview', [0, 1500, 2500], [0, 0, 0]], ['level flyover', [0, 400, 0], [0, 400, -100]]]) {
      const r = covers(env, /** @type {any} */ (pos), label === 'level flyover' ? [0, 0, -0.01 - 0] : /** @type {any} */ (look));
      if (label === 'level flyover') { expect(r.depth, label).toBe(true); continue; }   // looking level: the footprint below
      expect(r.depth && r.lateral, `${label}: ${JSON.stringify(r)}`).toBe(true);
    }
    env.dispose();
  });

  it('review 5: the following shadow grows in 1.5x steps, so a dolly keeps the texel grid', () => {
    const env = createEnvironment('noon');
    const halves = new Set();
    for (let z = 20; z <= 400; z += 2.5) halves.add(+covers(env, [0, z, z], [0, 0, 0]).half.toFixed(4));
    for (const h of halves) expect(h === 150 || Math.abs(Math.log(h / 5) / Math.log(1.5) - Math.round(Math.log(h / 5) / Math.log(1.5))) < 1e-3, `${h}`).toBe(true);
    expect(halves.size).toBeLessThan(8);
    env.dispose();
  });

  it('review 2: a day cycle never jumps: light, colour, direction, fill and sky change little between t and t + 0.02 h, midnight included', () => {
    const env = createEnvironment({ time: 0 });
    const sample = () => {
      const d = env.sun.position.clone().sub(env.sun.target.position).normalize().multiplyScalar(env.sun.intensity);
      const c = env.sun.color.clone().multiplyScalar(env.sun.intensity);
      const sky = /** @type {any} */ (env.sky.material).uniforms;
      return { d, c: [c.r, c.g, c.b], fill: env.fill.intensity, sky: [sky.uZenith.value, sky.uHorizon.value].flatMap((x) => [x.r, x.g, x.b]), glow: sky.uSunGlow.value * Math.max(0, sky.uSunDir.value.y + 0.06) };
    };
    let prev = null, worst = { d: 0, c: 0, fill: 0, sky: 0, glow: 0 }, at = {};
    for (let i = 0; i <= 1210; i++) {   // 0 .. 24.2 h: wraps past midnight
      env.set({ time: i * 0.02 });
      const s = sample();
      if (prev) {
        const j = { d: s.d.distanceTo(prev.d), c: Math.max(...s.c.map((v, k) => Math.abs(v - prev.c[k]))), fill: Math.abs(s.fill - prev.fill), sky: Math.max(...s.sky.map((v, k) => Math.abs(v - prev.sky[k]))), glow: Math.abs(s.glow - prev.glow) };
        for (const k of Object.keys(j)) if (j[k] > worst[k]) { worst[k] = j[k]; at[k] = +(i * 0.02).toFixed(2); }
      }
      prev = s;
    }
    expect(worst.d, `light vector, worst at ${at.d} h`).toBeLessThan(0.12);
    expect(worst.c, `light colour, worst at ${at.c} h`).toBeLessThan(0.12);
    expect(worst.fill, `fill, worst at ${at.fill} h`).toBeLessThan(0.02);
    expect(worst.sky, `sky colour, worst at ${at.sky} h`).toBeLessThan(0.05);   // linear rgb per 1.2 min (the steepest blend, dawn, is 0.035)
    expect(worst.glow, `sun glow, worst at ${at.glow} h`).toBeLessThan(0.02);
    env.dispose();
  });

  it('review 3: set({time}) every frame neither rebuilds the sky lighting each frame nor walks the scene; overrides survive', () => {
    const { root } = model();
    scene.add(root);
    const env = createEnvironment({ time: 6, haze: { density: 0.01 } }, { iblInterval: 1 });
    env.apply(scene, /** @type {any} */ (renderer), new PerspectiveCamera());
    const builds0 = env.info().pmremBuilds;
    const walk = vi.spyOn(scene, 'traverse');
    for (let f = 0; f < 600; f++) { env.set({ time: 6 + f * 0.01 }); env.update(1 / 60); }   // 10 s of a fast day cycle
    expect(walk).not.toHaveBeenCalled();
    const builds = env.info().pmremBuilds - builds0;
    expect(builds).toBeGreaterThan(0);
    expect(builds).toBeLessThanOrEqual(11);   // at most one per second of update() time
    expect(env.params.haze.density).toBe(0.01);   // the override is kept across hours
    expect(env.fog.density).toBe(0.01);
    expect(() => env.set({ time: 'noon' })).toThrow(/hour/);
    env.dispose();
  });

  it('review 6: attachBloom is idempotent; clouds.layers sets the count, the tier caps it', async () => {
    const passes = ['render', 'output'];
    const composer = { passes, renderTarget1: { width: 64, height: 48 }, insertPass: (/** @type {any} */ p, /** @type {number} */ i) => passes.splice(i, 0, p), removePass: (/** @type {any} */ p) => passes.splice(passes.indexOf(p), 1) };
    const env = createEnvironment('night');
    const a = await env.attachBloom(/** @type {any} */ ({ composer })), b = await env.attachBloom(/** @type {any} */ ({ composer }));
    expect(passes.length).toBe(4);   // two PostFX objects sharing a composer: one pass each (a stand-in)
    const fx = /** @type {any} */ ({ composer: { ...composer, passes: ['r', 'o'] } });
    fx.composer.insertPass = (/** @type {any} */ p, /** @type {number} */ i) => fx.composer.passes.splice(i, 0, p);
    const c1 = await env.attachBloom(fx), c2 = await env.attachBloom(fx);
    expect(c1).toBe(c2);
    expect(fx.composer.passes.length).toBe(3);
    expect(a).not.toBe(b);
    env.dispose();
    expect(createEnvironment({ preset: 'noon', clouds: { layers: 1 } }, { tier: 'high' }).info().cloudLayers).toBe(1);
    expect(createEnvironment('noon', { tier: 'high' }).info().cloudLayers).toBe(3);
    expect(createEnvironment('noon', { tier: 'low' }).info().cloudLayers).toBe(1);
    expect(createEnvironment({ preset: 'noon', clouds: { layers: 0 } }).info().cloudLayers).toBe(0);
  });
});