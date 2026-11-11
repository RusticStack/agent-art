// floating: shells (or groups of shells) attached to nothing.
//
// The unit is a shell: one connected piece of geometry of one copy of a part (a part's mirror /
// array copies and its disconnected shells, including a boolean-joined part left far from its
// target, are judged one by one). Two shells touch when their triangles come within the class contact
// distance (exact triangle-to-triangle distance on the BVHs: crossing, resting faces and an edge
// resting on a face all touch), or when one sits wholly inside a closed other. Touching shells form
// groups; the group with the most surface area is the body, every other group floats. The gap is the
// exact smallest distance from the group to the body (its four nearest body shells), with the vector
// that closes it. Candidate fixes (verified before they are shown) move every part of the group by
// that vector (boolean parts joined to a moved part move with it), or the stranded shell's own part.
// Gaps up to twice the contact distance are warnings, wider ones errors. A group made only of shells
// of one kit assembly whose other shells are attached is the kit's business (not scored). Lights,
// markers, fog cards / god rays, decals, neon and holograms may float.
import { NON_SOLID } from '../context.js';
import { moveFix, advice, cand, nm, vec } from '../fixes.js';
import { piecesDistance, enclosed } from '../geom.js';

export default {
  id: 'floating',
  title: 'parts attached to nothing',
  geometry: true,
  cost: '~0.3 s per 100k triangles',
  applies: (ctx) => (ctx.components().filter((c) => use(c.q)).length >= 2 ? true : 'fewer than two attachable parts'),
  run(ctx) {
    const { spec, soup: S } = ctx;
    const tol = spec.contact;
    const topo = ctx.topology();
    const list = ctx.components().filter((c) => use(c.q) && c.bounds);
    const closed = (c) => c.q.solid && !!topo.get(c.q.i)?.closed;
    const inside = (c, p) => closed(c) && ctx.inside(c, p, true);
    const par = new Map(list.map((c) => [c.id, c.id]));
    const find = (x) => { while (par.get(x) !== x) { par.set(x, par.get(par.get(x))); x = par.get(x); } return x; };
    const zero = [0, 0, 0];
    const near = (A, B) => !!piecesDistance(S, A, B, tol) || enclosed(S, A, B, zero, inside, tol / 2) || enclosed(S, B, A, zero, inside, tol / 2);
    const order = [...list].sort((a, b) => a.bounds.min[0] - b.bounds.min[0] || a.id - b.id);
    let pairs = 0, truncated = 0;
    for (let x = 0; x < order.length; x++) {
      if (performance.now() > ctx.deadline) { truncated = order.length - x; break; }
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
    // stopped early: the groups are not known, so nothing floats for sure
    if (truncated) return { issues: [], kit: [], metrics: { tolerance: tol, parts: new Set(list.map((c) => c.q)).size, shells: list.length, pairs_tested: pairs, truncated, why: `time budget ${spec.budget_ms} ms (budget_ms raises it)` } };
    const area = (c) => { let s = 0; for (const t of c.tris) { const a = ctx.point(S.T[t * 3]), b = ctx.point(S.T[t * 3 + 1]), d = ctx.point(S.T[t * 3 + 2]); const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]; s += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; } return s; };
    const groups = new Map();
    for (const c of list) { const r = find(c.id); const g = groups.get(r) || { comps: [], area: 0 }; g.comps.push(c); g.area += area(c); groups.set(r, g); }
    const gl = [...groups.values()].sort((a, b) => b.area - a.area || a.comps[0].id - b.comps[0].id);
    const body = gl[0];
    const groupOf = new Map();
    gl.forEach((g, j) => { for (const c of g.comps) groupOf.set(c.id, j); });
    const boxGap = (A, B) => Math.hypot(...[0, 1, 2].map((k) => Math.max(0, A.bounds.min[k] - B.bounds.max[k], B.bounds.min[k] - A.bounds.max[k])));
    const issues = [], kit = [];
    // a kit instance = one copy of one kit assembly
    const inst = (c) => (c.q.kit ? `${c.q.kit.part}#${c.k ?? 0}` : null);
    const bodyInst = new Set(body.comps.map(inst).filter(Boolean)), reported = new Set();
    for (const g of gl.slice(1)) {
      // shells of one kit instance: when the instance touches the body elsewhere, its loose inner
      // pieces are the kit's business; when it floats as a whole, it is reported once (its nearest group)
      const ids = new Set(g.comps.map(inst));
      if (ids.size === 1 && !ids.has(null)) {
        const id = [...ids][0];
        if (bodyInst.has(id) || reported.has(id)) { kit.push({ type: g.comps[0].q.kit.type, part: g.comps[0].q.kit.part, what: 'floating', n: 1 }); continue; }
        reported.add(id);
      }
      // the nearest body shells (one bound shared by the whole group)
      const near4 = [];
      let best = null;
      for (const c of g.comps) {
        const cand4 = body.comps.map((b) => [boxGap(c, b), b]).sort((a, b) => a[0] - b[0] || a[1].id - b[1].id).slice(0, 4);
        for (const [gap, b] of cand4) {
          if (best && gap >= best.d) continue;
          const r = piecesDistance(S, b, c, best ? best.d : Infinity);
          if (r) { near4.push({ d: r.d, from: r.q, to: r.p, c, b }); if (!best || r.d < best.d) best = near4[near4.length - 1]; }
        }
      }
      if (!best) continue;
      const gap = best.d, d = [0, 1, 2].map((k) => best.to[k] - best.from[k]);
      const others = g.comps.length - 1;
      const second = near4.filter((x) => x !== best && x.b.q !== best.b.q).sort((a, b) => a.d - b.d)[0];
      const shellLabel = (c) => (c.raw !== null ? ctx.parts[c.raw]?.label ?? c.label : c.label);
      const gen = () => {
        // every shell of the group moves: a stranded joined shell moves its own (boolean) part
        const moves = (dv, cutters) => g.comps.map((c) => (c.raw !== null ? { i: c.raw, k: 0, d: dv } : { i: c.q.i, k: c.k, d: dv })).filter((m, j, a) => a.findIndex((x) => x.i === m.i && x.k === m.k) === j).map((m) => ({ ...m, cutters }));
        const cands = [];
        for (const dv of [d, ...(second ? [[0, 1, 2].map((k) => second.to[k] - second.from[k])] : [])]) {
          const what = `${nm(shellLabel(best.c))}${others ? ` and the ${others} shell${others === 1 ? '' : 's'} attached to it` : ''}`;
          const f1 = moveFix(ctx, moves(dv, true));
          if (f1) cands.push(cand(f1, `move ${what} by ${vec(ctx, dv)} ${spec.unit} (to contact): `));
          const f2 = moveFix(ctx, moves(dv, false), { cutters: false });
          if (f2 && (!f1 || f2.text !== f1.text)) cands.push(cand(f2, `move ${what} by ${vec(ctx, dv)} ${spec.unit} (to contact, its joined parts stay): `));
        }
        const copies = best.c.n > 1 ? ` (it is copy ${best.c.k ?? '?'} of ${best.c.n}: its ${best.c.q.p.mirror ? 'mirror' : 'array'} copies move with it)` : '';
        return { cands, advice: advice(`${nm(shellLabel(best.c))} floats ${gap.toFixed(2)} ${spec.unit} from ${nm(best.b.label)}: move it by ${vec(ctx, d)} ${spec.unit}${copies}, or add a strut / bracket bridging the gap`) };
      };
      issues.push({
        severity: gap > 2 * tol ? 'error' : 'warning', part: shellLabel(best.c), ...(best.c.n > 1 && best.c.k !== null ? { copy: best.c.k } : {}), ...(others ? { parts: [...new Set(g.comps.map(shellLabel))].slice(0, 8) } : {}), where: { at: best.from },
        measure: { gap, toward: best.b.label, direction: d.map((v) => v / (gap || 1)), group_parts: g.comps.length, ...(best.c.shells > 1 ? { shell_of: best.c.shells } : {}) },
        message: `${nm(shellLabel(best.c))}${best.c.n > 1 && best.c.k !== null ? ` (copy ${best.c.k} of ${best.c.n})` : ''}${best.c.raw !== null ? ` (a shell joined into ${nm(best.c.label)})` : ''}${others ? ` and ${others} shell${others === 1 ? '' : 's'} attached to it` : ''} float${others ? '' : 's'} ${gap.toFixed(2)} ${spec.unit} from ${nm(best.b.label)} (attached to nothing)`,
        _key: 'floating', _labels: [...new Set(g.comps.map(shellLabel))], _gen: gen,
        _rank: gap,
      });
    }
    return { issues, kit, metrics: { tolerance: tol, parts: new Set(list.map((c) => c.q)).size, shells: list.length, groups: gl.length, pairs_tested: pairs, ...(truncated ? { truncated, why: `time budget ${spec.budget_ms} ms (budget_ms raises it)` } : {}) } };
  },
};

function use(q) { return q.tris.length > 0 && !q.consumed && q.bounds && !NON_SOLID.has(q.type); }
