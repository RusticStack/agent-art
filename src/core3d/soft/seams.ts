// Slivers at seams: where faceted bodies are joined, the union cuts facets along the seam and
// leaves thin triangles (a seam corner a hair away from a facet corner, or a triangle spanning a
// long seam edge with its third corner on it). They are mended by local steps that keep the
// shape: an edge shorter than a third of its neighbours is collapsed when every triangle round it
// stays within 2 degrees of its own plane (corners slide along the seam or within a flat facet),
// and a triangle with an angle over 150 degrees flips its long edge when the neighbour across lies
// in the same plane. The mesh stays valid; if the result is not, the input is returned unchanged.
import { checkMesh, weldMap } from "../kernel/mesh/validity.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { cross, dist, dot, len, sub } from "./geom.ts";
import type { V2 } from "./geom.ts";
import { bestPolygon } from "./facet-skin.ts";

export interface SeamMendResult {
  mesh: RegionMesh;
  collapses: number;
  flips: number;
  /** Flat facets triangulated again for their smallest angle. */
  refills: number;
  /** Triangles still under the limit. */
  left: number;
  smallest: number;
}

const DEG = Math.PI / 180;

function angles(a: Vec3, b: Vec3, c: Vec3): [number, number, number] {
  const ang = (p: Vec3, q: Vec3, r: Vec3) => {
    const u = sub(q, p);
    const w = sub(r, p);
    const l = len(u) * len(w);
    return l > 0
      ? Math.acos(Math.max(-1, Math.min(1, dot(u, w) / l))) / DEG
      : 0;
  };
  return [ang(a, b, c), ang(b, c, a), ang(c, a, b)];
}

