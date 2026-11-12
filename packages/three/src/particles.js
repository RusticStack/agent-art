// @ts-check
// Ambient particles (package F1): embers, sparks, dust motes, snow, rain, petals and leaves in a spawn volume, moved
// in the vertex shader (one InstancedMesh, no CPU work per frame). The wind is the wind helper's: the same default
// direction ([1, 0, 0.35]); pass the direction and strength you give applyWind. Attach the emitter to any object
// (a socket node, a camera rig) by passing it as the parent: the volume is in that object's space.
// For petals and leaves that fall from tree crowns use './leaves.js'; this one fills a volume.
//
// Optional and separate: import it from '@rusticstack/agent-art-three/particles'.
//   const snow = createParticles(scene, { kind: 'snow', volume: { min: [-20, 0, -20], max: [20, 12, 20] } });
//   each frame: snow.update(clock.getElapsedTime());
import { AdditiveBlending, Color, DoubleSide, InstancedBufferAttribute, InstancedMesh, NormalBlending, PlaneGeometry, ShaderMaterial, UniformsLib, UniformsUtils, Vector3 } from 'three';

/**
 * Per kind: count per 1000 m3 (clamped), fall speed m/s (negative rises), wander m, size m [w, h], spin, colour, additive, stretch along the motion (rain).
 */
export const PARTICLE_KINDS = {
  embers: { density: 40, fall: -0.6, wander: 0.5, size: [0.035, 0.035], spin: 0, color: '#ff8a30', additive: true, stretch: 0, life: 4 },
  sparks: { density: 30, fall: 2.5, wander: 0.2, size: [0.012, 0.09], spin: 0, color: '#ffc860', additive: true, stretch: 1, life: 1.2 },
  dust: { density: 120, fall: 0.03, wander: 0.35, size: [0.02, 0.02], spin: 1, color: '#d8ccb4', additive: false, stretch: 0, life: 9 },
  snow: { density: 220, fall: 0.9, wander: 0.45, size: [0.05, 0.05], spin: 2, color: '#f4f8ff', additive: false, stretch: 0, life: 14 },
  rain: { density: 400, fall: 9, wander: 0.05, size: [0.012, 0.45], spin: 0, color: '#a8b8c8', additive: false, stretch: 1, life: 2 },
  petals: { density: 25, fall: 0.7, wander: 0.6, size: [0.07, 0.056], spin: 3, color: '#f2a2c4', additive: false, stretch: 0, life: 12 },
  leaves: { density: 15, fall: 0.9, wander: 0.5, size: [0.1, 0.055], spin: 2.5, color: '#7a8a3a', additive: false, stretch: 0, life: 10 },
};
export const PARTICLE_KIND_NAMES = Object.keys(PARTICLE_KINDS);

/**
 * @typedef {object} ParticleOptions
 * @property {string} kind embers | sparks | dust | snow | rain | petals | leaves
 * @property {{ min: number[], max: number[] } | { center: number[], size: number[] }} [volume] Spawn box in the parent's space, metres. Default 20 x 10 x 20 m on y = 0.
 * @property {number} [count] Particles (default from the volume and the kind's density, at most 20000).
 * @property {number} [density] Scales the count. Default 1.
 * @property {number[]} [direction] Wind direction (the wind helper's default [1, 0, 0.35]).
 * @property {number} [wind] Wind drift, m/s. Default 1.
 * @property {number} [size] Scales the particle size. Default 1.
 * @property {string} [color] '#rrggbb'.
 * @property {number} [seed] Default 1.
 */
/**
 * @typedef {object} ParticleControl
 * @property {(seconds: number) => void} update
 * @property {(opts: { direction?: number[], wind?: number }) => void} setWind
 * @property {InstancedMesh} mesh
 * @property {number} count
 * @property {() => void} dispose
 */

const VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 aRand;
uniform float uTime; uniform vec3 uMin; uniform vec3 uSize; uniform vec3 uWind; uniform float uFall; uniform float uWander;
uniform vec2 uDim; uniform float uSpin; uniform float uStretch; uniform float uLife;
varying float vFade; varying float vShade;
void main() {
  float life = uLife * (0.7 + 0.6 * aRand.w);
  float ph = fract(uTime / life + aRand.x), tf = ph * life;
  vec3 start = uMin + uSize * vec3(aRand.y, fract(aRand.z + aRand.x * 7.0), aRand.z);
  vec3 vel = uWind - vec3(0.0, uFall, 0.0);
  vec3 p = start + vel * tf + vec3(sin(tf * 1.3 + aRand.y * 9.0), sin(tf * 0.9 + aRand.w * 7.0) * 0.4, cos(tf * 1.1 + aRand.z * 8.0)) * uWander;
  // wrap inside the volume so it stays full
  p = uMin + mod(p - uMin, uSize);
  vec3 lp = position * vec3(uDim, 1.0);
  float a = tf * uSpin + aRand.x * 6.28;
  float c = cos(a), s = sin(a);
  lp.xy = mat2(c, -s, s, c) * lp.xy;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  // camera-facing quad; rain and sparks stretch along their motion on screen
  vec3 vv = (modelViewMatrix * vec4(vel, 0.0)).xyz;
  vec2 dir2 = length(vv.xy) > 1e-4 ? normalize(vv.xy) : vec2(0.0, 1.0);
  vec2 q = mix(lp.xy, vec2(dir2.y * lp.x + dir2.x * lp.y, -dir2.x * lp.x + dir2.y * lp.y), uStretch);
  mv.xy += q;
  gl_Position = projectionMatrix * mv;
  vec4 mvPosition = mv;
  vFade = smoothstep(0.0, 0.08, ph) * (1.0 - smoothstep(0.85, 1.0, ph));
  vShade = 0.8 + 0.2 * sin(a * 1.7);
  #include <fog_vertex>
}`;
const FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform vec3 uColor; uniform float uAdd; varying float vFade; varying float vShade;
void main() {
  if (vFade < 0.02) discard;
  gl_FragColor = uAdd > 0.5 ? vec4(uColor * vFade * 1.6, 1.0) : vec4(uColor * vShade, vFade);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;
/** mulberry32 */
const rng = (/** @type {number} */ s) => () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** The spawn box of the options as {min, size} (checked). @param {ParticleOptions['volume']} v */
export function particleVolume(v) {
  if (v === undefined) return { min: [-10, 0, -10], size: [20, 10, 20] };
  const ok = (/** @type {any} */ a) => Array.isArray(a) && a.length === 3 && a.every((x) => Number.isFinite(x));
  if ('min' in v && ok(v.min) && ok(v.max)) return { min: v.min.slice(), size: v.max.map((x, i) => Math.max(1e-3, x - v.min[i])) };
  if ('center' in v && ok(v.center) && ok(v.size)) return { min: v.center.map((x, i) => x - v.size[i] / 2), size: v.size.map((x) => Math.max(1e-3, x)) };
  throw new Error('particles volume must be {min:[x,y,z], max:[x,y,z]} or {center:[x,y,z], size:[w,h,d]} in metres');
}
/** The particle count for a kind in a volume. @param {string} kind @param {{ size: number[] }} vol @param {number} [density] */
export function particleCount(kind, vol, density = 1) {
  const k = /** @type {Record<string, any>} */ (PARTICLE_KINDS)[kind];
  if (!k) throw new Error(`particles kind must be one of ${PARTICLE_KIND_NAMES.join(', ')}, got ${JSON.stringify(kind)}`);
  return Math.max(1, Math.min(20000, Math.round((k.density * vol.size[0] * vol.size[1] * vol.size[2] / 1000) * Math.max(0, density))));
}

/**
 * @param {import('three').Object3D} parent
 * @param {ParticleOptions} opts
 * @returns {ParticleControl}
 */
export function createParticles(parent, opts) {
  const k = /** @type {Record<string, any>} */ (PARTICLE_KINDS)[opts?.kind];
  if (!k) throw new Error(`particles kind must be one of ${PARTICLE_KIND_NAMES.join(', ')}, got ${JSON.stringify(opts?.kind)}`);
  const vol = particleVolume(opts.volume);
  const n = opts.count !== undefined ? Math.max(1, Math.min(20000, Math.round(opts.count))) : particleCount(opts.kind, vol, opts.density ?? 1);
  const r = rng(opts.seed ?? 1), rand = new Float32Array(n * 4);
  for (let i = 0; i < n * 4; i++) rand[i] = r();
  const geo = new PlaneGeometry(1, 1);
  geo.setAttribute('aRand', new InstancedBufferAttribute(rand, 4));
  const sz = opts.size ?? 1;
  const windOf = (/** @type {number[] | undefined} */ d, /** @type {number | undefined} */ w) => new Vector3(...(d ?? [1, 0, 0.35])).setY(0).normalize().multiplyScalar(w ?? 1);
  const mat = new ShaderMaterial({
    uniforms: UniformsUtils.merge([UniformsLib.fog, {
      uTime: { value: 0 }, uMin: { value: new Vector3(...vol.min) }, uSize: { value: new Vector3(...vol.size) }, uWind: { value: windOf(opts.direction, opts.wind) },
      uFall: { value: k.fall }, uWander: { value: k.wander }, uDim: { value: [k.size[0] * sz, k.size[1] * sz] }, uSpin: { value: k.spin }, uStretch: { value: k.stretch },
      uLife: { value: k.life }, uColor: { value: new Color(opts.color ?? k.color) }, uAdd: { value: k.additive ? 1 : 0 },
    }]),
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: DoubleSide, fog: true,
    blending: k.additive ? AdditiveBlending : NormalBlending,
  });
  const mesh = new InstancedMesh(geo, mat, n);
  mesh.frustumCulled = false;
  mesh.name = `aa_particles_${opts.kind}`;
  parent.add(mesh);
  return {
    mesh, count: n,
    update(seconds) { if (Number.isFinite(seconds)) mat.uniforms.uTime.value = seconds; },
    setWind(o) { mat.uniforms.uWind.value.copy(windOf(o.direction, o.wind)); },
    dispose() { mesh.removeFromParent(); geo.dispose(); mat.dispose(); },
  };
}
