// sharp_edges: share of the hard-edge length that is razor sharp (no bevel).
//
// Edges are welded by position, per part. An edge shared by two triangles of one part is HARD when
// its dihedral angle exceeds the class crease angle AND the shading normals split across it (smooth
// shaded facets, like the sides of a cylinder, are not edges). A hard edge is BEVELLED when one of
// its two faces is a narrow strip, i.e. the face polygon reaches no further than
// max(4 x class bevel width, 1/5 of the part's smallest side) from the edge line, and the angle is at
// most 60 deg (a chamfer splits a corner; a 90 deg edge beside a thin side is a plate rim, still
// sharp). Every other hard edge is SHARP. Edges buried inside another closed part or lying within
// the contact distance of another part (seams where parts meet) do not count: only the outside of
// the asset is judged. Boundary (open) edges are counted separately (open_mesh reports them).
import { NON_SOLID } from '../context.js';
import { triNormal } from '../../../meshkit.js';
import { bevelFix, advice, cand, setCmd } from '../fixes.js';

const DEG = 180 / Math.PI;

export default {
  id: 'sharp_edges',
  title: 'razor-sharp hard edges (no bevel)',
  geometry: true,
  cost: '~0.5 s per 100k triangles',
  applies: (ctx) => (ctx.parts.some((q) => q.solid) ? true : 'no solid parts'),
  run(ctx) {
    const { soup: S, spec, parts } = ctx;
    const cosC = Math.cos(spec.crease_angle / DEG);
    const unit = (t) => { const n = triNormal(S.P, S.T, t), l = Math.hypot(n[0], n[1], n[2]) || 1; return [n[0] / l, n[1] / l, n[2] / l]; };
    // corner normal of triangle t at point v
    const cn = (t, v) => { for (let k = 0; k < 3; k++) if (S.T[t * 3 + k] === v) return [S.N[t * 9 + k * 3], S.N[t * 9 + k * 3 + 1], S.N[t * 9 + k * 3 + 2]]; return null; };
    const ang = (u, v) => { if (!u || !v) return 0; const lu = Math.hypot(...u) || 1, lv = Math.hypot(...v) || 1; return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (lu * lv)))) * DEG; };
    // reach of triangle t's face polygon from the line a-b
    const reach = (t, A, B) => {
      const g = S.groups[S.G[t]], f = S.F[t], d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], L = Math.hypot(...d) || 1;
      let m = 0;
      for (let k = f.v; k < f.v + f.vc; k++) {
        const w = [g.pos[k * 3] - A[0], g.pos[k * 3 + 1] - A[1], g.pos[k * 3 + 2] - A[2]];
        const c = [w[1] * d[2] - w[2] * d[1], w[2] * d[0] - w[0] * d[2], w[0] * d[1] - w[1] * d[0]];
        m = Math.max(m, Math.hypot(...c) / L);
      }
      return m;
    };
    const minDim = parts.map((q) => (q.bounds ? Math.max(1e-9, Math.min(...[0, 1, 2].map((k) => q.bounds.max[k] - q.bounds.min[k]).filter((v) => v > 1e-9))) : 0));
    const exposedCache = new Map();
    // false when the point is inside another closed solid part or touches another part
    const topo = ctx.topology();
    const exposed = (m, pi) => {
      for (const j of ctx.boxes().at(m, spec.contact)) {
        if (j === pi) continue;
        const q = parts[j];
        if (!q.tris.length || NON_SOLID.has(q.type)) continue;
        if (q.bvh.closest(m, spec.contact)) return false;
        if (q.solid && topo.get(j)?.closed && ctx.inside(q, m, true)) return false;
      }
      return true;
    };
    const per = new Map();
    let hard = 0, sharp = 0, bevelled = 0, hidden = 0, boundary = 0, nHard = 0, nSharp = 0, kitHard = 0, kitSharp = 0;
    const kitEdges = new Map();
    let truncated = 0, ne = 0;
    const E = ctx.edges();
    for (const e of E) {
      if ((++ne & 1023) === 0 && performance.now() > ctx.deadline) { truncated = E.length - ne; break; }
      const q = parts[e.pi];
      if (!q || !q.solid) continue;
      const A = ctx.point(e.a), B = ctx.point(e.b), L = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
      if (e.ts.length === 1) { boundary += L; continue; }
      if (e.ts.length !== 2) continue;
      const [t1, t2] = e.ts, n1 = unit(t1), n2 = unit(t2), c = n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2];
      if (c >= cosC) continue;
      if (ang(cn(t1, e.a), cn(t2, e.a)) < 8 && ang(cn(t1, e.b), cn(t2, e.b)) < 8) continue; // smooth shaded
      const mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2];
      const key = `${e.pi}|${mid.map((v) => v.toFixed(4)).join(',')}`;
      let ex = exposedCache.get(key);
      if (ex === undefined) { ex = exposed(mid, e.pi); exposedCache.set(key, ex); }
      if (!ex) { hidden += L; continue; }
      const deg = Math.acos(Math.max(-1, Math.min(1, c))) * DEG;
      const narrow = Math.max(4 * spec.bevel_width, 0.2 * minDim[e.pi]);
      const isBevel = deg <= 60 && (reach(t1, A, B) <= narrow || reach(t2, A, B) <= narrow);
      // kit assemblies: their own metric (kit_sharp_share), not the score
      if (q.kit) { kitHard += L; if (!isBevel) { kitSharp += L; const k = `${q.kit.type}|${q.kit.part}`; kitEdges.set(k, (kitEdges.get(k) || 0) + 1); } continue; }
      const r = per.get(e.pi) || { hard: 0, sharp: 0, edges: 0, worst: 0, at: null };
      per.set(e.pi, r);
      hard += L; r.hard += L; nHard++;
      if (isBevel) { bevelled += L; continue; }
      sharp += L; r.sharp += L; r.edges++; nSharp++;
      if (L > r.worst) { r.worst = L; r.at = mid; }
    }
    const share = hard > 0 ? sharp / hard : 0;
    const over = Math.max(0, share - spec.sharp_share) / Math.max(1e-9, 1 - spec.sharp_share);
    const issues = [];
    if (share > spec.sharp_share) {
      const sev = share > Math.min(0.95, 2 * spec.sharp_share) ? 'error' : 'warning';
      for (const [pi, r] of [...per].filter(([, r]) => r.sharp > 0).sort((a, b) => b[1].sharp - a[1].sharp || a[0] - b[0])) {
        const q = parts[pi];
        issues.push({
          severity: r.sharp / sharp >= 0.1 ? sev : 'warning', part: q.label, where: { at: r.at },
          measure: { sharp_len: r.sharp, hard_len: r.hard, share: r.sharp / r.hard, edges: r.edges, of_model_sharp: r.sharp / sharp },
          message: `${r.edges} razor-sharp edge${r.edges === 1 ? '' : 's'} (${(100 * r.sharp / r.hard).toFixed(0)}% of its hard-edge length, ${(100 * r.sharp / sharp).toFixed(0)}% of the model's sharp length): reads as low poly`,
          _key: `sharp_edges|${q.label}`, _labels: [q.label], _gen: () => softenCandidates(ctx, q), _rank: r.sharp,
        });
      }
    }
    const kit = [...kitEdges].map(([k, n]) => { const [type, part] = k.split('|'); return { type, part, what: 'sharp edges', n }; });
    return {
      issues, kit,
      // the score loses up to 35 points in proportion to how far the share is over the class limit
      penalty: 35 * over,
      metrics: { share, limit: spec.sharp_share, crease_angle: spec.crease_angle, hard_len: hard, sharp_len: sharp, bevelled_len: bevelled, hidden_len: hidden, boundary_len: boundary, hard_edges: nHard, sharp_edges: nSharp, ...(kitHard ? { kit_sharp_share: kitSharp / kitHard, kit_hard_len: kitHard } : {}), ...(truncated ? { truncated, why: `time budget ${spec.budget_ms} ms (budget_ms raises it)` } : {}) },
    };
  },
};

/**
 * Candidates that soften a part: its bevel / chamfer; then the same together with the parts touching
 * it (a chamfered rim stops touching its neighbour, whose own edge then shows: both are softened).
 */
function softenCandidates(ctx, q) {
  const f = bevelFix(ctx, q);
  if (f.kind !== 'command') return { cands: [], advice: f };
  const cands = [cand(f)];
  const pad = ctx.spec.contact, b = q.bounds;
  const touching = b ? ctx.parts.filter((o) => o !== q && o.solid && o.bounds && [0, 1, 2].every((k) => o.bounds.min[k] <= b.max[k] + pad && o.bounds.max[k] >= b.min[k] - pad)) : [];
  const set = { ...f.apply.args.set };
  for (const o of touching) { const g = bevelFix(ctx, o); if (g.kind === 'command') Object.assign(set, g.apply.args.set); }
  if (Object.keys(set).length > 1) cands.push(cand(setCmd(ctx, set), '', ' (softens the parts it touches too: their edges show once it is chamfered)'));
  return { cands, advice: advice(`soften the edges of ${JSON.stringify(q.label)}: ${f.text} (did not verify)`) };
}
