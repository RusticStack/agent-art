// A line that belongs to one skin only (a spine, a canopy's foot, a hatch on the top) is not a
// line of the other skin: the plan triangulation is shared by top and bottom, so its points stand
// on the other skin too, where they cut narrow bands of needle triangles (the skin there curves
// across the band). Here the other skin loses those points: each is taken out of that skin's
// triangles and the hole round it (its ring of neighbours) is filled again, ear by ear, each time
// the ear whose least 3D angle is largest. A point goes only where the flat faces round it get no
// thinner and no more of them fall under 10 degrees. Points on the plan's edge never go.
// Axes: metres, Y up, the craft faces +Z, its left is +X.
import type { Vec3 } from "../kernel/mesh/types.ts";
import type { V2 } from "./planform-field.ts";
import { faceAngles } from "../kernel/mesh/face-angles.ts";

const DEG = 180 / Math.PI;

const orient = (a: V2, b: V2, c: V2) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function least3(a: Vec3, b: Vec3, c: Vec3): number {
  const ang = (o: Vec3, p: Vec3, q: Vec3) => {
    const u = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    const v = [q[0] - o[0], q[1] - o[1], q[2] - o[2]];
    const l = Math.hypot(u[0], u[1], u[2]) * Math.hypot(v[0], v[1], v[2]);
    if (!(l > 0)) return 0;
    return (
      Math.acos(
        Math.max(
          -1,
          Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / l),
        ),
      ) * DEG
    );
  };
  return Math.min(ang(a, b, c), ang(b, c, a), ang(c, a, b));
}

/**
 * The triangles of one skin with `drop` points taken out (each where it is an inner point of the
 * triangulation; a point on its boundary stays). `at(i)` is the point's place on this skin (for
 * the least angle of the new triangles). Triangles keep the orientation of `tris`. Returns the new
 * triangles and how many points went.
 */
export function dropPoints(
  pts: V2[],
  tris: [number, number, number][],
  drop: Iterable<number>,
  at: (i: number) => Vec3,
): { tris: [number, number, number][]; dropped: number } {
  let T = tris.map((t) => [t[0], t[1], t[2]] as [number, number, number]);
  let dropped = 0;
  for (const v of drop) {
    const inc: number[] = [];
    T.forEach((t, k) => {
      if (t[0] === v || t[1] === v || t[2] === v) inc.push(k);
    });
    if (inc.length < 3) continue;
    // the ring: each triangle (v, a, b) links a to b
    const next = new Map<number, number>();
    let ok = true;
    for (const k of inc) {
      const t = T[k];
      const j = t.indexOf(v);
      const a = t[(j + 1) % 3];
      const b = t[(j + 2) % 3];
      if (next.has(a)) ok = false;
      next.set(a, b);
    }
    if (!ok) continue;
    const ring: number[] = [];
    let c = next.keys().next().value as number;
    for (let g = 0; g <= inc.length; g++) {
      ring.push(c);
      const n = next.get(c);
      if (n === undefined) {
        ok = false;
        break;
      }
      c = n;
      if (c === ring[0]) break;
    }
    // open (v on the boundary) or not one simple ring
    if (!ok || c !== ring[0] || ring.length !== inc.length) continue;
    let area = 0;
    for (let i = 0; i < ring.length; i++) {
      const p = pts[ring[i]];
      const q = pts[ring[(i + 1) % ring.length]];
      area += p[0] * q[1] - q[0] * p[1];
    }
    const s = area >= 0 ? 1 : -1;
    const poly = ring.slice();
    const add: [number, number, number][] = [];
    while (poly.length > 3) {
      let best = -1;
      let bestQ = -1;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[(i - 1 + poly.length) % poly.length];
        const b = poly[i];
        const d = poly[(i + 1) % poly.length];
        if (s * orient(pts[a], pts[b], pts[d]) <= 1e-14) continue;
        let inside = false;
        for (const w of poly) {
          if (w === a || w === b || w === d) continue;
          if (
            s * orient(pts[a], pts[b], pts[w]) >= 0 &&
            s * orient(pts[b], pts[d], pts[w]) >= 0 &&
            s * orient(pts[d], pts[a], pts[w]) >= 0
          ) {
            inside = true;
            break;
          }
        }
        if (inside) continue;
        const q = least3(at(a), at(b), at(d));
        if (q > bestQ) ((bestQ = q), (best = i));
      }
      if (best < 0) {
        ok = false;
        break;
      }
      const a = poly[(best - 1 + poly.length) % poly.length];
      const b = poly[best];
      const d = poly[(best + 1) % poly.length];
      add.push([a, b, d]);
      poly.splice(best, 1);
    }
    if (!ok) continue;
    add.push([poly[0], poly[1], poly[2]]);
    // kept only where the skin's flat faces round it get no thinner and no more under 10 deg
    // (the hole's triangles and every triangle touching its ring, as flat faces)
    const ringSet = new Set(ring);
    const touch: number[] = [];
    T.forEach((t, k) => {
      if (!inc.includes(k) && t.some((i) => ringSet.has(i))) touch.push(k);
    });
    const stats = (list: [number, number, number][]) => {
      const ids = new Map<number, number>();
      const pos: number[] = [];
      const tri: number[] = [];
      for (const t of list)
        for (const i of t) {
          let j = ids.get(i);
          if (j === undefined) {
            j = ids.size;
            ids.set(i, j);
            pos.push(...at(i));
          }
          tri.push(j);
        }
      return faceAngles(pos, tri);
    };
    const near = touch.map((k) => T[k]);
    const before = stats([...inc.map((k) => T[k]), ...near]);
    const after = stats([...add, ...near]);
    // (and no triangle thinner than before under 10 deg: a build without strips counts triangles)
    const triLeast = (list: [number, number, number][]) =>
      Math.min(...list.map((t) => least3(at(t[0]), at(t[1]), at(t[2]))));
    const tb = triLeast(inc.map((k) => T[k]));
    const ta = triLeast(add);
    if (
      after.under10 > before.under10 ||
      (after.least < before.least - 1e-9 && after.least < 10) ||
      (ta < tb - 1e-9 && ta < 10)
    )
      continue;
    const gone = new Set(inc);
    T = [...T.filter((_, k) => !gone.has(k)), ...add];
    dropped++;
  }
  return { tris: T, dropped };
}
