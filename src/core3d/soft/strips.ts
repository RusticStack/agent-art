// Strips of the faceted planform skin. Between two lengthwise lines (the plan's edge and its rows,
// creases, spines, character lines, station lines) the panels run as strips: stations across the
// length are chosen where the smooth skin bends most (as few as the tolerance allows), every
// lengthwise line takes a point where a station crosses it, and every quad of a strip is split
// along the same diagonal as its neighbours (no alternating diagonals). A tip that the plan
// tapers to ends in one fan from the tip. Axes: metres, Y up, the craft faces +Z, its left is +X.
import type { V2 } from "./planform-field.ts";

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const at2 = (p: V2) => `[${r3(p[0])}, ${r3(p[1])}]`;

/** The strip layout's reply lines. */
export function stripWords(s: {
  stations: number;
  bent: number;
  snapped: number;
  columns: number;
  strips: number;
  perStrip: [number, number, number];
  turned: number;
  kept: number;
  fans: { at: V2; tris: number; dropped: number }[];
  mitres: V2[];
  knuckles: number;
  knuckleStrips: number;
  knuckleTol: number;
  knuckleAt?: V2[];
  largest: { area: number; at: V2 };
  smallest: { area: number; at: V2 };
  thin: { deg: number; at: V2; lines: string[] }[];
  err: number;
  /** The network's last pass (see `network.ts`). */
  net?: {
    merged: number;
    turned: number;
    ribs: number;
    least: number;
    limit: number;
    left: { deg: number; at: V2; lines: string[] }[];
    follows?: string[];
  };
}): string[] {
  const out = [
    `strips: ${s.strips} strips between lengthwise lines, ${s.perStrip[0]} to ${s.perStrip[2]} panels each (median ${s.perStrip[1]}); ${s.stations} stations across the length (${s.bent} placed where the skin bends most, ${s.snapped} moved onto a corner or line end beside them; ${r3(s.err)} m left between two stations), ${s.columns} columns along it; one diagonal per strip (${s.turned} quads turned to agree, ${s.kept} kept the other diagonal where theirs would be thin or folded); knuckles (a facet turning back by over ${s.knuckleTol} deg along its strip): ${s.knuckles}${s.knuckles ? ` in ${s.knuckleStrips} strips (at ${(s.knuckleAt ?? []).slice(0, 4).map(at2).join(", ")})` : ""}`,
    `strips: largest panel ${r3(s.largest.area)} m2 at plan ${at2(s.largest.at)}, smallest ${r3(s.smallest.area)} m2 at ${at2(s.smallest.at)}${s.fans.length ? `; ${s.fans.map((f) => `the tip at ${at2(f.at)} ends in one fan of ${f.tris} panels${f.dropped ? ` (${f.dropped} points inside it left out)` : ""}`).join("; ")}` : ""}${s.mitres.length ? `; mitre lines from ${s.mitres.length} inner corner${s.mitres.length > 1 ? "s" : ""} (${s.mitres.map(at2).join(", ")}): the station there runs along the corner's bisector through the rows` : ""}`,
  ];
  if (s.net) {
    const n = s.net;
    if (n.follows?.length)
      out.push(
        `network: ${n.follows.length} station${n.follows.length > 1 ? "s" : ""} follow a line running across the length (over 45 deg from it) instead of crossing it: ${n.follows.slice(0, 4).join("; ")}`,
      );
    out.push(
      `network: last pass: ${n.merged} points merged into a neighbour, ${n.turned} edges turned, ${n.ribs} ribs cut across narrow cells; least flat face ${r3(n.least)} deg; ${
        n.left.length
          ? `${n.left.length} face${n.left.length > 1 ? "s" : ""} under ${n.limit} deg left: ${n.left
              .slice(0, 6)
              .map(
                (t) =>
                  `${r3(t.deg)} deg at ${at2(t.at)} (${t.lines.join(" and ")})`,
              )
              .join(
                "; ",
              )}${n.left.length > 6 ? `; ${n.left.length - 6} more` : ""}; move one of the two lines apart or end it on the other`
          : `none under ${n.limit} deg`
      }`,
    );
    return out;
  }
  if (s.thin.length)
    out.push(
      `strips: ${s.thin.length} triangle${s.thin.length > 1 ? "s" : ""} under 15 deg: ${s.thin
        .slice(0, 6)
        .map(
          (t) => `${r3(t.deg)} deg at ${at2(t.at)} (${t.lines.join(" and ")})`,
        )
        .join(
          "; ",
        )}${s.thin.length > 6 ? `; ${s.thin.length - 6} more` : ""}; move one of the two lines apart or end it on the other`,
    );
  return out;
}

