// open_mesh: parts that should be closed shells but have holes or broken edges.
//
// Per part, edges welded by position (the counts of meshkit manifoldReport, per part): open edges
// (one triangle; T-junctions, where a split edge runs along another edge of the part, are not
// holes), non-manifold edges (more than two triangles whose windings do not cancel) and flipped
// edges (two triangles wound the same way). Booleans, fusion and bakes need closed shells. Planes,
// decals, cards, neon, holograms, greebles and catwalks are open by design and skipped.
import { OPEN_OK } from '../context.js';
import { setFix, remeshCmd, advice, fields, nm, rnd } from '../fixes.js';

export default {
  id: 'open_mesh',
  title: 'parts that should be closed but are open or broken',
  geometry: true,
  cost: '~0.3 s per 100k triangles',
  applies: (ctx) => (ctx.parts.some((q) => want(q)) ? true : 'no part needs a closed shell'),
  run(ctx) {
    const topo = ctx.topology();
    const issues = [];
    let closed = 0, open = 0;
    for (const q of ctx.parts) {
      if (!want(q)) continue;
      const r = topo.get(q.i);
      if (!r || r.closed) { closed++; continue; }
      open++;
      const what = [r.open && `${r.open} open edge${r.open === 1 ? '' : 's'} (${r.open_len.toFixed(1)} ${ctx.spec.unit})`, r.nonManifold && `${r.nonManifold} non-manifold`, r.flipped && `${r.flipped} flipped`].filter(Boolean).join(', ');
      issues.push({
        severity: r.open || r.nonManifold ? 'error' : 'warning', part: q.label, ...(r.at ? { where: { at: r.at } } : {}),
        measure: { open_edges: r.open, open_len: r.open_len, non_manifold: r.nonManifold, flipped: r.flipped, triangles: q.tris.length },
        message: `not a closed shell: ${what}; booleans, fusion and bakes need closed parts`,
        ...fields(closeFix(ctx, q, r)), _rank: r.open_len + r.nonManifold + r.flipped,
      });
    }
    return { issues, metrics: { checked: closed + open, closed, open } };
  },
};

function want(q) { return q.tris.length > 0 && !q.consumed && !OPEN_OK.has(q.type); }

/**
 * Close a part today: the builder's own cap option where there is one, boolean_method:"robust" for an
 * open boolean result, else a cleanup remesh (a command too: its result is a new model, out).
 */
function closeFix(ctx, q, r) {
  const p = q.p, t = q.type;
  const remesh = remeshCmd(ctx), why = ' (welds, fixes winding, fills holes up to 16 edges; the result is a baked mesh)';
  const rm = (pre) => ({ ...remesh, text: `${pre}${remesh.text}${why}` });
  if (r.flipped && !r.open && !r.nonManifold) return rm('mixed winding: ');
  if (q.target === null || q.target === undefined) return rm(`${nm(q.label)} comes from ${q.assembly ? `${q.assembly.type} assembly ${JSON.stringify(q.assembly.part)}` : 'a generated part'}: `);
  if ((t === 'tube' || t === 'sweep') && p.caps === false) return setFix(ctx, q.target, { caps: true });
  if (t === 'hull' && (p.caps === false || p.caps === 'nose' || p.caps === 'tail')) return setFix(ctx, q.target, { caps: true });
  if (t === 'lathe' && p.cap === false) return setFix(ctx, q.target, { cap: true });
  if (t === 'revolve' && Number(p.arc ?? 360) < 360) { const f = setFix(ctx, q.target, { arc: null }); return { ...f, text: `${f.text} (a partial revolve, arc < 360, is open at its ends); or ${remesh.text}` }; }
  if (t === 'revolve' && Array.isArray(p.profile) && p.profile.length >= 2) {
    const P = p.profile.map((v) => [Number(v[0]), Number(v[1])]), a = P[0], b = P[P.length - 1];
    const loops = Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;
    if (!loops && (a[0] > 1e-6 || b[0] > 1e-6)) {
      const th = Math.max(ctx.spec.unit === 'px' ? 0.5 : 0.002, 0.1 * Math.min(...P.map((v) => v[0]).filter((v) => v > 0)));
      const ring = [...P, ...[...P].reverse().map(([r0, y]) => [Math.max(0, r0 - th), y]), P[0]].map((v) => v.map((x) => rnd(ctx, x)));
      const f = setFix(ctx, q.target, { profile: ring });
      return { ...f, text: `${f.text} (its profile neither starts and ends on the axis, r 0, nor loops back: this gives the band a thickness; or add [0, y] points at both ends for a solid)` };
    }
  }
  if (t === 'model') return advice(`fix the placed model: art_asset {action:"critique", name:${JSON.stringify(p.model)}, checks:["open_mesh"]}`);
  const cut = q.merged.map((i) => ctx.parts[i]).find((c) => c && c.p.boolean_method !== 'robust' && c.target !== null && c.target !== undefined);
  if (cut) { const f = setFix(ctx, cut.target, { boolean_method: 'robust' }); return { ...f, text: `${f.text} (the boolean result is open); or ${remesh.text}` }; }
  return rm('');
}
