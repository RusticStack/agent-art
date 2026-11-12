// @ts-check
// Falling petals and leaves for Agent Art plants (package E5): one InstancedMesh of small quads moved in the
// vertex shader (no per-frame CPU work). Each particle starts at a point of a tree crown (the vertices of the
// plant_blossom_* / plant_leaf_* materials the exporter writes, instanced trees included), falls with the
// wind (the same default direction as the wind helper), flutters and spins, lies on the ground a moment and
// fades, then starts again from its crown. Deterministic: the same seed gives the same particles.
// The colour comes from the source material's name (plant_blossom_f2a2c4 -> #f2a2c4).
//
// Optional and separate: import it from '@rusticstack/agent-art-three/leaves'.
//   const leaves = createLeaves(scene, { tier: 'medium', kind: 'auto' });   // place.meta.scene?.leaves gives the options
//   each frame: leaves.update(clock.getElapsedTime());
//   leaves.dispose();                                                       // removes the mesh, frees it
import { InstancedMesh, PlaneGeometry, ShaderMaterial, InstancedBufferAttribute, Vector3, Matrix4, Color, DoubleSide, Box3, UniformsLib, UniformsUtils } from 'three';

/**
 * @typedef {object} LeavesOptions
 * @property {'low' | 'medium' | 'high'} [tier] Particle count 120 / 360 / 900 (times density). Default medium.
 * @property {number} [density] Scales the count (0..3). Default 1.
 * @property {'auto' | 'petals' | 'leaves'} [kind] Which crowns shed: auto = blossom crowns when there are any, else leaves.
 * @property {[number, number, number]} [direction] World wind direction. Default [1, 0, 0.35] (the wind helper's).
 * @property {number} [wind] Drift in metres per metre fallen. Default 0.6.
 * @property {number} [size] Particle size, metres. Default 0.07 (petals) / 0.1 (leaves).
 * @property {number} [seed] Default 1.
 * @property {number} [ground] World height they land on. Default the lowest point under root.
 * @property {{ min: number[], max: number[] }} [volume] F1: no crowns under root (or kind asks for none of them)? Particles start in this box (world metres) instead.
 * @property {string} [color] F1: '#rrggbb' for volume particles (default petal pink / leaf green).
 */
/**
 * @typedef {object} LeavesControl
 * @property {(seconds: number) => void} update Set the clock.
 * @property {number} count Particles.
 * @property {number} sources Crown points they start from.
 * @property {any} mesh The InstancedMesh (null when no crown was found).
 * @property {() => void} dispose Remove the mesh and free it.
 */

const VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec3 aOrigin; attribute vec4 aRand;
uniform float uTime; uniform float uGround; uniform vec3 uDir; uniform float uWind; uniform float uSize;
varying float vFade; varying float vShade;
void main() {
  float fall = max(0.5, aOrigin.y - uGround), life = 4.0 + fall * 0.9 + aRand.x * 3.0;
  float ph = fract(uTime / life + aRand.y), tf = ph * life, fallT = fall / 0.75;
  float k = min(tf / fallT, 1.0);
  vec3 p = aOrigin + uDir * (uWind * fall * k) + vec3(sin(tf * 2.1 + aRand.z * 6.0), 0.0, cos(tf * 1.7 + aRand.w * 6.0)) * 0.35 * k;
  p.y = mix(aOrigin.y, uGround + 0.01, k);
  float spin = tf * (2.0 + 3.0 * aRand.z) * (1.0 - k * 0.98);
  vec3 lp = position * uSize * (0.7 + 0.6 * aRand.w);
  float c = cos(spin), s = sin(spin), c2 = cos(spin * 0.7 + aRand.x * 3.0), s2 = sin(spin * 0.7 + aRand.x * 3.0);
  lp = vec3(lp.x * c - lp.y * s, lp.x * s + lp.y * c, lp.z);
  lp = k >= 1.0 ? vec3(lp.x, 0.0, lp.y) : vec3(lp.x, lp.y * c2, lp.y * s2);
  vFade = smoothstep(0.0, 0.04, ph) * (1.0 - smoothstep(0.8, 1.0, ph));
  vShade = 0.75 + 0.25 * abs(c2);
  vec4 mvPosition = modelViewMatrix * vec4(p + lp, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform vec3 uColor; varying float vFade; varying float vShade;
void main() {
  if (vFade < 0.02) discard;
  gl_FragColor = vec4(uColor * vShade, vFade);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;
const COUNT = { low: 120, medium: 360, high: 900 };
/** mulberry32 */
const rng = (/** @type {number} */ s) => () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/**
 * Petals or leaves falling from the tree crowns under root (the mesh is added to root).
 * @param {import('three').Object3D} root
 * @param {LeavesOptions} [opts]
 * @returns {LeavesControl}
 */
export function createLeaves(root, opts = {}) {
  root.updateMatrixWorld(true);
  /** @type {{ kind: string, hex: string, pts: Vector3[] }[]} */
  const found = [];
  const m4 = new Matrix4(), w4 = new Matrix4(), v = new Vector3();
  root.traverse((o) => {
    const mesh = /** @type {any} */ (o);
    if (!mesh.isMesh || mesh.userData?.aaLeaves) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const g = mesh.geometry, pos = g.attributes.position;
    if (!pos) return;
    mats.forEach((/** @type {any} */ mat, /** @type {number} */ mi) => {
      const mm = /^plant_(blossom|leaf)_([0-9a-f]{6})/i.exec(mat?.name ?? '');
      if (!mm) return;
      const groups = Array.isArray(mesh.material) ? g.groups.filter((/** @type {any} */ gr) => gr.materialIndex === mi) : [{ start: 0, count: g.index ? g.index.count : pos.count }];
      const idx = new Set();
      for (const gr of groups) for (let i = gr.start; i < gr.start + gr.count; i += 7) idx.add(g.index ? g.index.getX(i) : i);
      const pts = [];
      const insts = mesh.isInstancedMesh ? mesh.count : 1;
      for (let k = 0; k < insts; k++) {
        if (mesh.isInstancedMesh) { mesh.getMatrixAt(k, m4); w4.multiplyMatrices(mesh.matrixWorld, m4); } else w4.copy(mesh.matrixWorld);
        for (const i of idx) pts.push(v.fromBufferAttribute(pos, i).applyMatrix4(w4).clone());
      }
      found.push({ kind: mm[1].toLowerCase(), hex: mm[2], pts });
    });
  });
  const want = opts.kind ?? 'auto';
  const kind = want === 'petals' ? 'blossom' : want === 'leaves' ? 'leaf' : found.some((f) => f.kind === 'blossom') ? 'blossom' : 'leaf';
  const src = found.filter((f) => f.kind === kind);
  const pts = src.flatMap((f) => f.pts);
  if (!pts.length && opts.volume) {
    // F1: no crown to shed from: start from points in the given box
    const rv = rng((opts.seed ?? 1) + 7), lo = opts.volume.min, hi = opts.volume.max;
    for (let i = 0; i < 256; i++) pts.push(new Vector3(lo[0] + rv() * (hi[0] - lo[0]), lo[1] + rv() * (hi[1] - lo[1]), lo[2] + rv() * (hi[2] - lo[2])));
  }
  if (!pts.length) return { update() {}, count: 0, sources: 0, mesh: null, dispose() {} };
  const r = rng(opts.seed ?? 1);
  const n = Math.max(1, Math.round((COUNT[opts.tier ?? 'medium'] ?? COUNT.medium) * Math.max(0, Math.min(3, opts.density ?? 1))));
  const origin = new Float32Array(n * 3), rand = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const p = pts[Math.floor(r() * pts.length)];
    origin.set([p.x + (r() - 0.5) * 0.4, p.y - r() * 0.3, p.z + (r() - 0.5) * 0.4], i * 3);
    rand.set([r(), r(), r(), r()], i * 4);
  }
  const ground = opts.ground ?? (src.length ? new Box3().setFromObject(root).min.y : opts.volume ? opts.volume.min[1] : 0);
  const geo = new PlaneGeometry(1, kind === 'blossom' ? 0.8 : 0.55);
  geo.setAttribute('aOrigin', new InstancedBufferAttribute(origin, 3));
  geo.setAttribute('aRand', new InstancedBufferAttribute(rand, 4));
  const d = new Vector3(...(opts.direction ?? [1, 0, 0.35])).setY(0).normalize();
  const mat = new ShaderMaterial({
    uniforms: UniformsUtils.merge([UniformsLib.fog, { uTime: { value: 0 }, uGround: { value: ground }, uDir: { value: d }, uWind: { value: opts.wind ?? 0.6 }, uSize: { value: opts.size ?? (kind === 'blossom' ? 0.07 : 0.1) }, uColor: { value: new Color(opts.color ?? (src[0] ? `#${src[0].hex}` : kind === 'blossom' ? '#f2a2c4' : '#7a8a3a')) } }]),
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: DoubleSide, fog: true,
  });
  const mesh = new InstancedMesh(geo, mat, n);
  mesh.frustumCulled = false; // positions come from the shader
  mesh.name = 'aa_leaves';
  mesh.userData.aaLeaves = true;
  root.add(mesh);
  return {
    update(seconds) { if (Number.isFinite(seconds)) mat.uniforms.uTime.value = seconds; }, // (NaN / Infinity keep the last frame)
    count: n,
    sources: pts.length,
    mesh,
    dispose() { mesh.removeFromParent(); geo.dispose(); mat.dispose(); },
  };
}