/** Where a polyline crosses the line x = const: the z of every crossing, ascending. */
export function hitsAtX(pts: V2[], x: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if ((a[0] - x) * (b[0] - x) > 0 || Math.abs(b[0] - a[0]) < 1e-12) continue;
    const t = (x - a[0]) / (b[0] - a[0]);
    out.push(a[1] + t * (b[1] - a[1]));
  }
  return out.sort((u, w) => u - w);
}

const DEG = 180 / Math.PI;

/** Where a closed loop crosses the line z = const (half-open rule: each crossing once). */
export function loopCrossings(
  loop: V2[],
  z: number,
): { i: number; t: number; p: V2 }[] {
  const out: { i: number; t: number; p: V2 }[] = [];
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % n];
    const up = a[1] <= z && z < b[1];
    const down = b[1] <= z && z < a[1];
    if (!up && !down) continue;
    const t = (z - a[1]) / (b[1] - a[1]);
    out.push({ i, t, p: [a[0] + t * (b[0] - a[0]), z] });
  }
  return out;
}

export interface StationChoice {
  /** The stations, ascending z. */
  zs: number[];
  /** Stations placed where the skin bends most (beyond the required ones). */
  bent: number;
  /** Stations moved onto a corner or line end beside them. */
  snapped: number;
  /** Largest height error left between two stations, metres. */
  err: number;
}

/**
 * Stations across the length: the required ones (merged when nearer than half the panel size),
 * then, between two stations, a new one where the smooth skin leaves the straight run between them
 * most, while that is over `tol` or the gap is over `long`. A station within `snapGap` of a corner
 * or line end takes its z.
 */
