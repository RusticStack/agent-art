// applyWater (E3): which materials get the water patch, the tiers, the shader text, the sky from an environment, the
// haze composing in either order, and dispose. The shader running on a GPU is checked in the browser harness
// (scripts/browser-tests.mjs, scenario "water").
import { describe, expect, it, vi } from 'vitest';
import { BufferAttribute, BufferGeometry, Color, Group, InstancedMesh, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, ShaderLib } from 'three';
import { applyWater } from '../src/water.js';
import { createEnvironment } from '../src/environment.js';

/** A water material as the glb loader hands it over: standard, transparent, userData.water. */
const waterMat = (opacity = 0.7) => Object.assign(new MeshStandardMaterial({ color: 0x2f8fb8, roughness: 0.1, transparent: true, opacity, depthWrite: false }), { userData: { water: true, opacity } });
/** A 4 x 4 m plane with _water = 1 at the middle and 0 at the rim. */
function pool() {
  const g = new PlaneGeometry(4, 4, 4, 4); g.rotateX(-Math.PI / 2);
  const p = g.attributes.position, w = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) w[i] = Math.max(0, 1 - Math.hypot(p.getX(i), p.getZ(i)) / 2);
  g.setAttribute('_water', new BufferAttribute(w, 1));
  return g;
}
/** Run the clone's patch on the unprocessed standard shader (the chunks are still #include lines). */
function compile(mat, extra = {}) {
  const shader = { uniforms: {}, vertexShader: ShaderLib.standard.vertexShader, fragmentShader: ShaderLib.standard.fragmentShader, ...extra };
  mat.onBeforeCompile(shader, null);
  return /** @type {any} */ (shader);
}
const balanced = (/** @type {string} */ s) => ['{}', '()', '[]'].every((pair) => s.split(pair[0]).length === s.split(pair[1]).length);
const count = (/** @type {string} */ s, /** @type {string} */ part) => s.split(part).length - 1;