const unit = (v: Vec3): Vec3 => {
  const l = len(v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

export function mendSeams(m: RegionMesh, minAngle = 12): SeamMendResult {
  const weld = weldMap(m);
  const V = m.positions.length / 3;
  const P: Vec3[] = [];
  for (let v = 0; v < V; v++)
    P.push([
      m.positions[v * 3],
      m.positions[v * 3 + 1],
      m.positions[v * 3 + 2],
    ]);
  const T: number[] = Array.from(m.triangles, (v) => weld[v]);
  const R: number[] = Array.from(m.region);
  const alive: boolean[] = new Array(T.length / 3).fill(true);
  const ek = (a: number, b: number) => (a < b ? a * V + b : b * V + a);
  const hard = new Set<number>();
  for (let i = 0; i < m.hardEdges.length; i += 2)
    hard.add(ek(weld[m.hardEdges[i]], weld[m.hardEdges[i + 1]]));
  const tri = (t: number): [number, number, number] => [
    T[t * 3],
    T[t * 3 + 1],
    T[t * 3 + 2],
  ];
  const normal = (a: Vec3, b: Vec3, c: Vec3) => cross(sub(b, a), sub(c, a));
  let collapses = 0;
  let flips = 0;
  let refills = retriangulateFlat(P, T, R, alive, hard, ek);
  for (let pass = 0; pass < 24; pass++) {
    const vt: number[][] = Array.from({ length: V }, () => []);
    const et = new Map<number, number[]>();
    for (let t = 0; t < alive.length; t++) {
      if (!alive[t]) continue;
      const [a, b, c] = tri(t);
      for (const v of [a, b, c]) vt[v].push(t);
      for (const [x, y] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const k = ek(x, y);
        (et.get(k) ?? et.set(k, []).get(k)!).push(t);
      }
    }
    const touched = new Uint8Array(V);
    const bad: { t: number; m: number }[] = [];
    for (let t = 0; t < alive.length; t++) {
      if (!alive[t]) continue;
      const [a, b, c] = tri(t);
      const mn = Math.min(...angles(P[a], P[b], P[c]));
      if (mn < minAngle) bad.push({ t, m: mn });
    }
    if (!bad.length) break;
    bad.sort((x, y) => x.m - y.m);
    let changed = false;
    const nbrs = (v: number) => {
      const s = new Set<number>();
      for (const t of vt[v]) for (const x of tri(t)) if (x !== v) s.add(x);
      return s;
    };
    const tryCollapse = (u: number, v: number): boolean => {
      // u moves onto v
      const nu = nbrs(u);
      const nv = nbrs(v);
      let common = 0;
      for (const x of nu) if (nv.has(x)) common++;
      if (common !== 2) return false;
      for (const t of vt[u]) {
        const [a, b, c] = tri(t);
        if (a === v || b === v || c === v) continue;
        const n0 = normal(P[a], P[b], P[c]);
        const q = (x: number) => (x === u ? P[v] : P[x]);
        const n1 = normal(q(a), q(b), q(c));
        if (len(n1) < 1e-14) return false;
        if (dot(unit(n0), unit(n1)) < Math.cos(2 * DEG)) return false;
        const mn = Math.min(...angles(q(a), q(b), q(c)));
        if (mn < 1) return false;
      }
      for (const t of vt[u]) {
        const [a, b, c] = tri(t);
        if (a === v || b === v || c === v) alive[t] = false;
        else
          for (let k = 0; k < 3; k++) if (T[t * 3 + k] === u) T[t * 3 + k] = v;
      }
      for (const x of nu) {
        if (hard.has(ek(u, x))) {
          hard.delete(ek(u, x));
          if (x !== v) hard.add(ek(v, x));
        }
      }
      return true;
    };
    for (const { t } of bad) {
      if (!alive[t]) continue;
      const [a, b, c] = tri(t);
      if (touched[a] || touched[b] || touched[c]) continue;
      const e: [number, number, number][] = [
        [a, b, dist(P[a], P[b])],
        [b, c, dist(P[b], P[c])],
        [c, a, dist(P[c], P[a])],
      ];
      e.sort((x, y) => x[2] - y[2]);
      let done = false;
      if (e[0][2] < e[1][2] / 3) {
        const [u, v] = e[0];
        done = tryCollapse(u, v) || tryCollapse(v, u);
        if (done) collapses++;
      }
      if (!done) {
        // flip the long edge when the neighbour across is in the same plane
        const [x, y] = e[2];
        const k = ek(x, y);
        const ts = et.get(k) ?? [];
        if (!hard.has(k) && ts.length === 2) {
          const o = ts[0] === t ? ts[1] : ts[0];
          if (alive[o]) {
            const w = [a, b, c].find((z) => z !== x && z !== y) as number;
            const z = tri(o).find((q) => q !== x && q !== y) as number;
            const n1 = unit(normal(P[a], P[b], P[c]));
            const [oa, ob, oc] = tri(o);
            const n2 = unit(normal(P[oa], P[ob], P[oc]));
            if (
              dot(n1, n2) > Math.cos(1 * DEG) &&
              !(et.get(ek(w, z)) ?? []).length
            ) {
              // keep the winding of t: x -> y -> w in t's order
              const order = tri(t);
              const ix = order.indexOf(x);
              const forward = order[(ix + 1) % 3] === y;
              const [p, q] = forward ? [x, y] : [y, x];
              // t = (p, q, w), o = (q, p, z) -> (p, z, w) and (z, q, w)
              const before = Math.min(
                ...angles(P[p], P[q], P[w]),
                ...angles(P[q], P[p], P[z]),
              );
              const after = Math.min(
                ...angles(P[p], P[z], P[w]),
                ...angles(P[z], P[q], P[w]),
              );
              const nn = normal(P[p], P[z], P[w]);
              if (after > before && dot(unit(nn), n1) > 0.99) {
                T.splice(t * 3, 3, p, z, w);
                T.splice(o * 3, 3, z, q, w);
                flips++;
                done = true;
              }
            }
          }
        }
      }
      if (done) {
        changed = true;
        for (const v of [a, b, c]) {
          touched[v] = 1;
          for (const n of nbrs(v)) touched[n] = 1;
        }
      }
    }
    if (!changed) break;
  }
  refills += retriangulateFlat(P, T, R, alive, hard, ek);
  // compact
  const used = new Map<number, number>();
  const pos: number[] = [];
  const tris: number[] = [];
  const reg: number[] = [];
  for (let t = 0; t < alive.length; t++) {
    if (!alive[t]) continue;
    for (const v of tri(t)) {
      let n = used.get(v);
      if (n === undefined) {
        n = pos.length / 3;
        used.set(v, n);
        pos.push(...P[v]);
      }
      tris.push(n);
    }
    reg.push(R[t]);
  }
  const he: number[] = [];
  for (const k of hard) {
    const a = Math.floor(k / V);
    const b = k % V;
    const na = used.get(a);
    const nb = used.get(b);
    if (na !== undefined && nb !== undefined)
      he.push(Math.min(na, nb), Math.max(na, nb));
  }
  const out: RegionMesh = {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tris),
    region: Uint32Array.from(reg),
    regions: m.regions,
    hardEdges: Uint32Array.from(he),
  };
  out.check = checkMesh(out);
  let smallest = 180;
  let left = 0;
  const measure = (mm: RegionMesh) => {
    smallest = 180;
    left = 0;
    for (let t = 0; t < mm.triangles.length; t += 3) {
      const q = (i: number): Vec3 => [
        mm.positions[mm.triangles[t + i] * 3],
        mm.positions[mm.triangles[t + i] * 3 + 1],
        mm.positions[mm.triangles[t + i] * 3 + 2],
      ];
      const mn = Math.min(...angles(q(0), q(1), q(2)));
      smallest = Math.min(smallest, mn);
      if (mn < minAngle) left++;
    }
  };
  if (!out.check.ok) {
    measure(m);
    return { mesh: m, collapses: 0, flips: 0, refills: 0, left, smallest };
  }
  measure(out);
  return { mesh: out, collapses, flips, refills, left, smallest };
}

/**
 * Every flat facet (neighbouring triangles of one region within 0.5 degrees of one plane, no kept
 * edge inside) bounded by one simple loop is triangulated again for the largest smallest angle,
 * when that beats the triangles it has. The loop stays as it is, so the mesh stays closed.
 */
function retriangulateFlat(
  P: Vec3[],
  T: number[],
  R: number[],
  alive: boolean[],
  hard: Set<number>,
  ek: (a: number, b: number) => number,
): number {
  const n = alive.length;
  const tri = (t: number): [number, number, number] => [
    T[t * 3],
    T[t * 3 + 1],
    T[t * 3 + 2],
  ];
  const N: Vec3[] = [];
  for (let t = 0; t < n; t++) {
    const [a, b, c] = tri(t);
    N.push(unit(cross(sub(P[b], P[a]), sub(P[c], P[a]))));
  }
  const et = new Map<number, number[]>();
  for (let t = 0; t < n; t++) {
    if (!alive[t]) continue;
    const [a, b, c] = tri(t);
    for (const [x, y] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const k = ek(x, y);
      (et.get(k) ?? et.set(k, []).get(k)!).push(t);
    }
  }
  const lim = Math.cos(0.5 * DEG);
  const seen = new Uint8Array(n);
  let done = 0;
  for (let s = 0; s < n; s++) {
    if (!alive[s] || seen[s]) continue;
    const group = [s];
    seen[s] = 1;
    let ok = true;
    for (let gi = 0; gi < group.length; gi++) {
      const t = group[gi];
      const [a, b, c] = tri(t);
      for (const [x, y] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const k = ek(x, y);
        for (const u of et.get(k) ?? []) {
          if (u === t || seen[u] || !alive[u]) continue;
          if (R[u] !== R[s] || dot(N[u], N[s]) < lim) continue;
          if (hard.has(k)) ok = false;
          seen[u] = 1;
          group.push(u);
        }
      }
    }
    if (!ok || group.length < 2) continue;
    // boundary: directed edges used once inside the group
    const inG = new Set(group);
    const next = new Map<number, number>();
    let bad = false;
    for (const t of group) {
      const [a, b, c] = tri(t);
      for (const [x, y] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const inside = (et.get(ek(x, y)) ?? []).some(
          (u) => u !== t && inG.has(u),
        );
        if (inside) continue;
        if (next.has(x)) bad = true;
        next.set(x, y);
      }
    }
    if (bad || next.size < 3) continue;
    const start = next.keys().next().value as number;
    const loop = [start];
    for (
      let v = next.get(start) as number;
      v !== start;
      v = next.get(v) as number
    ) {
      loop.push(v);
      if (loop.length > next.size) {
        bad = true;
        break;
      }
    }
    if (bad || loop.length !== next.size) continue;
    if (loop.length > 80) continue;
    // current smallest angle of the group
    let cur = 180;
    for (const t of group) {
      const [a, b, c] = tri(t);
      cur = Math.min(cur, ...angles(P[a], P[b], P[c]));
    }
    const nrm = N[s];
    const ax: Vec3 = Math.abs(nrm[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1 = unit(cross(nrm, ax));
    const e2 = cross(nrm, e1);
    const o = P[loop[0]];
    const poly: V2[] = loop.map((v) => {
      const d = sub(P[v], o);
      return [dot(d, e1), dot(d, e2)];
    });
    const best = bestPolygon(poly);
    if (!(best.min > cur + 0.5 && best.tris.length <= group.length)) continue;
    // reuse the group's slots; extra slots die (a group with inner corners loses them)
    group.forEach((t, i) => {
      if (i < best.tris.length) {
        const [a, b, c] = best.tris[i];
        T.splice(t * 3, 3, loop[a], loop[b], loop[c]);
      } else alive[t] = false;
    });
    done++;
  }
  return done;
}