export function chooseStations(
  heights: (x: number, z: number) => { top: number; bot: number },
  inPlan: (q: V2) => boolean,
  xMax: number,
  z0: number,
  z1: number,
  required: number[],
  snapTo: number[],
  opts: { size: number; tol: number; long: number; snapGap: number },
): StationChoice {
  const { size, tol, long } = opts;
  const snap = (z: number): number => {
    let best = z;
    let bd = opts.snapGap;
    for (const s of snapTo) {
      const d = Math.abs(s - z);
      if (d < bd) ((bd = d), (best = s));
    }
    return best;
  };
  let snapped = 0;
  const req = [z0, z1, ...required.filter((z) => z > z0 && z < z1)].sort(
    (a, b) => a - b,
  );
  const base: number[] = [];
  for (const z of req)
    if (!base.length || z - base[base.length - 1] >= size * 0.5) base.push(z);
    else if (z === z1) base[base.length - 1] = z1;
  const xs: number[] = [];
  for (let x = Math.min(0.01, xMax / 4); x < xMax; x += size / 2) xs.push(x);
  const H = new Map<string, { top: number; bot: number } | null>();
  const hAt = (x: number, z: number) => {
    const k = `${x.toFixed(4)},${z.toFixed(5)}`;
    let v = H.get(k);
    if (v === undefined) {
      v = inPlan([x, z]) ? heights(x, z) : null;
      H.set(k, v);
    }
    return v;
  };
  // the largest height error of the straight run from a to b, and where it is
  const dev = (a: number, b: number): { err: number; z: number } => {
    let err = 0;
    let at = (a + b) / 2;
    const n = Math.max(2, Math.ceil((b - a) / (size / 4)));
    for (let k = 1; k < n; k++) {
      const z = a + ((b - a) * k) / n;
      const u = k / n;
      for (const x of xs) {
        const ha = hAt(x, a);
        const hb = hAt(x, b);
        const hm = hAt(x, z);
        if (!ha || !hb || !hm) continue;
        const e = Math.max(
          Math.abs(hm.top - (ha.top * (1 - u) + hb.top * u)),
          Math.abs(hm.bot - (ha.bot * (1 - u) + hb.bot * u)),
        );
        if (e > err) ((err = e), (at = z));
      }
    }
    return { err, z: at };
  };
  const out: number[] = [base[0]];
  let bent = 0;
  let left = 0;
  const rec = (a: number, b: number, depth: number) => {
    if (depth < 14 && b - a > size * 1.2) {
      const d = dev(a, b);
      if (d.err > tol || b - a > long) {
        let m = d.err > tol ? d.z : (a + b) / 2;
        const s = snap(m);
        if (s !== m && s > a + size * 0.5 && s < b - size * 0.5)
          ((m = s), snapped++);
        m = Math.min(b - size * 0.6, Math.max(a + size * 0.6, m));
        bent++;
        rec(a, m, depth + 1);
        rec(m, b, depth + 1);
        return;
      }
      left = Math.max(left, d.err);
    }
    out.push(b);
  };
  for (let i = 0; i + 1 < base.length; i++) rec(base[i], base[i + 1], 0);
  return { zs: out, bent, snapped, err: left };
}

const fk = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);
const orient = (a: V2, b: V2, c: V2) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** A quad cell of a strip: its two triangles' corners, its station sides and its diagonal. */
interface Cell {
  /** The quad's corners counter-clockwise in plan. */
  q: [number, number, number, number];
  /** Index (0 or 1) of the first station side: sides (q0,q1) and (q2,q3), or (q1,q2) and (q3,q0). */
  s: 0 | 1;
  /** Triangle slots in the list. */
  t: [number, number];
}

export interface StripResult {
  strips: number;
  /** Cells per strip. */
  cells: number[];
  /** Quads whose diagonal was turned to agree with their strip. */
  turned: number;
  /** Quads of a strip left on the other diagonal (their plan quad is not convex, or a triangle would be too thin). */
  kept: number;
  /** The strips as ordered triangle lists (for the knuckle measure). */
  order: number[][][];
}

/**
 * Every quad cell lying between two station sides (both opposite sides of the quad on station
 * lines, the other two on lengthwise lines) belongs to a strip: cells sharing a station side are
 * neighbours. Per strip one diagonal direction is chosen (the one whose triangles keep the least
 * angle `aim`, else the flatter in sum) and every cell takes it, unless its plan quad is not convex.
 */
