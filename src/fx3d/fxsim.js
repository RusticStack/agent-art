// @ts-check
// Faceted 3D effects and a faceted sky as plain data (no three.js import): the parameter sets, the particle state at
// a time t, the chunky low-poly shapes and the sky's triangles. The runtime helpers ('./fx.js', './skyfacets.js')
// and Agent Art's `fx` model part (src/fx3d, a byte-identical copy of this file) use the same code, so a still
// frame exported from the tool and the live effect in a game agree.
//
// Lengths are in the caller's units: the runtime passes metres (unit 1), the model part its internal units (unit 32
// per metre); every default length below is metres x unit. Times are seconds. Deterministic: same spec, same t,
// same numbers.

/** Floats per instance in fxInstances' output: position 3, scale 3, quaternion 4, colour rgb 3, alpha 1. */
export const FX_STRIDE = 14;

/**
 * @typedef {'puff' | 'rock' | 'cone' | 'spike' | 'shard' | 'streak' | 'tile'} FxShape
 * @typedef {object} FxSpec
 * @property {string} kind smoke | dust | explosion | exhaust | trail | flash | sparks | tracer | ripple | debris | embers
 * @property {number} [count] Instances (pieces).
 * @property {number} [life] Seconds one piece lives.
 * @property {boolean} [loop] Keep emitting (true) or one burst at t = 0 (false).
 * @property {number} [t] The time of a still frame (the model part; the runtime passes t to update()).
 * @property {number[]} [at] Emitter position.
 * @property {number[]} [dir] Direction: up for smoke, the plume for exhaust and trails, forward for flash and tracers, the surface normal for ripple.
 * @property {number[][]} [path] Spawn along this polyline (a smoke trail left behind: oldest at the first point).
 * @property {number} [spread] 0..1 cone around dir (1 = every direction); for trails the radius of the line bundle.
 * @property {number} [speed] Start speed, units per second.
 * @property {number} [gravity] Units per second squared, down (-y). Negative = buoyant.
 * @property {number} [drag] Speed decay per second.
 * @property {number | number[]} [size] Piece size, or [at birth, at death] (it grows).
 * @property {number} [length] Exhaust cone, flash spike, streak and tracer length.
 * @property {number} [radius] Exhaust cone / streak thickness; the shield radius for ripple; the spawn radius of a burst.
 * @property {number} [range] Tracer travel before it starts again.
 * @property {number} [spin] Radians per second a piece tumbles.
 * @property {number} [hot] 0..1 of the life the hot colours (the first half of the ramp) last.
 * @property {string[]} [ramp] Colours over life, hot core first ('#rrggbb').
 * @property {'solid' | 'additive'} [blend] Solid = lit chunky pieces (smoke, debris); additive = glowing (flash, exhaust).
 * @property {FxShape} [shape]
 * @property {number} [seed]
 */

const PUFF_RAMP = ['#fff1c0', '#ff9a48', '#6a625c', '#8e8883', '#c4c0bb'];
/** Defaults per kind (lengths in metres, multiplied by the unit). */
export const FX_KINDS = {
  smoke: { count: 24, life: 3, loop: true, speed: 0.4, dir: [0, 1, 0], spread: 0.35, gravity: 0, drag: 0.6, size: [0.25, 1.1], spin: 0.4, hot: 0.12, ramp: PUFF_RAMP, blend: 'solid', shape: 'puff' },
  dust: { count: 20, life: 4, loop: true, speed: 0.25, dir: [0, 0.4, 0], spread: 1, gravity: 0, drag: 0.8, size: [0.15, 0.8], spin: 0.3, hot: 0, ramp: ['#b49c7c', '#c8b496', '#dccfb9'], blend: 'solid', shape: 'puff' },
  explosion: { count: 28, life: 1.6, loop: false, speed: 5, dir: [0, 1, 0], spread: 1, gravity: -0.5, drag: 2.5, size: [0.3, 1.6], spin: 1, hot: 0.35, radius: 0.2, ramp: ['#fffbe0', '#ffd060', '#ff6a20', '#3b3633', '#6a6460'], blend: 'solid', shape: 'puff' },
  exhaust: { count: 2, life: 1, loop: true, dir: [0, 0, -1], length: 1.6, radius: 0.25, ramp: ['#eef7ff', '#5ab4ff'], blend: 'additive', shape: 'cone' },
  trail: { count: 12, life: 1, loop: true, dir: [0, 0, -1], spread: 0.2, length: 6, radius: 0.03, speed: 12, ramp: ['#d8ecff', '#4aa0ff'], blend: 'additive', shape: 'streak' },
  flash: { count: 8, life: 0.09, loop: false, dir: [0, 0, 1], spread: 0.45, length: 0.5, radius: 0.07, size: 0.22, ramp: ['#ffffff', '#fff2a0', '#ffae40'], blend: 'additive', shape: 'spike' },
  sparks: { count: 24, life: 0.6, loop: false, speed: 6, dir: [0, 1, 0], spread: 0.8, gravity: 9.8, drag: 1, length: 0.18, radius: 0.012, ramp: ['#fffbe0', '#ffc040', '#ff5a10'], blend: 'additive', shape: 'shard' },
  tracer: { count: 4, life: 1, loop: true, dir: [0, 0, 1], speed: 120, length: 3, radius: 0.03, range: 120, ramp: ['#ffe0d0', '#ff3020'], blend: 'additive', shape: 'streak' },
  ripple: { count: 36, life: 0.9, loop: true, dir: [0, 0, 1], radius: 1.5, size: 0.25, ramp: ['#e0fbff', '#40d8ff'], blend: 'additive', shape: 'tile' },
  debris: { count: 16, life: 2.5, loop: false, speed: 4, dir: [0, 1, 0], spread: 0.9, gravity: 9.8, drag: 0.3, size: [0.08, 0.3], spin: 6, hot: 0, radius: 0.1, ramp: ['#5a5550', '#3a3633'], blend: 'solid', shape: 'rock' },
  embers: { count: 30, life: 3, loop: true, speed: 0.6, dir: [0, 1, 0], spread: 0.6, gravity: -0.1, drag: 0.4, length: 0.05, radius: 0.012, radius_spawn: 0.4, ramp: ['#ffd070', '#ff6020'], blend: 'additive', shape: 'shard' },
};
export const FX_KIND_NAMES = Object.keys(FX_KINDS);
const SHAPES = ['puff', 'rock', 'cone', 'spike', 'shard', 'streak', 'tile'];
const LEN_KEYS = ['speed', 'gravity', 'length', 'radius', 'range', 'radius_spawn'];

