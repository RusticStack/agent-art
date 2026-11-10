// floating: parts (or groups of parts, or single mirror / array copies) attached to nothing.
//
// Two pieces (a piece = a part, or one mirror / array copy of it) touch when their triangles come
// within the class contact distance (exact triangle-to-triangle distance on the BVHs: crossing,
// resting faces and an edge resting on a face all touch), or when one sits wholly inside a closed
// other. Touching pieces form groups; the group with the most surface area is the body, every other
// group floats. The gap is the exact smallest distance from the group to the body (its four nearest
// body pieces), with the vector that closes it; the fix moves every part of the group by it (mirror
// copies through their mirror, so a mirrored pair closes both gaps). Gaps up to twice the contact
// distance are warnings (nearly touching), wider ones errors. Lights, markers, fog cards / god rays,
// decals, neon and holograms may float; consumed boolean cutters have no shell.
import { NON_SOLID } from '../context.js';
import { moveFix, advice, fields, nm } from '../fixes.js';
import { piecesDistance, enclosed, mul3, inv3 } from '../geom.js';

export default {
  id: 'floating',
  title: 'parts attached to nothing',
  geometry: true,
  cost: '~0.3 s per 100k triangles',
  applies: (ctx) => (ctx.pieces().filter((pc) => use(pc.q)).length >= 2 ? true : 'fewer than two attachable parts'),
  run(ctx) {
    const { spec, soup: S } = ctx;
    const tol = spec.contact;
    const topo = ctx.topology();
    const list = ctx.pieces().filter((pc) => use(pc.q) && pc.bounds);
    const closed = (pc) => pc.q.solid && !!topo.get(pc.q.i)?.closed;
    const inside = (pc, p) => closed(pc) && ctx.inside(pc, p, true);
    const par = new Map(list.map((pc) => [pc.id, pc.id]));
    const find = (x) => { while (par.get(x) !== x) { par.set(x, par.get(par.get(x))); x = par.get(x); } return x; };
    const zero = [0, 0, 0];
    const near = (A, B) => !!piecesDistance(S, A, B, tol) || enclosed(S, A, B, zero, inside, tol / 2) || enclosed(S, B, A, zero, inside, tol / 2);
    const order = [...list].sort((a, b) => a.bounds.min[0] - b.bounds.min[0] || a.id - b.id);
    let pairs = 0;
    for (let x = 0; x < order.length; x++) {
      const A = order[x];
      for (let y = x + 1; y < order.length; y++) {
        const B = order[y];
        if (B.bounds.min[0] > A.bounds.max[0] + tol) break;
        if ([1, 2].some((k) => B.bounds.min[k] > A.bounds.max[k] + tol || A.bounds.min[k] > B.bounds.max[k] + tol)) continue;
        if (find(A.id) === find(B.id)) continue;
        pairs++;
        if (near(A, B)) par.set(find(A.id), find(B.id));
      }
    }
    const area = (pc) => { let s = 0; for (const t of pc.tris) { const a = ctx.point(S.T[t * 3]), b = ctx.point(S.T[t * 3 + 1]), c = ctx.point(S.T[t * 3 + 2]); const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; s += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; } return s; };
    const groups = new Map();
    for (const pc of list) { const r = find(pc.id); const g = groups.get(r) || { pieces: [], area: 0 }; g.pieces.push(pc); g.area += area(pc); groups.set(r, g); }
    const gl = [...groups.values()].sort((a, b) => b.area - a.area || a.pieces[0].id - b.pieces[0].id);
    const body = gl[0];
    const groupOf = new Map();
    gl.forEach((g, j) => { for (const pc of g.pieces) groupOf.set(pc.id, j); });
    const boxGap = (A, B) => Math.hypot(...[0, 1, 2].map((k) => Math.max(0, A.bounds.min[k] - B.bounds.max[k], B.bounds.min[k] - A.bounds.max[k])));
    // pass 1: the closing vector of every floating group
    for (const g of gl.slice(1)) {
      let best = null;
      for (const pc of g.pieces) {
        const cand = body.pieces.map((b) => [boxGap(pc, b), b]).sort((a, b) => a[0] - b[0] || a[1].id - b[1].id).slice(0, 4);
        for (const [gap, b] of cand) {
          if (best && gap >= best.d) continue;
          const r = piecesDistance(S, b, pc, best ? best.d : Infinity);
          if (r && (!best || r.d < best.d)) best = { d: r.d, from: r.q, to: r.p, pc, b };
        }
      }
      g.best = best;
      if (best) g.vec = [0, 1, 2].map((k) => best.to[k] - best.from[k]);
    }
    // pass 2: issues; a fix moves every part of the group, and must also suit the part's other copies
    const issues = [];
    gl.slice(1).forEach((g) => {
      const best = g.best;
      if (!best) return;
      const gap = best.d, d = g.vec;
      const parts = [...new Set(g.pieces.map((pc) => pc.q))];
      let f = moveFix(ctx, parts.map((q) => ({ pc: g.pieces.find((pc) => pc.q === q), d })));
      if (f.kind === 'command') {
        // the part's copies outside this group move too: each must be floating and closed by that move
        for (const q of parts) {
          const own = g.pieces.find((pc) => pc.q === q), Ji = own.J && inv3(own.J);
          const delta = Ji ? mul3(Ji, d) : null;
          for (const pc of q.pieces) {
            if (groupOf.get(pc.id) === undefined || g.pieces.includes(pc)) continue;
            const og = gl[groupOf.get(pc.id)], moved = pc.J && delta ? mul3(pc.J, delta) : null;
            const ok = og !== body && og.vec && moved && [0, 1, 2].every((k) => Math.abs(moved[k] - og.vec[k]) <= tol);
            if (!ok) f = advice(`move ${nm(best.pc.label)}${best.pc.n > 1 ? ` (copy ${best.pc.k ?? '?'} of ${best.pc.n})` : ''} by [${d.map((v) => Math.round(v * 1000) / 1000).join(',')}] ${spec.unit}: its ${q.p.mirror ? 'mirror' : 'array'} copies would move too and ${og === body ? 'one of them is attached already' : 'they do not float the same way'}: give the floating copy its own part, or add a strut / bracket bridging the gap`);
          }
        }
      }
      const others = g.pieces.length - 1;
      issues.push({
        severity: gap > 2 * tol ? 'error' : 'warning', part: best.pc.label, ...(best.pc.n > 1 && best.pc.k !== null ? { copy: best.pc.k } : {}), ...(others ? { parts: [...new Set(g.pieces.map((pc) => pc.label))].slice(0, 8) } : {}), where: { at: best.from },
        measure: { gap, toward: best.b.label, direction: d.map((v) => v / (gap || 1)), group_parts: g.pieces.length },
        message: `${nm(best.pc.label)}${best.pc.n > 1 && best.pc.k !== null ? ` (copy ${best.pc.k} of ${best.pc.n})` : ''}${others ? ` and ${others} piece${others === 1 ? '' : 's'} attached to it` : ''} float${others ? '' : 's'} ${gap.toFixed(2)} ${spec.unit} from ${nm(best.b.label)} (attached to nothing)`,
        ...fields(f, '', f.kind === 'command' ? `${parts.length > 1 ? ` (moves the ${parts.length} parts of the group together)` : ''}; or add a strut / bracket part bridging the gap` : ''),
        _rank: gap,
      });
    });
    return { issues, metrics: { tolerance: tol, parts: new Set(list.map((pc) => pc.q)).size, pieces: list.length, groups: gl.length, pairs_tested: pairs } };
  },
};

function use(q) { return q.tris.length > 0 && !q.consumed && q.bounds && !NON_SOLID.has(q.type); }
