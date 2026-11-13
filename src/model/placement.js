// Part placement: transform matrix, mirror and array copies, model origin, boolean parts (moved
// from model3d.js).
import { booleanMesh } from '../csg.js';
import { formWear } from './wearform.js';
import { matMul, mT, mS, mRX, mRY, mRZ, vec3 } from './math.js';

// ---------- transforms + assembly ----------
/** Rotation pivot of a part: transform.pivot, rotate_about, or a 3-element pivot (a 2-element pivot is the extrude/lathe canvas pivot). */
function rotPivot(p) {
  const t = p.transform || {};
  const v = t.pivot ?? p.rotate_about ?? (Array.isArray(p.pivot) && p.pivot.length === 3 ? p.pivot : null);
  if (v === null || v === undefined) return null;
  if (!Array.isArray(v) || v.length !== 3 || v.some((x) => !Number.isFinite(Number(x)))) throw new Error('pivot must be [x,y,z] px (part-local point to rotate and scale about)');
  return v.map(Number);
}
/**
 * Part placement: scale, then rotate [x,y,z] degrees about the FIXED axes X, then Y, then Z (= R
 * = Rz * Ry * Rx), then turn (90° steps about y), all about the part's own origin (its local
 * 0,0,0: bottom-centre for most builders) or about pivot:[x,y,z] (local px); then translate by
 * at (px) + cell * grid.
 */
export function partMatrix(p, grid = 32) {
  if (p._matrix) return p._matrix.slice(); // a builder part inside a scene group (src/scene/expand.js)
  const t = p.transform || {};
  const at = vec3(t.translate ?? t.at ?? p.at), cell = vec3(t.cell ?? p.cell), rot = vec3(t.rotate ?? p.rotate), sc = vec3(t.scale ?? p.scale, 1);
  const turn = Number(t.turn ?? p.turn ?? 0);
  let M = mS(...sc);
  M = matMul(mRX(rot[0]), M); M = matMul(mRY(rot[1]), M); M = matMul(mRZ(rot[2]), M);
  if (turn) M = matMul(mRY(turn * 90), M);
  const pv = rotPivot(p);
  if (pv) M = matMul(mT(pv[0], pv[1], pv[2]), matMul(M, mT(-pv[0], -pv[1], -pv[2])));
  return matMul(mT(at[0] + cell[0] * grid, at[1] + cell[1] * grid, at[2] + cell[2] * grid), M);
}
const MIRROR = { x: [-1, 1, 1], y: [1, -1, 1], z: [1, 1, -1] };
/** mirror:x|y|z|[..]: every placement also gets copies mirrored across the model's x=0 / y=0 / z=0 planes (all combinations for a list). */
function mirrorMatrices(p, mats) {
  if (p.mirror === undefined || p.mirror === null || p.mirror === false) return mats;
  const axes = [...new Set([].concat(p.mirror).map((v) => String(v).toLowerCase()))];
  for (const ax of axes) if (!MIRROR[ax]) throw new Error(`mirror must be "x", "y", "z" or a list of them (got ${JSON.stringify(p.mirror)})`);
  let out = mats;
  for (const ax of axes) out = out.flatMap((M) => [M, matMul(mS(...MIRROR[ax]), M)]);
  return out;
}
function arrayMatrices(p, M, grid) {
  const arr = p.array;
  if (!arr) return [M];
  const count = Math.max(1, Math.min(1000, Math.round(Number(arr.count ?? 2))));
  const step = vec3(arr.step), cstep = vec3(arr.cell_step), rot = vec3(arr.rotate), turn = Number(arr.turn ?? 0);
  if (arr.about !== undefined && arr.about !== null && (!Array.isArray(arr.about) || arr.about.length !== 3)) throw new Error('array.about must be [x,y,z] px (centre of a radial array, model coordinates)');
  const about = arr.about ? vec3(arr.about) : null;
  const out = [];
  for (let k = 0; k < count; k++) {
    const R = matMul(mRY(turn * 90 * k), matMul(mRZ(rot[2] * k), matMul(mRY(rot[1] * k), mRX(rot[0] * k))));
    // radial array: copy k = the placed part rotated k steps about the world point `about`, then stepped
    if (about) { out.push(matMul(mT((step[0] + cstep[0] * grid) * k + about[0], (step[1] + cstep[1] * grid) * k + about[1], (step[2] + cstep[2] * grid) * k + about[2]), matMul(R, matMul(mT(-about[0], -about[1], -about[2]), M)))); continue; }
    // copy k: rotated about its own origin (local), then stepped in world space
    out.push(matMul(mT((step[0] + cstep[0] * grid) * k, (step[1] + cstep[1] * grid) * k, (step[2] + cstep[2] * grid) * k), matMul(M, R)));
  }
  return out;
}

