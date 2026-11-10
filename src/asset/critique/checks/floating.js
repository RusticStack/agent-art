// floating: parts (or groups of parts) attached to nothing.
//
// Two parts touch when some vertex or triangle centroid of one lies within the class contact
// distance of the other's surface (BVH closest point; the box sweep finds the candidates). Touching
// parts form groups; the group with the most surface area is the body, every other group floats.
// The gap is the smallest distance from the group to the body (vertices of either side against the
// four nearest body parts), with the vector that closes it. A part sunk whole inside a closed part is
// held by it. Gaps up to twice the contact distance are warnings (nearly touching), wider ones errors. Lights, markers, fog cards / god rays,
// decals, neon and holograms may float; consumed boolean cutters have no shell.
import { NON_SOLID } from '../context.js';
import { moveFix, nm } from '../fixes.js';

export default {
  id: 'floating',
  title: 'parts attached to nothing',
  geometry: true,
  cost: '~0.3 s per 100k triangles',
  applies: (ctx) => (ctx.parts.filter((q) => use(q)).length >= 2 ? true : 'fewer than two attachable parts'),
  run(ctx) {
    const { parts, spec, soup: S } = ctx;
    const tol = spec.contact;
    const topo = ctx.topology();
    const list = parts.filter(use);
    const par = new Map(list.map((q) => [q.i, q.i]));
    const find = (x) => { while (par.get(x) !== x) { par.set(x, par.get(par.get(x))); x = par.get(x); } return x; };
    const pts = (q, mn, mx, cap) => {
      const ts = q.bvh.overlap(mn, mx), out = [], step = Math.max(1, Math.floor(ts.length / cap));
      for (let x = 0; x < ts.length; x += step) {
        const t = ts[x], v = [0, 1, 2].map((c) => ctx.point(S.T[t * 3 + c]));
        out.push(...v, [0, 1, 2].map((k) => (v[0][k] + v[1][k] + v[2][k]) / 3));
      }
      return out;
    };
    const near = (A, B) => {
      const mn = [0, 1, 2].map((k) => Math.max(A.bounds.min[k], B.bounds.min[k]) - tol), mx = [0, 1, 2].map((k) => Math.min(A.bounds.max[k], B.bounds.max[k]) + tol);
      for (const [P, Q] of [[A, B], [B, A]]) for (const p of pts(P, mn, mx, 600)) if (Q.bvh.closest(p, tol)) return true;
      // embedded: a part sunk whole inside a closed part is held by it (interpenetration reports it)
      for (const [P, Q] of [[A, B], [B, A]]) if (Q.solid && topo.get(Q.i)?.closed) { const v = ctx.point(S.T[P.tris[0] * 3]); if (ctx.inside(Q, v, true)) return true; }
      return false;
    };
    const order = [...list].sort((a, b) => a.bounds.min[0] - b.bounds.min[0] || a.i - b.i);
    let pairs = 0;
    for (let x = 0; x < order.length; x++) {
      const A = order[x];
      for (let y = x + 1; y < order.length; y++) {
        const B = order[y];
        if (B.bounds.min[0] > A.bounds.max[0] + tol) break;
        if ([1, 2].some((k) => B.bounds.min[k] > A.bounds.max[k] + tol || A.bounds.min[k] > B.bounds.max[k] + tol)) continue;
        if (find(A.i) === find(B.i)) continue;
        pairs++;
        if (near(A, B)) par.set(find(A.i), find(B.i));
      }
    }
    const area = (q) => { let s = 0; for (const t of q.tris) { const a = ctx.point(S.T[t * 3]), b = ctx.point(S.T[t * 3 + 1]), c = ctx.point(S.T[t * 3 + 2]); const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; s += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; } return s; };
    const groups = new Map();
    for (const q of list) { const r = find(q.i); const g = groups.get(r) || { parts: [], area: 0 }; g.parts.push(q); g.area += area(q); groups.set(r, g); }
    const gl = [...groups.values()].sort((a, b) => b.area - a.area || a.parts[0].i - b.parts[0].i);
    const body = gl[0], issues = [];
    const boxGap = (A, B) => Math.hypot(...[0, 1, 2].map((k) => Math.max(0, A.bounds.min[k] - B.bounds.max[k], B.bounds.min[k] - A.bounds.max[k])));
    for (const g of gl.slice(1)) {
      let best = null;
      for (const q of g.parts) {
        const cand = body.parts.map((b) => [boxGap(q, b), b]).sort((a, b) => a[0] - b[0] || a[1].i - b[1].i).slice(0, 4);
        for (const [, b] of cand) {
          for (const p of pts(q, q.bounds.min, q.bounds.max, 400)) { const c = b.bvh.closest(p); if (c && (!best || c.d2 < best.d2)) best = { d2: c.d2, from: p, to: c.q, q, b }; }
          for (const p of pts(b, q.bounds.min.map((v) => v - Math.sqrt(best?.d2 ?? Infinity)), q.bounds.max.map((v) => v + Math.sqrt(best?.d2 ?? Infinity)), 400)) { const c = q.bvh.closest(p); if (c && (!best || c.d2 < best.d2)) best = { d2: c.d2, from: c.q, to: p, q, b }; }
        }
      }
      if (!best) continue;
      const gap = Math.sqrt(best.d2), d = [0, 1, 2].map((k) => best.to[k] - best.from[k]);
      const others = g.parts.length - 1;
      // parts of one assembly move with it: only list the separate ones
      const asm = best.q.assembly?.part;
      const loose = g.parts.filter((q) => q !== best.q && !(asm !== undefined && q.assembly?.part === asm)).length;
      issues.push({
        severity: gap > 2 * tol ? 'error' : 'warning', part: best.q.label, ...(others ? { parts: g.parts.slice(0, 8).map((q) => q.label) } : {}), where: { at: best.from },
        measure: { gap, toward: best.b.label, direction: d.map((v) => v / (gap || 1)), group_parts: g.parts.length },
        message: `${nm(best.q.label)}${others ? ` and ${others} part${others === 1 ? '' : 's'} attached to it` : ''} float${others ? '' : 's'} ${gap.toFixed(2)} ${spec.unit} from ${nm(best.b.label)} (attached to nothing)`,
        fix: `${moveFix(ctx, best.q, d)}${loose ? ` and move the ${loose} other part${loose === 1 ? '' : 's'} of the group by the same vector` : ''}, or add a strut / bracket part bridging the gap`,
        _rank: gap,
      });
    }
    return { issues, metrics: { tolerance: tol, parts: list.length, groups: gl.length, pairs_tested: pairs } };
  },
};

function use(q) { return q.tris.length > 0 && !q.consumed && q.bounds && !NON_SOLID.has(q.type); }
