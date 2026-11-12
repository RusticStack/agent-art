// @ts-check
// The far view of a place (package E7): cloud banks on the cloud sea and between the platforms, tall low-poly cumulus near
// the horizon, a skyline of distant floating platforms and glass towers in the place's design language (instanced, a few
// hundred triangles each, lit windows and beacons after dark), and sparse traffic lights circling on lanes. Everything is
// real geometry at its true distance (parallax is correct from any camera), faded into the sky behind it by distance haze.
//
//   const vista = createVista(scene, env, { ...place.meta.scene?.vista, tier: 'medium' });   // env: createEnvironment(..) or a preset / null
//   loop: vista.update(dt); env.update(dt, camera); render
//   vista.dispose();   // the scene is as it was
//
// Render order: every vista mesh is opaque and writes depth, so it is drawn in three's opaque pass and never sorts against
// the place's glass, water or plants. The only transparent piece is the traffic and beacon points: additive, depth-tested,
// no depth write, so their order among other transparent objects does not change the picture.
// Layout and checks are plain data in vistapresets.js (the tool lays out with the same code).
import { AdditiveBlending, Box3, BufferAttribute, BufferGeometry, Color, Euler, Group, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4, Points, Quaternion, ShaderMaterial, Vector2, Vector3 } from 'three';
import { resolveEnvironment } from './envpresets.js';
import { sunVector } from './sun.js';
import { VISTA_KINDS, resolveVista, vistaDefaults, vistaLayout, vistaNearest, vistaRandom, vistaTier } from './vistapresets.js';

/** @typedef {import('./vistapresets.js').VistaParams} VistaParams */
/** @typedef {import('./vistapresets.js').VistaLayout} VistaLayout */
/** @typedef {import('./vistapresets.js').VistaTier} VistaTier */
/** @typedef {import('./envpresets.js').EnvParams} EnvParams */
/**
 * @typedef {object} VistaOptions
 * @property {number} [seed] @property {number} [clear] @property {boolean | Record<string, any>} [clouds]
 * @property {boolean | Record<string, any>} [skyline] @property {boolean | Record<string, any>} [traffic] The vista description (vistapresets.js).
 * @property {VistaTier} [tier] low | medium (default) | high: how many clouds, structures and lights, cloud detail.
 * @property {Box3 | import('three').Object3D | { min: number[], max: number[] }} [bounds] The place (nothing of the vista comes inside it
 *   grown by `clear`). Default: the box of the scene's own content (helpers and the environment left out).
 * @property {number} [time] Starting time in seconds (deterministic previews pass 0). Default 0.
 */
/**
 * @typedef {object} Vista
 * @property {VistaParams} params The resolved description (lights follow the environment when not given).
 * @property {VistaLayout} layout Where everything stands (world metres).
 * @property {VistaTier} tier
 * @property {Group} group Everything the vista adds (one child of the scene).
 * @property {(dt?: number) => void} update Advance the drift, the traffic and the beacons by dt seconds; picks up a changed environment (env.set()).
 * @property {() => { tier: VistaTier, drawCalls: number, triangles: number, skyline: number, beacons: number, clouds: number, traffic: number, lights: number, reach: number }} info
 *   reach: the farthest point from the place's centre (m): the camera's far plane should pass it.
 * @property {() => void} dispose Take the vista off the scene and free it.
 */

const ROLE = { base: 0, secondary: 1, accent: 2, glass: 3 };

// ---------- shared GLSL: the sky gradient behind a point (the environment's sky formula), so far things fade into it ----------
const SKY_PARS = /* glsl */ `
uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uGround; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uSunGlow;
uniform vec3 uHaze; uniform float uHazeDensity;
vec3 aaSky(vec3 d) {
  float h = d.y;
  vec3 col = h >= 0.0 ? mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55)) : mix(uHorizon, uGround, smoothstep(0.0, 0.22, -h));
  float cs = max(dot(d, uSunDir), 0.0);
  float above = smoothstep(-0.06, 0.02, uSunDir.y);
  return col + uSunColor * uSunGlow * above * (0.22 * pow(cs, 5.0) + 0.5 * pow(cs, 48.0)) * (1.0 - 0.5 * smoothstep(0.0, 0.6, h));
}
/** fade a colour toward the sky behind it with the distance d (m); k scales the haze density */
vec3 aaFar(vec3 col, vec3 dir, float d, float k) {
  float f = 1.0 - exp(-uHazeDensity * k * d);
  return mix(col, mix(aaSky(dir), uHaze, 0.25), f);
}`;

const LIGHT_PARS = /* glsl */ `
uniform vec3 uLightDir; uniform float uSunI; uniform vec3 uAmbSky; uniform vec3 uAmbGround; uniform float uAmbI; uniform float uLights; uniform float uTime;`;

/**
 * The tone a district's windows are lit in: the project's window (emissive) colour, and four districts leaning toward its accent or
 * glass colour (same brightness), so a dusk skyline is not one warm colour. District 0 is the plain window colour.
 * @param {{ window: string, accent: string, glass: string }} c @param {number} k @returns {[number, number, number]}
 */
export function districtWindow(c, k) {
  const base = new Color(c.window), lum = (/** @type {Color} */ q) => 0.2126 * q.r + 0.7152 * q.g + 0.0722 * q.b;
  const [role, amount] = DISTRICT_TONES[((k % 5) + 5) % 5];
  const out = role ? base.clone().lerp(new Color(c[role]), amount) : base.clone();
  const m = Math.max(0.7, Math.min(1.6, lum(base) / Math.max(1e-4, lum(out))));
  return [out.r * m, out.g * m, out.b * m];
}
/** @type {[('accent' | 'glass' | null), number][]} */
const DISTRICT_TONES = [[null, 0], ['accent', 0.5], ['glass', 0.7], ['accent', 0.9], ['glass', 0.35]];

