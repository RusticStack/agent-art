// FM1 D: direct edits on a built form (before mirroring), stored in form.edits and replayed on every build.
import { applyOp } from './form.js';
import { applyCutChain } from './formdraw.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];

export const EDIT_OPS = ['move', 'slide', 'scale', 'split', 'collapse', 'add_ridge', 'flip_edge', 'extrude', 'inset', 'bevel', 'pull', 'shade', 'delete_face', 'add_face', 'add_point', 'cut_chain'];
function massOf(masses, e, where) {
  if (e.mass !== undefined) { const m = masses.find((x) => x.id === e.mass); if (!m) throw new Error(`${where}: no mass "${e.mass}" (masses: ${masses.map((x) => x.id).join(', ')})`); return m; }
  const pt = e.pt ?? (Array.isArray(e.edge) ? e.edge[0] : Array.isArray(e.pts) ? e.pts[0] : null);
  if (e.face !== undefined) { const m = masses.find((x) => x.polys.some((p) => p.id === e.face)); if (m) return m; }
  if (pt) { const m = masses.find((x) => x.polys.some((p) => p.ids.includes(pt))); if (m) return m; }
  return masses[0];
}
const need = (P, id, where) => { const p = P.get(id); if (!p) throw new Error(`${where}: no point "${id}"`); return p; };
/** Apply one resolved edit to the built (pre-mirror) form {masses, P}. */
export function applyEdit(F, e, where) {
  const { masses, P } = F;
  const m = massOf(masses, e, where);
  switch (e.op) {
    case 'move': { const p = need(P, e.pt, where); P.set(e.pt, Array.isArray(e.to) ? e.to.slice() : add(p, e.by || [0, 0, 0])); return; }
    case 'add_point': { if (!Array.isArray(e.at)) throw new Error(`${where}: add_point needs id and at:[x,y,z]`); P.set(e.id, e.at.slice()); return; }
    case 'slide': { const a = need(P, e.pt, where), b = need(P, e.toward, where), L = Math.hypot(...sub(b, a)); const t = e.t !== undefined ? Number(e.t) : Number(e.d ?? 0) / (L || 1); P.set(e.pt, add(a, mul(sub(b, a), t))); return; }
    case 'scale': { const ids = e.pts || []; const c = e.about ?? mul(ids.reduce((s, id) => add(s, need(P, id, where)), [0, 0, 0]), 1 / Math.max(1, ids.length)); const s = Array.isArray(e.s) ? e.s : [e.s, e.s, e.s]; for (const id of ids) { const q = sub(P.get(id), c); P.set(id, add(c, [q[0] * s[0], q[1] * s[1], q[2] * s[2]])); } return; }
    case 'pull': { const c = need(P, e.pt, where).slice(), r = Number(e.falloff ?? 0); const by = e.by || [0, 0, 0]; for (const [id, q] of P) { const dd = Math.hypot(...sub(q, c)); const w = id === e.pt ? 1 : r > 0 && dd < r ? (1 - (dd / r) ** 2) ** 2 : 0; if (w > 0) P.set(id, add(q, mul(by, w))); } return; }
    case 'split': applyOp(m, P, { subdivide: e.face, from: e.from, to: e.to, crease: e.crease }, where); return;
    case 'extrude': applyOp(m, P, { extrude: e.face, d: e.d }, where); return;
    case 'inset': applyOp(m, P, { inset: e.face, w: e.w, d: e.d }, where); return;
    case 'bevel': applyOp(m, P, { bevel: e.edge, w: e.w }, where); return;
    case 'cut_chain': applyCutChain(F, e, where); return; // X4: a drawn ridge, resolved to 3D points (src/model/formdraw.js)
    case 'add_ridge': if (!Array.isArray(e.pts) || !e.pts.every((q) => typeof q === 'string')) throw new Error(`${where}: add_ridge pts are point ids; a drawn ridge also needs view or cam (pts:[[u,v],..])`); m.ridges.push({ ids: e.pts.slice(), crease: e.crease ?? 'hard', id: e.id ?? `${m.id}.re${m.ridges.length}` }); return;
    case 'shade': { const sh = e.shade; if (e.face !== undefined) { const p = m.polys.find((x) => x.id === e.face); if (!p) throw new Error(`${where}: no face "${e.face}"`); p.shade = sh; } else m.shade = sh; return; }
    case 'delete_face': { const i = m.polys.findIndex((x) => x.id === e.face); if (i < 0) throw new Error(`${where}: no face "${e.face}"`); m.polys.splice(i, 1); return; }
    case 'add_face': { for (const id of e.pts || []) need(P, id, where); m.polys.push({ ids: e.pts.slice(), id: e.id ?? `${m.id}.fe${m.polys.length}`, mat: e.material ?? m.material, shade: e.shade }); return; }
    case 'collapse': {
      const [a, b] = e.edge || [];
      const A = need(P, a, where), B = need(P, b, where);
      if (e.at === 'mid' || e.at === undefined) P.set(a, mul(add(A, B), 0.5));
      for (const mm of masses) {
        mm.polys = mm.polys.map((p) => ({ ...p, ids: p.ids.map((x) => (x === b ? a : x)).filter((x, i, arr) => x !== arr[(i + 1) % arr.length]) })).filter((p) => p.ids.length >= 3);
        mm.ridges = mm.ridges.map((r) => ({ ...r, ids: r.ids.map((x) => (x === b ? a : x)).filter((x, i, arr) => i === 0 || x !== arr[i - 1]) })).filter((r) => r.ids.length >= 2);
      }
      return;
    }
    case 'flip_edge': {
      const [a, b] = e.edge || [];
      const T = m.polys.map((p, i) => [p, i]).filter(([p]) => p.ids.length === 3 && p.ids.includes(a) && p.ids.includes(b));
      if (T.length !== 2) throw new Error(`${where}: flip_edge needs edge ${a}-${b} between two triangles (found ${T.length}); split quads first`);
      const [[t1, i1], [t2, i2]] = T, c = t1.ids.find((x) => x !== a && x !== b), d = t2.ids.find((x) => x !== a && x !== b);
      // keep t1's winding: t1 = [.., a, b, ..] order
      const k = t1.ids.indexOf(a), ab = t1.ids[(k + 1) % 3] === b;
      m.polys[i1] = { ...t1, ids: ab ? [c, a, d] : [c, d, a] };
      m.polys[i2] = { ...t2, ids: ab ? [d, b, c] : [d, c, b] };
      return;
    }
    default: throw new Error(`${where}: unknown edit op ${JSON.stringify(e.op)}; ops: ${EDIT_OPS.join(', ')}`);
  }
}
