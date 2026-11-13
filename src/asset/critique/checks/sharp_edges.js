// sharp_edges: parts whose exposed hard edges are mostly razor sharp (no bevel), judged part by part.
//
// Edges are welded by position, per part. An edge shared by two triangles of one part is HARD when
// its dihedral angle exceeds the class crease angle AND the shading normals split across it (smooth
// shaded facets, like the sides of a cylinder, are not edges); a concave (valley) edge is not judged.
// A hard edge is BEVELLED when one of its two faces is a narrow strip, i.e. the face polygon reaches
// no further than max(4 x class bevel width, 1/5 of the part's smallest side) from the edge line, and
// the angle is at most BEVEL_TURN (a chamfer splits a corner; a 90 deg edge beside a thin side is a
// plate rim, still sharp). Every other hard edge is SHARP. Smooth-shaded edges (round facets, P1.2 bevel
// strips, P1.1 soft edges) are softened for shading and skipped, up to BEVEL_TURN: a sharper corner
// softened only in its normals keeps a hard silhouette and is judged (metrics silhouette_len). Edges buried inside another closed part or
// lying within the contact distance of another part (seams where parts meet) do not count: only the
// outside of the asset is judged. A PART is sharp when the sharp share of its own exposed hard-edge
// length is over the class limit: other parts never dilute it. Boundary (open) edges are counted
// separately (open_mesh reports them).
// Foliage (Z3, limit P5): an edge between two faces of a leaf or flower material (the plant ramps of hedges, shrubs,
// crowns, flower beds, grass; not trunks, kerbs, pots or soil) is a fold of a leafy mass, not a machined corner that
// lacks a bevel. The faceted crown is the look; it is counted (metrics foliage_len) and not judged. The kerb of a bed,
// a pot and a trunk are still judged like any hard part.
import { NON_SOLID } from '../context.js';
import { triNormal } from '../../../meshkit.js';
import { bevelFix, bevelFor, setFix, advice, cand, setCmd } from '../fixes.js';
import { BEVEL_PART_TYPES } from '../../../projectstyle.js';
import { CHAR_SEGMENTS } from './style.js';

const DEG = 180 / Math.PI;
/**
 * Largest turn of a bevel edge (deg). A 45 deg chamfer splits a 90 deg corner; scaled non-uniformly it
 * splits it unevenly (e.g. 18 + 72), still a bevel; a 90 deg edge beside a thin side is a plate rim.
 */
