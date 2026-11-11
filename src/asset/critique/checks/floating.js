// floating: shells (or groups of shells) attached to nothing.
//
// The unit is a shell: one connected piece of geometry of one copy of a part (a part's mirror /
// array copies and its disconnected shells, including a boolean-joined part left far from its
// target, are judged one by one). Two shells touch when their triangles come within the class contact
// distance (exact triangle-to-triangle distance on the BVHs: crossing, resting faces and an edge
// resting on a face all touch), or when one sits wholly inside a closed other. Touching shells form
// groups; the group with the most surface area is the body (a group made only of parts the author
// allowed to float is never the body), every other group floats. The gap is the
// exact smallest distance from the group to the body (its four nearest body shells), with the vector
// that closes it. Candidate fixes (verified before they are shown) move every part of the group by
// that vector (boolean parts joined to a moved part move with it), or the stranded shell's own part.
// Gaps up to twice the contact distance are warnings, wider ones errors. A group made only of shells
// of one kit assembly whose other shells are attached is the kit's business (not scored). Lights,
// markers, fog cards / god rays, decals, neon and holograms may float. Info, no penalty: parts the
// author allowed to float (art_asset allow, kept on the model as critique.allow.floating), a part
// with a parent a small gap (<= 25% of its size) from that parent (the rig joint), and a group of
// rig-bound parts only (the rig rule: never moved). A move of an arrayed / mirrored part only when
// every copy floats (none is in the body) and the array is not a turned one (its at is the ring's
// radius): "all N copies". A floating fix is a move to touch or the allow, never a resize.
import { NON_SOLID } from '../context.js';
import { moveFix, advice, cand, nm, moveWords, landing, moveCheck, allRigBound, copiesOf, pairJoint, lenF } from '../fixes.js';
import { piecesDistance, enclosed } from '../geom.js';
import { HOOKS } from '../hooks.js';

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
    // the body: the largest group that is not wholly made of parts the author allowed to float (a
    // distant tower the author placed apart on purpose is not what the rest is measured against)
    const allowed = new Set([].concat(ctx.def0.critique?.allow?.floating || []).map(String));
    const allowedGroup = (g) => allowed.size > 0 && g.comps.every((c) => { const q = c.raw !== null ? ctx.parts[c.raw] : c.q; return q && (allowed.has(String(q.target ?? q.label)) || allowed.has(String(q.label))); });
    const body = gl.find((g) => !allowedGroup(g)) ?? gl[0];
    const groupOf = new Map();
    gl.forEach((g, j) => { for (const c of g.comps) groupOf.set(c.id, j); });
    const boxGap = (A, B) => Math.hypot(...[0, 1, 2].map((k) => Math.max(0, A.bounds.min[k] - B.bounds.max[k], B.bounds.min[k] - A.bounds.max[k])));
    const issues = [], kit = [];
    // a kit instance = one copy of one kit assembly
    const inst = (c) => (c.q.kit ? `${c.q.kit.part}#${c.k ?? 0}` : null);
    const bodyInst = new Set(body.comps.map(inst).filter(Boolean)), reported = new Set();
    for (const g of gl.filter((x) => x !== body)) {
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
      if (!best || (HOOKS.mutant === 'blind' && best.d < 3)) continue;
      const gap = best.d, d = [0, 1, 2].map((k) => best.to[k] - best.from[k]);
      const others = g.comps.length - 1;
      const second = near4.filter((x) => x !== best && x.b.q !== best.b.q).sort((a, b) => a.d - b.d)[0];
      const shellLabel = (c) => (c.raw !== null ? ctx.parts[c.raw]?.label ?? c.label : c.label);
      const partsOf = [...new Set(g.comps.map((c) => (c.raw !== null ? ctx.parts[c.raw] : c.q)).filter(Boolean))];
      const head = `${nm(shellLabel(best.c))}${best.c.n > 1 && best.c.k !== null ? ` (copy ${best.c.k} of ${best.c.n})` : ''}${best.c.raw !== null ? ` (a shell joined into ${nm(best.c.label)})` : ''}${others ? ` and ${others} shell${others === 1 ? '' : 's'} attached to it` : ''} float${others ? '' : 's'} ${lenF(ctx, gap, 2)} ${spec.unit} from ${nm(best.b.label)}`;
      const base = {
        part: shellLabel(best.c), ...(best.c.n > 1 && best.c.k !== null ? { copy: best.c.k } : {}), ...(others ? { parts: [...new Set(g.comps.map(shellLabel))].slice(0, 8) } : {}), where: { at: best.from },
        measure: { gap, toward: best.b.label, direction: d.map((v) => v / (gap || 1)), group_parts: g.comps.length, ...(best.c.shells > 1 ? { shell_of: best.c.shells } : {}) },
        _key: 'floating', _labels: [...new Set(g.comps.map(shellLabel))], _rank: -gap,
      };
      // floating on purpose: the author said so (art_asset allow {floating:[..]}, kept on the model)
      if (partsOf.length && partsOf.every((q) => allowed.has(String(q.target ?? q.label)) || allowed.has(String(q.label)))) {
        issues.push({ ...base, severity: 'info', message: `${head}: allowed by the author (it floats on purpose)`, fix: 'nothing to do: allowed by the author (the art_asset action "allow")', fix_kind: 'advice' });
        continue;
      }
      // a part held by its parent through a joint (fixes.js pairJoint: a clip / pose moves one against
      // the other, or a pivot lies between them): the small gap is the joint, not floating. A bare
      // parent link is grouping: that gap is judged like any other
      const parentOf = (q) => q.p?.parent ?? null;
      const gb0 = { min: [0, 1, 2].map((k) => Math.min(...g.comps.map((c) => c.bounds.min[k]))), max: [0, 1, 2].map((k) => Math.max(...g.comps.map((c) => c.bounds.max[k]))) };
      const gsize0 = Math.max(...[0, 1, 2].map((k) => gb0.max[k] - gb0.min[k]));
      const held = partsOf.find((q) => parentOf(q) !== null && String(parentOf(q)) === String(best.b.q.p?.name ?? best.b.label));
      const joint = held && partsOf.every((q) => parentOf(q) !== null) && gap <= 0.25 * gsize0 ? pairJoint(ctx, held, best.b.q) : null;
      if (joint) {
        issues.push({ ...base, severity: 'info', message: `${head}: held by its parent ${nm(best.b.label)} (${joint}), not floating`, fix: `nothing to do: ${nm(shellLabel(best.c))} hangs on its parent ${nm(best.b.label)} through a joint; the small gap is the joint`, fix_kind: 'advice' });
        continue;
      }
      // the rig rule: every part of the group rig-bound -> left as it is, said in words
      const rigAll = allRigBound(ctx, partsOf);
      if (rigAll) {
        issues.push({ ...base, severity: 'info', message: `${head}: ${rigAll}`, fix: `nothing to do by the critique: ${rigAll}; if it should touch, move it by hand or mark it allowed (the art_asset action "allow" with floating)`, fix_kind: 'advice' });
        continue;
      }
      const gen = () => {
        // every shell of the group moves: a stranded joined shell moves its own (boolean) part
        const moves = (dv, cutters) => g.comps.map((c) => (c.raw !== null ? { i: c.raw, k: 0, d: dv } : { i: c.q.i, k: c.k, d: dv })).filter((m, j, a) => a.findIndex((x) => x.i === m.i && x.k === m.k) === j).map((m) => ({ ...m, cutters }));
        const cands = [], refused = [];
        // the group's size: a gap wider than the group itself is not nudged shut (it may be meant)
        const gb = { min: [0, 1, 2].map((k) => Math.min(...g.comps.map((c) => c.bounds.min[k]))), max: [0, 1, 2].map((k) => Math.max(...g.comps.map((c) => c.bounds.max[k]))) };
        const gsize = Math.max(...[0, 1, 2].map((k) => gb.max[k] - gb.min[k]));
        // an arrayed / mirrored part moves all its copies: only when every copy is in this group and
        // the move is the same for all (no mirror flip along it, no turned array): "all N copies"
        // every copy floats (none is part of the body: moving the at would drive an attached copy
        // into the body or off it) and the array is not a turned one (its at is the ring's radius)
        const tgt = (q) => String(q.target ?? q.assembly?.part ?? q.label);
        const inBody = new Set(body.comps.map((c) => tgt(c.q)));
        const allCopies = () => {
          for (const q of partsOf) {
            const t = q.target ?? q.assembly?.part;
            if (t === null || t === undefined || copiesOf(ctx, t) <= 1) continue;
            const sp = q.src !== null && q.src !== undefined ? ctx.def0.parts[q.src] : q.p;
            if (inBody.has(tgt(q)) || sp?.array?.rotate || sp?.array?.about || sp?.array?.radius) return null;
          }
          return true;
        };
        const nCopies = Math.max(1, ...partsOf.map((q) => { const t = q.target ?? q.assembly?.part; return t === null || t === undefined ? 1 : copiesOf(ctx, t); }));
        const tag = (c, dv) => { if (c && nCopies > 1 && allCopies(dv)) { c.allCopies = true; c.pre = c.pre.replace(/: $/, ` (all ${nCopies} copies): `); } return c; };
        for (const [dv, to] of [[d, best.b], ...(second ? [[[0, 1, 2].map((k) => second.to[k] - second.from[k]), second.b]] : [])]) {
          ctx.due();
          const why = moveCheck(ctx, { q: best.c.q, bounds: gb, label: shellLabel(best.c) }, dv, { other: to, frac: 1, size: gsize });
          if (why) { refused.push(why); continue; }
          const what = `${nm(shellLabel(best.c))}${others ? ` and the ${others} shell${others === 1 ? '' : 's'} attached to it` : ''}`;
          const main = best.c.raw !== null ? ctx.parts[best.c.raw] : best.c.q;
          const f1 = moveFix(ctx, moves(dv, true));
          if (f1) cands.push(tag(cand(f1, `move ${what} ${moveWords(ctx, dv)}${landing(f1, main?.target)} to touch ${nm(to.label)}: `), dv));
          const f2 = moveFix(ctx, moves(dv, false), { cutters: false });
          if (f2 && (!f1 || f2.text !== f1.text)) cands.push(tag(cand(f2, `move ${what} ${moveWords(ctx, dv)}${landing(f2, main?.target)} to touch ${nm(to.label)} (its joined parts stay): `), dv));
          // just past contact: flush faces of a see-through part would fight for depth
          const L = Math.hypot(...dv), dz = L > 1e-12 ? dv.map((v) => v * (L + spec.zfight_offset) / L) : null;
          const f3 = dz ? moveFix(ctx, moves(dz, true)) : null;
          if (f3) cands.push(tag(cand(f3, `move ${what} ${moveWords(ctx, dz)}${landing(f3, main?.target)} to sit just inside ${nm(to.label)} (flush faces would fight for depth): `), dz));
        }
        const copies = best.c.n > 1 ? ` (it is copy ${best.c.k ?? '?'} of ${best.c.n}: its ${best.c.q.p.mirror ? 'mirror' : 'array'} copies move with it)` : '';
        // a floating fix is a move to touch, or the allow; never a resize or a snapped radius
        return { cands, advice: advice(`${nm(shellLabel(best.c))} floats ${lenF(ctx, gap, 2)} ${spec.unit} from ${nm(best.b.label)}${refused.length ? ` and no nudge keeps the design (${refused[0]})` : ''}: attach it by hand (it would move ${moveWords(ctx, d)}${copies}), add a strut / bracket bridging the gap, or, if it floats on purpose, mark it allowed (the art_asset action "allow" with floating ${JSON.stringify([String(main0?.target ?? shellLabel(best.c))])}: kept on the model, no penalty)`) };
      };
      const main0 = best.c.raw !== null ? ctx.parts[best.c.raw] : best.c.q;
      issues.push({
        ...base, severity: gap > 2 * tol ? 'error' : 'warning',
        message: `${head} (attached to nothing)`,
        // the nearest first: a chain of floating parts is closed link by link, the closest one first
        _gen: gen,
      });
    }
    return { issues, kit, metrics: { tolerance: tol, parts: new Set(list.map((c) => c.q)).size, shells: list.length, groups: gl.length, pairs_tested: pairs, ...(truncated ? { truncated, why: `time budget ${spec.budget_ms} ms (budget_ms raises it)` } : {}) } };
  },
};

function use(q) { return q.tris.length > 0 && !q.consumed && q.bounds && !NON_SOLID.has(q.type); }