/** mulberry-style hash of (seed, i, k) to [0, 1). @param {number} seed @param {number} i @param {number} k */
export function fxHash(seed, i, k) {
  let h = Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i + 1, 0xc2b2ae35) ^ Math.imul(k + 7, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
const hexRgb = (/** @type {string} */ h) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(h)); if (!m) throw new Error(`fx colour must be "#rrggbb", got ${JSON.stringify(h)}`); const n = parseInt(m[1], 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
const nrm = (/** @type {number[]} */ v) => { const l = Math.hypot(v[0], v[1], v[2]); if (!(l > 1e-9)) throw new Error('fx dir must be a non-zero [x,y,z]'); return [v[0] / l, v[1] / l, v[2] / l]; };
const vec3 = (/** @type {any} */ v, /** @type {string} */ name) => { if (!Array.isArray(v) || v.length !== 3 || v.some((x) => !Number.isFinite(Number(x)))) throw new Error(`fx ${name} must be [x,y,z]`); return v.map(Number); };
const numOr = (/** @type {any} */ v, /** @type {number} */ d, /** @type {string} */ name, lo = -Infinity, hi = Infinity) => { if (v === undefined || v === null) return d; const x = Number(v); if (!Number.isFinite(x)) throw new Error(`fx ${name} must be a number, got ${JSON.stringify(v)}`); return Math.max(lo, Math.min(hi, x)); };

/**
 * A spec with every default filled in (lengths x unit) and checked. Errors name the field and the fix.
 * @param {FxSpec} spec
 * @param {number} [unit] Units per metre of the defaults (1 = metres).
 */
export function resolveFX(spec, unit = 1) {
  if (!spec || typeof spec !== 'object') throw new Error('fx needs an object like {kind:"smoke"}');
  const base = /** @type {Record<string, any>} */ (FX_KINDS)[spec.kind];
  if (!base) throw new Error(`fx kind must be one of ${FX_KIND_NAMES.join(', ')}, got ${JSON.stringify(spec.kind)}`);
  /** @type {Record<string, any>} */
  const d = { ...base };
  for (const k of LEN_KEYS) if (typeof d[k] === 'number') d[k] *= unit;
  d.size = Array.isArray(base.size) ? base.size.map((/** @type {number} */ x) => x * unit) : typeof base.size === 'number' ? base.size * unit : 0.2 * unit;
  const s = /** @type {Record<string, any>} */ (spec);
  const size = s.size ?? d.size;
  const sz = Array.isArray(size) ? size.map((x, i) => numOr(x, 1, `size[${i}]`, 0)) : [numOr(size, 1, 'size', 0)];
  const ramp = (s.ramp ?? d.ramp);
  if (!Array.isArray(ramp) || !ramp.length || ramp.length > 8) throw new Error('fx ramp must be 1-8 colours, hot core first: ["#fff1c0","#ff9a48","#6a625c"]');
  const shape = s.shape ?? d.shape;
  if (!SHAPES.includes(shape)) throw new Error(`fx shape must be one of ${SHAPES.join(', ')}`);
  const blend = s.blend ?? d.blend;
  if (blend !== 'solid' && blend !== 'additive') throw new Error('fx blend must be "solid" or "additive"');
  const path = s.path === undefined || s.path === null ? null : s.path;
  if (path !== null && (!Array.isArray(path) || path.length < 2)) throw new Error('fx path must be at least two points [[x,y,z],[x,y,z]]');
  return {
    kind: spec.kind,
    count: Math.round(numOr(s.count, d.count, 'count', 1, 4096)),
    life: numOr(s.life, d.life, 'life', 0.01, 600),
    loop: s.loop ?? d.loop,
    // a one-shot burst shows nothing at 0: its default still is early in its life (a flash at its peak)
    t: numOr(s.t, (s.loop ?? d.loop) ? 0 : numOr(s.life, d.life, 'life', 0.01, 600) * (spec.kind === 'flash' ? 0.3 : 0.2), 't', 0),
    at: s.at === undefined ? [0, 0, 0] : vec3(s.at, 'at'),
    dir: nrm(s.dir === undefined ? d.dir : vec3(s.dir, 'dir')),
    path: path ? path.map((/** @type {any} */ p, /** @type {number} */ i) => vec3(p, `path[${i}]`)) : null,
    spread: numOr(s.spread, d.spread ?? 0, 'spread', 0, spec.kind === 'trail' ? Infinity : 1),
    speed: numOr(s.speed, d.speed ?? 0, 'speed'),
    gravity: numOr(s.gravity, d.gravity ?? 0, 'gravity'),
    drag: numOr(s.drag, d.drag ?? 0, 'drag', 0, 50),
    size: [sz[0], sz[sz.length > 1 ? 1 : 0]],
    length: numOr(s.length, d.length ?? 1 * unit, 'length', 0),
    radius: numOr(s.radius, d.radius ?? 0.1 * unit, 'radius', 0),
    radius_spawn: numOr(s.radius_spawn, d.radius_spawn ?? 0, 'radius_spawn', 0),
    range: numOr(s.range, d.range ?? 100 * unit, 'range', 0.001),
    spin: numOr(s.spin, d.spin ?? 0, 'spin'),
    hot: numOr(s.hot, d.hot ?? 0.2, 'hot', 0, 1),
    ramp: ramp.map(hexRgb),
    rampHex: ramp.map((/** @type {string} */ h) => `#${String(h).replace('#', '').toLowerCase()}`),
    blend, shape,
    seed: Math.round(numOr(s.seed, 1, 'seed')),
  };
}
/** @typedef {ReturnType<typeof resolveFX>} FxResolved */
/** The perpendicular basis of each resolved spec's dir (made once). @type {WeakMap<object, number[][]>} */
const BASES = new WeakMap();

/** The colour at life fraction f: the hot half of the ramp over [0, hot], the rest over [hot, 1]. Writes rgb + returns the ramp position 0..1. */
function rampAt(/** @type {number[][]} */ ramp, /** @type {number} */ hot, /** @type {number} */ f, /** @type {Float32Array | number[]} */ out, /** @type {number} */ o) {
  const x = hot > 0 ? (f < hot ? (f / hot) * 0.5 : 0.5 + ((f - hot) / Math.max(1e-6, 1 - hot)) * 0.5) : f;
  const n = ramp.length;
  if (n === 1) { out[o] = ramp[0][0]; out[o + 1] = ramp[0][1]; out[o + 2] = ramp[0][2]; return x; }
  const p = Math.min(n - 1 - 1e-6, Math.max(0, x * (n - 1))), i = Math.floor(p), k = p - i;
  for (let c = 0; c < 3; c++) out[o + c] = ramp[i][c] + (ramp[i + 1][c] - ramp[i][c]) * k;
  return x;
}
/** Quaternion rotating +Z onto unit vector (x, y, z), written at out[o..o+3]. */
function quatFromZ(/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {Float32Array | number[]} */ out, /** @type {number} */ o) {
  // q = (cross(z, v), 1 + dot(z, v)) normalised; v = -z: half turn about x
  let qx = -y, qy = x, qz = 0, qw = 1 + z;
  if (qw < 1e-6) { qx = 1; qy = 0; qz = 0; qw = 0; }
  const l = Math.hypot(qx, qy, qz, qw);
  out[o] = qx / l; out[o + 1] = qy / l; out[o + 2] = qz / l; out[o + 3] = qw / l;
}
/** Quaternion of angle a about the axis (ax, ay, az) (unit). */
function quatAxis(/** @type {number} */ ax, /** @type {number} */ ay, /** @type {number} */ az, /** @type {number} */ a, /** @type {Float32Array | number[]} */ out, /** @type {number} */ o) {
  const s = Math.sin(a / 2);
  out[o] = ax * s; out[o + 1] = ay * s; out[o + 2] = az * s; out[o + 3] = Math.cos(a / 2);
}
/** Two unit vectors perpendicular to d. */
function basis(/** @type {number[]} */ d) {
  const a = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e1 = nrm([a[1] * d[2] - a[2] * d[1], a[2] * d[0] - a[0] * d[2], a[0] * d[1] - a[1] * d[0]]);
  const e2 = [d[1] * e1[2] - d[2] * e1[1], d[2] * e1[0] - d[0] * e1[2], d[0] * e1[1] - d[1] * e1[0]];
  return [e1, e2];
}
/** A direction inside the cone of half-angle spread x 180 deg around d, from two randoms. */
function coneDir(/** @type {number[]} */ d, /** @type {number[][]} */ B, /** @type {number} */ spread, /** @type {number} */ r1, /** @type {number} */ r2) {
  const cosT = 1 - r1 * spread * 2, sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT)), ph = r2 * Math.PI * 2;
  const c = Math.cos(ph) * sinT, s = Math.sin(ph) * sinT;
  return [d[0] * cosT + B[0][0] * c + B[1][0] * s, d[1] * cosT + B[0][1] * c + B[1][1] * s, d[2] * cosT + B[0][2] * c + B[1][2] * s];
}
/** Point at fraction u along a polyline (by length). */
function alongPath(/** @type {number[][]} */ P, /** @type {number} */ u) {
  let total = 0;
  for (let i = 1; i < P.length; i++) total += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1], P[i][2] - P[i - 1][2]);
  let want = u * total;
  for (let i = 1; i < P.length; i++) {
    const l = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1], P[i][2] - P[i - 1][2]);
    if (want <= l || i === P.length - 1) { const k = l > 0 ? Math.min(1, want / l) : 0; return [0, 1, 2].map((c) => P[i - 1][c] + (P[i][c] - P[i - 1][c]) * k); }
    want -= l;
  }
  return P[0].slice();
}

