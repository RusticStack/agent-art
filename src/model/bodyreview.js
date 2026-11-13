// Y1 (item 6): the build review that pushes toward bodies. Counts the separate add paths of a view that touch or
// nearly touch, names the groups that should be one body (with the join call), and warns "plate stack" when most
// parts are extrusions much thinner than they are long.
import { inside } from './blueprint.js';

const TOL = 0.0025; // m: parts closer than this read as touching
const THIN = 0.25;  // an extrusion thinner than this share of its length is a plate

const bboxOf = (P) => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const [u, v] of P) { if (u < a) a = u; if (v < b) b = v; if (u > c) c = u; if (v > d) d = v; } return [a, b, c, d]; };
const segDist = (p, A, B) => { const dx = B[0] - A[0], dy = B[1] - A[1], l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p[0] - A[0]) * dx + (p[1] - A[1]) * dy) / l2)); return Math.hypot(p[0] - A[0] - dx * t, p[1] - A[1] - dy * t); };
function near(A, B) {
  for (const [P, Q] of [[A, B], [B, A]]) for (const p of P) {
    if (inside(p, Q)) return true;
    for (let i = 0; i < Q.length; i++) if (segDist(p, Q[i], Q[(i + 1) % Q.length]) <= TOL) return true;
  }
  return false;
}
/** Add paths that build a solid of their own (no cloth, cable, decal plate, ground sheet). */
const solids = (P) => P.filter((p) => p.op === 'add' && !p.cloth && !(p.rs && p.rs.cable) && !p.deco && p.ground !== true && Array.isArray(p.depth));

/**
 * Y1 (item 4): how much of each side carries detail. Parts wholly on one side of the centre are counted per side
 * (a mirrored part counts on both). -> {} | {sides:{plus, minus, centred, hint?}}
 */
export function sidesReview(N) {
  const P = solids(N.views?.side ?? []);
  let plus = 0, minus = 0, centred = 0;
  for (const p of P) {
    const a = p.depth[0] > 1e-9, b = p.depth[1] < -1e-9;
    if (!a && !b) { centred++; continue; }
    if (p.mirror) { plus++; minus++; } else if (a) plus++; else minus++;
  }
  const hi = Math.max(plus, minus), lo = Math.min(plus, minus);
  if (hi < 3) return {};
  const out = { plus_x: plus, minus_x: minus, centred };
  if (lo < hi * 0.5) out.hint = `the ${plus > minus ? '-x' : '+x'} side carries ${lo} of the ${hi} one-sided parts: it will look blank from there. blueprint {name, patch:{put:{sides:"both"}}} mirrors every one-sided part (side:"near" on a path keeps it as drawn), or draw that side with x spans of the other sign`;
  return { sides: out };
}

/**
 * -> {} | {loose_parts, join_hint?:[{parts:[ids], call}], plate_stack?}. loose = add paths in no body; a group = loose
 * paths that touch (outlines within 2.5 mm, depth spans meeting).
 */
export function bodyReview(N, view = 'side') {
  const P = solids(N.views?.[view] ?? []);
  if (P.length < 2) return {};
  const inBody = new Set((N.bodies ?? []).flatMap((b) => b.of));
  const loose = P.filter((p) => !inBody.has(p.id));
  const out = {};
  // groups of touching loose parts
  const par = loose.map((_, i) => i), find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  const B = loose.map((p) => bboxOf(p.pts));
  for (let i = 0; i < loose.length; i++) for (let j = i + 1; j < loose.length; j++) {
    const a = B[i], b = B[j], p = loose[i], q = loose[j];
    if (a[0] > b[2] + TOL || b[0] > a[2] + TOL || a[1] > b[3] + TOL || b[1] > a[3] + TOL) continue;
    if (p.depth[0] > q.depth[1] + TOL || q.depth[0] > p.depth[1] + TOL) continue;
    if (near(p.pts, q.pts)) par[find(i)] = find(j);
  }
  const groups = new Map();
  loose.forEach((p, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(p); });
  const big = [...groups.values()].filter((g) => g.length >= 2).sort((x, y) => y.length - x.length);
  if (big.length) {
    out.loose_parts = `${loose.length} of ${P.length} parts are in no body; ${big.reduce((s, g) => s + g.length, 0)} of them touch another loose part`;
    out.join_hint = big.slice(0, 3).map((g, k) => {
      const ids = g.slice(0, 12).map((p) => p.id), bev = Math.max(0.002, ...g.map((p) => p.bevel || 0));
      return { parts: g.length, call: `blueprint {name, patch:{put:{bodies:[${(N.bodies ?? []).map((b) => `{id:"${b.id}", ..}`).concat(`{id:"body_${k + 1}", of:${JSON.stringify(ids)}${g.length > 12 ? ' (+ the rest)' : ''}, chamfer:${+bev.toFixed(4)}, fillet:${+(bev * 2).toFixed(4)}}`).join(', ')}]}}} then build_layers: one closed solid, the chamfer runs across the joins` };
    });
  }
  // plate stack: most solids are plain extrusions far thinner than long
  const plain = P.filter((p) => !p.sections && !p.profile && !p.taper && !p.fit && !p.limb && !p.revolve && !p.wrap && !p.rs && !p.tilt);
  const thin = plain.filter((p) => { const b = bboxOf(p.pts), len = Math.max(b[2] - b[0], b[3] - b[1]); return p.depth[1] - p.depth[0] < THIN * len; });
  const looseThin = thin.filter((p) => !inBody.has(p.id));
  if (P.length >= 4 && looseThin.length > P.length * 0.5) out.plate_stack = `plate stack: ${looseThin.length} of ${P.length} parts are loose extrusions thinner than ${THIN * 100} % of their length. Bodies first, parts second: join the big ones (join:"<body id>" on the paths + bodies:[{id, chamfer, fillet}]), draw frames and bars as a limb (thickness that changes along the length), give masses depth (art_help {topic:"3d", section:"blueprint"}: BODIES FIRST)`;
  return out;
}
