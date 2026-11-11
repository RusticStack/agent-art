// E7 vista: the description's checks and defaults per time of day, the seeded layout (deterministic, outside the place,
// within the tier budgets), and createVista on a plain scene (no renderer needed): what it adds, what dispose gives back.
import { describe, expect, it } from 'vitest';
import { Box3, BoxGeometry, Mesh, Scene, Vector3 } from 'three';
import { createVista } from '../src/vista.js';
import { createEnvironment } from '../src/environment.js';
import { ENV_NAMES, resolveEnvironment } from '../src/envpresets.js';
import { VISTA_TIERS, checkVista, resolveVista, vistaDefaults, vistaIntrusions, vistaLayout } from '../src/vistapresets.js';

const PLACE = { min: [-30, -6, -25], max: [34, 18, 40] };

describe('vista description', () => {
  it('true and {} are the defaults; blocks can be switched off; numbers override', () => {
    const d = resolveVista(true);
    expect(d.clouds.on && d.skyline.on && d.traffic.on).toBe(true);
    expect(resolveVista({})).toEqual(d);
    const o = resolveVista({ seed: 9, traffic: false, skyline: { count: 10, colors: { accent: '#ff8800' } } });
    expect(o.traffic.on).toBe(false);
    expect(o.skyline.count).toBe(10);
    expect(o.skyline.colors.accent).toBe('#ff8800');
    expect(o.skyline.colors.base).toBe(d.skyline.colors.base);
  });
  it('unknown fields are errors with the nearest name; bad values say the fix', () => {
    expect(() => checkVista({ skylin: {} })).toThrow(/did you mean "skyline"/);
    expect(() => checkVista({ clouds: { bank: 3 } })).toThrow(/did you mean "banks"/);
    expect(() => checkVista({ skyline: { colors: { glas: '#ffffff' } } })).toThrow(/did you mean "glass"/);
    expect(() => checkVista({ skyline: { count: 2.5 } })).toThrow(/whole number/);
    expect(() => checkVista({ skyline: { lights: 3 } })).toThrow(/0\.\.1/);
    expect(() => checkVista({ traffic: { near: 500, far: 100 } })).toThrow(/far .* must be more than near/);
    expect(() => checkVista('yes')).toThrow(/a vista is true or/);
  });
  it('defaults follow the time of day: no lights at noon, full at night, more banks under a cloudier sky', () => {
    const by = Object.fromEntries(ENV_NAMES.map((n) => [n, vistaDefaults(resolveEnvironment(n))]));
    expect(by.noon.lights).toBe(0);
    expect(by.night.lights).toBe(1);
    expect(by.pink_dusk.lights).toBeGreaterThan(by.golden_hour.lights);
    expect(by.overcast.banks).toBeGreaterThan(by.noon.banks);
    expect(by.night.traffic).toBeGreaterThan(by.noon.traffic);
    expect(resolveVista({ skyline: { lights: 0.3 } }, resolveEnvironment('night')).skyline.lights).toBe(0.3);
  });
});

