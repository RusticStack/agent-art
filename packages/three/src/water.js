// @ts-check
// Calm water for Agent Art ground parts (package E3): a patch for the standard material of a water surface, in the
// fragment stage. Depth colour from the _WATER attribute the exporter writes (0 at the shore, 1 at the deepest point;
// a mesh without it is read as 0.5), a fresnel tint toward the sky, gentle ripples, and (high) a sky reflection.
//
// Optional and separate: import it from '@rusticstack/agent-art-three/water' (it is not re-exported from the package
// index, so a viewer that never asks for water never bundles it). A material is touched only when its userData.water
// is true (the exporter writes extras.water, GLTFLoader puts it in userData); everything else is left alone.
//
// Tiers (every one is calm, never noisy; no textures, no render targets, no extra passes):
//  - low:    depth colour (shallow to deep, alpha rises with depth), a fresnel edge tint toward the horizon colour, and one
//            slow sine drifting through the depth colour. No normal work.
//  - medium: low plus ripples: two layers of scrolling value noise tilt the normal a few degrees, so the sun's glint comes
//            from the material's own lighting. The edge tint reflects the sky gradient (strength `reflect`, 0.35).
//  - high:   medium plus a third, finer layer and a soft sun glow in the reflected sky (`reflect` 0.6).
// There are no real planar or screen-space reflections: the reflection is the sky gradient only.
//
// Each water material is cloned (one clone per original and per "mesh has _water" case, shared by the meshes that shared
// it) and patched with onBeforeCompile; customProgramCacheKey keeps tiers apart. The original material and the geometry are
// never changed. The patch replaces any onBeforeCompile of the original. An environment's haze (E6) is added to the clone
// by environment.track(): pass `environment` (applyWater calls track) or call env.apply() / env.track(root) afterwards.
// Idempotent: applyWater on meshes that already have water takes them over from the earlier call. Node materials are
// not supported: they are skipped with a console.warn.
import { Color, Vector2, Vector3, Vector4 } from 'three';

/**
 * @typedef {object} WaterSky
 * @property {import('three').ColorRepresentation} [horizon] Sky colour at the horizon.
 * @property {import('three').ColorRepresentation} [zenith] Sky colour straight up.
 * @property {[number, number, number]} [sun] Direction towards the sun (normalised for you).
 * @property {import('three').ColorRepresentation} [sunColor] Colour of the sun's glow.
 */
/**
 * @typedef {object} WaterOptions
 * @property {'low' | 'medium' | 'high'} [tier] Default 'medium'.
 * @property {import('./environment.js').Environment} [environment] Take the sky and the sun from this environment, live at update().
 * @property {WaterSky} [sky] Explicit sky values; each wins over the environment's.
 * @property {import('three').ColorRepresentation} [shallow] Shore colour. Default: the material's colour, lighter, more transparent.
 * @property {import('three').ColorRepresentation} [deep] Deep colour. Default: the material's colour, a bit darker, more opaque.
 * @property {number} [strength] Ripple strength 0..2 (medium and high). Default 1.
 * @property {number} [speed] Ripple and drift speed. Default 1.
 * @property {number} [reflect] Sky reflection 0..1 (medium and high). Default 0.35 on medium, 0.6 on high.
 * @property {number} [fresnel] Strength of the edge tint and reflection. Default 1.
 */
/**
 * @typedef {object} WaterControl
 * @property {(seconds: number) => void} update Set the water clock and re-read the environment (call once per frame). The clock is ABSOLUTE seconds (the ripples and the drift are a function of it, not accumulated steps): pass the same time and you get the same water; a NaN or an Infinity is ignored (the clock keeps its last value).
 * @property {(o: Omit<WaterOptions, 'tier'>) => void} set Change any option except the tier live.
 * @property {() => void} dispose Put the original materials back and free the clones.
 * @property {number} meshes Meshes with water.
 * @property {number} materials Material clones made.
 */

const KEY = 'aa-water-1';
const TIERS = ['low', 'medium', 'high'];
const REFLECT = { low: 0, medium: 0.35, high: 0.6 };
const SKY = { horizon: 0xbcd4e6, zenith: 0x5b8fd0, sunColor: 0xfff0d8, sun: [0.5, 0.55, 0.3] };
const WHITE = new Color(1, 1, 1);
/** A finite number clamped to [lo, hi]; anything else (NaN, an Infinity, a string) keeps the old value. */
const fin = (/** @type {any} */ v, /** @type {number} */ lo, /** @type {number} */ hi, /** @type {number} */ keep) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : keep);