export function stripDiagonals(
  pts: V2[],
  tris: [number, number, number][],
  fixed: Set<string>,
  station: Set<string>,
  angles: (a: number, b: number, c: number) => number,
  bend: (t1: number[], t2: number[]) => number,
  aim: number,
  normals?: (t: number[]) => [number, number, number][],
  knuckleTol = 3,
  hard?: Set<string>,
): StripResult {
  const edge = new Map<string, number[]>();
  tris.forEach((t, ti) => {
    for (let e = 0; e < 3; e++) {
      const k = fk(t[e], t[(e + 1) % 3]);
      const l = edge.get(k);
      if (l) l.push(ti);
      else edge.set(k, [ti]);
    }
  });
  const cells: Cell[] = [];
  const cellOfStation = new Map<string, number[]>();
  for (const [k, l] of edge) {
    if (l.length !== 2 || fixed.has(k)) continue;
    const [t1, t2] = l;
    const T1 = tris[t1];
    let e1 = 0;
    for (; e1 < 3; e1++) if (fk(T1[e1], T1[(e1 + 1) % 3]) === k) break;
    const a = T1[e1];
    const b = T1[(e1 + 1) % 3];
    const c = T1[(e1 + 2) % 3];
    const d = tris[t2].find((v) => v !== a && v !== b)!;
    // T1 = (a, b, c) counter-clockwise or not: the quad's cycle a, d, b, c
    const ccw = orient(pts[a], pts[b], pts[c]) > 0;
    const q: [number, number, number, number] = ccw
      ? [a, d, b, c]
      : [a, c, b, d];
    const sides = [0, 1, 2, 3].map((i) => fk(q[i], q[(i + 1) % 4]));
    if (!sides.every((s) => fixed.has(s))) continue;
    const st = sides.map((s) => station.has(s));
    let s: 0 | 1;
    if (st[0] && st[2] && !st[1] && !st[3]) s = 0;
    else if (st[1] && st[3] && !st[0] && !st[2]) s = 1;
    else continue;
    const ci = cells.length;
    cells.push({ q, s, t: [t1, t2] });
    for (const j of s === 0 ? [0, 2] : [1, 3]) {
      const l2 = cellOfStation.get(sides[j]) ?? [];
      l2.push(ci);
      cellOfStation.set(sides[j], l2);
    }
  }
  // a cell's two station sides as [u, v] pairs, and its lengthwise sides
  const stSides = (c: Cell): [[number, number], [number, number]] =>
    c.s === 0
      ? [
          [c.q[0], c.q[1]],
          [c.q[2], c.q[3]],
        ]
      : [
          [c.q[1], c.q[2]],
          [c.q[3], c.q[0]],
        ];
  // orientation per cell: the entry side and the vertex of the entry side on its "first" lengthwise
  // side; the exit side's vertex on the same lengthwise side follows (the quad's neighbour corner)
  const label: { entry: [number, number]; first: number }[] = [];
  const comp: number[] = new Array(cells.length).fill(-1);
  const order: number[][] = [];
  // the corner beside v along the quad that is not on v's station side
  const along = (c: Cell, side: [number, number], v: number): number => {
    const i = c.q.indexOf(v);
    const n1 = c.q[(i + 1) % 4];
    const n0 = c.q[(i + 3) % 4];
    return side.includes(n1) ? n0 : n1;
  };
  let nComp = 0;
  for (let s0 = 0; s0 < cells.length; s0++) {
    if (comp[s0] >= 0) continue;
    const [e0] = stSides(cells[s0]);
    label[s0] = { entry: e0, first: e0[0] };
    comp[s0] = nComp;
    // walk forward and backward from the seed
    const line: number[] = [s0];
    for (const dir of [1, -1] as const) {
      let cur = s0;
      for (let guard = 0; guard < cells.length; guard++) {
        const c = cells[cur];
        const L = label[cur];
        const [sa, sb] = stSides(c);
        const exit = fk(...sa) === fk(...L.entry) ? sb : sa;
        // forward: through the exit side; backward: through the entry side
        const through = dir === 1 ? exit : L.entry;
        const fromV = dir === 1 ? along(c, L.entry, L.first) : L.first;
        // a strip ends at a hard line (a crease turns the skin there on purpose)
        if (hard?.has(fk(...through))) break;
        const nb = (cellOfStation.get(fk(...through)) ?? []).find(
          (k) => k !== cur,
        );
        if (nb === undefined || comp[nb] >= 0) break;
        const nc = cells[nb];
        const [na, nbS] = stSides(nc);
        const shared = fk(...na) === fk(...through) ? na : nbS;
        const other = shared === na ? nbS : na;
        if (dir === 1) label[nb] = { entry: shared, first: fromV };
        else {
          // the previous cell: its exit is the shared side; its entry the other one, and its first
          // vertex there the one beside fromV
          label[nb] = { entry: other, first: along(nc, shared, fromV) };
        }
        comp[nb] = nComp;
        if (dir === 1) line.push(nb);
        else line.unshift(nb);
        cur = nb;
      }
    }
    order.push(line);
    nComp++;
  }
  // the two diagonals of a cell in strip terms: X joins the entry's first vertex to the exit's
  // other vertex, Y the entry's other vertex to the exit's first
  const diag = (ci: number, type: 0 | 1): [number, number] => {
    const c = cells[ci];
    const L = label[ci];
    const f2 = along(c, L.entry, L.first);
    const eo = L.entry[0] === L.first ? L.entry[1] : L.entry[0];
    const xo = along(c, L.entry, eo);
    return type === 0 ? [L.first, xo] : [eo, f2];
  };
  const trisOf = (ci: number, d: [number, number]): number[][] => {
    const c = cells[ci];
    const others = c.q.filter((v) => v !== d[0] && v !== d[1]);
    return others.map((o) => [d[0], d[1], o]);
  };
  const convexFor = (ci: number, d: [number, number]): boolean => {
    const c = cells[ci];
    const others = c.q.filter((v) => v !== d[0] && v !== d[1]);
    const s1 = orient(pts[d[0]], pts[d[1]], pts[others[0]]);
    const s2 = orient(pts[d[0]], pts[d[1]], pts[others[1]]);
    return s1 * s2 < 0 && Math.abs(s1) > 1e-10 && Math.abs(s2) > 1e-10;
  };
  // a cell's two triangles on diagonal d, in the list's winding, the one on the entry side first
  const write = (ci: number, d: [number, number]): number[][] => {
    const c = cells[ci];
    const cur = tris[c.t[0]];
    const wasCcw = orient(pts[cur[0]], pts[cur[1]], pts[cur[2]]) > 0;
    const fin = trisOf(ci, d).map((t) => {
      const ccw = orient(pts[t[0]], pts[t[1]], pts[t[2]]) > 0;
      return (ccw === wasCcw ? t : [t[0], t[2], t[1]]) as [
        number,
        number,
        number,
      ];
    });
    const L = label[ci];
    const touchesEntry = (t: number[]) =>
      t.includes(L.entry[0]) && t.includes(L.entry[1]);
    if (!touchesEntry(fin[0]) && touchesEntry(fin[1])) fin.reverse();
    tris[c.t[0]] = fin[0];
    tris[c.t[1]] = fin[1];
    return fin;
  };
  let turned = 0;
  let kept = 0;
  const cellsPer: number[] = [];
  const outOrder: number[][][] = [];
  for (const line of order) {
    cellsPer.push(line.length);
    const score = (type: 0 | 1) => {
      let least = 180;
      let sum = 0;
      let bad = 0;
      for (const ci of line) {
        const d = diag(ci, type);
        if (!convexFor(ci, d)) {
          bad++;
          continue;
        }
        const [t1, t2] = trisOf(ci, d);
        least = Math.min(
          least,
          angles(t1[0], t1[1], t1[2]),
          angles(t2[0], t2[1], t2[2]),
        );
        sum += bend(t1, t2);
      }
      // knuckles along the strip with this diagonal (top and bottom)
      let kn = 0;
      if (normals && !bad) {
        const seq: number[][] = [];
        for (const ci of line) {
          const L = label[ci];
          const ts = trisOf(ci, diag(ci, type));
          const first = ts.findIndex(
            (t) => t.includes(L.entry[0]) && t.includes(L.entry[1]),
          );
          seq.push(...(first === 1 ? [ts[1], ts[0]] : ts));
        }
        for (let s = 0; s < 2; s++)
          kn += stripKnuckles([seq], (t) => normals(t)[s], knuckleTol).count;
      }
      return { least, sum, bad, kn };
    };
    const A = score(0);
    const B = score(1);
    let type: 0 | 1;
    if (A.bad !== B.bad) type = A.bad < B.bad ? 0 : 1;
    else if (A.kn !== B.kn) type = A.kn < B.kn ? 0 : 1;
    else if (A.least >= aim !== B.least >= aim) type = A.least >= aim ? 0 : 1;
    else if (A.least < aim && B.least < aim) type = A.least >= B.least ? 0 : 1;
    else type = A.sum <= B.sum ? 0 : 1;
    const seq: number[][] = [];
    for (const ci of line) {
      let d = diag(ci, type);
      const alt = diag(ci, type === 0 ? 1 : 0);
      if (!convexFor(ci, d)) {
        d = alt;
        kept++;
      } else {
        const [t1, t2] = trisOf(ci, d);
        const [u1, u2] = trisOf(ci, alt);
        // a triangle under the aim on the strip's diagonal, fine on the other: this cell differs
        if (
          Math.min(angles(t1[0], t1[1], t1[2]), angles(t2[0], t2[1], t2[2])) <
            aim &&
          convexFor(ci, alt) &&
          Math.min(angles(u1[0], u1[1], u1[2]), angles(u2[0], u2[1], u2[2])) >=
            aim
        ) {
          d = alt;
          kept++;
        }
      }
      const c = cells[ci];
      const cur = tris[c.t[0]];
      const has = cur.includes(d[0]) && cur.includes(d[1]);
      if (!has) turned++;
      seq.push(...write(ci, d));
    }
    // a cell on the other diagonal where that takes a knuckle out of the strip
    if (normals) {
      const kn = () => {
        let n = 0;
        for (let s = 0; s < 2; s++)
          n += stripKnuckles([seq], (t) => normals(t)[s], knuckleTol).count;
        return n;
      };
      let now = kn();
      for (let k = 0; k < line.length && now > 0; k++) {
        const ci = line[k];
        const c = cells[ci];
        const T = tris[c.t[0]];
        // the diagonal now is the two corners both triangles share
        const T2 = tris[c.t[1]];
        const dNow = c.q.filter((v) => T.includes(v) && T2.includes(v)) as [
          number,
          number,
        ];
        const dAlt = c.q.filter((v) => !dNow.includes(v)) as [number, number];
        if (!convexFor(ci, dAlt)) continue;
        const save = [tris[c.t[0]], tris[c.t[1]]];
        const w = write(ci, dAlt);
        seq.splice(2 * k, 2, ...w);
        const n2 = kn();
        if (n2 < now) {
          now = n2;
          kept++;
        } else {
          tris[c.t[0]] = save[0];
          tris[c.t[1]] = save[1];
          seq.splice(2 * k, 2, save[0], save[1]);
          void w;
        }
      }
    }
    outOrder.push(seq);
  }
  return {
    strips: order.length,
    cells: cellsPer,
    turned,
    kept,
    order: outOrder,
  };
}

