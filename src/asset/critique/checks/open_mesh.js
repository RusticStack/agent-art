// open_mesh: parts that should be closed shells but have holes or broken edges.
//
// Per part, edges welded by position (the counts of meshkit manifoldReport, per part): open edges
// (one triangle; T-junctions, where a split edge runs along another edge of the part, are not
// holes), non-manifold edges (more than two triangles whose windings do not cancel) and flipped
// edges (two triangles wound the same way). Booleans, fusion and bakes need closed shells. Planes,
// decals, cards, neon, holograms, greebles and catwalks are open by design and skipped; open pieces of
// kit assemblies are the kit's (info). Fix candidates are verified before one is shown.
import { OPEN_OK } from '../context.js';
import { setFix, remeshText, advice, cand, nm, rnd } from '../fixes.js';

export default {
  id: 'open_mesh',
  title: 'parts that should be closed but are open or broken',
  geometry: true,
  cost: '~0.3 s per 100k triangles',
  applies: (ctx) => (ctx.parts.some((q) => want(q)) ? true : 'no part needs a closed shell'),
  run(ctx) {
    const topo = ctx.topology();
    const issues = [], kit = [];
    let closed = 0, open = 0;
    for (const q of ctx.parts) {
      if (!want(q)) continue;
      const r = topo.get(q.i);
      // sealed: watertight, counting edges sealed by another part of a merge:true model
      if (!r || r.sealed) { closed++; continue; }
      open++;
      if (q.kit) { kit.push({ type: q.kit.type, part: q.kit.part, what: 'open shells', n: 1 }); continue; }
      const what = [r.open && `${r.open} open edge${r.open === 1 ? '' : 's'} (${r.open_len.toFixed(1)} ${ctx.spec.unit})`, r.nonManifold && `${r.nonManifold} non-manifold`, r.flipped && `${r.flipped} flipped`].filter(Boolean).join(', ');
      issues.push({
        severity: r.open || r.nonManifold ? 'error' : 'warning', part: q.label, ...(r.at ? { where: { at: r.at } } : {}),
        measure: { open_edges: r.open, open_len: r.open_len, non_manifold: r.nonManifold, flipped: r.flipped, triangles: q.tris.length },
        message: `not a closed shell: ${what}; booleans, fusion and bakes need closed parts`,
        _key: `open_mesh|${q.label}`, _labels: [q.label], _gen: () => closeFix(ctx, q, r), _rank: r.open_len + r.nonManifold + r.flipped,
      });
    }
    return { issues, kit, metrics: { checked: closed + open, closed, open } };
  },
};

function want(q) { return q.tris.length > 0 && !q.consumed && !OPEN_OK.has(q.type); }

/**
 * Candidates that close a part (verified before they are shown): the builder's own cap option,
 * boolean_method:"robust" for an open boolean result, a partial revolve made whole, a band given a
 * thickness or closed on the axis. A cleanup remesh writes another model, which this critique cannot
 * verify: it is advice.
 */
function closeFix(ctx, q, r) {
  const p = q.p, t = q.type, cands = [];
  const adv = (pre) => advice(`${pre}${remeshText(ctx)}`);
  if (r.flipped && !r.open && !r.nonManifold) return { cands, advice: adv('mixed winding: ') };
  if (q.target === null || q.target === undefined) return { cands, advice: adv(`${nm(q.label)} comes from ${q.assembly ? `${q.assembly.type} assembly ${JSON.stringify(q.assembly.part)}` : 'a generated part'}: `) };
  const name = nm(q.label);
  if ((t === 'tube' || t === 'sweep') && p.caps !== true) cands.push(cand(setFix(ctx, q.target, { caps: true }), `close the ends of ${name} with caps: `));
  if (t === 'hull' && p.caps !== undefined && p.caps !== true) cands.push(cand(setFix(ctx, q.target, { caps: true }), `close the ends of ${name} with caps: `));
  if (t === 'lathe' && p.cap === false) cands.push(cand(setFix(ctx, q.target, { cap: true }), `close ${name} with its cap: `));
  if (t === 'revolve' && Number(p.arc ?? 360) < 360) cands.push(cand(setFix(ctx, q.target, { arc: null }), `make ${name} a whole revolve: `, ' (a partial revolve, arc < 360, is open at its ends)'));
  if (t === 'revolve' && Array.isArray(p.profile) && p.profile.length >= 2) {
    const P = p.profile.map((v) => [Number(v[0]), Number(v[1])]), a = P[0], b = P[P.length - 1];
    const loops = Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6;
    if (!loops && (a[0] > 1e-6 || b[0] > 1e-6)) {
      const th = Math.max(ctx.spec.unit === 'px' ? 0.5 : 0.002, 0.1 * Math.min(...P.map((v) => v[0]).filter((v) => v > 0)));
      const ring = [...P, ...[...P].reverse().map(([r0, y]) => [Math.max(0, r0 - th), y]), P[0]].map((v) => v.map((x) => rnd(ctx, x)));
      cands.push(cand(setFix(ctx, q.target, { profile: ring }), `give the band ${name} a thickness of ${th} ${ctx.spec.unit}: `, ' (the profile neither starts and ends on the axis nor loops back)'));
      cands.push(cand(setFix(ctx, q.target, { profile: [[0, rnd(ctx, a[1])], ...P.map((v) => v.map((x) => rnd(ctx, x))), [0, rnd(ctx, b[1])]] }), `close the profile of ${name} on the axis (a solid): `));
    }
  }
  if (t === 'model') return { cands, advice: advice(`fix the placed model ${JSON.stringify(p.model)}: critique it on its own (art_asset critique with that name, check open_mesh)`) };
  for (const c of q.merged.map((i) => ctx.parts[i]).filter((c) => c && c.p.boolean_method !== 'robust' && c.target !== null && c.target !== undefined)) cands.push(cand(setFix(ctx, c.target, { boolean_method: 'robust' }), `rebuild the boolean of ${nm(c.label)} into ${name} with the robust method: `, ' (the boolean result is open)'));
  return { cands, advice: adv(`${nm(q.label)} stays open with its own options: `) };
}