/** Value noise (x) with its slope (yz); the slope of one layer in world metres. */
const NOISE = /* glsl */ `
float aaH(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec3 aaN(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float a = aaH(i), b = aaH(i + vec2(1.0, 0.0)), c = aaH(i + vec2(0.0, 1.0)), k = a - b - c + aaH(i + vec2(1.0, 1.0));
  return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * vec2(b - a + k * u.y, c - a + k * u.x));
}
vec2 aaLayer(vec2 p, float f, mat2 R, vec2 flow) { return (aaN(R * p * f + flow * AA_T).yz * R) * f; }`;

/** A sky gradient with an optional soft sun glow, in the direction d. */
const skyFn = (/** @type {boolean} */ sun) => /* glsl */ `
vec3 aaSky(vec3 d) {
  vec3 c = mix(uAAHorizon, uAAZenith, pow(clamp(d.y, 0.0, 1.0), 0.55));${sun ? `
  float cs = max(dot(d, uAASunDir), 0.0);
  c += uAASunColor * smoothstep(-0.06, 0.02, uAASunDir.y) * (0.1 * pow(cs, 6.0) + 0.4 * pow(cs, 48.0));` : ''}
  return c;
}`;

/** Declarations and chunks for one tier (0 low, 1 medium, 2 high). */
const vertexDecl = (/** @type {boolean} */ attr) => `${attr ? '\nattribute float _water;' : ''}\nvarying float vAAWater;\nvarying vec3 vAAPos;`;
const vertexMain = (/** @type {boolean} */ attr) => `\nvAAWater = ${attr ? '_water' : '0.5'};\nvAAPos = cameraPosition + (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;`;

const fragmentDecl = (/** @type {number} */ t) => /* glsl */ `
uniform float uAATime; uniform float uAASpeed; uniform float uAAStrength; uniform float uAAReflect; uniform float uAAFresnel;
uniform vec3 uAAHorizon; uniform vec3 uAAZenith; uniform vec3 uAASunDir; uniform vec3 uAASunColor;
uniform vec4 uAAShallow; uniform vec4 uAADeep; uniform vec2 uAAGiven;
varying float vAAWater; varying vec3 vAAPos;
#define AA_T (uAATime * uAASpeed)${t > 0 ? NOISE + skyFn(t > 1) : ''}`;

const colorChunk = (/** @type {number} */ t) => /* glsl */ `
{
  float aaD = clamp(vAAWater, 0.0, 1.0);${t === 0 ? '\n  aaD = clamp(aaD + 0.06 * sin(dot(vAAPos.xz, vec2(0.61, 0.43)) + AA_T * 0.5), 0.0, 1.0);' : ''}
  // the surface colour is the material's own (its colour times its base colour map: the exporter writes flat colours as 1x1 maps)
  vec4 aaSh = uAAGiven.x > 0.5 ? uAAShallow : vec4(mix(diffuseColor.rgb, vec3(1.0), 0.12), uAAShallow.a);
  vec4 aaDp = uAAGiven.y > 0.5 ? uAADeep : vec4(diffuseColor.rgb * 0.8, uAADeep.a);
  diffuseColor = mix(aaSh, aaDp, smoothstep(0.0, 0.75, aaD));
}`;

const normalChunk = (/** @type {number} */ t) => /* glsl */ `
{
  vec2 aaG = aaLayer(vAAPos.xz, 0.85, mat2(0.8, 0.6, -0.6, 0.8), vec2(0.07, 0.04)) * 0.065
           + aaLayer(vAAPos.xz, 2.1, mat2(0.5, -0.87, 0.87, 0.5), vec2(-0.05, 0.08)) * 0.026;${t > 1 ? `
  aaG += aaLayer(vAAPos.xz, 4.6, mat2(0.96, -0.28, 0.28, 0.96), vec2(0.09, -0.06)) * 0.007;` : ''}
  aaG *= uAAStrength * mix(0.6, 1.0, clamp(vAAWater, 0.0, 1.0));
  normal = normalize(normal + (viewMatrix * vec4(-aaG.x, 0.0, -aaG.y, 0.0)).xyz);
}`;

