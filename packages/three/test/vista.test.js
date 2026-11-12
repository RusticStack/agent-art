// E7 vista: the description's checks and defaults per time of day, the seeded layout (deterministic, outside the place,
// within the tier budgets), and createVista on a plain scene (no renderer needed): what it adds, what dispose gives back.
import { describe, expect, it } from 'vitest';
import { Box3, BoxGeometry, Color, Mesh, Scene, Vector3 } from 'three';
import { createVista, districtWindow } from '../src/vista.js';
import { createEnvironment } from '../src/environment.js';
import { ENV_NAMES, resolveEnvironment } from '../src/envpresets.js';
import { VISTA_KINDS, VISTA_TIERS, checkVista, resolveVista, vistaDefaults, vistaIntrusions, vistaLayout } from '../src/vistapresets.js';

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

describe('vista layout, review fixes', () => {
  const sectorCounts = (L) => { const sec = new Array(8).fill(0); for (const s of L.skyline) sec[Math.floor(((Math.atan2(s.z - L.centre[1], s.x - L.centre[0]) + 2 * Math.PI) % (2 * Math.PI)) / (Math.PI / 4)) % 8]++; return sec; };
  it('every 45-degree sector has structures on every tier (at least 2 low, 3 medium), for several seeds and places', () => {
    for (const b of [PLACE, { min: [-22, -9.8, -22], max: [22, 9.35, 22] }]) for (const seed of [1, 2, 3, 7, 11]) {
      const p = resolveVista({ seed });
      expect(Math.min(...sectorCounts(vistaLayout(p, b, { tier: 'low' })))).toBeGreaterThanOrEqual(2);
      expect(Math.min(...sectorCounts(vistaLayout(p, b, { tier: 'medium' })))).toBeGreaterThanOrEqual(3);
    }
  });
  it('decks spread in height: some well above the place, some low over the sea', () => {
    const L = vistaLayout(resolveVista({ seed: 3 }), PLACE);
    expect(L.skyline.filter((s) => s.y > PLACE.min[1] + 30).length).toBeGreaterThanOrEqual(3);
    expect(L.skyline.filter((s) => s.y < PLACE.min[1] - 15).length).toBeGreaterThanOrEqual(3);
  });
  it('no two structures share a silhouette (kind and proportions differ)', () => {
    const L = vistaLayout(resolveVista({ seed: 3 }), PLACE, { tier: 'high' });
    const keys = L.skyline.map((s) => `${s.kind}|${s.hs}|${s.ex}|${s.ez}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('clouds never meet a structure while they drift: checked every 20 s over two hours, several seeds and tiers', () => {
    for (const seed of [1, 3, 5, 9]) for (const tier of ['low', 'medium', 'high']) {
      const p = resolveVista({ seed, clouds: { drift: 6 } });
      const L = vistaLayout(p, PLACE, { tier });
      const [cx, cz] = L.centre;
      const solids = L.skyline.map((s) => { const K = VISTA_KINDS[s.kind]; return { x: s.x, z: s.z, r: K.r * s.s * Math.max(s.ex, s.ez), y0: s.y + K.y0 * s.s, y1: s.y + K.y1 * s.hs * s.s }; });
      let hits = 0;
      for (let t = 0; t <= 7200; t += 20) for (const c of L.clouds) {
        const d = Math.hypot(c.x - cx, c.z - cz), a = Math.atan2(c.z - cz, c.x - cx) + (p.clouds.drift * t) / d;
        const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d, r = Math.max(c.sx, c.sz) / 2 * 1.05;
        for (const s of solids) {
          const overlapY = c.y + c.sy * 1.05 > s.y0 && c.y < s.y1;
          if (overlapY && Math.hypot(x - s.x, z - s.z) < r + s.r) hits++;
        }
      }
      expect(hits, `seed ${seed} ${tier}`).toBe(0);
    }
  });
  // F2.E: the structures a traffic lane moved (along their bearing, to the clear side) or dropped are in the layout the clouds are
  // checked against: the same sampling over the layouts with traffic, and the count of the structures that moved says it covers some
  it('F2.E clouds never meet a structure the lane step moved: every 20 s over two hours, 12 seeds, 3 tiers, 2 drift speeds, 2 places', () => {
    const places = [{ min: [-22, -9.8, -22], max: [22, 9.35, 22] }, { min: [-400, -20, -300], max: [380, 120, 420] }];
    let moved = 0, layouts = 0, hits = 0;
    for (const b of places) for (let seed = 1; seed <= 12; seed++) for (const tier of ['low', 'medium', 'high']) for (const drift of [6, 20]) {
      const p = resolveVista({ seed, clouds: { drift } });
      const L = vistaLayout(p, b, { tier }), off = vistaLayout(resolveVista({ seed, clouds: { drift }, traffic: { count: 0 } }), b, { tier });
      const at = new Map(off.skyline.map((s) => [`${s.kind}|${s.prio}`, s]));
      for (const s of L.skyline) { const o = at.get(`${s.kind}|${s.prio}`); if (o && (o.x !== s.x || o.z !== s.z)) moved++; }
      layouts++;
      const [cx, cz] = L.centre;
      const solids = L.skyline.map((s) => { const K = VISTA_KINDS[s.kind]; return { x: s.x, z: s.z, r: K.r * s.s * Math.max(s.ex, s.ez), y0: s.y + K.y0 * s.s, y1: s.y + K.y1 * s.hs * s.s }; });
      for (let t = 0; t <= 7200; t += 20) for (const c of L.clouds) {
        const d = Math.hypot(c.x - cx, c.z - cz), a = Math.atan2(c.z - cz, c.x - cx) + (drift * t) / d;
        const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d, r = Math.max(c.sx, c.sz) / 2 * 1.05;
        for (const s of solids) if (c.y + c.sy * 1.05 > s.y0 && c.y < s.y1 && Math.hypot(x - s.x, z - s.z) < r + s.r) hits++;
      }
    }
    expect(layouts).toBe(144);
    expect(moved, 'the layouts include structures that a lane moved').toBeGreaterThan(100);
    expect(hits).toBe(0);
  });
  it('tier is part of the description (the preview draws it) and is checked', () => {
    expect(resolveVista({ tier: 'low' }).tier).toBe('low');
    expect(resolveVista(true).tier).toBe('medium');
    expect(() => checkVista({ tier: 'ultra' })).toThrow(/low, medium or high/);
    expect(() => checkVista({ teir: 'low' })).toThrow(/did you mean "tier"/);
  });
});

describe('createVista', () => {
  it('update(NaN) or update(Infinity) does not blank the vista (the time stays finite)', () => {
    const s = new Scene();
    const v = createVista(s, 'noon', {});
    v.update(1); v.update(NaN); v.update(Infinity); v.update(-Infinity);
    let ok = 0;
    v.group.traverse((o) => { const u = o.material?.uniforms?.uTime; if (u) { expect(Number.isFinite(u.value)).toBe(true); expect(u.value).toBe(1); ok++; } });
    expect(ok).toBeGreaterThan(0);
    v.group.traverse((o) => { if (o.isInstancedMesh) for (const x of o.instanceMatrix.array) expect(Number.isFinite(x)).toBe(true); });
    v.dispose();
  });
  it('a tier in the description is used when the options give none; the options win', () => {
    const s = new Scene();
    const a = createVista(s, null, { tier: 'low' }); expect(a.tier).toBe('low'); a.dispose();
    const b = createVista(s, null, { ...{ seed: 2, tier: 'high' }, tier: 'low' }); expect(b.tier).toBe('low'); b.dispose();
  });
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

describe('F2.8 traffic lanes and district windows', () => {
  it('no traffic lane passes through a structure, on any tier, seed or place size', () => {
    const boxes = [{ min: [-10, 0, -10], max: [10, 3, 10] }, PLACE, { min: [-90, 0, -90], max: [90, 20, 90] }];
    let lanes = 0;
    for (const tier of ['low', 'medium', 'high']) for (const b of boxes) for (let seed = 1; seed <= 25; seed++) {
      const L = vistaLayout(resolveVista({ seed, tier }), b, { tier });
      for (const t of L.lanes) {
        lanes++;
        for (const s of L.skyline) {
          const K = VISTA_KINDS[s.kind], rr = K.r * s.s * Math.max(s.ex, s.ez), d = Math.hypot(s.x - L.centre[0], s.z - L.centre[1]);
          const top = s.y + K.y1 * s.s * s.hs, bot = s.y + K.y0 * s.s * Math.max(1, s.hs);
          const near = Math.abs(d - t.r) < rr && t.y + t.amp > bot && t.y - t.amp < top;
          expect(near, `${tier} seed ${seed}: lane r ${t.r} meets a ${s.kind} at ${d.toFixed(0)} m`).toBe(false);
        }
      }
    }
    expect(lanes).toBeGreaterThan(200);
  });
  it('lanes and their lights do not move with the skyline: the same seed has the same traffic', () => {
    const a = vistaLayout(resolveVista({ seed: 4 }), PLACE), b = vistaLayout(resolveVista({ seed: 4, skyline: { count: 20 } }), PLACE);
    expect(b.lanes).toEqual(a.lanes);
    expect(b.traffic).toEqual(a.traffic);
  });
  it('every structure has a district (0..4) and the districts differ in the tone their windows are lit in, at the same brightness', () => {
    const L = vistaLayout(resolveVista({ seed: 3 }), PLACE);
    expect(new Set(L.skyline.map((s) => s.district)).size).toBeGreaterThan(2);
    for (const s of L.skyline) expect(s.district >= 0 && s.district <= 4).toBe(true);
    const c = resolveVista({ seed: 3 }).skyline.colors;
    const tones = [0, 1, 2, 3, 4].map((k) => districtWindow(c, k));
    expect(new Set(tones.map((t) => t.map((v) => v.toFixed(3)).join())).size).toBe(5);
    const lum = (t) => 0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2];
    for (const t of tones) expect(Math.abs(lum(t) / lum(tones[0]) - 1)).toBeLessThan(0.3);
    const warm = new Color(c.window);
    expect(tones[0]).toEqual([warm.r, warm.g, warm.b]);
  });
});