export const BEVEL_TURN = 75;
const COS_TURN = Math.cos(BEVEL_TURN / DEG);
/** A part this share of the class reference distance across (or bigger) weighs fully. */
export const SHARP_VIEW = 0.25;
/** Score weight of a sharp part at full size (times its size share, at least 0.2). */
const SHARP_WEIGHT = { error: 10, warning: 5 };
/** Plant material roles that are hard things, judged like any part (the rest is foliage). */
const HARD_PLANT = new Set(['trunk', 'kerb', 'pot', 'soil']);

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
        if (q.bvh.near(m, spec.contact)) return false;
        if (q.solid && topo.get(j)?.closed && ctx.inside(q, m, true)) return false;
      }
      return true;
    };
    const per = new Map();
    let silhouette = 0, hard = 0, sharp = 0, bevelled = 0, hidden = 0, boundary = 0, nHard = 0, nSharp = 0, kitHard = 0, kitSharp = 0, concave = 0, foliage = 0;
    const leafy = (t) => { const p = S.groups[S.G[t]]?.tex?.plant; return !!p && !HARD_PLANT.has(p); };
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
      if (leafy(t1) && leafy(t2)) { foliage += L; continue; }
      // smooth shaded (facets of a round part, P1.2 bevel strips, a P1.1 soft edge): softened for shading.
      // A corner sharper than BEVEL_TURN with shading-only softening (no strip) still shows on the
      // silhouette: it stays judged (review 6, P1.1)
      const softShade = ang(cn(t1, e.a), cn(t2, e.a)) < 8 && ang(cn(t1, e.b), cn(t2, e.b)) < 8;
      if (softShade && c >= COS_TURN) continue;
      // a concave edge (a valley: where a joined part meets its target, an inner corner) catches no
      // highlight and takes no bevel: not judged
      const far = (t) => { for (let k = 0; k < 3; k++) { const v = S.T[t * 3 + k]; if (v !== e.a && v !== e.b) return ctx.point(v); } return null; };
      const o2 = far(t2);
      if (o2 && n1[0] * (o2[0] - A[0]) + n1[1] * (o2[1] - A[1]) + n1[2] * (o2[2] - A[2]) > 1e-9 * Math.max(1, L)) { concave += L; continue; }
      const mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2];
      const key = `${e.pi}|${mid.map((v) => v.toFixed(4)).join(',')}`;
      let ex = exposedCache.get(key);
      if (ex === undefined) { ex = exposed(mid, e.pi); exposedCache.set(key, ex); }
      if (!ex) { hidden += L; continue; }
      const deg = Math.acos(Math.max(-1, Math.min(1, c))) * DEG;
      const narrow = Math.max(4 * spec.bevel_width, 0.2 * minDim[e.pi]);
      const isBevel = deg <= BEVEL_TURN && (reach(t1, A, B) <= narrow || reach(t2, A, B) <= narrow);
      // kit assemblies: their own metric (kit_sharp_share), not the score
      if (q.kit) { kitHard += L; if (!isBevel) { kitSharp += L; const k = `${q.kit.type}|${q.kit.part}`; kitEdges.set(k, (kitEdges.get(k) || 0) + 1); } continue; }
      const r = per.get(e.pi) || { hard: 0, sharp: 0, edges: 0, worst: 0, at: null };
      per.set(e.pi, r);
      hard += L; r.hard += L; nHard++;
      if (isBevel) { bevelled += L; continue; }
      if (softShade) silhouette += L;
      sharp += L; r.sharp += L; r.edges++; nSharp++;
      if (L > r.worst) { r.worst = L; r.at = mid; }
    }
    const share = hard > 0 ? sharp / hard : 0;
    const issues = [];
    // per part: a part is sharp when the razor-sharp share of ITS exposed hard-edge length is over the
    // class limit; other parts never dilute it. It weighs by its size against the class view size
    // (SHARP_VIEW of the reference distance): a big sharp part is an error, a small one a warning.
    const view = SHARP_VIEW * spec.reference_distance;
    let sharpParts = 0;
    for (const [pi, r] of [...per].filter(([, r]) => r.sharp > 0 && r.sharp / r.hard > spec.sharp_share).sort((a, b) => b[1].sharp - a[1].sharp || a[0] - b[0])) {
      const q = parts[pi], b = q.bounds;
      const size = b ? Math.max(...[0, 1, 2].map((k) => b.max[k] - b.min[k])) : 0, rel = Math.min(1, size / view);
      const sev = rel >= 0.5 ? 'error' : 'warning';
      sharpParts++;
      issues.push({
        severity: sev, part: q.label, where: { at: r.at },
        measure: { sharp_len: r.sharp, hard_len: r.hard, share: r.sharp / r.hard, edges: r.edges, size, of_model_sharp: r.sharp / sharp },
        message: `${r.edges} razor-sharp edge${r.edges === 1 ? '' : 's'} (${(100 * r.sharp / r.hard).toFixed(0)}% of its hard-edge length; limit ${Math.round(100 * spec.sharp_share)}%): reads as low poly`,
        _key: `sharp_edges|${q.label}`, _labels: [q.label], _gen: () => softenCandidates(ctx, q), _rank: r.sharp,
        _weight: SHARP_WEIGHT[sev] * Math.max(0.2, rel),
      });
    }
    const kit = [...kitEdges].map(([k, n]) => { const [type, part] = k.split('|'); return { type, part, what: 'sharp edges', n }; });
    return {
      issues, kit,
      metrics: { sharp_parts: sharpParts, share, limit: spec.sharp_share, crease_angle: spec.crease_angle, view_size: view, hard_len: hard, sharp_len: sharp, bevelled_len: bevelled, ...(silhouette ? { silhouette_len: silhouette } : {}), hidden_len: hidden, concave_len: concave, ...(foliage ? { foliage_len: foliage } : {}), boundary_len: boundary, hard_edges: nHard, sharp_edges: nSharp, ...(kitHard ? { kit_sharp_share: kitSharp / kitHard, kit_hard_len: kitHard } : {}), ...(truncated ? { truncated, why: `time budget ${spec.budget_ms} ms (budget_ms raises it)` } : {}) },
    };
  },
};