/**
 * Knuckles along strips: a facet whose normal turns one way from the facet before it and back
 * from the facet after it (the two turns' axes more than 90 degrees apart), both turns over
 * `tolDeg`. `normal` gives a facet's unit normal.
 */
export function stripKnuckles(
  order: number[][][],
  normal: (t: number[]) => [number, number, number],
  tolDeg: number,
  where?: (t: number[]) => V2,
): { count: number; strips: number; worst: number; at: V2[] } {
  let count = 0;
  let strips = 0;
  let worst = 0;
  const at: V2[] = [];
  const cross = (a: number[], b: number[]) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  for (const seq of order) {
    const N = seq.map(normal);
    let here = 0;
    for (let i = 1; i + 1 < N.length; i++) {
      const a1 = cross(N[i - 1], N[i]);
      const a2 = cross(N[i], N[i + 1]);
      const l1 = Math.hypot(...a1);
      const l2 = Math.hypot(...a2);
      const g1 = Math.asin(Math.min(1, l1)) * DEG;
      const g2 = Math.asin(Math.min(1, l2)) * DEG;
      if (g1 <= tolDeg || g2 <= tolDeg) continue;
      const c = (a1[0] * a2[0] + a1[1] * a2[1] + a1[2] * a2[2]) / (l1 * l2);
      if (c < 0) {
        here++;
        worst = Math.max(worst, Math.min(g1, g2));
        if (where) at.push(where(seq[i]));
      }
    }
    if (here) strips++;
    count += here;
  }
  return { count, strips, worst, at };
}