describe('applyWater', () => {
  it('patches only water materials, on a clone; other meshes, the original material and the geometry are untouched', () => {
    const mat = waterMat(), geo = pool(), lake = new Mesh(geo, mat);
    const stone = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial()), shared = new Mesh(new PlaneGeometry(1, 1), mat);
    const root = new Group(); root.add(lake, stone, shared);
    const stoneMat = stone.material, hook = mat.onBeforeCompile;
    const w = applyWater(root);
    expect(w.meshes).toBe(2);
    expect(w.materials).toBe(2);   // one clone for the mesh with _water, one for the mesh without
    expect(lake.material).not.toBe(mat);
    expect(stone.material).toBe(stoneMat);
    expect(lake.geometry).toBe(geo);
    expect(mat.onBeforeCompile).toBe(hook);   // the original keeps its own hook and key
    expect(/** @type {any} */ (lake.material).userData.water).toBe(true);
    expect(/** @type {any} */ (mat).customProgramCacheKey()).not.toContain('aa-water');
    w.dispose();
    expect(lake.material).toBe(mat);
    expect(shared.material).toBe(mat);
    expect(stone.material).toBe(stoneMat);
  });

  it('two meshes sharing a material with _water share one clone; material arrays are mapped per entry', () => {
    const mat = waterMat(), plain = new MeshStandardMaterial();
    const a = new Mesh(pool(), mat), b = new Mesh(pool(), mat), c = new Mesh(pool(), [plain, mat]);
    const root = new Group(); root.add(a, b, c);
    const w = applyWater(root);
    expect(a.material).toBe(b.material);
    expect(w.materials).toBe(1);
    const arr = /** @type {any[]} */ (c.material);
    expect(arr[0]).toBe(plain);
    expect(arr[1]).toBe(a.material);
    w.dispose();
    expect(c.material).toEqual([plain, mat]);
  });

  it('low, medium and high are different programs with different shader text', () => {
    const texts = {}, keys = {};
    for (const tier of /** @type {const} */ (['low', 'medium', 'high'])) {
      const m = new Mesh(pool(), waterMat());
      const w = applyWater(m, { tier });
      const clone = /** @type {any} */ (m.material);
      keys[tier] = clone.customProgramCacheKey();
      texts[tier] = compile(clone).fragmentShader;
      w.dispose();
    }
    expect(new Set(Object.values(keys)).size).toBe(3);
    expect(texts.low).not.toContain('aaLayer(vAAPos');   // no ripples on low
    expect(texts.low).not.toContain('aaSky');
    expect(texts.medium).toContain('aaLayer(vAAPos.xz, 2.1');
    expect(texts.medium).not.toContain('aaLayer(vAAPos.xz, 4.6');
    expect(texts.medium).toContain('vec3 aaSky');
    expect(texts.medium).not.toContain('uAASunColor * smoothstep');   // no sun glow in the reflection on medium
    expect(texts.high).toContain('aaLayer(vAAPos.xz, 4.6');
    expect(texts.high).toContain('uAASunColor * smoothstep');
    expect(texts.low.length).toBeLessThan(texts.medium.length);
    expect(texts.medium.length).toBeLessThan(texts.high.length);
    expect(() => applyWater(new Group(), { tier: /** @type {any} */ ('ultra') })).toThrow(/tier/);
  });

  it('the patched shaders have balanced brackets and the chunks in the right places; a mesh without _water reads 0.5', () => {
    const withAttr = new Mesh(pool(), waterMat()), without = new Mesh(new PlaneGeometry(2, 2), waterMat());
    const root = new Group(); root.add(withAttr, without);
    const w = applyWater(root, { tier: 'high' });
    const a = compile(/** @type {any} */ (withAttr.material)), b = compile(/** @type {any} */ (without.material));
    for (const s of [a.vertexShader, a.fragmentShader, b.vertexShader, b.fragmentShader]) expect(balanced(s)).toBe(true);
    expect(a.vertexShader).toContain('attribute float _water;');
    expect(a.vertexShader).toContain('vAAWater = _water;');
    expect(b.vertexShader).not.toContain('attribute float _water;');
    expect(b.vertexShader).toContain('vAAWater = 0.5;');
    expect(/** @type {any} */ (withAttr.material).customProgramCacheKey()).not.toBe(/** @type {any} */ (without.material).customProgramCacheKey());
    const f = a.fragmentShader;
    expect(f.indexOf('diffuseColor = mix(aaSh, aaDp')).toBeGreaterThan(f.indexOf('#include <color_fragment>'));
    expect(f.indexOf('normal = normalize(normal + (viewMatrix')).toBeGreaterThan(f.indexOf('#include <normal_fragment_maps>'));
    expect(f.indexOf('outgoingLight = mix(outgoingLight')).toBeLessThan(f.indexOf('#include <opaque_fragment>'));
    expect(a.vertexShader.indexOf('vAAPos = cameraPosition')).toBeGreaterThan(a.vertexShader.indexOf('#include <project_vertex>'));   // after the instance matrix
    for (const name of ['uAATime', 'uAASpeed', 'uAAStrength', 'uAAReflect', 'uAAFresnel', 'uAAHorizon', 'uAAZenith', 'uAASunDir', 'uAASunColor', 'uAAShallow', 'uAADeep']) {
      expect(a.uniforms[name]).toBeDefined();
      expect(count(f, `uniform ${name === 'uAAShallow' || name === 'uAADeep' ? 'vec4' : /Horizon|Zenith|SunDir|SunColor/.test(name) ? 'vec3' : 'float'} ${name};`)).toBe(1);
    }
    // patched once even when the callback runs twice on the same shader
    const again = { uniforms: a.uniforms, vertexShader: a.vertexShader, fragmentShader: a.fragmentShader };
    /** @type {any} */ (withAttr.material).onBeforeCompile(again, null);
    expect(count(again.fragmentShader, 'uniform float uAATime;')).toBe(1);
    w.dispose(); void [b];
  });

  it('an InstancedMesh gets world positions through the instance matrix (after <project_vertex>)', () => {
    const mat = waterMat(), inst = new InstancedMesh(pool(), mat, 3);
    const w = applyWater(inst);
    const s = compile(/** @type {any} */ (inst.material));
    expect(s.vertexShader).toContain('(vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz');
    expect(inst.material).not.toBe(mat);
    expect(w.meshes).toBe(1);
    w.dispose();
  });

  it('update writes the clock; set changes strength, speed, reflect, fresnel and the colours live', () => {
    const m = new Mesh(pool(), waterMat(0.6));
    const w = applyWater(m, { strength: 0.5, speed: 2 });
    const s = compile(/** @type {any} */ (m.material)), u = s.uniforms;
    expect(u.uAAStrength.value).toBe(0.5);
    expect(u.uAASpeed.value).toBe(2);
    expect(u.uAAReflect.value).toBe(0.35);
    w.update(3.25);
    expect(u.uAATime.value).toBe(3.25);
    w.set({ strength: 1.5, reflect: 0.9, fresnel: 2, speed: 0.5 });
    expect([u.uAAStrength.value, u.uAAReflect.value, u.uAAFresnel.value, u.uAASpeed.value]).toEqual([1.5, 0.9, 2, 0.5]);
    // derived colours: shallow lighter and more transparent, deep darker and more opaque than the authored 0.6
    const base = new Color(0x2f8fb8);
    expect(u.uAAShallow.value.w).toBeLessThan(0.6);
    expect(u.uAADeep.value.w).toBeGreaterThan(0.6);
    expect(u.uAAShallow.value.x + u.uAAShallow.value.y + u.uAAShallow.value.z).toBeGreaterThan(base.r + base.g + base.b);
    expect(u.uAADeep.value.x + u.uAADeep.value.y + u.uAADeep.value.z).toBeLessThan(base.r + base.g + base.b);
    // no colour given: the surface colour comes from the material at draw time (its map: the exporter writes flat colours as 1x1 maps)
    expect([u.uAAGiven.value.x, u.uAAGiven.value.y]).toEqual([0, 0]);
    expect(s.fragmentShader).toContain('uAAGiven.x > 0.5 ? uAAShallow : vec4(mix(diffuseColor.rgb');
    w.set({ shallow: 0xff0000, deep: '#00ff00' });
    expect([u.uAAGiven.value.x, u.uAAGiven.value.y]).toEqual([1, 1]);
    expect(u.uAAShallow.value.x).toBeCloseTo(new Color(0xff0000).r, 5);
    expect(u.uAADeep.value.y).toBeCloseTo(1, 5);
    expect(applyWater(new Mesh(pool(), waterMat()), { tier: 'high' }).materials).toBe(1);
    w.dispose();
  });

  it('NaN and Infinity never reach the shader: update ignores them (the clock is absolute, the last good time stays), set ignores or clamps them', () => {
    const m = new Mesh(pool(), waterMat(0.6));
    const w = applyWater(m, { strength: Number.NaN, speed: Infinity, reflect: 7 });
    const u = compile(/** @type {any} */ (m.material)).uniforms;
    expect([u.uAAStrength.value, u.uAASpeed.value, u.uAAReflect.value, u.uAAFresnel.value]).toEqual([1, 1, 1, 1]);   // not finite: the default; over its range: clamped
    w.update(12.5);
    for (const bad of [Number.NaN, Infinity, -Infinity]) { w.update(bad); expect(u.uAATime.value).toBe(12.5); }
    w.update(3);   // an absolute clock: going back in time is fine
    expect(u.uAATime.value).toBe(3);
    w.set({ strength: Number.NaN, speed: -Infinity, reflect: Infinity, fresnel: 99 });
    expect([u.uAAStrength.value, u.uAASpeed.value, u.uAAReflect.value, u.uAAFresnel.value]).toEqual([1, 1, 1, 4]);
    w.set({ strength: 9, speed: -2, reflect: -1 });
    expect([u.uAAStrength.value, u.uAASpeed.value, u.uAAReflect.value]).toEqual([2, 0, 0]);
    w.dispose();
  });

  it('the sky comes from explicit values, or live from an environment; explicit values win', () => {
    const m = new Mesh(pool(), waterMat());
    const env = createEnvironment('noon');
    const w = applyWater(m, { environment: env });
    const u = compile(/** @type {any} */ (m.material)).uniforms;
    const horizon = new Color(env.params.sky.horizon), zenith = new Color(env.params.sky.zenith);
    expect(u.uAAHorizon.value.getHex()).toBe(horizon.getHex());
    expect(u.uAAZenith.value.getHex()).toBe(zenith.getHex());
    expect(u.uAASunDir.value.distanceTo(env.hazeTerms.sunDir)).toBeLessThan(1e-6);
    // a time-of-day change shows at the next update()
    env.set({ time: 19 });
    w.update(1);
    expect(u.uAAHorizon.value.getHex()).toBe(new Color(env.params.sky.horizon).getHex());
    expect(u.uAAHorizon.value.getHex()).not.toBe(horizon.getHex());
    expect(u.uAASunDir.value.distanceTo(env.hazeTerms.sunDir)).toBeLessThan(1e-6);
    // explicit values win
    w.set({ sky: { horizon: 0xff0000, sun: [0, 2, 0], sunColor: 0x00ff00 } });
    expect(u.uAAHorizon.value.getHex()).toBe(0xff0000);
    expect(u.uAASunDir.value.toArray()).toEqual([0, 1, 0]);
    expect(u.uAASunColor.value.getHex()).toBe(0x00ff00);
    expect(u.uAAZenith.value.getHex()).toBe(new Color(env.params.sky.zenith).getHex());
    w.dispose(); env.dispose();
    // with no environment and no sky the defaults are used
    const m2 = new Mesh(pool(), waterMat()), w2 = applyWater(m2);
    expect(compile(/** @type {any} */ (m2.material)).uniforms.uAASunDir.value.length()).toBeCloseTo(1, 5);
    w2.dispose();
  });

  it('a second applyWater takes the meshes over; the shader is patched once; dispose of either is safe', () => {
    const mat = waterMat(), m = new Mesh(pool(), mat);
    const w1 = applyWater(m, { tier: 'low' });
    const first = m.material;
    const w2 = applyWater(m, { tier: 'high', strength: 0.4 });
    expect(w2.meshes).toBe(1);
    expect(m.material).not.toBe(first);
    expect(m.material).not.toBe(mat);
    const s = compile(/** @type {any} */ (m.material));
    expect(s.uniforms.uAAStrength.value).toBe(0.4);
    expect(count(s.fragmentShader, 'uniform float uAATime;')).toBe(1);
    expect(s.fragmentShader).toContain('aaLayer(vAAPos.xz, 4.6');
    w1.dispose();   // let go already: nothing changes
    expect(m.material).not.toBe(mat);
    w2.dispose();
    expect(m.material).toBe(mat);
  });

  it('the environment\'s haze composes: applied before or after, the clone gets it once, with the water patch', () => {
    for (const order of ['before', 'after', 'twice']) {
      const m = new Mesh(pool(), waterMat()), root = new Group(); root.add(m);
      const env = createEnvironment('noon');
      if (order !== 'after') env.track(root);   // the original is hazed first
      const w = applyWater(root, { environment: env });
      if (order !== 'before') env.track(root);   // and again, as env.apply() does on every camera
      const s = compile(/** @type {any} */ (m.material));
      expect(count(s.vertexShader, 'varying vec3 vAaHazeRel;'), order).toBe(1);
      expect(count(s.fragmentShader, 'uniform float uAaHazeStart;'), order).toBe(1);
      expect(count(s.fragmentShader, 'uniform float uAATime;'), order).toBe(1);
      expect(s.uniforms.uAaHazeStart, order).toBeDefined();
      expect(s.uniforms.uAATime, order).toBeDefined();
      expect(/** @type {any} */ (m.material).customProgramCacheKey(), order).toContain('aa-water');
      expect(/** @type {any} */ (m.material).customProgramCacheKey(), order).toContain('agent-art-haze');
      w.dispose(); env.dispose();
    }
  });

  it('node materials are skipped with a warning; no water = nothing to do; a basic material still gets a clone', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const node = Object.assign(waterMat(), { isNodeMaterial: true });
    const m = new Mesh(pool(), node);
    const w = applyWater(m);
    expect(m.material).toBe(node);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(w.materials).toBe(0);
    warn.mockRestore();
    const none = applyWater(new Mesh(new BufferGeometry(), new MeshStandardMaterial()));
    expect(none.meshes).toBe(0);
    expect(none.materials).toBe(0);
    const basic = new Mesh(pool(), Object.assign(new MeshBasicMaterial({ color: 0x3377aa, transparent: true }), { userData: { water: true } }));
    const wb = applyWater(basic, { tier: 'low' });
    expect(wb.materials).toBe(1);
    wb.dispose();
  });
});