/**
 * The instances of an effect at time t: FX_STRIDE floats each (position, scale, quaternion, rgb, alpha). A piece that
 * is not alive has scale 0 and alpha 0. Fills `out` (reuse it every frame: no allocation for a resolved spec without
 * a path) and returns the number of live pieces.
 * @param {FxResolved} fx
 * @param {number} t seconds
 * @param {Float32Array} [out] length >= fx.count * FX_STRIDE
 */
export function fxInstances(fx, t, out = new Float32Array(fx.count * FX_STRIDE)) {
  const { count: n, life, seed, dir: d } = fx;
  let B = BASES.get(fx);
  if (!B) { B = basis(d); BASES.set(fx, B); }
  let live = 0;
  for (let i = 0; i < n; i++) {
    const o = i * FX_STRIDE, r1 = fxHash(seed, i, 1), r2 = fxHash(seed, i, 2), r3 = fxHash(seed, i, 3), r4 = fxHash(seed, i, 4);
    let px = fx.at[0], py = fx.at[1], pz = fx.at[2], sx = 0, sy = 0, sz = 0, alpha = 1, f = 0, alive = true;
    const k = fx.kind;
    if (k === 'exhaust') {
      // outer plume, bright core, then shock rings further back
      const fl = 1 + 0.12 * Math.sin(t * 37 + i * 2.1) + 0.06 * Math.sin(t * 91 + i);
      const core = i % 2 === 1, back = Math.floor(i / 2) * 0.35 * fx.length;
      const rr = fx.radius * (core ? 0.55 : 1) * (1 - Math.floor(i / 2) * 0.25), ll = fx.length * (core ? 0.55 : 1) * fl;
      px += d[0] * back; py += d[1] * back; pz += d[2] * back;
      sx = sy = Math.max(0, rr); sz = Math.max(0, ll - back * 0.5);
      quatFromZ(d[0], d[1], d[2], out, o + 6);
      f = core ? 0 : 1; alpha = core ? 1 : 0.6;
      rampAt(fx.ramp, 0, f, out, o + 10);
    } else if (k === 'trail') {
      const rr = fx.spread * Math.sqrt(r1), ph = r2 * Math.PI * 2;
      const slide = fx.speed > 0 ? ((t * fx.speed + r3 * fx.length) % fx.length) / fx.length : 0;
      const len = fx.length * (0.55 + 0.45 * r4);
      px += B[0][0] * Math.cos(ph) * rr + B[1][0] * Math.sin(ph) * rr + d[0] * slide * fx.length * 0.15;
      py += B[0][1] * Math.cos(ph) * rr + B[1][1] * Math.sin(ph) * rr + d[1] * slide * fx.length * 0.15;
      pz += B[0][2] * Math.cos(ph) * rr + B[1][2] * Math.sin(ph) * rr + d[2] * slide * fx.length * 0.15;
      sx = sy = fx.radius * (0.6 + 0.8 * r3); sz = len;
      quatFromZ(d[0], d[1], d[2], out, o + 6);
      f = r4; alpha = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(t * 23 + i * 1.7));
      rampAt(fx.ramp, 0, f, out, o + 10);
    } else if (k === 'tracer') {
      const travel = (t * fx.speed + (i / n) * fx.range) % fx.range;
      px += d[0] * travel; py += d[1] * travel; pz += d[2] * travel;
      sx = sy = fx.radius; sz = fx.length;
      quatFromZ(d[0], d[1], d[2], out, o + 6);
      f = 0; alpha = 1;
      rampAt(fx.ramp, 0, 0.3 + 0.4 * r1, out, o + 10);
    } else if (k === 'flash') {
      f = t / life;
      if (f < 0 || f > 1) alive = false;
      const peak = f < 0.25 ? f / 0.25 : 1 - (f - 0.25) / 0.75;
      if (i === 0) {
        // the core: a star-shaped faceted burst
        sx = sy = sz = fx.size[0] * peak;
        quatAxis(0, 0, 1, r1 * Math.PI, out, o + 6);
        // keep its axis on dir: rotate the spin into the dir frame
        const q = [0, 0, 0, 0]; quatFromZ(d[0], d[1], d[2], q, 0);
        mulQuat(q, out, o + 6);
      } else {
        const v = coneDir(d, B, fx.spread * (i === 1 ? 0 : 1), r1, r2);
        const l = Math.hypot(v[0], v[1], v[2]);
        sx = sy = fx.radius * peak * (0.7 + 0.6 * r3); sz = fx.length * peak * (i === 1 ? 1.3 : 0.45 + 0.55 * r4);
        quatFromZ(v[0] / l, v[1] / l, v[2] / l, out, o + 6);
      }
      alpha = peak;
      rampAt(fx.ramp, 0, Math.min(1, f + 0.3 * r3), out, o + 10);
    } else if (k === 'ripple') {
      const age = (t + (fx.loop ? 0 : 0)) % (fx.loop ? life : Infinity);
      f = age / life;
      if (!fx.loop && t > life) alive = false;
      const R = fx.radius, th = Math.min(Math.PI * 0.6, f * Math.PI * 0.5 * (0.85 + 0.3 * r1) + 0.02), ph = i * 2.39996;
      const st = Math.sin(th), ct = Math.cos(th), cx = Math.cos(ph) * st, cy = Math.sin(ph) * st;
      const nx = B[0][0] * cx + B[1][0] * cy + d[0] * ct, ny = B[0][1] * cx + B[1][1] * cy + d[1] * ct, nz = B[0][2] * cx + B[1][2] * cy + d[2] * ct;
      px += -d[0] * R + nx * R; py += -d[1] * R + ny * R; pz += -d[2] * R + nz * R;
      sx = sy = fx.size[0] * (0.7 + 0.6 * r2); sz = sx;
      quatFromZ(nx, ny, nz, out, o + 6);
      alpha = (1 - f) * (0.6 + 0.4 * r3);
      rampAt(fx.ramp, 0, f, out, o + 10);
    } else {
      // emitted pieces: smoke, dust, explosion, sparks, debris, embers
      let age;
      if (fx.path) {
        const u = (i + 0.5) / n;
        const p = alongPath(fx.path, u);
        px = p[0]; py = p[1]; pz = p[2];
        age = (1 - u) * life * 0.95 + t;
        if (fx.loop) age %= life;
      } else if (fx.loop) age = (t + (i / n) * life) % life;
      else age = t - r4 * 0.08 * life;
      if (age < 0 || age > life) alive = false;
      f = Math.max(0, Math.min(1, age / life));
      const v = coneDir(d, B, fx.spread, r1, r2);
      const sp = fx.speed * (0.6 + 0.4 * r3), kd = fx.drag;
      const reach = kd > 1e-6 ? (1 - Math.exp(-kd * age)) / kd : age;
      const rs = fx.radius_spawn || (k === 'explosion' || k === 'debris' ? fx.radius : 0);
      px += v[0] * (sp * reach + rs * r4); py += v[1] * (sp * reach + rs * r4) - 0.5 * fx.gravity * age * age; pz += v[2] * (sp * reach + rs * r4);
      if (fx.shape === 'shard' || fx.shape === 'streak' || fx.shape === 'spike') {
        // stretched along the velocity (gravity bends it)
        const ex = v[0] * sp * Math.exp(-kd * age), ey = v[1] * sp * Math.exp(-kd * age) - fx.gravity * age, ez = v[2] * sp * Math.exp(-kd * age);
        const l = Math.hypot(ex, ey, ez) || 1;
        quatFromZ(ex / l, ey / l, ez / l, out, o + 6);
        sx = sy = fx.radius * (1 - f * 0.5); sz = fx.length * (0.5 + 0.5 * r2) * (1 - f * 0.6);
        alpha = (1 - f) * (1 - f);
      } else {
        const grow = 1 - (1 - f) * (1 - f), s = (fx.size[0] + (fx.size[1] - fx.size[0]) * grow) * (0.75 + 0.5 * r2);
        const shrink = f > 0.8 ? (1 - f) / 0.2 : 1;
        const ax = r1 * 2 - 1, ay = r3 * 2 - 1, az = r2 * 2 - 1, al = Math.hypot(ax, ay, az) || 1;
        quatAxis(ax / al, ay / al, az / al, r4 * Math.PI * 2 + fx.spin * age * (r1 - 0.5) * 2, out, o + 6);
        sx = s * shrink; sy = s * shrink * (fx.shape === 'rock' ? 0.7 : 0.9); sz = s * shrink;
        alpha = Math.min(1, age / Math.max(1e-3, life * 0.05)) * (1 - Math.max(0, f - 0.7) / 0.3);
      }
      rampAt(fx.ramp, fx.hot, f, out, o + 10);
    }
    out[o] = px; out[o + 1] = py; out[o + 2] = pz;
    if (!alive) { sx = sy = sz = 0; alpha = 0; }
    out[o + 3] = sx; out[o + 4] = sy; out[o + 5] = sz;
    out[o + 13] = Math.max(0, Math.min(1, alpha));
    if (alive && sx > 0 && sz > 0) live++;
  }
  return live;
}
/** out[o..o+3] = a * out[o..o+3] (quaternion product, a applied after). */
function mulQuat(/** @type {number[]} */ a, /** @type {Float32Array | number[]} */ b, /** @type {number} */ o) {
  const [ax, ay, az, aw] = a, bx = b[o], by = b[o + 1], bz = b[o + 2], bw = b[o + 3];
  b[o] = aw * bx + ax * bw + ay * bz - az * by;
  b[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
  b[o + 2] = aw * bz + ax * by - ay * bx + az * bw;
  b[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

/**
 * A shape as flat-shaded triangles in unit size: puff / rock = a jittered icosahedron (radius about 1), the long shapes
 * run from z = 0 to z = 1 with radius 1 at their widest, tile = a hexagon plate in the z = 0 plane.
 * @param {FxShape} shape
 * @param {number} [seed]
 * @returns {{ positions: number[], normals: number[] }} non-indexed, three floats per vertex
 */
export function fxShapeTriangles(shape, seed = 1) {
  /** @type {number[][][]} */ let tris = [];
  if (shape === 'puff' || shape === 'rock') {
    const g = (1 + Math.sqrt(5)) / 2;
    const V = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]]
      .map((p, i) => { const l = Math.hypot(p[0], p[1], p[2]), j = shape === 'rock' ? 0.7 + 0.55 * fxHash(seed, i, 9) : 0.84 + 0.3 * fxHash(seed, i, 9); return p.map((c) => (c / l) * j); });
    const F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    tris = F.map((f) => f.map((k) => V[k]));
  } else if (shape === 'cone' || shape === 'spike' || shape === 'shard' || shape === 'streak') {
    const sides = shape === 'cone' ? 7 : shape === 'shard' ? 3 : 4;
    const wz = shape === 'cone' ? 0 : shape === 'spike' ? 0.15 : shape === 'shard' ? 0.5 : 0.82;
    const ring = Array.from({ length: sides }, (_, k) => { const a = (k / sides) * Math.PI * 2 + (shape === 'cone' ? 0 : Math.PI / 4); return [Math.cos(a), Math.sin(a), wz]; });
    const tip = [0, 0, 1], tail = [0, 0, 0];
    for (let k = 0; k < sides; k++) {
      const a = ring[k], b = ring[(k + 1) % sides];
      tris.push([a, b, tip]);
      tris.push(shape === 'cone' ? [b, a, [0, 0, 0]] : [b, a, tail]);
    }
  } else if (shape === 'tile') {
    const ring = Array.from({ length: 6 }, (_, k) => { const a = (k / 6) * Math.PI * 2; return [Math.cos(a), Math.sin(a), 0]; });
    for (let k = 0; k < 6; k++) { tris.push([[0, 0, 0], ring[k], ring[(k + 1) % 6]]); tris.push([[0, 0, 0], ring[(k + 1) % 6], ring[k]]); }
  } else throw new Error(`fx shape must be one of ${SHAPES.join(', ')}`);
  const positions = [], normals = [];
  for (const [a, b, c] of tris) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    n = n.map((x) => x / l);
    // outward: away from the shape's centre (tiles keep both faces)
    const cx = (a[0] + b[0] + c[0]) / 3, cy = (a[1] + b[1] + c[1]) / 3, cz = (a[2] + b[2] + c[2]) / 3 - (shape === 'puff' || shape === 'rock' || shape === 'tile' ? 0 : 0.5);
    const flip = shape !== 'tile' && n[0] * cx + n[1] * cy + n[2] * cz < 0;
    const T = flip ? [a, c, b] : [a, b, c];
    if (flip) n = n.map((x) => -x);
    for (const p of T) { positions.push(p[0], p[1], p[2]); normals.push(n[0], n[1], n[2]); }
  }
  return { positions, normals };
}

