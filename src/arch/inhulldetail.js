// X1: wall detail of a room inside a hull (rooms.<id> = {inside_of, panels?, ribs?, trims?, walls?}). Plan rooms build
// these on flat walls; here they go on the lining:
// - panels and trims: built on the left (+x) and right (-x) sides as on a plan wall (u along the side seen from inside,
//   v up from the floor) and bent onto the lining (lining_wrap, src/arch/liningwrap.js); panels stop where the lining
//   turns into the roof (its slope past 60 degrees), and skip the side openings;
// - ribs: ring frames across the room every `every` metres, following the lining over the sides and the roof (a plate
//   in the section plane), skipped where they would cross an opening;
// - walls:[{side? | edges?, paths}]: drawn elevations; side "left" / "right" bend onto the lining, "front" / "back" sit
//   on the end bulkheads. The room's plan box gives the edges: 0 = back (z0), 1 = left (+x), 2 = front (z1), 3 = right.
import { chainOf, elevationParts, r4 } from './facade.js';
import { pushOut } from './liner.js';
import { wallEdges } from './room.js';
import { ringX } from './liningwrap.js';
import { materialFields } from '../model/blueprint.js';

const materialOf = (role, mats) => materialFields(role, mats);

const rectP = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
const SIDE_EDGE = { back: 0, left: 1, front: 2, right: 3 };

/** The run of a closed ring above y (from one floor corner round the top to the other). */
function upperRun(P, y) {
  const n = P.length, up = P.map((p) => p[1] > y + 1e-4);
  const start = up.findIndex((u, i) => u && !up[(i + n - 1) % n]);
  if (start < 0) return up.every(Boolean) ? P.map((_, i) => i) : [];
  const out = [];
  for (let k = 0; k < n && up[(start + k) % n]; k++) out.push((start + k) % n);
  return out;
}