describe('vista layout', () => {
  const P = resolveVista({ seed: 4 }, resolveEnvironment('pink_dusk'));
  it('is deterministic: the same seed and bounds give the same layout; another seed another', () => {
    expect(vistaLayout(P, PLACE)).toEqual(vistaLayout(P, PLACE));
    expect(vistaLayout({ ...P, seed: 5 }, PLACE).skyline).not.toEqual(vistaLayout(P, PLACE).skyline);
  });
  it('nothing comes inside the place\'s bounds grown by clear, for small, large and off-centre places', () => {
    for (const b of [PLACE, { min: [-400, -20, -300], max: [380, 120, 420] }, { min: [1000, 50, -2000], max: [1010, 52, -1990] }]) {
      for (const seed of [1, 2, 3]) for (const near of [0, 160]) {
        const p = resolveVista({ seed, skyline: { near }, clouds: { near }, traffic: { near } });
        const L = vistaLayout(p, b, { tier: 'high' });
        expect(L.skyline.length).toBeGreaterThan(5);
        expect(vistaIntrusions(L, b, p.clear)).toEqual([]);
      }
    }
  });
  it('counts stay within the tier budgets, and a lower tier is a subset of a higher one', () => {
    const big = resolveVista({ skyline: { count: 400 }, clouds: { banks: 200, cumulus: 60 }, traffic: { count: 400 } });
    for (const [t, B] of Object.entries(VISTA_TIERS)) {
      const L = vistaLayout(big, PLACE, { tier: t });
      expect(L.skyline.length).toBeLessThanOrEqual(B.skyline);
      expect(L.clouds.filter((c) => c.kind !== 'cumulus').length).toBeLessThanOrEqual(B.banks);
      expect(L.clouds.filter((c) => c.kind === 'cumulus').length).toBeLessThanOrEqual(B.cumulus);
      expect(L.traffic.length).toBeLessThanOrEqual(B.traffic);
    }
    const key = (s) => `${s.kind}@${s.x},${s.z}`;
    const low = new Set(vistaLayout(P, PLACE, { tier: 'low' }).skyline.map(key)), med = new Set(vistaLayout(P, PLACE, { tier: 'medium' }).skyline.map(key));
    for (const k of low) expect(med.has(k)).toBe(true);
  });
});

describe('createVista', () => {
  const mkScene = () => { const s = new Scene(); const deck = new Mesh(new BoxGeometry(60, 1, 60)); deck.name = 'deck'; s.add(deck); return s; };
  it('adds one group of instanced meshes and points; info counts draws and triangles; dispose gives the scene back', () => {
    const scene = mkScene();
    const before = scene.children.slice();
    const v = createVista(scene, 'pink_dusk', { seed: 2 });
    expect(scene.children.length).toBe(before.length + 1);
    const i = v.info();
    expect(i.drawCalls).toBeGreaterThanOrEqual(5);
    expect(i.drawCalls).toBeLessThanOrEqual(9);
    expect(i.triangles).toBeGreaterThan(1000);
    expect(i.lights).toBe(vistaDefaults(resolveEnvironment('pink_dusk')).lights);
    v.group.traverse((o) => { if (o.isMesh) expect(o.material.transparent).toBe(false); });   // the render-order rule: meshes are opaque
    v.update(5);
    v.dispose();
    expect(scene.children).toEqual(before);
    v.dispose();   // twice is harmless
  });
  it('the tiers cost what they say: low < medium < high triangles', () => {
    const t = ['low', 'medium', 'high'].map((tier) => { const s = mkScene(); const v = createVista(s, null, { tier }); const n = v.info().triangles; v.dispose(); return n; });
    expect(t[0]).toBeLessThan(t[1]);
    expect(t[1]).toBeLessThan(t[2]);
  });
  it('takes its bounds from the scene, leaving the environment out; or from a Box3', () => {
    const scene = mkScene();
    const env = createEnvironment('noon');
    scene.add(env.group);   // as env.apply would
    const v = createVista(scene, env, {});
    expect(v.layout.radius).toBeCloseTo(Math.hypot(60, 60) / 2, 1);
    v.dispose();
    const w = createVista(scene, env, { bounds: new Box3(new Vector3(-200, 0, -200), new Vector3(200, 10, 200)) });
    expect(w.layout.radius).toBeCloseTo(Math.hypot(400, 400) / 2, 1);
    w.dispose();
    scene.remove(env.group);
    env.dispose();
  });
  it('follows a live environment: env.set() to night turns the lights on at the next update', () => {
    const scene = mkScene();
    const env = createEnvironment('noon');
    const v = createVista(scene, env, {});
    expect(v.info().lights).toBe(0);
    env.set({ time: 0 });
    v.update(0.1);
    expect(v.info().lights).toBe(1);
    v.dispose(); env.dispose();
  });
  it('unknown options are errors with the nearest name', () => {
    expect(() => createVista(mkScene(), null, { teir: 'low' })).toThrow(/did you mean "tier"/);
    expect(() => createVista(mkScene(), null, { tier: 'ultra' })).toThrow(/unknown tier/);
    expect(() => createVista(mkScene(), null, { skyline: { cuont: 3 } })).toThrow(/did you mean "count"/);
  });
});