// ---------------------------------------------------------------- faceted sky

/**
 * Faceted sky presets: a low-poly gradient dome, flat angular cloud shapes in layers, a sun disc and glow, stars and
 * haze bands at the horizon. `env` = the environment preset that lights the scene to match.
 */
export const FACET_SKIES = {
  dusk: { env: 'pink_dusk', zenith: '#6c7cb6', horizon: '#ffc9a6', ground: '#5c4c57', sun: { azimuth: 250, elevation: 6, color: '#ffd9b0', size: 2.4, glow: 0.8 }, clouds: { layers: 3, count: 30, color: '#f2a4b6', shade: '#9a7aa6', lit: 0.8, band: [6, 38], size: 14, seed: 3 }, haze: { bands: 3, color: '#ffd7c0', height: 6 }, stars: 0 },
  golden: { env: 'golden_hour', zenith: '#5d86c8', horizon: '#ffd79a', ground: '#5f564a', sun: { azimuth: 240, elevation: 12, color: '#fff0c8', size: 2, glow: 0.7 }, clouds: { layers: 2, count: 22, color: '#fff2d8', shade: '#c49a7c', lit: 0.7, band: [8, 40], size: 12, seed: 5 }, haze: { bands: 2, color: '#ffe6c0', height: 5 }, stars: 0 },
  day: { env: 'noon', zenith: '#3f7fd6', horizon: '#cfe3f6', ground: '#6a6f72', sun: { azimuth: 160, elevation: 55, color: '#fffbe8', size: 1.6, glow: 0.4 }, clouds: { layers: 2, count: 20, color: '#ffffff', shade: '#b8c6d6', lit: 0.4, band: [10, 45], size: 12, seed: 7 }, haze: { bands: 2, color: '#e8f0f8', height: 5 }, stars: 0 },
  night: { env: 'night', zenith: '#03050c', horizon: '#18203c', ground: '#07080c', sun: { azimuth: 200, elevation: 30, color: '#dfe8ff', size: 1.4, glow: 0.25 }, clouds: { layers: 1, count: 12, color: '#2a3150', shade: '#121626', lit: 0.2, band: [5, 25], size: 14, seed: 11 }, haze: { bands: 2, color: '#26304e', height: 4 }, stars: 1 },
  storm: { env: 'overcast', zenith: '#525a66', horizon: '#9aa2a8', ground: '#3c4044', sun: { azimuth: 200, elevation: 30, color: '#e8eef0', size: 1.4, glow: 0.1 }, clouds: { layers: 3, count: 44, color: '#8c949c', shade: '#4c535c', lit: 0.2, band: [4, 60], size: 18, seed: 13 }, haze: { bands: 3, color: '#a8b0b6', height: 8 }, stars: 0 },
};
export const FACET_SKY_NAMES = Object.keys(FACET_SKIES);