/** Parts of the wall detail. clampRing(z) = the lining's inner face at z, clamped to the floor / ceiling. */
export function hullWallDetail(Rm, bp, mats, { pid, clampRing, liner }) {
  const raw = Rm.raw, parts = [], notes = [], counts = { panels: 0, ribs: 0, trims: 0, walls: 0 };
  const { floor, za, zb } = Rm, zm = (za + zb) / 2;
  const chain = chainOf(Rm.pts, { facing: 'in' });
  const segOfEdge = (e) => chain.segs.find((g) => {
    const A = Rm.pts[e], B = Rm.pts[(e + 1) % 4];
    const same = (p, q) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;
    return (same(g.A, A) && same(g.B, B)) || (same(g.A, B) && same(g.B, A));
  });
  const xs = Rm.pts.map((p) => p[0]), xHi = Math.max(...xs), xLo = Math.min(...xs);
  const sideOfSeg = (g) => (Math.abs(g.A[0] - xHi) < 1e-6 && Math.abs(g.B[0] - xHi) < 1e-6 ? 1 : Math.abs(g.A[0] - xLo) < 1e-6 && Math.abs(g.B[0] - xLo) < 1e-6 ? -1 : 0);
  const sideOf = (e) => (e === 1 ? 1 : e === 3 ? -1 : 0);
  const uOf = (g, p) => g.s0 + (p[0] - g.A[0]) * g.d[0] + (p[1] - g.A[1]) * g.d[1];
  // where the side lining turns into the roof (slope past 60 deg) at the middle station: panels stop there
  const mid = clampRing(zm), Hs = Rm.top === null ? Rm.h : Rm.top - floor;
  const vMax = (s) => {
    for (let v = 0.2; v < Hs; v += 0.05) { const d = (ringX(mid, floor + v + 0.05, s) - ringX(mid, floor + v - 0.05, s)) / 0.1; if (Math.abs(d) > Math.tan(Math.PI / 3)) return v - 0.05; }
    return Hs;
  };
  // the side openings as blocked rectangles in each side's (u, v)
  const blockedOn = (g, s) => Rm.openings.filter((o) => (s > 0 ? o.side === 'left' : s < 0 ? o.side === 'right' : false)).map((o) => {
    const u0 = uOf(g, [g.A[0], o.z - o.w / 2]), u1 = uOf(g, [g.A[0], o.z + o.w / 2]), f = o.frame + 0.02;
    return [Math.min(u0, u1) - f, o.sill - f, Math.max(u0, u1) + f, o.sill + o.h + f];
  });
  const wrap = (s, g) => (p) => ({ ...p, lining_wrap: { liner, side: s, x0: r4(g.A[0]), step: 0.15 } });
  const sideParts = (g, k, s, extra, paths = [], stamps = undefined, depth = undefined, groups = undefined) => {
    const one = { segs: [g], length: g.s1 - g.s0, closed: false };
    const r = elevationParts({ id: `${pid}_side${k}`, paths, stamps, materials: mats, chain: one, base: floor, depth, wall_t: Rm.wall_t, groups, extra });
    // an end wall: the detail stands on the bulkhead's inner face (liner_t in from the plan box)
    const onBulkhead = (p) => { const a = Array.isArray(p.at) ? p.at : [0, 0, 0]; return { ...p, at: [r4(a[0] + g.n[0] * Rm.liner_t), a[1], r4(a[2] + g.n[1] * Rm.liner_t)] }; };
    return { parts: r.parts.map(s ? wrap(s, g) : onBulkhead), notes: r.notes };
  };
  // panels and trims on the two sides
  if (raw.panels || raw.trims) for (const e of [1, 3]) {
    const g = segOfEdge(e), s = sideOf(e);
    if (!g) continue;
    const B = blockedOn(g, s), top = vMax(s), blocked = (u0, u1, v0, v1) => B.some(([a, b, c, d]) => u1 > a && u0 < c && v1 > b && v0 < d);
    const gen = () => {
      const out = [];
      if (raw.panels) {
        const P = raw.panels === true ? {} : raw.panels, pw = P.w ?? 1.2, gap = P.gap ?? 0.02, v0 = P.from ?? 0.15, v1 = Math.min(P.to ?? top - 0.1, top - 0.05), pt = P.t ?? 0.03;
        if (v1 - v0 > 0.1) {
          const ph = P.h ?? v1 - v0, n = Math.max(1, Math.round((g.s1 - g.s0) / pw)), cw = (g.s1 - g.s0) / n, rows = Math.max(1, Math.round((v1 - v0) / ph)), rh = (v1 - v0) / rows;
          for (let i = 0; i < n; i++) for (let r = 0; r < rows; r++) {
            const u0 = g.s0 + i * cw + gap / 2, u1 = g.s0 + (i + 1) * cw - gap / 2, va = v0 + r * rh + gap / 2, vb = v0 + (r + 1) * rh - gap / 2;
            if (blocked(u0, u1, va, vb)) continue;
            out.push({ id: `panel${e}_${i}_${r}`, pts: rectP(u0, va, u1, vb), depth: [0, pt], material: P.material ?? 'panel', bevel: P.bevel ?? Math.min(0.012, pt * 0.45), ...(P.steps ? { steps: P.steps } : {}), layer: 1 });
            counts.panels++;
          }
        } else notes.push(`room "${pid}": the ${s > 0 ? 'left' : 'right'} lining turns into the roof below ${r4(v0 + 0.1)} m: no panels there`);
      }
      for (const [j, T] of (raw.trims ?? []).entries()) {
        const v0 = T.v ?? 0, th = T.h ?? 0.12, tt = T.t ?? 0.03;
        if (v0 + th > top) { notes.push(`room "${pid}": trims[${j}] at v ${v0} is above where the ${s > 0 ? 'left' : 'right'} lining turns into the roof (${r4(top)} m)`); continue; }
        let runs = [[g.s0, g.s1]];
        for (const [a, b, c, d] of B) if (d > v0 && b < v0 + th) runs = runs.flatMap(([x0, x1]) => (c <= x0 || a >= x1 ? [[x0, x1]] : [...(a > x0 ? [[x0, a]] : []), ...(c < x1 ? [[c, x1]] : [])]));
        runs.filter(([x0, x1]) => x1 - x0 > 0.01).forEach(([x0, x1], i) => { out.push({ id: `trim${e}_${j}_${i}`, pts: rectP(x0, v0, x1, v0 + th), depth: [0, tt], material: T.material ?? 'trim', bevel: Math.min(0.01, tt * 0.4), layer: 4 }); counts.trims++; });
      }
      return out;
    };
    const r = sideParts(g, e, s, gen);
    parts.push(...r.parts); notes.push(...r.notes);
  }
  // ribs: ring frames in the section plane
  if (raw.ribs) {
    const Bq = raw.ribs === true ? {} : raw.ribs, every = Bq.every ?? 1.5, rw = Bq.w ?? 0.14, rt = Bq.t ?? 0.09;
    const n = Math.max(1, Math.round((zb - za) / every));
    for (let i = 1; i < n; i++) {
      const z = za + ((zb - za) * i) / n;
      if (Rm.openings.some((o) => (o.side === 'left' || o.side === 'right' || o.side === 'top') && Math.abs(o.z - z) < (o.side === 'top' ? o.h : o.w) / 2 + o.frame + rw / 2)) continue;
      const P = clampRing(z), I = pushOut(P, -rt), run = upperRun(P, floor);
      if (run.length < 2) continue;
      const pts = [...run.map((q) => P[q]), ...run.slice().reverse().map((q) => I[q])].map((p) => p.map(r4));
      parts.push({ type: 'plate', plane: 'xy', id: `${pid}_rib${i}`, points: pts, t: r4(rw), grow: 'center', at: [0, 0, r4(z)], chamfer: Math.min(0.02, rt * 0.3), ...materialOf(Bq.material ?? 'rib', mats) });
      counts.ribs++;
    }
  }
  // drawn wall elevations
  for (const [j, W] of (raw.walls ?? []).entries()) {
    const where = `rooms.${pid}.walls[${j}]`;
    if (!W || !Array.isArray(W.paths)) throw new Error(`${where} must be {side?:"left"|"right"|"front"|"back", edges?, paths:[..]} (u from the left end seen from inside, v up from the floor, depth + into the room)`);
    if (W.side !== undefined && !Object.hasOwn(SIDE_EDGE, W.side)) throw new Error(`${where}.side must be left, right, front or back (got ${JSON.stringify(W.side)})`);
    const ed = W.side !== undefined ? [SIDE_EDGE[W.side], SIDE_EDGE[W.side]] : wallEdges(W.edges, 4, where);
    const ch = chainOf(Rm.pts, { edges: ed, facing: 'in' });
    ch.segs.forEach((g, k) => {
      const r = sideParts(g, `w${j}_${k}`, sideOfSeg(g), undefined, W.paths, bp.stamps, W.depth ?? [0, 0.04], W.groups);
      parts.push(...r.parts); notes.push(...r.notes); counts.walls += r.parts.length ? 1 : 0;
    });
  }
  return { parts, notes, counts };
}