const lightChunk = (/** @type {number} */ t) => /* glsl */ `
{
  float aaNV = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
  float aaF = uAAFresnel * (0.05 + 0.95 * pow(1.0 - aaNV, 3.0));${t > 0 ? `
  vec3 aaR = reflect(normalize(vAAPos - cameraPosition), normalize((vec4(normal, 0.0) * viewMatrix).xyz));
  aaR.y = abs(aaR.y);
  vec3 aaS = aaSky(aaR);` : '\n  vec3 aaS = uAAHorizon;'}
  outgoingLight = mix(outgoingLight, aaS, clamp(aaF * ${t > 0 ? 'mix(0.45, 1.0, uAAReflect)' : '0.45'}, 0.0, 0.9));
  diffuseColor.a = mix(diffuseColor.a, 1.0, clamp(aaF * 0.5, 0.0, 1.0));
}`;

/** Meshes with water now -> {release(mesh)} of the applyWater call that owns them. @type {WeakMap<any, { release: (mesh: any) => void }>} */
const OWNER = new WeakMap();
/** @param {any} o */
const asArray = (o) => /** @type {any[]} */ ([]).concat(o);

/**
 * Patch a material in place with the water shader.
 * @param {any} mat @param {number} t @param {boolean} attr @param {object} shared @param {object} own
 */
