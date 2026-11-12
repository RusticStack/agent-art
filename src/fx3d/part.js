// Part type "fx" (package F1): a faceted 3D effect frozen at time t, built from the same simulation the three.js
// runtime plays (packages/three/src/fxsim.js; ./fxsim.js is a byte-identical copy, checked by test/fx3d.test.js).
// Chunky low-poly puffs for smoke / dust / explosions, glowing cones for exhaust, star spikes for a muzzle flash,
// shards for sparks, streaks for tracers and engine trails, hex tiles for a shield ripple, rocks for debris.
// The part also writes a marker {marker:"fx", fx:{..metres}} into the glb so a game can play the live effect there
// (createFXFromModel in '@rusticstack/agent-art-three/fx').
import { Mesh } from '../model/mesh.js';
import { glowTex } from '../structures.js';
import { UNITS_PER_METRE } from '../model/style.js';
import { resolveFX, fxInstances, fxShapeTriangles, FX_STRIDE } from './fxsim.js';

/** Length fields of an fx part (internal units in the builder; metres in the marker). */
export const FX_LENGTHS = ['at', 'path', 'speed', 'gravity', 'size', 'length', 'radius', 'radius_spawn', 'range'];
const FX_KEYS = new Set(['type', 'kind', 'count', 'life', 'loop', 't', 'dir', 'spread', 'drag', 'spin', 'hot', 'ramp', 'blend', 'shape', 'seed', 'soft', 'socket', ...FX_LENGTHS]); // T2: soft (F3), socket (F2)

/** The spec for the runtime: the part's own fx fields, lengths in metres. */
function markerSpec(a) {
  const out = {};
  for (const [k, v] of Object.entries(a)) {
    if (!FX_KEYS.has(k) || k === 'type' || k === 't' || k === 'at' || v === undefined) continue;
    out[k] = FX_LENGTHS.includes(k) ? (Array.isArray(v) ? v.map((x) => (Array.isArray(x) ? x.map((y) => y / UNITS_PER_METRE) : x / UNITS_PER_METRE)) : v / UNITS_PER_METRE) : v;
  }
  return out;
}

/**
 * fx {kind, t?, at?, dir?, path?, count?, life?, size?, length?, radius?, speed?, spread?, gravity?, drag?, spin?, hot?,
 * ramp?, blend?, shape?, seed?, loop?}: the effect's pieces at time t as flat-shaded geometry (one material per ramp
 * colour; additive pieces are emissive, unlit and double-sided).
 */
export function fxPart(a0, ctx) {
  // no kind: a smoke column (every part type builds from its defaults); a wrong kind is an error naming the list
  const a = a0.kind === undefined ? { ...a0, kind: 'smoke' } : a0;
  const unknown = Object.keys(a).filter((k) => !FX_KEYS.has(k) && !['name', 'id', 'parent', 'material', 'rotate', 'turn', 'scale', 'mirror', 'hidden', 'cell', 'transform', 'array', 'on_hull', 'rotate_about', 'paint_zones', 'displace', 'overlays', 'texel_weight', 'at'].includes(k));
  const fx = resolveFX({ ...a, at: [0, 0, 0] }, UNITS_PER_METRE);
  const buf = new Float32Array(fx.count * FX_STRIDE);
  fxInstances(fx, fx.t, buf);
  const shape = fxShapeTriangles(fx.shape, fx.seed);
  const add = fx.blend === 'additive', mats = new Map();
  // T2 (F3): soft:0..1 (or true = 0.6) on solid pieces: a faded core and a fainter larger shell per piece (alpha steps of 1/8)
  const soft = add ? 0 : Math.max(0, Math.min(1, a.soft === true ? 0.6 : Number(a.soft) || 0));
  const q8 = (x) => Math.max(0.125, Math.round(x * 8) / 8);
  const fade = (T, op) => (op >= 1 ? T : { ...T, key: `|fxs${op}`, material: { opacity: op, glass: false, double_sided: false, blend: true } });
  const matFor = (stop, alpha) => {
    const hex = fx.rampHex[stop], hot = !add && fx.hot > 0 && stop < fx.ramp.length / 2;
    const key = `${hex}|${add ? Math.round(alpha * 4) : hot ? 'h' : 's'}`;
    if (mats.has(key)) return mats.get(key);
    let T;
    if (add) {
      const base = glowTex(ctx, hex), op = Math.max(0.25, Math.round(alpha * 4) / 4);
      T = { ...base, key: `${base.key}|fxa${op}`, material: { opacity: op, glass: false, double_sided: true, blend: true, additive: true } };
    } else T = hot ? glowTex(ctx, hex) : ctx.tex(hex);
    mats.set(key, T);
    return T;
  };
  const m = new Mesh();
  const P = shape.positions, N = shape.normals;
  for (let i = 0; i < fx.count; i++) {
    const o = i * FX_STRIDE, sx = buf[o + 3], sy = buf[o + 4], sz = buf[o + 5], al = buf[o + 13];
    if (!(sx > 1e-6 && sy > 1e-6 && sz > 1e-6) || al < 0.05) continue;
    const [px, py, pz, qx, qy, qz, qw] = [buf[o], buf[o + 1], buf[o + 2], buf[o + 6], buf[o + 7], buf[o + 8], buf[o + 9]];
    // nearest ramp stop to the piece's colour
    let stop = 0, best = Infinity;
    fx.ramp.forEach((c, k) => { const dd = (c[0] - buf[o + 10]) ** 2 + (c[1] - buf[o + 11]) ** 2 + (c[2] - buf[o + 12]) ** 2; if (dd < best) { best = dd; stop = k; } });
    const T0 = matFor(stop, al), T = soft ? fade(T0, q8((1 - 0.35 * soft) * al)) : T0;
    const rot = (x, y, z) => {
      // v' = q v q*
      const ix = qw * x + qy * z - qz * y, iy = qw * y + qz * x - qx * z, iz = qw * z + qx * y - qy * x, iw = -qx * x - qy * y - qz * z;
      return [ix * qw + iw * -qx + iy * -qz - iz * -qy, iy * qw + iw * -qy + iz * -qx - ix * -qz, iz * qw + iw * -qz + ix * -qy - iy * -qx];
    };
    for (const [TT, k0] of soft ? [[T, 1], [fade(T0, q8(0.3 * soft * al)), 1 + 0.35 * soft]] : [[T, 1]]) for (let v = 0; v < P.length; v += 9) {
      const tri = [0, 3, 6].map((k) => { const r = rot(P[v + k] * sx * k0, P[v + k + 1] * sy * k0, P[v + k + 2] * sz * k0); return [r[0] + px, r[1] + py, r[2] + pz]; });
      const nl = rot(N[v] / sx, N[v + 1] / sy, N[v + 2] / sz), l = Math.hypot(nl[0], nl[1], nl[2]) || 1, n = nl.map((x) => x / l);
      m.face(TT, tri, n, [[0, 0], [1, 0], [0, 1]], n, 0);
    }
  }
  // the part's placement (at, rotate, ...) moves the geometry and this marker together
  m.markers = [{ kind: 'fx', pos: [0, 0, 0], dir: fx.dir, data: { fx: markerSpec(a) } }];
  const notes = [];
  if (unknown.length) notes.push(`fx ignores ${unknown.join(', ')} (fx options: ${[...FX_KEYS].filter((k) => k !== 'type').join(', ')})`);
  if (!m.triangles) notes.push(`fx "${fx.kind}" has no live piece at t ${fx.t} s (life ${fx.life} s${fx.loop ? '' : ', one burst from t 0'}): give t inside the life`);
  if (notes.length) m.notes = notes;
  return m;
}