/**
 * G1: in a styled art_project (ctx.project) a smooth part softens in the project's bevel character, never
 * a numeric chamfer the style check would then flag: an explicit bevel is removed (bevel:null: the project
 * bevel applies), a part without one gets {width, segments} of the project character (style.js bevelChar
 * reads it as that character). null outside a project, for a sharp project, or a part bevel does not reach.
 */
function styledBevelFix(ctx, q) {
  const st = ctx.project?.style;
  if (!st || ctx.spec.style !== 'smooth' || !q.p || q.assembly || !BEVEL_PART_TYPES.has(q.type) || q.p.broken || q.p.holes) return null;
  const ch = st.shape?.bevel ?? 'crisp';
  if (ch === 'sharp' || q.p.taper !== undefined || q.p.insets) return null;
  const b = q.p.bevel;
  // hard:true keeps every edge hard: dropping it lets the project bevel in
  if (q.p.hard === true) return setFix(ctx, q.target, b !== undefined && !(b && typeof b === 'object' && b._style) ? { hard: null, bevel: null } : { hard: null });
  if (b !== undefined && !(b && typeof b === 'object' && b._style)) return setFix(ctx, q.target, { bevel: null });
  return setFix(ctx, q.target, { bevel: { width: bevelFor(ctx, q), segments: CHAR_SEGMENTS[ch] ?? 2 } });
}

/**
 * Candidates that soften a part: its bevel / chamfer; then the same together with the parts touching
 * it (a chamfered rim stops touching its neighbour, whose own edge then shows: both are softened).
 */
function softenCandidates(ctx, q) {
  const f = styledBevelFix(ctx, q) ?? bevelFix(ctx, q);
  if (f.kind !== 'command') return { cands: [], advice: f };
  const what = (g, o) => {
    const p = g.apply.args.set[String(o.target)];
    if (p?.bevel === null) return `the project bevel, ${ctx.project.style.shape?.bevel ?? 'crisp'}`;
    if (p?.bevel && typeof p.bevel === 'object') return `${ctx.project?.style?.shape?.bevel ?? ''} bevel ${p.bevel.width} ${ctx.spec.unit}, ${p.bevel.segments} segments`.trim();
    return p?.bevel !== undefined ? `bevel ${p.bevel} ${ctx.spec.unit}` : 'chamfered rims';
  };
  const cands = [cand(f, `soften the edges of ${JSON.stringify(q.label)} (${what(f, q)}): `)];
  const pad = ctx.spec.contact, b = q.bounds;
  const touching = b ? ctx.parts.filter((o) => o !== q && o.solid && o.bounds && [0, 1, 2].every((k) => o.bounds.min[k] <= b.max[k] + pad && o.bounds.max[k] >= b.min[k] - pad)) : [];
  const set = { ...f.apply.args.set }, also = [];
  for (const o of touching) { const g = styledBevelFix(ctx, o) ?? bevelFix(ctx, o); if (g.kind === 'command') { Object.assign(set, g.apply.args.set); also.push(`${JSON.stringify(o.label)} (${what(g, o)})`); } }
  if (Object.keys(set).length > 1) cands.push(cand(setCmd(ctx, set), `soften the edges of ${JSON.stringify(q.label)} (${what(f, q)}) and of the parts it touches, ${also.join(', ')}: `, ' (their edges show once it is chamfered)'));
  return { cands, advice: advice(`soften the edges of ${JSON.stringify(q.label)} by hand: ${f.apply.args.set[String(q.target)]?.bevel !== undefined ? 'a bevel' : 'a chamfered profile'} did not verify`) };
}