const SKYLINE_VERTEX = /* glsl */ `
attribute vec3 aColor; attribute float aGlow; attribute vec3 aShape; attribute vec3 aWin;
varying vec3 vWin; varying vec3 vColor; varying float vGlow; varying vec3 vWorld; varying vec3 vNormalW; varying vec3 vLocal; varying vec3 vInst;
void main() {
  mat4 im = instanceMatrix;
  // each structure's own proportions (aShape: height stretch above the deck, plan stretch x, z), so no two read as copies
  float k = position.y > 0.0 ? aShape.x : 1.0;
  vec3 st = vec3(aShape.y, k, aShape.z);
  vec3 p = position * st;
  vec4 w = modelMatrix * im * vec4(p, 1.0);
  vWorld = w.xyz;
  vNormalW = normalize(mat3(modelMatrix) * mat3(im) * (normal / st));
  vLocal = p * length(im[0].xyz);
  #ifdef USE_INSTANCING_COLOR
    vInst = instanceColor;
  #else
    vInst = vec3(0.5);
  #endif
  vColor = aColor * (0.93 + 0.14 * vInst.r);
  vGlow = aGlow;
  vWin = aWin;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const SKYLINE_FRAGMENT = /* glsl */ `
${SKY_PARS}
${LIGHT_PARS}
varying vec3 vWin; varying vec3 vColor; varying float vGlow; varying vec3 vWorld; varying vec3 vNormalW; varying vec3 vLocal; varying vec3 vInst;
float aaHash3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
void main() {
  vec3 n = normalize(vNormalW);
  vec3 toEye = cameraPosition - vWorld; float d = length(toEye); vec3 V = toEye / d;
  vec3 amb = mix(uAmbGround, uAmbSky, n.y * 0.5 + 0.5) * uAmbI;
  vec3 col = vColor * (amb + uSunColor * uSunI * max(dot(n, uLightDir), 0.0));
  float win = 0.0;
  if (vGlow > 0.5 && vGlow < 1.5) {
    // glass: the sky it faces, and lit windows after dark (averaged where a window is smaller than a pixel)
    col = mix(col, aaSky(reflect(-V, n)) * 0.85, 0.5);
    float fl = vLocal.y / 3.6;
    float a = atan(vLocal.z, vLocal.x) * 4.0;
    float on = step(1.0 - vInst.g, aaHash3(vec3(floor(fl), floor(a), vInst.b * 113.0)));
    float band = step(0.22, fract(fl)) * step(fract(fl), 0.82);
    win = mix(on * band, vInst.g * 0.6, clamp(fwidth(fl) * 1.2, 0.0, 1.0));
  }
  col = aaFar(col, -V, d, 1.0);
  col += win * vWin * uLights * 2.4 * exp(-uHazeDensity * 0.45 * d);
  if (vGlow > 1.5) col += vColor * uLights * 1.1 * exp(-uHazeDensity * 0.45 * d);   // accent bands glow at dusk and night
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const CLOUD_VERTEX = /* glsl */ `
attribute float aShade;
varying vec3 vWorld; varying vec3 vNormalW; varying float vShade;
void main() {
  mat4 im = instanceMatrix;
  vec4 w = modelMatrix * im * vec4(position, 1.0);
  vWorld = w.xyz;
  vec3 sc = vec3(length(im[0].xyz), length(im[1].xyz), length(im[2].xyz));
  vNormalW = normalize(mat3(modelMatrix) * mat3(im) * (normal / (sc * sc)));   // a non-uniform scale: R S n / S^2 = R n / S
  vShade = aShade;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const CLOUD_FRAGMENT = /* glsl */ `
${SKY_PARS}
${LIGHT_PARS}
uniform vec3 uLit; uniform vec3 uShade; uniform float uRim; uniform vec3 uSea; uniform float uSeaFade; uniform float uNight;
varying vec3 vWorld; varying vec3 vNormalW; varying float vShade;
void main() {
  vec3 n = normalize(vNormalW);
  vec3 toEye = cameraPosition - vWorld; float d = length(toEye); vec3 V = toEye / d;
  // soft wrap lighting, darker toward the base, a silver lining toward the sun at the edges
  float wrap = clamp((dot(n, uLightDir) + 0.6) / 1.6, 0.0, 1.0);
  float t = clamp(wrap * 0.65 + vShade * 0.5 - 0.08, 0.0, 1.0);
  vec3 col = mix(uShade, uLit, t) * (0.78 + 0.22 * uAmbI);
  float rim = 1.0 - abs(dot(n, V));
  float fw = pow(max(dot(-V, uSunDir), 0.0), 6.0);
  float above = smoothstep(-0.06, 0.04, uSunDir.y);
  col += uSunColor * uSunGlow * above * rim * rim * (0.12 + 0.9 * fw) * 0.6;
  col += uSunColor * uNight * rim * rim * 0.35;   // moonlit rims at night
  // the base melts into the cloud sea it sits in (no contact line), the edges into the sky behind them, then haze
  col = mix(uSea, col, smoothstep(0.0, uSeaFade, vShade));
  vec3 sky = aaSky(-V);
  col = mix(col, sky, pow(rim, 1.8) * uRim);
  col = aaFar(col, -V, d, 0.8);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const POINTS_VERTEX = /* glsl */ `
${LIGHT_PARS}
uniform float uHazeDensity; uniform vec2 uCentre; uniform float uPx; uniform float uSize; uniform vec2 uRes;
attribute vec4 aLane; attribute float aPhase; attribute vec3 aCol; attribute float aKind;
varying vec3 vCol; varying vec2 vDir; varying float vKind;
vec3 lanePos(float a) { return vec3(uCentre.x + cos(a) * aLane.x, aLane.y + aLane.z * sin(a * 3.0 + aPhase * 5.0), uCentre.y + sin(a) * aLane.x); }
void main() {
  vec3 p = position;
  float i;
  vDir = vec2(1.0, 0.0);
  if (aKind < 0.5) {
    float a = aPhase + aLane.w * uTime;
    p = lanePos(a);
    // a short streak along the lane on screen: the direction of travel, projected
    vec4 c0 = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    vec4 c1 = projectionMatrix * modelViewMatrix * vec4(lanePos(a + sign(aLane.w) * 8.0 / max(aLane.x, 1.0)), 1.0);
    vec2 s = (c1.xy / max(c1.w, 1e-3) - c0.xy / max(c0.w, 1e-3)) * uRes;
    vDir = length(s) > 1e-4 ? normalize(s) : vec2(1.0, 0.0);
    i = mix(0.6, 1.0, uLights);
  } else {
    i = step(fract(uTime * 0.55 + aPhase), 0.5) * mix(0.2, 1.0, uLights);   // beacons blink
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float d = max(1.0, -mv.z);
  gl_PointSize = aKind > 0.5 ? clamp(uSize * uPx / d, 2.5, 6.0) : clamp(3.0 * uSize * uPx / d, 6.0, 14.0);
  vKind = aKind;
  vCol = aCol * i * exp(-uHazeDensity * 0.5 * d);
  gl_Position = projectionMatrix * mv;
}`;

const POINTS_FRAGMENT = /* glsl */ `
varying vec3 vCol; varying vec2 vDir; varying float vKind;
void main() {
  vec2 c = (gl_PointCoord - 0.5) * 2.0;
  c.y = -c.y;
  float a;
  if (vKind > 0.5) { float r = length(c); a = 1.0 - smoothstep(0.0, 1.0, r); a *= a; }
  else {
    // traffic: a streak (head bright, tail fading) along the direction of travel; nothing like a round star
    float along = dot(c, vDir), across = dot(c, vec2(-vDir.y, vDir.x));
    a = exp(-across * across / 0.02) * smoothstep(-1.0, 0.2, along) * (1.0 - smoothstep(0.55, 0.95, along));
  }
  gl_FragColor = vec4(vCol * 2.2, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// ---------- low-poly geometry ----------
/** Triangles with flat normals, a role colour and a glow class per vertex. */
class Builder {
  constructor() {
    /** @type {number[]} */ this.p = [];
    /** @type {number[]} */ this.c = [];
    /** @type {number[]} */ this.g = [];
  }
  /**
   * One triangle, turned so its normal points along `out` (when given).
   * @param {number[]} a @param {number[]} b @param {number[]} c @param {number[]} col @param {number} glow @param {number[]} [out]
   */
  tri(a, b, c, col, glow, out) {
    if (out) {
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0) [b, c] = [c, b];
    }
    for (const q of [a, b, c]) { this.p.push(q[0], q[1], q[2]); this.c.push(col[0], col[1], col[2]); this.g.push(glow); }
  }
  /** @param {number[]} a @param {number[]} b @param {number[]} c @param {number[]} d @param {number[]} col @param {number} glow @param {number[]} out */
  quad(a, b, c, d, col, glow, out) { this.tri(a, b, c, col, glow, out); this.tri(a, c, d, col, glow, out); }
  /**
   * A frustum on the y axis (or offset to x, z): sides faceted, optional caps.
   * @param {{ x?: number, z?: number, r0: number, r1: number, y0: number, y1: number, sides: number, col: number[], glow?: number, top?: boolean, bottom?: boolean, rot?: number }} o
   */
  prism(o) {
    const { x = 0, z = 0, r0, r1, y0, y1, sides, col, glow = 0, top = true, bottom = true, rot = 0 } = o;
    const at = (/** @type {number} */ r, /** @type {number} */ y, /** @type {number} */ i) => { const a = rot + (i / sides) * Math.PI * 2; return [x + Math.cos(a) * r, y, z + Math.sin(a) * r]; };
    for (let i = 0; i < sides; i++) {
      const b0 = at(r0, y0, i), b1 = at(r0, y0, i + 1), t0 = at(r1, y1, i), t1 = at(r1, y1, i + 1);
      const m = (i + 0.5) / sides * Math.PI * 2 + rot, out = [Math.cos(m), (r0 - r1) / Math.max(1e-3, y1 - y0) * 0.5, Math.sin(m)];
      this.quad(b0, b1, t1, t0, col, glow, out);
      if (top && r1 > 0) this.tri([x, y1, z], t0, t1, col, glow, [0, 1, 0]);
      if (bottom && r0 > 0) this.tri([x, y0, z], b0, b1, col, glow, [0, -1, 0]);
    }
  }
  /** An axis box turned by yaw (rad) about its centre. @param {number[]} c @param {number[]} size @param {number} yaw @param {number[]} col @param {number} [glow] */
  box(c, size, yaw, col, glow = 0) {
    const [w, h, d] = size.map((v) => v / 2), cy = Math.cos(yaw), sy = Math.sin(yaw);
    const P = (/** @type {number} */ dx, /** @type {number} */ dy, /** @type {number} */ dz) => [c[0] + dx * cy - dz * sy, c[1] + dy, c[2] + dx * sy + dz * cy];
    /** @type {[number[], number[][]][]} */
    const faces = [[[1, 0, 0], [[w, -h, -d], [w, h, -d], [w, h, d], [w, -h, d]]], [[-1, 0, 0], [[-w, -h, -d], [-w, -h, d], [-w, h, d], [-w, h, -d]]], [[0, 1, 0], [[-w, h, -d], [-w, h, d], [w, h, d], [w, h, -d]]], [[0, -1, 0], [[-w, -h, -d], [w, -h, -d], [w, -h, d], [-w, -h, d]]], [[0, 0, 1], [[-w, -h, d], [w, -h, d], [w, h, d], [-w, h, d]]], [[0, 0, -1], [[-w, -h, -d], [-w, h, -d], [w, h, -d], [w, -h, -d]]]];
    for (const [n, q] of faces) {
      const o = [n[0] * cy - n[2] * sy, n[1], n[0] * sy + n[2] * cy];
      const [a, b, cc, dd] = q.map((v) => P(v[0], v[1], v[2]));
      this.quad(a, b, cc, dd, col, glow, o);
    }
  }
  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.p), 3));
    g.setAttribute('aColor', new BufferAttribute(new Float32Array(this.c), 3));
    g.setAttribute('aGlow', new BufferAttribute(new Float32Array(this.g), 1));
    g.computeVertexNormals();   // non-indexed: each triangle keeps its own (flat) normal
    return g;
  }
}

/**
 * A deck with a soft rim, an accent band inset under its lip and a short faceted keel with a lit ring: the floating
 * platform every structure stands on. Accents are inset or proud by at least 4 % of the structure's scale (never
 * coplanar, so no depth fighting at a kilometre). @param {Builder} B @param {number[][]} C @param {number} r @param {number} depth
 */
function deck(B, C, r, depth) {
  const k = depth / 0.42;
  B.prism({ r0: r * 0.96, r1: r, y0: -0.07, y1: 0, sides: 16, col: C[ROLE.base] });
  B.prism({ r0: r * 0.9, r1: r * 0.9, y0: -0.12, y1: -0.07, sides: 16, col: C[ROLE.accent], glow: 2, top: false, bottom: false });
  B.prism({ r0: r * 0.52, r1: r * 0.86, y0: -0.12 - 0.14 * k, y1: -0.12, sides: 8, col: C[ROLE.secondary], top: false, rot: Math.PI / 8 });
  B.prism({ r0: r * 0.47, r1: r * 0.47, y0: -0.15 - 0.14 * k, y1: -0.12 - 0.14 * k, sides: 8, col: C[ROLE.accent], glow: 2, top: false, bottom: false, rot: Math.PI / 8 });
  B.prism({ r0: r * 0.1, r1: r * 0.47, y0: -depth, y1: -0.15 - 0.14 * k, sides: 8, col: C[ROLE.secondary], top: false, rot: Math.PI / 8 });
}
/** A glass shaft with white fins and a crown. @param {Builder} B @param {number[][]} C @param {number} x @param {number} z @param {number} r @param {number} y0 @param {number} y1 @param {number} [mast] */
function shaft(B, C, x, z, r, y0, y1, mast = 0) {
  B.prism({ x, z, r0: r, r1: r * 0.82, y0, y1, sides: 8, col: C[ROLE.glass], glow: 1, rot: Math.PI / 8 });
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 8;
    const rr = r * 0.95;
    B.box([x + Math.cos(a) * rr, (y0 + y1) / 2, z + Math.sin(a) * rr], [r * 0.16, y1 - y0, r * 0.26], -a, C[ROLE.base]);
  }
  B.prism({ x, z, r0: r * 1.2, r1: r * 1.15, y0: y1, y1: y1 + 0.12, sides: 8, col: C[ROLE.base], rot: Math.PI / 8 });
  B.prism({ x, z, r0: r * 1.1, r1: r * 1.1, y0: y1 + 0.12, y1: y1 + 0.17, sides: 8, col: C[ROLE.accent], glow: 2, rot: Math.PI / 8, top: false, bottom: false });
  B.prism({ x, z, r0: r * 0.95, r1: r * 0.55, y0: y1 + 0.12, y1: y1 + 0.3, sides: 8, col: C[ROLE.base], rot: Math.PI / 8 });
  if (mast) B.prism({ x, z, r0: r * 0.06, r1: r * 0.03, y0: y1 + 0.3, y1: y1 + 0.3 + mast, sides: 4, col: C[ROLE.secondary] });
}
/** The structure kinds (VISTA_KINDS): unit size, built once per vista. @param {string} kind @param {number[][]} C */
function kindGeometry(kind, C) {
  const B = new Builder();
  if (kind === 'platform') {
    deck(B, C, 1, 0.42);
    B.box([0.3, 0.07, -0.15], [0.42, 0.14, 0.26], 0.3, C[ROLE.base]);
    B.box([0.3, 0.06, -0.15], [0.36, 0.09, 0.34], 0.3, C[ROLE.glass], 1);
    B.box([-0.35, 0.1, 0.25], [0.3, 0.2, 0.3], -0.2, C[ROLE.base]);
    B.prism({ x: -0.25, z: -0.45, r0: 0.18, r1: 0.05, y0: 0, y1: 0.3, sides: 6, col: C[ROLE.base] });
    B.prism({ x: 0.45, z: 0.4, r0: 0.12, r1: 0.12, y0: 0, y1: 0.05, sides: 8, col: C[ROLE.accent], glow: 2, bottom: false });
  } else if (kind === 'canopy') {
    deck(B, C, 1, 0.42);
    // a sweeping roof: a curved shell over a third of the deck, white on top, accent below, on three columns
    const seg = 10, top = C[ROLE.base], under = C[ROLE.accent];
    const pt = (/** @type {number} */ t, /** @type {number} */ u) => { const a = -1.2 + 2.4 * t, r = 0.3 + 0.55 * u; return [Math.cos(a) * r, 0.42 + 0.2 * Math.sin(Math.PI * t) - 0.12 * u, Math.sin(a) * r]; };
    for (let i = 0; i < seg; i++) for (let j = 0; j < 2; j++) {
      const t0 = i / seg, t1 = (i + 1) / seg, u0 = j / 2, u1 = (j + 1) / 2;
      const a = pt(t0, u0), b = pt(t1, u0), c = pt(t1, u1), d = pt(t0, u1);
      B.quad(a, b, c, d, top, 0, [0, 1, 0]);
      const dn = (/** @type {number[]} */ p) => [p[0], p[1] - 0.04, p[2]];
      B.quad(dn(a), dn(b), dn(c), dn(d), under, 2, [0, -1, 0]);
    }
    for (const t of [0.15, 0.5, 0.85]) { const p = pt(t, 1); B.prism({ x: p[0], z: p[2], r0: 0.025, r1: 0.02, y0: 0, y1: p[1], sides: 5, col: C[ROLE.base] }); }
    B.prism({ x: -0.35, z: 0, r0: 0.26, r1: 0.22, y0: 0, y1: 0.28, sides: 8, col: C[ROLE.glass], glow: 1 });
    B.prism({ x: -0.35, z: 0, r0: 0.28, r1: 0.25, y0: 0.28, y1: 0.33, sides: 8, col: C[ROLE.base] });
  } else if (kind === 'tower') {
    deck(B, C, 1, 0.42);
    B.prism({ r0: 0.55, r1: 0.5, y0: 0, y1: 0.24, sides: 8, col: C[ROLE.base], rot: Math.PI / 8, bottom: false });
    shaft(B, C, 0, 0, 0.3, 0.24, 4.0, 0.3);
  } else if (kind === 'twin') {
    deck(B, C, 1, 0.42);
    B.prism({ r0: 0.75, r1: 0.7, y0: 0, y1: 0.18, sides: 10, col: C[ROLE.base], bottom: false });
    shaft(B, C, 0.42, 0, 0.21, 0.18, 2.95, 0.05);
    shaft(B, C, -0.4, 0, 0.18, 0.18, 2.1, 0.05);
    B.box([0.01, 1.62, 0], [0.5, 0.1, 0.12], 0, C[ROLE.base]);
    B.box([0.01, 1.62, 0], [0.44, 0.05, 0.18], 0, C[ROLE.accent], 2);
  } else {
    deck(B, C, 0.62, 0.3);
    B.prism({ r0: 0.15, r1: 0.1, y0: 0, y1: 3.6, sides: 6, col: C[ROLE.glass], glow: 1 });
    for (const y of [2.0, 3.6]) { B.prism({ r0: 0.32, r1: 0.3, y0: y, y1: y + 0.06, sides: 12, col: C[ROLE.base] }); B.prism({ r0: 0.26, r1: 0.26, y0: y - 0.05, y1: y, sides: 12, col: C[ROLE.accent], glow: 2, top: false, bottom: false }); }
    B.prism({ r0: 0.1, r1: 0.012, y0: 3.6, y1: 6.2, sides: 6, col: C[ROLE.base] });
  }
  return B.geometry();
}

/**
 * A cloud template in a unit box (x, z in -0.5..0.5, y 0..1, flat base): overlapping squashed icospheres with smooth
 * normals (soft shading on a faceted outline). aShade = height (darker base, lit tops).
 * @param {'bank' | 'cumulus'} kind @param {number} blobs @param {number} detail @param {() => number} r
 */
function cloudGeometry(kind, blobs, detail, r) {
  const ico = new IcosahedronGeometry(1, detail), src = /** @type {Float32Array} */ (ico.attributes.position.array);
  /** @type {number[][]} */ const list = [];
  if (kind === 'bank') {
    // a low mound of many small overlapping lobes, highest in the middle: half of it sits in the cloud sea
    for (let i = 0; i < blobs; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.36;
      const x = Math.cos(a) * d, z = Math.sin(a) * d * 0.8, mid = 1 - d / 0.4;
      list.push([x, 0.3 + 0.12 * mid, z, 0.1 + 0.07 * r(), 0.32 + 0.3 * mid * (0.6 + 0.4 * r()), 0.12 + 0.08 * r()]);
    }
  } else {
    // a towering cumulus: a broad base, narrowing lobes stacked up to a rounded crown
    const rows = 4, per = Math.max(2, Math.round(blobs / 2));
    for (let row = 0; row < rows; row++) {
      const n = Math.max(1, per - row), w = 0.62 - row * 0.14;
      for (let i = 0; i < n; i++) {
        const x = n > 1 ? -w / 2 + (w * i) / (n - 1) : 0;
        list.push([x + (r() - 0.5) * 0.08, 0.1 + row * 0.22, (r() - 0.5) * 0.3, 0.17 - row * 0.022 + 0.04 * r(), 0.2 + 0.05 * r(), 0.26 - row * 0.04]);
      }
    }
  }
  // a low-frequency wobble on every lobe breaks the round icosphere outline
  const ph = [r() * 6.28, r() * 6.28, r() * 6.28];
  const wob = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => 1 + 0.14 * Math.sin(9 * x + ph[0]) * Math.sin(7 * z + ph[1]) + 0.08 * Math.sin(13 * y + 5 * x + ph[2]);
  const p = [], n = [], s = [];
  for (const [cx, cy, cz, rx, ry, rz] of list) {
    for (let k = 0; k < src.length; k += 3) {
      const vx = src[k], vy = src[k + 1], vz = src[k + 2];
      const f = wob(cx + vx * rx, cy + vy * ry, cz + vz * rz);
      let y = cy + vy * ry * f;
      let nx = vx / rx, ny = vy / ry, nz = vz / rz;
      if (y < 0) { y = 0; nx *= 0.3; nz *= 0.3; ny = -1; }   // the flat base
      const l = Math.hypot(nx, ny, nz) || 1;
      p.push(cx + vx * rx * f, y, cz + vz * rz * f);
      n.push(nx / l, ny / l, nz / l);
      s.push(Math.min(1, y));
    }
  }
  ico.dispose();
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(n), 3));
  g.setAttribute('aShade', new BufferAttribute(new Float32Array(s), 1));
  return g;
}

/** Linear rgb of a '#rrggbb'. @param {string} hex */
const lin = (hex) => { const c = new Color(hex); return [c.r, c.g, c.b]; };

/**
 * Put a vista around a place.
 * @param {import('three').Scene} scene
 * @param {import('./environment.js').Environment | EnvParams | string | Record<string, any> | null} [env] The environment it sits in:
 *   createEnvironment()'s object (the vista shares its sky, sun and haze and follows env.set()), or a preset name / parameters
 *   (resolveEnvironment input), or nothing ('noon' colours and light).
 * @param {VistaOptions} [options]
 * @returns {Vista}
 */
export function createVista(scene, env = null, options = {}) {
  if (!scene || !(/** @type {any} */ (scene).isObject3D)) throw new Error('createVista(scene, env, options): scene must be a three.js Scene');
  const { tier: tierName = 'medium', bounds: boundsIn, time: t0 = 0, ...desc } = options || {};
  const known = ['seed', 'clear', 'clouds', 'skyline', 'traffic', 'tier', 'bounds', 'time'];
  for (const k of Object.keys(desc)) if (!known.includes(k)) { const near = vistaNearest(k, known); throw new Error(`createVista has no option "${k}"${near ? ` (did you mean "${near}"?)` : ''}; options: ${known.join(', ')}`); }
  const T = vistaTier(tierName);  const live = env && typeof env === 'object' && 'params' in env && 'sky' in env ? /** @type {import('./environment.js').Environment} */ (env) : null;
  /** @returns {EnvParams} */
  const envParams = () => (live ? live.params : env && typeof env === 'object' && 'sky' in env && 'sun' in env && 'name' in env ? /** @type {EnvParams} */ (env) : resolveEnvironment(/** @type {any} */ (env ?? 'noon')));
  let P = envParams();
  const params = resolveVista(desc, P);
  const lightsGiven = !!(desc.skyline && typeof desc.skyline === 'object' && /** @type {any} */ (desc.skyline).lights !== undefined && /** @type {any} */ (desc.skyline).lights !== 'auto');

  // the place's box: given, or what the scene holds (the environment, helpers and other vistas left out)
  const box = new Box3();
  if (boundsIn && /** @type {any} */ (boundsIn).isBox3) box.copy(/** @type {Box3} */ (boundsIn));
  else if (boundsIn && /** @type {any} */ (boundsIn).isObject3D) box.setFromObject(/** @type {import('three').Object3D} */ (boundsIn));
  else if (boundsIn && Array.isArray(/** @type {any} */ (boundsIn).min)) box.set(new Vector3(.../** @type {any} */ (boundsIn).min), new Vector3(.../** @type {any} */ (boundsIn).max));
  else if (boundsIn !== undefined) throw new Error('createVista: bounds must be a Box3, an Object3D or { min: [x, y, z], max: [x, y, z] }');
  else for (const o of scene.children) if (!o.userData.helper && !o.userData.vista && (!live || o !== live.group)) box.expandByObject(o);
  if (box.isEmpty()) box.set(new Vector3(), new Vector3());
  const layout = vistaLayout(params, { min: box.min.toArray(), max: box.max.toArray() }, { tier: tierName, seaY: P.cloud_sea.height });

  const group = new Group();
  group.name = 'agent-art vista';
  group.userData.vista = true;
  // helper: the environment's shadowCasters / track() and the scene measurements leave every vista object alone
  group.userData.helper = true;

  // uniforms: the sky's own (shared with the environment's dome when there is one, so env.set() reaches the vista)
  const skyU = live ? /** @type {any} */ (live.sky.material).uniforms : {
    uZenith: { value: new Color() }, uHorizon: { value: new Color() }, uGround: { value: new Color() }, uSunDir: { value: new Vector3(0, 1, 0) }, uSunColor: { value: new Color() }, uSunGlow: { value: 0 },
  };
  const common = {
    uZenith: skyU.uZenith, uHorizon: skyU.uHorizon, uGround: skyU.uGround, uSunDir: skyU.uSunDir, uSunColor: skyU.uSunColor, uSunGlow: skyU.uSunGlow,
    uHaze: { value: new Color() }, uHazeDensity: { value: 0 },
    uLightDir: { value: new Vector3(0, 1, 0) }, uSunI: { value: 1 }, uAmbSky: { value: new Color() }, uAmbGround: { value: new Color() }, uAmbI: { value: 0.5 },
    uLights: { value: params.skyline.lights }, uTime: { value: t0 },
  };
  const V = new Vector3();
  /** Copy the environment's colours and light into the uniforms (on creation and when the environment changed). */
  const sync = () => {
    const p = P;
    if (!live) {
      skyU.uZenith.value.set(p.sky.zenith); skyU.uHorizon.value.set(p.sky.horizon); skyU.uGround.value.set(p.sky.ground);
      if (p.cloud_sea.on) skyU.uGround.value.lerp(new Color(p.cloud_sea.shade).lerp(new Color(p.cloud_sea.color), 0.5), 0.6);
      const sv = sunVector(p.sun.azimuth, p.sun.elevation);
      skyU.uSunDir.value.set(sv.x, sv.y, sv.z).normalize();
      skyU.uSunColor.value.set(p.sun.color); skyU.uSunGlow.value = p.sun.glow;
    }
    const lv = sunVector(p.sun.azimuth, Math.max(10, p.sun.elevation));
    common.uLightDir.value.set(lv.x, lv.y, lv.z).normalize();
    const fade = Math.max(0, Math.min(1, (p.sun.elevation + 4) / 8));
    common.uSunI.value = p.sun.intensity * fade * fade * (3 - 2 * fade) * 0.7;
    common.uAmbSky.value.set(p.ambient.sky); common.uAmbGround.value.set(p.ambient.ground);
    common.uAmbI.value = p.ambient.intensity + p.ibl * 0.6;
    common.uHaze.value.set(p.haze.color);
    common.uHazeDensity.value = Math.max(0.0002, p.haze.density * 0.38);
    common.uLights.value = lightsGiven ? params.skyline.lights : vistaDefaults(p).lights;
    // night: shades lifted toward the sky (no dark blobs) and moonlit rims
    const night = Math.max(0, Math.min(1, (p.emissive - 1.4) / 0.8));
    const horizon = new Color(p.sky.horizon);
    cloudU.uLit.value.set(p.clouds.color).lerp(horizon, 0.25 * night); cloudU.uShade.value.set(p.clouds.shade).lerp(horizon, 0.55 * night);
    seaU.uLit.value.set(p.cloud_sea.color).lerp(horizon, 0.3 * night); seaU.uShade.value.set(p.cloud_sea.shade).lerp(seaU.uLit.value, 0.45).lerp(horizon, 0.45 * night);
    const sea = new Color(p.cloud_sea.shade).lerp(new Color(p.cloud_sea.color), 0.55);
    cloudU.uSea.value.copy(sea); seaU.uSea.value.copy(sea);
    cloudU.uNight.value = night; seaU.uNight.value = night;
  };
  const cloudU = { uLit: { value: new Color() }, uShade: { value: new Color() }, uRim: { value: 0.75 }, uSea: { value: new Color() }, uSeaFade: { value: 0.22 }, uNight: { value: 0 } };
  const seaU = { uLit: { value: new Color() }, uShade: { value: new Color() }, uRim: { value: 0.85 }, uSea: { value: new Color() }, uSeaFade: { value: 0.9 }, uNight: { value: 0 } };
  const pointU = { uCentre: { value: new Vector2(layout.centre[0], layout.centre[1]) }, uPx: { value: 500 }, uSize: { value: 2.6 }, uRes: { value: new Vector2(320, 240) } };

  /** @type {import('three').Material[]} */ const materials = [];
  /** @type {BufferGeometry[]} */ const geometries = [];
  let drawCalls = 0, triangles = 0;
  const M = new Matrix4(), Q = new Quaternion(), E = new Euler(), S = new Vector3();

  // ---------- skyline ----------
  if (layout.skyline.length) {
    // the keel in the secondary colour lifted toward the base: light, not one heavy dark cone
    const keel = new Color(params.skyline.colors.secondary).lerp(new Color(params.skyline.colors.base), 0.35);
    const C = [lin(params.skyline.colors.base), [keel.r, keel.g, keel.b], lin(params.skyline.colors.accent), lin(params.skyline.colors.glass)];
    const mat = new ShaderMaterial({ name: 'agent-art vista skyline', uniforms: { ...common }, vertexShader: SKYLINE_VERTEX, fragmentShader: SKYLINE_FRAGMENT, fog: false });
    materials.push(mat);
    for (const kind of Object.keys(VISTA_KINDS)) {
      const items = layout.skyline.filter((s) => s.kind === kind);
      if (!items.length) continue;
      const g = kindGeometry(kind, C);
      geometries.push(g);
      const shape = new Float32Array(items.length * 3);
      items.forEach((it, i) => shape.set([it.hs, it.ex, it.ez], i * 3));
      g.setAttribute('aShape', new InstancedBufferAttribute(shape, 3));
      const win = new Float32Array(items.length * 3);
      items.forEach((it, i) => win.set(districtWindow(params.skyline.colors, it.district ?? 0), i * 3));
      g.setAttribute('aWin', new InstancedBufferAttribute(win, 3));
      const mesh = new InstancedMesh(g, mat, items.length);
      mesh.name = `vista_${kind}`; mesh.frustumCulled = false; mesh.userData.helper = true;
      items.forEach((it, i) => {
        mesh.setMatrixAt(i, M.compose(V.set(it.x, it.y, it.z), Q.setFromEuler(E.set(0, -it.yaw, 0)), S.setScalar(it.s)));
        mesh.setColorAt(i, new Color((it.prio * 7.31) % 1, it.lit, (it.prio * 3.17) % 1));   // r: tint, g: share of lit windows, b: window pattern seed
      });
      group.add(mesh);
      drawCalls++; triangles += (g.attributes.position.count / 3) * items.length;
    }
  }

  // ---------- clouds: banks sunk in the sea (sea colours) and cumulus on the horizon (sky cloud colours) ----------
  /** @type {{ mesh: InstancedMesh, items: VistaLayout['clouds'] }[]} */
  const drifting = [];
  if (layout.clouds.length) {
    const r = vistaRandom(params.seed, 4);
    const bank = cloudGeometry('bank', T.blobs, T.detail, r), cum = cloudGeometry('cumulus', T.blobs, T.detail, r);
    geometries.push(bank, cum);
    const skyMat = new ShaderMaterial({ name: 'agent-art vista clouds', uniforms: { ...common, ...cloudU }, vertexShader: CLOUD_VERTEX, fragmentShader: CLOUD_FRAGMENT, fog: false });
    const seaMat = new ShaderMaterial({ name: 'agent-art vista sea banks', uniforms: { ...common, ...seaU }, vertexShader: CLOUD_VERTEX, fragmentShader: CLOUD_FRAGMENT, fog: false });
    materials.push(skyMat, seaMat);
    for (const [kind, g, m] of /** @type {const} */ ([['sea', bank, seaMat], ['cumulus', cum, skyMat]])) {
      const items = layout.clouds.filter((c) => c.kind === kind);
      if (!items.length) continue;
      const mesh = new InstancedMesh(g, m, items.length);
      mesh.name = `vista_clouds_${kind}`; mesh.frustumCulled = false; mesh.userData.helper = true;
      group.add(mesh);
      drifting.push({ mesh, items });
      drawCalls++; triangles += (g.attributes.position.count / 3) * items.length;
    }
  }
  /** Clouds drift round the place at params.clouds.drift m/s (each at its own distance). @param {number} t */
  const placeClouds = (t) => {
    const [cx, cz] = layout.centre, w = params.clouds.drift;
    for (const { mesh, items } of drifting) {
      items.forEach((c, i) => {
        const dx = c.x - cx, dz = c.z - cz, d = Math.hypot(dx, dz) || 1, a = Math.atan2(dz, dx) + (w * t) / d;
        mesh.setMatrixAt(i, M.compose(V.set(cx + Math.cos(a) * d, c.y, cz + Math.sin(a) * d), Q.setFromEuler(E.set(0, -c.yaw - (w * t) / d, 0)), S.set(c.sx, c.sy, c.sz)));
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  };

  // ---------- traffic and beacons: one draw of points ----------
  const nPts = layout.traffic.length + layout.beacons.length;
  if (nPts) {
    const pos = new Float32Array(nPts * 3), lane = new Float32Array(nPts * 4), phase = new Float32Array(nPts), colr = new Float32Array(nPts * 3), kindA = new Float32Array(nPts);
    let k = 0;
    for (const t of layout.traffic) {
      const L = layout.lanes[t.lane];
      lane.set([L.r, L.y, L.amp, L.speed], k * 4); phase[k] = t.phase; colr.set(lin(t.color), k * 3); kindA[k] = 0;
      k++;
    }
    const rb = vistaRandom(params.seed, 5);
    for (const b of layout.beacons) {
      pos.set([b.x, b.y, b.z], k * 3); phase[k] = rb(); colr.set(lin(rb() < 0.7 ? '#ff4038' : '#fff2e0'), k * 3); kindA[k] = 1;
      k++;
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('aLane', new BufferAttribute(lane, 4));
    g.setAttribute('aPhase', new BufferAttribute(phase, 1));
    g.setAttribute('aCol', new BufferAttribute(colr, 3));
    g.setAttribute('aKind', new BufferAttribute(kindA, 1));
    geometries.push(g);
    const mat = new ShaderMaterial({ name: 'agent-art vista lights', uniforms: { ...common, ...pointU }, vertexShader: POINTS_VERTEX, fragmentShader: POINTS_FRAGMENT, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false });
    materials.push(mat);
    const pts = new Points(g, mat);
    pts.name = 'vista_lights'; pts.frustumCulled = false; pts.userData.helper = true;
    const size = new Vector2();
    // pixels per metre at 1 m from the camera (the point size) and half the buffer size (the streak direction on screen)
    pts.onBeforeRender = (r, _s, cam) => { r.getDrawingBufferSize(size); pointU.uPx.value = (size.y * /** @type {any} */ (cam).projectionMatrix.elements[5]) / 2; pointU.uRes.value.set(size.x / 2, size.y / 2); };
    group.add(pts);
    drawCalls++;
  }

  sync();
  placeClouds(t0);
  let time = t0, dead = false;
  scene.add(group);
  // the farthest point from the centre: the camera's far plane should reach past it
  let reach = 0;
  for (const s of layout.skyline) reach = Math.max(reach, Math.hypot(s.x - layout.centre[0], s.z - layout.centre[1]) + s.s * Math.max(s.ex, s.ez));
  for (const c of layout.clouds) reach = Math.max(reach, Math.hypot(c.x - layout.centre[0], c.z - layout.centre[1]) + Math.max(c.sx, c.sz) / 2);
  for (const l of layout.lanes) reach = Math.max(reach, l.r);

  return {
    params, layout, tier: /** @type {VistaTier} */ (tierName), group,
    update(dt = 0) {
      if (dead) return;
      if (!Number.isFinite(dt)) dt = 0;   // a NaN or infinite step (a paused tab's clock) must not blank the vista
      time += dt;
      common.uTime.value = time;
      if (live && live.params !== P) { P = live.params; sync(); }
      if (dt) placeClouds(time);
    },
    info() {
      return { tier: /** @type {VistaTier} */ (tierName), drawCalls, triangles: Math.round(triangles), skyline: layout.skyline.length, beacons: layout.beacons.length, clouds: layout.clouds.length, traffic: layout.traffic.length, lights: +common.uLights.value.toFixed(3), reach: Math.round(reach) };
    },
    dispose() {
      if (dead) return;
      dead = true;
      group.removeFromParent();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      group.traverse((o) => { if (/** @type {any} */ (o).isInstancedMesh) /** @type {InstancedMesh} */ (o).dispose(); });
      group.clear();
    },
  };
}
