// Small generated shapes for material swatches (and the material tests): a smooth ball, a block
// with chamfered edges, a pane, joined with a region per part. Metres.
import type { Mesh } from "./mesh.ts";

type V3 = [number, number, number];

export type Part = { name: string; positions: number[]; indices: number[] };

/** A UV sphere of `seg` segments and `seg / 2` rings round `c`. */
export function ball(name: string, c: V3, r: number, seg = 32): Part {
  const R = seg / 2;
  const pos: number[] = [c[0], c[1] + r, c[2]];
  for (let i = 1; i < R; i++) {
    const th = (Math.PI * i) / R;
    for (let j = 0; j < seg; j++) {
      const ph = (2 * Math.PI * j) / seg;
      pos.push(
        c[0] + r * Math.sin(th) * Math.sin(ph),
        c[1] + r * Math.cos(th),
        c[2] + r * Math.sin(th) * Math.cos(ph),
      );
    }
  }
  pos.push(c[0], c[1] - r, c[2]);
  const last = pos.length / 3 - 1;
  const ring = (i: number, j: number) => 1 + (i - 1) * seg + (j % seg);
  const idx: number[] = [];
  for (let j = 0; j < seg; j++) idx.push(0, ring(1, j), ring(1, j + 1));
  for (let i = 1; i < R - 1; i++)
    for (let j = 0; j < seg; j++)
      idx.push(
        ring(i, j),
        ring(i + 1, j),
        ring(i + 1, j + 1),
        ring(i, j),
        ring(i + 1, j + 1),
        ring(i, j + 1),
      );
  for (let j = 0; j < seg; j++)
    idx.push(last, ring(R - 1, j + 1), ring(R - 1, j));
  return { name, positions: pos, indices: idx };
}

/** A box `s` wide round `c` with every edge bevelled by `b` (a chamfer: 26 faces). */
export function bevelBox(name: string, c: V3, s: V3, b: number): Part {
  // the corners of a box with chamfered edges: 24 points, each corner cut into three
  const h = s.map((v) => v / 2) as V3;
  const pts: V3[] = [];
  const at = (sx: number, sy: number, sz: number, k: number): number => {
    // the point of face k at this corner: pulled in along the two other axes
    const sg = [sx, sy, sz];
    const p: V3 = [sx * h[0], sy * h[1], sz * h[2]];
    for (let a = 0; a < 3; a++) if (a !== k) p[a] -= sg[a] * b;
    pts.push([c[0] + p[0], c[1] + p[1], c[2] + p[2]]);
    return pts.length - 1;
  };
  const id = new Map<string, number>();
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1])
        for (const k of [0, 1, 2])
          id.set(`${sx}${sy}${sz}${k}`, at(sx, sy, sz, k));
  const P = (sx: number, sy: number, sz: number, k: number) =>
    id.get(`${sx}${sy}${sz}${k}`)!;
  const tris: number[] = [];
  const quad = (a: number, b2: number, c2: number, d: number) => {
    // orient outward: the normal against the centre
    const n = cross(sub(pts[b2], pts[a]), sub(pts[c2], pts[a]));
    const m = sub(pts[a], c);
    if (dot(n, m) < 0) tris.push(a, d, c2, a, c2, b2);
    else tris.push(a, b2, c2, a, c2, d);
  };
  const tri = (a: number, b2: number, c2: number) => {
    const n = cross(sub(pts[b2], pts[a]), sub(pts[c2], pts[a]));
    if (dot(n, sub(pts[a], c)) < 0) tris.push(a, c2, b2);
    else tris.push(a, b2, c2);
  };
  // six faces: on the face of axis k at side s, the four corners pulled in along the other axes
  const ax = [0, 1, 2];
  for (const k of ax)
    for (const sk of [-1, 1]) {
      const [u, v] = ax.filter((a) => a !== k);
      const corner = (su: number, sv: number) => {
        const sg = [0, 0, 0];
        sg[k] = sk;
        sg[u] = su;
        sg[v] = sv;
        return P(sg[0], sg[1], sg[2], k);
      };
      quad(corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1));
    }
  // twelve edge bevels: along axis k, at the sides su, sv of the other two
  for (const k of ax) {
    const [u, v] = ax.filter((a) => a !== k);
    for (const su of [-1, 1])
      for (const sv of [-1, 1]) {
        const p = (sk: number, pulled: number) => {
          const sg = [0, 0, 0];
          sg[k] = sk;
          sg[u] = su;
          sg[v] = sv;
          return P(sg[0], sg[1], sg[2], pulled);
        };
        quad(p(-1, u), p(1, u), p(1, v), p(-1, v));
      }
  }
  // eight corner triangles
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1])
        tri(P(sx, sy, sz, 0), P(sx, sy, sz, 1), P(sx, sy, sz, 2));
  return { name, positions: pts.flat(), indices: tris };
}

/** A turned rod: a cylinder of radius `r` and length `len` along x round `c`, `seg` sides, capped. */
export function rod(
  name: string,
  c: V3,
  r: number,
  len: number,
  seg = 48,
): Part {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const sx of [-1, 1])
    for (let j = 0; j < seg; j++) {
      const a = (2 * Math.PI * j) / seg;
      pos.push(
        c[0] + (sx * len) / 2,
        c[1] + r * Math.cos(a),
        c[2] + r * Math.sin(a),
      );
    }
  pos.push(c[0] - len / 2, c[1], c[2], c[0] + len / 2, c[1], c[2]);
  const L = 2 * seg,
    R = 2 * seg + 1;
  for (let j = 0; j < seg; j++) {
    const a = j,
      b = (j + 1) % seg;
    // the side, outward (+x end second)
    idx.push(a, seg + b, seg + a, a, b, seg + b);
    idx.push(L, b, a);
    idx.push(R, seg + a, seg + b);
  }
  return { name, positions: pos, indices: idx };
}

/** A thin pane: a box `s` round `c`. */
export function pane(name: string, c: V3, s: V3): Part {
  return bevelBox(name, c, s, Math.min(...s) * 0.1);
}

/** Parts joined into one mesh, a region per part. */
export function join(parts: Part[]): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const region: number[] = [];
  parts.forEach((p, r) => {
    const base = positions.length / 3;
    positions.push(...p.positions);
    for (const i of p.indices) indices.push(i + base);
    for (let t = 0; t < p.indices.length / 3; t++) region.push(r);
  });
  return { positions, indices, region, regionNames: parts.map((p) => p.name) };
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
