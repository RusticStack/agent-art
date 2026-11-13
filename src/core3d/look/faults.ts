// Faults from the kernel's validity report, tied to the triangles they sit on, so the sheet can
// paint those triangles themselves (not an area around them) with a number per report line.
import type { Mesh } from "./mesh.ts";

type V3 = [number, number, number];

/** One line of the kernel's validity report (the fields the look service reads). */
export type FaultLine = {
  kind: string;
  region: string;
  /** Where, metres (the kernel rounds to millimetres). */
  at: V3;
  detail: string;
  /** Triangle indices, when the report has them. */
  triangles?: number[];
};

export type PlacedFault = FaultLine & { triangles: number[] };

const TOLERANCE = 0.001; // metres: the report rounds positions to 1 mm

function pt(m: Mesh, v: number): V3 {
  return [m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]];
}
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Distance from p to triangle abc (closest point, Ericson's method). */
export function pointTriangleDistance(p: V3, a: V3, b: V3, c: V3): number {
  const ab = sub(b, a),
    ac = sub(c, a),
    ap = sub(p, a);
  const d1 = dot(ab, ap),
    d2 = dot(ac, ap);
  let q: V3;
  if (d1 <= 0 && d2 <= 0) q = a;
  else {
    const bp = sub(p, b);
    const d3 = dot(ab, bp),
      d4 = dot(ac, bp);
    const cp = sub(p, c);
    const d5 = dot(ab, cp),
      d6 = dot(ac, cp);
    const vc = d1 * d4 - d3 * d2,
      vb = d5 * d2 - d1 * d6,
      va = d3 * d6 - d5 * d4;
    const along = (o: V3, d: V3, t: number): V3 => [
      o[0] + d[0] * t,
      o[1] + d[1] * t,
      o[2] + d[2] * t,
    ];
    if (d3 >= 0 && d4 <= d3) q = b;
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) q = along(a, ab, d1 / (d1 - d3));
    else if (d6 >= 0 && d5 <= d6) q = c;
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) q = along(a, ac, d2 / (d2 - d6));
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0)
      q = along(b, sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6)));
    else {
      const den = 1 / (va + vb + vc);
      const v = vb * den,
        w = vc * den;
      q = [
        a[0] + ab[0] * v + ac[0] * w,
        a[1] + ab[1] * v + ac[1] * w,
        a[2] + ab[2] * v + ac[2] * w,
      ];
    }
  }
  const d = sub(p, q);
  return Math.sqrt(dot(d, d));
}

/** Triangles of the piece (connected by shared positions) that holds triangle `start`. */
function pieceOf(m: Mesh, start: number): number[] {
  const key = (v: number) => {
    const p = pt(m, v);
    return `${Math.round(p[0] * 1e9)},${Math.round(p[1] * 1e9)},${Math.round(p[2] * 1e9)}`;
  };
  const T = m.indices.length / 3;
  const byVert = new Map<string, number[]>();
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const s = key(m.indices[t * 3 + k]);
      const l = byVert.get(s);
      if (l) l.push(t);
      else byVert.set(s, [t]);
    }
  const seen = new Uint8Array(T);
  const stack = [start];
  seen[start] = 1;
  const out: number[] = [];
  while (stack.length) {
    const t = stack.pop() as number;
    out.push(t);
    for (let k = 0; k < 3; k++)
      for (const u of byVert.get(key(m.indices[t * 3 + k])) ?? [])
        if (!seen[u]) {
          seen[u] = 1;
          stack.push(u);
        }
  }
  return out.sort((a, b) => a - b);
}

/**
 * Finds the triangles of each fault: those of the fault's region within 1 mm of its place (the
 * nearest one when none is that close). A floating piece is marked whole.
 */
export function placeFaults(m: Mesh, faults: FaultLine[]): PlacedFault[] {
  const T = m.indices.length / 3;
  const names = m.regionNames;
  return faults.map((f) => {
    if (f.triangles?.length) return { ...f, triangles: [...f.triangles] };
    const regionIndex = names ? names.indexOf(f.region) : -1;
    const inRegion = (t: number) =>
      regionIndex < 0 || !m.region || m.region[t] === regionIndex;
    let best = -1,
      bd = Infinity;
    const near: number[] = [];
    for (let t = 0; t < T; t++) {
      if (!inRegion(t)) continue;
      const d = pointTriangleDistance(
        f.at,
        pt(m, m.indices[t * 3]),
        pt(m, m.indices[t * 3 + 1]),
        pt(m, m.indices[t * 3 + 2]),
      );
      if (d <= TOLERANCE) near.push(t);
      if (d < bd) {
        bd = d;
        best = t;
      }
    }
    if (best < 0) return { ...f, triangles: [] };
    if (f.kind === "floating") return { ...f, triangles: pieceOf(m, best) };
    return { ...f, triangles: near.length ? near : [best] };
  });
}