function patch(mat, t, attr, shared, own) {
  mat.onBeforeCompile = (/** @type {any} */ s) => {
    Object.assign(s.uniforms, shared, own);
    if (s.vertexShader.includes('vAAWater')) return;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>${vertexDecl(attr)}`).replace('#include <project_vertex>', `#include <project_vertex>${vertexMain(attr)}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>${fragmentDecl(t)}`)
      .replace('#include <color_fragment>', `#include <color_fragment>${colorChunk(t)}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${t > 0 ? normalChunk(t) : ''}`)
      .replace('#include <opaque_fragment>', `${lightChunk(t)}\n#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => `${KEY}|${t}|${attr ? 'w' : 'c'}`;
}

/**
 * Give the water surfaces under root their water look. Only materials with userData.water === true are touched.
 * @param {import('three').Object3D} root
 * @param {WaterOptions} [opts]
 * @returns {WaterControl}
 */
export function applyWater(root, opts = {}) {
  const tierName = opts.tier ?? 'medium';
  if (!TIERS.includes(tierName)) throw new Error(`applyWater: tier must be low, medium or high, got ${JSON.stringify(opts.tier)}`);
  const tier = TIERS.indexOf(tierName);
  const st = { environment: opts.environment ?? null, sky: { ...opts.sky }, shallow: opts.shallow, deep: opts.deep };
  const u = {
    uAATime: { value: 0 }, uAASpeed: { value: fin(opts.speed, 0, 20, 1) }, uAAStrength: { value: fin(opts.strength, 0, 2, 1) },
    uAAReflect: { value: fin(opts.reflect, 0, 1, REFLECT[/** @type {'low' | 'medium' | 'high'} */ (tierName)]) }, uAAFresnel: { value: fin(opts.fresnel, 0, 4, 1) },
    uAAHorizon: { value: new Color() }, uAAZenith: { value: new Color() }, uAASunDir: { value: new Vector3(0, 1, 0) }, uAASunColor: { value: new Color() },
  };
  const tmp = new Color();
  /** Sky values: explicit first, then the environment's (live), then the defaults. */
  const refresh = () => {
    const e = st.environment, s = st.sky, p = e?.params?.sky;
    u.uAAHorizon.value.set(s.horizon ?? p?.horizon ?? SKY.horizon);
    u.uAAZenith.value.set(s.zenith ?? p?.zenith ?? SKY.zenith);
    const d = /** @type {any} */ (s.sun ?? (e ? e.hazeTerms.sunDir : SKY.sun));   // an array or a Vector3
    u.uAASunDir.value.set(d[0] ?? d.x, d[1] ?? d.y, d[2] ?? d.z).normalize();
    u.uAASunColor.value.set(s.sunColor ?? (e ? e.hazeTerms.sunColor : SKY.sunColor));
  };
  refresh();

  /** @type {any[]} */
  const meshes = [];
  root.traverse((o) => { const m = /** @type {any} */ (o); if (m.isMesh && asArray(m.material).some((x) => x?.userData?.water === true)) meshes.push(m); });
  for (const mesh of meshes) OWNER.get(mesh)?.release(mesh);   // another applyWater owns them: its original materials come back first
  /** original material -> [clone for geometry without _water, clone for geometry with it] @type {Map<any, any[]>} */
  const clones = new Map();
  /** original material -> its own colour uniforms (shared by its clones) @type {Map<any, { base: Color, opacity: number, u: { uAAShallow: { value: Vector4 }, uAADeep: { value: Vector4 }, uAAGiven: { value: Vector2 } } }>} */
  const paints = new Map();
  /** mesh -> its material(s) before applyWater @type {Map<any, any>} */
  const before = new Map();
  let made = 0, warned = false;
  const paint = (/** @type {{ base: Color, opacity: number, u: { uAAShallow: { value: Vector4 }, uAADeep: { value: Vector4 }, uAAGiven: { value: Vector2 } } }} */ r) => {
    // given colours win; otherwise the shader derives both from the surface colour (map included), here only the alphas are set
    const sh = st.shallow !== undefined ? tmp.set(st.shallow) : tmp.copy(r.base).lerp(WHITE, 0.12);
    r.u.uAAShallow.value.set(sh.r, sh.g, sh.b, r.opacity * 0.85);
    const dp = st.deep !== undefined ? tmp.set(st.deep) : tmp.copy(r.base).multiplyScalar(0.8);
    r.u.uAADeep.value.set(dp.r, dp.g, dp.b, Math.min(0.97, r.opacity * 1.1 + 0.08));
    r.u.uAAGiven.value.set(st.shallow !== undefined ? 1 : 0, st.deep !== undefined ? 1 : 0);
  };
  const watery = (/** @type {any} */ mat, /** @type {boolean} */ attr) => {
    if (!mat?.userData?.water) return mat;
    if (mat.isNodeMaterial) { if (!warned) console.warn('applyWater: node materials are not supported, the water keeps its plain look'); warned = true; return mat; }
    let pair = clones.get(mat);
    if (!pair) { pair = [null, null]; clones.set(mat, pair); }
    const i = attr ? 1 : 0;
    if (pair[i]) return pair[i];
    let r = paints.get(mat);
    if (!r) { r = { base: (mat.color ?? new Color(0x2f7fb0)).clone(), opacity: typeof mat.userData.opacity === 'number' ? mat.userData.opacity : mat.opacity, u: { uAAShallow: { value: new Vector4() }, uAADeep: { value: new Vector4() }, uAAGiven: { value: new Vector2() } } }; paints.set(mat, r); paint(r); }
    const c = mat.clone();
    c.name = mat.name; c.userData = { ...mat.userData };
    patch(c, tier, attr, u, r.u);
    pair[i] = c; made++;
    return c;
  };
  /** Give one mesh its original material(s) back. */
  const release = (/** @type {any} */ mesh) => {
    if (!before.has(mesh)) return;
    mesh.material = before.get(mesh);
    before.delete(mesh);
    if (OWNER.get(mesh)?.release === release) OWNER.delete(mesh);
    const i = meshes.indexOf(mesh);
    if (i >= 0) meshes.splice(i, 1);
  };
  for (const mesh of meshes) {
    before.set(mesh, mesh.material);
    const attr = !!mesh.geometry?.attributes?._water;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map((/** @type {any} */ m) => watery(m, attr)) : watery(mesh.material, attr);
    OWNER.set(mesh, { release });
  }
  st.environment?.track(root);   // the haze goes onto the clones (the originals may be hazed, the clones are new)
  const count = meshes.length;
  return {
    update(seconds) { if (Number.isFinite(seconds)) u.uAATime.value = seconds; if (st.environment) refresh(); },
    set(o) {
      // a NaN or an Infinity (a failed division, a paused clock) is ignored, a number outside its range is clamped: the shader never sees either
      if (o.strength !== undefined) u.uAAStrength.value = fin(o.strength, 0, 2, u.uAAStrength.value);
      if (o.speed !== undefined) u.uAASpeed.value = fin(o.speed, 0, 20, u.uAASpeed.value);
      if (o.reflect !== undefined) u.uAAReflect.value = fin(o.reflect, 0, 1, u.uAAReflect.value);
      if (o.fresnel !== undefined) u.uAAFresnel.value = fin(o.fresnel, 0, 4, u.uAAFresnel.value);
      if (o.environment !== undefined) { st.environment = o.environment; st.environment?.track(root); }
      if (o.sky) st.sky = { ...st.sky, ...o.sky };
      refresh();
      if (o.shallow !== undefined || o.deep !== undefined) { if (o.shallow !== undefined) st.shallow = o.shallow; if (o.deep !== undefined) st.deep = o.deep; for (const r of paints.values()) paint(r); }
    },
    meshes: count,
    materials: made,
    dispose() {
      for (const mesh of [...meshes]) release(mesh);
      for (const pair of clones.values()) for (const c of pair) c?.dispose();
      clones.clear(); paints.clear(); before.clear();
    },
  };
}