/**
 * A faceted sky spec with every field: a preset name, or {preset, ...overrides} (nested objects merge field by field).
 * @param {string | Record<string, any>} [spec]
 */
export function resolveFacetSky(spec = 'dusk') {
  /** @type {Record<string, any>} */
  const s = typeof spec === 'string' ? { preset: spec } : { ...spec };
  const name = s.preset ?? 'dusk';
  const base = /** @type {Record<string, any>} */ (FACET_SKIES)[name];
  if (!base) throw new Error(`facet sky preset must be one of ${FACET_SKY_NAMES.join(', ')}, got ${JSON.stringify(name)}`);
  /** @type {Record<string, any>} */
  const out = { name };
  for (const k of Object.keys(base)) out[k] = base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]) ? { ...base[k], ...(s[k] ?? {}) } : (s[k] ?? base[k]);
  for (const k of ['zenith', 'horizon', 'ground']) hexRgb(out[k]);
  hexRgb(out.sun.color); hexRgb(out.clouds.color); hexRgb(out.clouds.shade); hexRgb(out.haze.color);
  return out;
}

/** Unit direction of azimuth / elevation degrees (azimuth 0 = +z, 90 = +x; the environment helper's convention). */
export function skyDir(/** @type {number} */ az, /** @type {number} */ el) {
  const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
}

