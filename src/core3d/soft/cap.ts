// Flat caps as polygons: a ring that is star-shaped about a centre can be closed by shrunk copies
// of itself; one that is not (a long thin bent outline) is triangulated by ear clipping.
import type { V2 } from "./geom.ts";

const cross = (o: V2, a: V2, b: V2) =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Every edge of the ring turns the same way about `c` (shrunk copies toward c never cross). */
export function starShaped(ring: V2[], c: V2): boolean {
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < ring.length; i++) {
    const s = cross(c, ring[i], ring[(i + 1) % ring.length]);
    if (s > 1e-12) pos++;
    else if (s < -1e-12) neg++;
    else return false;
  }
  return pos === 0 || neg === 0;
}

function inTri(p: V2, a: V2, b: V2, c: V2, sign: number): boolean {
  return (
    sign * cross(a, b, p) >= -1e-15 &&
    sign * cross(b, c, p) >= -1e-15 &&
    sign * cross(c, a, p) >= -1e-15
  );
}

/**
 * Ear clipping of a simple polygon (either winding). Triangles keep the ring's own winding, as
 * index triples into `ring`. Repeated points and collinear runs are taken; a polygon that crosses
 * itself is closed with what remains as a fan (never loops forever).
 */
export function earClip(ring: V2[]): [number, number, number][] {
  const n = ring.length;
  if (n < 3) return [];
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sign = area >= 0 ? 1 : -1;
  const idx = ring.map((_, i) => i);
  const out: [number, number, number][] = [];
  let guard = 0;
  while (idx.length > 3 && guard < n * n) {
    guard++;
    let best = -1;
    let bestQ = -Infinity;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k - 1 + idx.length) % idx.length];
      const i1 = idx[k];
      const i2 = idx[(k + 1) % idx.length];
      const a = ring[i0];
      const b = ring[i1];
      const c = ring[i2];
      const s = sign * cross(a, b, c);
      if (s <= 0) continue;
      let blocked = false;
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue;
        const p = ring[j];
        if (
          (p[0] === a[0] && p[1] === a[1]) ||
          (p[0] === b[0] && p[1] === b[1]) ||
          (p[0] === c[0] && p[1] === c[1])
        )
          continue;
        if (inTri(p, a, b, c, sign)) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      // prefer the best-shaped ear (largest smallest angle, by area over squared longest side)
      const l = Math.max(
        (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2,
        (b[0] - c[0]) ** 2 + (b[1] - c[1]) ** 2,
        (c[0] - a[0]) ** 2 + (c[1] - a[1]) ** 2,
      );
      const q = s / (l || 1);
      if (q > bestQ) {
        bestQ = q;
        best = k;
      }
    }
    if (best < 0) {
      // degenerate rest (collinear or crossing): close it as a fan
      for (let k = 1; k + 1 < idx.length; k++)
        out.push([idx[0], idx[k], idx[k + 1]]);
      return out;
    }
    const k = best;
    out.push([
      idx[(k - 1 + idx.length) % idx.length],
      idx[k],
      idx[(k + 1) % idx.length],
    ]);
    idx.splice(k, 1);
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}