/**
 * The region of a tip beyond its last station as one fan from the tip: the triangles whose
 * corners all lie beyond `zLast` (toward the tip) and that reach the tip through soft edges only
 * are replaced by triangles from the tip to every outer edge of that region. Returns the new
 * triangle list, or null when the region is not a fan from the tip (a hard edge inside it, or an
 * outer edge the tip does not see).
 */
export function fanTip(
  pts: V2[],
  tris: [number, number, number][],
  tip: number,
  zLast: number,
  dir: 1 | -1,
  hard: Set<string>,
): { tris: [number, number, number][]; dropped: number; fan: number } | null {
  const beyond = (i: number) => (pts[i][1] - zLast) * dir >= -1e-9;
  const inR = tris.map((_, i) => i).filter((i) => tris[i].every(beyond));
  if (!inR.length) return null;
  // the connected part of those triangles that holds the tip
  const set = new Set(inR);
  const byEdge = new Map<string, number[]>();
  for (const i of inR)
    for (let e = 0; e < 3; e++) {
      const k = fk(tris[i][e], tris[i][(e + 1) % 3]);
      const l = byEdge.get(k) ?? [];
      l.push(i);
      byEdge.set(k, l);
    }
  const start = inR.find((i) => tris[i].includes(tip));
  if (start === undefined) return null;
  const region = new Set<number>([start]);
  const stack = [start];
  while (stack.length) {
    const i = stack.pop()!;
    for (let e = 0; e < 3; e++) {
      const k = fk(tris[i][e], tris[i][(e + 1) % 3]);
      if (hard.has(k)) continue;
      for (const j of byEdge.get(k) ?? [])
        if (set.has(j) && !region.has(j)) (region.add(j), stack.push(j));
    }
  }
  // its outer edges (used once inside the region), as directed by the triangles
  const count = new Map<string, number>();
  for (const i of region)
    for (let e = 0; e < 3; e++) {
      const k = fk(tris[i][e], tris[i][(e + 1) % 3]);
      count.set(k, (count.get(k) ?? 0) + 1);
    }
  const outerE: [number, number][] = [];
  const inner = new Set<number>();
  for (const i of region)
    for (let e = 0; e < 3; e++) {
      const u = tris[i][e];
      const v = tris[i][(e + 1) % 3];
      if (count.get(fk(u, v)) === 1) outerE.push([u, v]);
      else if (hard.has(fk(u, v))) return null;
    }
  const onOuter = new Set(outerE.flat());
  for (const i of region)
    for (const v of tris[i]) if (!onOuter.has(v)) inner.add(v);
  const sample = tris[start];
  const sgn = Math.sign(orient(pts[sample[0]], pts[sample[1]], pts[sample[2]]));
  const fan: [number, number, number][] = [];
  for (const [u, v] of outerE) {
    if (u === tip || v === tip) continue;
    const o = orient(pts[tip], pts[u], pts[v]);
    if (Math.sign(o) !== sgn || Math.abs(o) < 1e-9) return null;
    fan.push([tip, u, v]);
  }
  // already one fan from the tip: kept as it is
  if (inner.size === 0 && [...region].every((i) => tris[i].includes(tip)))
    return {
      tris,
      dropped: 0,
      fan: tris.filter((t) => t.includes(tip)).length,
    };
  const keep = tris.filter((_, i) => !region.has(i));
  return {
    tris: [...keep, ...fan],
    dropped: inner.size,
    fan: fan.length,
  };
}