/**
 * The faceted sky's triangles on a unit sphere around the viewer: { dome, clouds, glow } each {positions, colors (rgba)},
 * stars {positions}. The dome is opaque; clouds alpha-blended; glow additive.
 * @param {ReturnType<typeof resolveFacetSky>} sky
 * @param {{ sunDir?: number[] }} [opts] The sun direction to use (the environment's), else the preset's.
 */
export function facetSkyData(sky, opts = {}) {
  const Z = hexRgb(sky.zenith), H = hexRgb(sky.horizon), G = hexRgb(sky.ground), S = hexRgb(sky.sun.color);
  const sd = opts.sunDir ? nrm(opts.sunDir) : skyDir(sky.sun.azimuth, sky.sun.elevation);
  const seed = sky.clouds.seed ?? 1;
  const lerp = (/** @type {number[]} */ a, /** @type {number[]} */ b, /** @type {number} */ k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const skyAt = (/** @type {number[]} */ p) => {
    const y = p[1];
    let c = y >= 0 ? lerp(H, Z, Math.pow(Math.min(1, y), 0.6)) : lerp(H, G, Math.min(1, -y * 4));
    const dd = Math.max(0, p[0] * sd[0] + p[1] * sd[1] + p[2] * sd[2]);
    return lerp(c, S, sky.sun.glow * Math.pow(dd, 6) * 0.8);
  };
  // dome: rings of elevation x azimuth sectors, one flat colour per triangle (a little per-facet variation)
  const dome = { positions: /** @type {number[]} */ ([]), colors: /** @type {number[]} */ ([]) };
  const rings = [-30, -8, 0, 4, 10, 18, 28, 42, 60, 78, 90], sectors = 28;
  const at = (/** @type {number} */ el, /** @type {number} */ k) => skyDir((k / sectors) * 360 + (el % 7) * 3, el);
  for (let r = 0; r < rings.length - 1; r++) for (let k = 0; k < sectors; k++) {
    const a = at(rings[r], k), b = at(rings[r], k + 1), c = at(rings[r + 1], k + 1), d = at(rings[r + 1], k);
    for (const T of [[a, b, c], [a, c, d]]) {
      const cen = [0, 1, 2].map((i) => (T[0][i] + T[1][i] + T[2][i]) / 3), l = Math.hypot(cen[0], cen[1], cen[2]) || 1;
      const col = skyAt(cen.map((x) => x / l)), j = 1 + (fxHash(seed, r * 97 + k, dome.positions.length) - 0.5) * 0.05;
      for (const p of T) { dome.positions.push(p[0], p[1], p[2]); dome.colors.push(col[0] * j, col[1] * j, col[2] * j, 1); }
    }
  }
  // clouds: per cloud a cluster of 3..6 angular flat triangles on a sphere of radius 0.97, lit on the sun side
  const clouds = { positions: /** @type {number[]} */ ([]), colors: /** @type {number[]} */ ([]) };
  const C = hexRgb(sky.clouds.color), Sh = hexRgb(sky.clouds.shade), layers = Math.max(1, Math.round(sky.clouds.layers)), cnt = Math.max(0, Math.round(sky.clouds.count));
  const [e0, e1] = sky.clouds.band;
  for (let i = 0; i < cnt; i++) {
    const L = i % layers, h1 = fxHash(seed, i, 21), h2 = fxHash(seed, i, 22), h3 = fxHash(seed, i, 23);
    const el = e0 + (e1 - e0) * ((L + h1) / layers) * ((L + h1) / layers), az = h2 * 360;
    const w = sky.clouds.size * (0.6 + 0.8 * h3) * (1 - (el - e0) / (e1 - e0 + 1) * 0.4), hgt = w * (0.18 + 0.12 * h1);
    const pieces = 3 + Math.floor(h3 * 4), rad = 0.97 - L * 0.01;
    for (let p = 0; p < pieces; p++) {
      const q1 = fxHash(seed, i * 13 + p, 31), q2 = fxHash(seed, i * 13 + p, 32), q3 = fxHash(seed, i * 13 + p, 33);
      const caz = az + (q1 - 0.5) * w, cel = el + (q2 - 0.5) * hgt;
      const pts = [[caz - w * (0.2 + 0.25 * q3), cel - hgt * 0.3], [caz + w * (0.15 + 0.3 * q2), cel - hgt * (0.2 + 0.2 * q1)], [caz + w * 0.1 * (q1 - 0.5), cel + hgt * (0.35 + 0.3 * q3)]];
      const P = pts.map(([pa, pe]) => skyDir(pa, Math.max(-2, pe)).map((x) => x * rad));
      const cen = [0, 1, 2].map((ax) => (P[0][ax] + P[1][ax] + P[2][ax]) / 3), cl = Math.hypot(cen[0], cen[1], cen[2]);
      const facing = Math.max(0, (cen[0] * sd[0] + cen[1] * sd[1] + cen[2] * sd[2]) / cl);
      const lit = Math.min(1, sky.clouds.lit * (0.35 + facing) + q3 * 0.25), col = lerp(lerp(Sh, C, lit), S, sky.sun.glow * Math.pow(facing, 8) * 0.5);
      const alpha = 0.78 + 0.2 * q1;
      for (const v of P) { clouds.positions.push(v[0], v[1], v[2]); clouds.colors.push(col[0], col[1], col[2], alpha); }
    }
  }
  // haze bands: thin angular strips just over the horizon, fading up
  const Hc = hexRgb(sky.haze.color);
  for (let b = 0; b < Math.round(sky.haze.bands); b++) {
    const e = (sky.haze.height * (b + 0.5)) / Math.max(1, sky.haze.bands), th = sky.haze.height * 0.35, segs = 24, rad = 0.975;
    for (let k = 0; k < segs; k++) {
      const a0 = (k / segs) * 360 + b * 5, a1 = ((k + 1) / segs) * 360 + b * 5, j0 = (fxHash(seed + b, k, 41) - 0.5) * th, j1 = (fxHash(seed + b, (k + 1) % segs, 41) - 0.5) * th;
      const A = skyDir(a0, e + j0 - th).map((x) => x * rad), Bv = skyDir(a1, e + j1 - th).map((x) => x * rad), Cv = skyDir(a1, e + j1 + th).map((x) => x * rad), D = skyDir(a0, e + j0 + th).map((x) => x * rad);
      const al = 0.35 * (1 - b / Math.max(1, sky.haze.bands));
      for (const v of [A, Bv, Cv, A, Cv, D]) { clouds.positions.push(v[0], v[1], v[2]); clouds.colors.push(Hc[0], Hc[1], Hc[2], al); }
    }
  }
  // sun disc (12-gon) + glow fan, additive
  const glow = { positions: /** @type {number[]} */ ([]), colors: /** @type {number[]} */ ([]) };
  const [e1v, e2v] = basis(sd), disc = (sky.sun.size * Math.PI) / 180, halo = disc * (4 + 6 * sky.sun.glow);
  const ringPt = (/** @type {number} */ r, /** @type {number} */ k, /** @type {number} */ n) => { const a = (k / n) * Math.PI * 2; return [0, 1, 2].map((c) => (sd[c] + (e1v[c] * Math.cos(a) + e2v[c] * Math.sin(a)) * r) * 0.99); };
  const cen = sd.map((x) => x * 0.99);
  for (let k = 0; k < 12; k++) {
    for (const v of [cen, ringPt(disc, k, 12), ringPt(disc, k + 1, 12)]) { glow.positions.push(v[0], v[1], v[2]); glow.colors.push(S[0] * 2, S[1] * 2, S[2] * 2, 1); }
    for (const [v, a] of /** @type {[number[], number][]} */ ([[ringPt(disc, k, 12), 0.6], [ringPt(halo, k, 12), 0], [ringPt(halo, k + 1, 12), 0], [ringPt(disc, k, 12), 0.6], [ringPt(halo, k + 1, 12), 0], [ringPt(disc, k + 1, 12), 0.6]])) {
      glow.positions.push(v[0], v[1], v[2]); glow.colors.push(S[0] * a * sky.sun.glow, S[1] * a * sky.sun.glow, S[2] * a * sky.sun.glow, 1);
    }
  }
  // stars: upper hemisphere, deterministic
  const stars = { positions: /** @type {number[]} */ ([]) };
  const ns = Math.round(600 * Math.max(0, Math.min(1, sky.stars)));
  for (let i = 0; i < ns; i++) { const v = skyDir(fxHash(seed, i, 51) * 360, 3 + Math.asin(fxHash(seed, i, 52)) * (180 / Math.PI) * 0.97); stars.positions.push(v[0] * 0.995, v[1] * 0.995, v[2] * 0.995); }
  return { dome, clouds, glow, stars, sunDir: sd };
}

// ---------------------------------------------------------------- camera and grade (post-processing)

/**
 * Colour grade presets ('none' changes nothing): lift / gamma / gain per channel, saturation, contrast, temperature
 * (+ warm, - cool), vignette 0..1 and its colour.
 */
export const GRADE_PRESETS = {
  none: { lift: [0, 0, 0], gamma: [1, 1, 1], gain: [1, 1, 1], saturation: 1, contrast: 1, temperature: 0, vignette: 0, vignette_color: '#000000' },
  warm: { lift: [0.01, 0.005, 0], gamma: [1, 1, 0.97], gain: [1.05, 1, 0.92], saturation: 1.08, contrast: 1.05, temperature: 0.25, vignette: 0.3, vignette_color: '#1a0c08' },
  dusk: { lift: [0.02, 0, 0.03], gamma: [1, 0.98, 1], gain: [1.08, 0.98, 0.95], saturation: 1.12, contrast: 1.06, temperature: 0.35, vignette: 0.35, vignette_color: '#1c0a18' },
  cool: { lift: [0, 0.005, 0.015], gamma: [0.98, 1, 1.02], gain: [0.94, 1, 1.06], saturation: 0.95, contrast: 1.05, temperature: -0.25, vignette: 0.3, vignette_color: '#050a14' },
  teal_orange: { lift: [0, 0.01, 0.02], gamma: [1, 1, 1], gain: [1.06, 1, 0.94], saturation: 1.15, contrast: 1.1, temperature: 0.1, vignette: 0.35, vignette_color: '#04080c' },
  night: { lift: [0, 0.005, 0.02], gamma: [1.02, 1, 0.95], gain: [0.85, 0.92, 1.05], saturation: 0.8, contrast: 1.1, temperature: -0.4, vignette: 0.45, vignette_color: '#000006' },
  bleach: { lift: [0.01, 0.01, 0.01], gamma: [1, 1, 1], gain: [1, 1, 1], saturation: 0.6, contrast: 1.2, temperature: 0, vignette: 0.25, vignette_color: '#000000' },
};
export const GRADE_NAMES = Object.keys(GRADE_PRESETS);

/**
 * The post options with every field, checked (errors say the fix). Everything is off unless asked:
 * {grade?: name | {preset?, lift?, gamma?, gain?, saturation?, contrast?, temperature?}, vignette?: 0..1,
 * dof?: {focus (m), aperture?: blur per m out of focus, max_blur?}, shafts?: 0..2, streaks?: 0..1}.
 * @param {Record<string, any> | string | null | undefined | false} post
 */
export function resolvePost(post) {
  if (post === undefined || post === null || post === false) return null;
  const p = typeof post === 'string' ? { grade: post } : post;
  if (typeof p !== 'object' || Array.isArray(p)) throw new Error(`post must be an object like {grade:"warm", vignette:0.4, dof:{focus:6}, shafts:0.5, streaks:0.3} or a grade name (${GRADE_NAMES.join(', ')})`);
  const known = ['grade', 'vignette', 'dof', 'shafts', 'streaks'];
  const bad = Object.keys(p).filter((k) => !known.includes(k));
  if (bad.length) throw new Error(`post does not know ${bad.join(', ')}: use ${known.join(', ')}`);
  const g0 = p.grade === undefined ? { preset: 'none' } : typeof p.grade === 'string' ? { preset: p.grade } : p.grade;
  const base = /** @type {Record<string, any>} */ (GRADE_PRESETS)[g0.preset ?? 'none'];
  if (!base) throw new Error(`post grade must be one of ${GRADE_NAMES.join(', ')} (or {preset, saturation, contrast, temperature, lift, gamma, gain}), got ${JSON.stringify(g0.preset)}`);
  const grade = { ...base, ...g0, preset: g0.preset ?? 'none' };
  for (const k of ['lift', 'gamma', 'gain']) if (!Array.isArray(grade[k]) || grade[k].length !== 3 || grade[k].some((/** @type {any} */ x) => !Number.isFinite(x))) throw new Error(`post grade ${k} must be [r,g,b] numbers`);
  for (const k of ['saturation', 'contrast', 'temperature']) grade[k] = numOr(grade[k], base[k], `post grade ${k}`, -4, 4);
  hexRgb(grade.vignette_color);
  if (p.vignette !== undefined) grade.vignette = numOr(p.vignette, 0, 'post vignette', 0, 1);
  let dof = null;
  if (p.dof !== undefined && p.dof !== null && p.dof !== false) {
    if (typeof p.dof !== 'object' || !Number.isFinite(p.dof.focus) || !(p.dof.focus > 0)) throw new Error('post dof must be {focus: metres to the sharp plane (> 0), aperture?: 0.002 (blur per metre out of focus), max_blur?: 0.01}');
    dof = { focus: p.dof.focus, aperture: numOr(p.dof.aperture, 0.002, 'post dof aperture', 0, 1), max_blur: numOr(p.dof.max_blur, 0.01, 'post dof max_blur', 0, 0.1) };
  }
  const sh = p.shafts !== null && typeof p.shafts === 'object' ? p.shafts.strength : p.shafts;
  return { grade, dof, shafts: numOr(sh, 0, 'post shafts', 0, 2), streaks: numOr(p.streaks, 0, 'post streaks', 0, 1) };
}