/** Translation applied to put the model origin at 0 (px). */
export function originShift(def, mesh, firstTex) {
  const o = def.origin ?? 'auto';
  if (Array.isArray(o)) return { mode: 'custom', shift: vec3(o).map((v) => -v) };
  // auto: keep part coordinates. Every builder already puts its origin at the canvas meta.pivot
  // (extrude/lathe) or bottom-centre (floor: top-centre), so grid placements survive export.
  const mode = o === 'auto' ? (firstTex?.pivot ? 'pivot' : 'parts') : o;
  if (mode === 'pivot' || mode === 'parts' || mode === 'none') return { mode, shift: [0, 0, 0] };
  const b = mesh.bounds();
  const c = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
  if (mode === 'center') return { mode, shift: c.map((v) => -v) };
  if (mode === 'bottom') return { mode, shift: [-c[0], -b.min[1], -c[2]] };
  throw new Error('origin must be auto (keep part coordinates), bottom (recentre to bottom-centre), center, pivot or [x,y,z] px');
}

/**
 * boolean:"subtract"|"union"|"intersect" on a part: it cuts / joins its target (target: part
 * index, id or name; default the nearest earlier non-boolean part) after both are placed, and is
 * not emitted itself. Applied in part order.
 */
function applyBooleans(def, placed, parts, mesh, hooks = null) {
  const find = (k, i) => {
    if (k === undefined || k === null) { for (let j = i - 1; j >= 0; j--) if (placed[j] && !(def.parts[j].boolean)) return j; throw new Error(`part ${i}: boolean needs an earlier part to cut (or target)`); }
    if (typeof k === 'number' || /^\d+$/.test(String(k))) return Number(k);
    const j = def.parts.findIndex((p) => p && (p.id === k || p.name === k));
    if (j < 0) throw new Error(`part ${i}: boolean target "${k}" is not a part index, id or name`);
    return j;
  };
  const cutTargets = new Set();
  def.parts.forEach((p, i) => {
    if (p && p.type === 'body' && !p.hidden && hooks) { hooks.body(i); return; } // Y1: a joined body, in part order
    if (!p || p.boolean === undefined || p.boolean === null || p.hidden || !placed[i]) return;
    const op = p.boolean;
    if (!['subtract', 'union', 'intersect'].includes(op)) throw new Error(`part ${i}: boolean must be subtract, union or intersect`);
    let t = find(p.target, i);
    if (hooks && hooks.joined.has(t)) t = hooks.joined.get(t); // a cut on a part that is now inside a body cuts the body
    if (t === i || !placed[t]) throw new Error(`part ${i}: boolean target ${t} is not a placed part (instanced models and consumed cutters cannot be targets)`);
    const before = placed[t].triangles;
    placed[t] = booleanMesh(op, placed[t], placed[i], p.boolean_method ? { method: p.boolean_method } : {});
    cutTargets.add(t);
    placed[i] = null;
    parts[parts.findIndex((x) => x.i === i)].boolean = { op, target: t };
    const pt = parts.find((x) => x.i === t);
    if (pt) { pt.triangles = placed[t].triangles; pt.boolean_result = { before, after: placed[t].triangles }; }
  });
  // K1 (L12): wear {edges / cavity / streaks} on a part that was cut runs again on the cut result, so the faces the cut
  // made (pocket floors and walls) are worn by their form too
  for (const t of cutTargets) { const w = def.parts[t]?.wear; if (placed[t] && w && typeof w === 'object' && (w.edges || w.cavity || w.streaks)) placed[t] = formWear(placed[t], w); }
  placed.forEach((m, j) => { if (!m) return; if (hooks && hooks.hostTag) for (const { f } of m.faces) f.hp = j; mesh.add(m); }); // Z1: hostTag = faces remember the part they ended up in (wrap_decal hosts)
}

export { rotPivot, mirrorMatrices, arrayMatrices, applyBooleans };
