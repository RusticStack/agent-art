// Slivers after faceting and welding: triangles with a corner under a stated angle (default 5
// degrees) or no area are removed by local steps that keep every crease where it is and the mesh
// closed. A needle (one short edge) has that edge collapsed when no crease moves (the corner that
// goes lies on no crease, or slides along its own crease line); a cap (a corner almost on the long
// edge) flips that edge when the triangle across lies in the same plane, or else splits the
// triangle across at that corner when the corner lies within the tolerance of the edge. Point
// ends (fans of long triangles to an apex) are left as they are. If the result is not a closed,
// valid mesh, the input is returned and the reply says so.
import { checkMesh, weldMap } from "../kernel/mesh/validity.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { cross, dist, dot, len, sub } from "./geom.ts";
import { remeshFlats } from "./flat-remesh.ts";

export type SliverOptions = {
  /** Smallest corner angle kept, degrees (default 5). */
  minDeg?: number;
  /** Places where no corner moves (a step there made the mesh not valid), and their radius. */
  keep?: Vec3[];
  keepRadius?: number;
  /** Edges whose facets meet at more than this are creases, degrees (default 10). */
  creaseDeg?: number;
  /**
   * How far a corner may move onto a straight crease or an edge, metres (default 0.05 % of the
   * body's largest size, at least 1 mm).
   */
  tolerance?: number;
};

export type SliverResult = {
  mesh: RegionMesh;
  /** Triangles under the limit before (point ends not counted). */
  before: number;
  collapses: number;
  flips: number;
  splits: number;
  /** Triangles still under the limit (point ends not counted). */
  left: number;
  smallest: number;
  /** Triangles of point ends under the limit, left as they are, and their smallest angle. */
  fan: number;
  fanSmallest: number;
  /** Each point end with triangles under the limit: its region, tip place, count, smallest angle. */
  tipText: string[];
  /** Regions holding the triangles left under the limit, with counts. */
  leftIn: string[];
  reply: string;
};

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

/**
 * Removes slivers; see the file head. When the result with every step is not valid (a moved
 * corner makes two bodies cross), it is tried again without collapses, then with flips only.
 */
export function removeSlivers(
  m: RegionMesh,
  opts: SliverOptions = {},
): SliverResult {
  const minDeg = opts.minDeg ?? 5;
  // a corner may be set onto a straight crease within a small share of the body's size
  if (opts.tolerance === undefined) {
    const P = m.positions;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], P[i]);
      hi[i % 3] = Math.max(hi[i % 3], P[i]);
    }
    const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    opts = { ...opts, tolerance: Math.max(1e-3, 5e-4 * (size || 0)) };
  }
  // flat faces with slivers meshed again as a whole first; where that is not valid, the place
  // the check names is left as it is and the rest meshed again
  let flat = remeshFlats(m, { minDeg });
  flat.mesh.check = checkMesh(flat.mesh);
  const box = boxSize(m);
  const keepFlat: Vec3[] = [];
  for (
    let tries = 0;
    tries < 8 && flat.patches && !flat.mesh.check.ok;
    tries++
  ) {
    const at = /at \((-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\)/.exec(
      flat.mesh.check.message ?? "",
    );
    if (!at) break;
    keepFlat.push([Number(at[1]), Number(at[2]), Number(at[3])]);
    flat = remeshFlats(m, { minDeg, keep: keepFlat, keepRadius: 0.03 * box });
    flat.mesh.check = checkMesh(flat.mesh);
  }
  if (!flat.patches || !flat.mesh.check.ok) {
    const r = localSteps(m, opts);
    return flat.patches
      ? {
          ...r,
          reply: `${r.reply.replace(/\.$/, "")}; meshing the flat faces again gave a mesh that was not valid (${flat.mesh.check.message ?? "check failed"}), so it was not kept.`,
        }
      : r;
  }
  const r = localSteps(flat.mesh, opts);
  // meshing flat faces again must pay: fewer left, and at most 3 times the triangles; else the
  // local steps alone
  const grown = r.mesh.triangles.length > 3 * m.triangles.length;
  const alone = grown || r.left > 0 ? localSteps(m, opts) : null;
  if (alone && (grown || alone.left <= r.left))
    return {
      ...alone,
      reply: `${alone.reply.replace(/\.$/, "")}; meshing the flat faces again was not kept (${grown ? `${r.mesh.triangles.length / 3} triangles from ${m.triangles.length / 3}` : `${r.left} left, not fewer`}).`,
    };
  return {
    ...r,
    before: countUnder(m, minDeg),
    reply: r.reply.replace(
      /^slivers: \d+ triangles under ([\d.]+) deg or without area before; /,
      (_, d) =>
        `slivers: ${countUnder(m, minDeg)} triangles under ${d} deg or without area before; ${flat.patches} flat faces meshed again (${flat.inserted} corners inserted inside, ${flat.splits} border edges split${keepFlat.length ? `; flat faces near ${keepFlat.length} places left as they were, meshing them again was not valid` : ""}); `,
    ),
  };
}

function boxSize(m: RegionMesh): number {
  const P = m.positions;
  let size = 0;
  for (let q = 0; q < 3; q++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = q; i < P.length; i += 3) {
      lo = Math.min(lo, P[i]);
      hi = Math.max(hi, P[i]);
    }
    size = Math.max(size, hi - lo);
  }
  return size;
}

/** Triangles under the limit or without area, point ends not counted. */
function countUnder(m: RegionMesh, minDeg: number): number {
  return sliverPass(m, { minDeg }, "count").before;
}

function localSteps(m: RegionMesh, opts: SliverOptions): SliverResult {
  let all = sliverPass(m, opts, "all");
  if (all.mesh !== m || all.before === 0) return all;
  // not valid: the place the check names is kept as it is, and the steps are tried again
  const size = boxSize(m);
  const keep: Vec3[] = [];
  const first = all;
  for (let tries = 0; tries < 8; tries++) {
    const at = /at \((-?[\d.]+), (-?[\d.]+), (-?[\d.]+)\)/.exec(all.reply);
    if (!at) break;
    keep.push([Number(at[1]), Number(at[2]), Number(at[3])]);
    all = sliverPass(m, { ...opts, keep, keepRadius: 0.03 * size }, "all");
    if (all.mesh !== m) {
      const n = keep.length;
      return {
        ...all,
        reply: `${all.reply.replace(/\.$/, "")}; ${n} ${n === 1 ? "place" : "places"} kept as they were (with every step a moved corner made the mesh not valid there, first ${/\(the result was not valid: ([^)]*)/.exec(first.reply)?.[1] ?? "check failed"}).`,
      };
    }
  }
  all = first;
  const some = sliverPass(m, opts, "no collapse");
  if (some.mesh !== m) return withNote(some, all);
  const flips = sliverPass(m, opts, "flips");
  return flips.mesh !== m ? withNote(flips, all) : all;
}

function withNote(r: SliverResult, failed: SliverResult): SliverResult {
  const why = /\(the result was not valid: ([^)]*)/.exec(failed.reply)?.[1];
  return {
    ...r,
    reply: `${r.reply.replace(/\.$/, "")}; with every step the result was not valid${why ? ` (${why})` : ""}, so fewer steps were taken.`,
  };
}

function sliverPass(
  m: RegionMesh,
  opts: SliverOptions,
  steps: "all" | "no collapse" | "flips" | "count",
): SliverResult {
  const minDeg = opts.minDeg ?? 5;
  const creaseCos = Math.cos((opts.creaseDeg ?? 10) * DEG);
  const tol = opts.tolerance ?? 1e-3;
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
  const nrm = (t: number) => {
    const [a, b, c] = tri(t);
    return unit(cross(sub(P[b], P[a]), sub(P[c], P[a])));
  };
  const minOf = (t: number) => {
    const [a, b, c] = tri(t);
    return Math.min(...angles(P[a], P[b], P[c]));
  };
  const isBad = (t: number) => {
    const [a, b, c] = tri(t);
    const area = len(cross(sub(P[b], P[a]), sub(P[c], P[a])));
    return area < 1e-12 || minOf(t) < minDeg;
  };
  let before = 0;
  for (let t = 0; t < alive.length; t++) if (isBad(t)) before++;
  let collapses = 0;
  let flips = 0;
  let splits = 0;
  // the crease lines as built: a corner may move along them, never off them
  const creaseLines: [Vec3, Vec3][] = [];
  {
    const et0 = new Map<number, number[]>();
    for (let t = 0; t < alive.length; t++) {
      const [a, b, c] = tri(t);
      for (const [x, y] of [
        [a, b],
        [b, c],
        [c, a],
      ])
        (et0.get(ek(x, y)) ?? et0.set(ek(x, y), []).get(ek(x, y))!).push(t);
    }
    for (const [k, ts] of et0)
      if (
        hard.has(k) ||
        (ts.length === 2 && dot(nrm(ts[0]), nrm(ts[1])) < creaseCos)
      )
        creaseLines.push([P[Math.floor(k / V)], P[k % V]]);
  }
  const kept = (v: number) =>
    (opts.keep ?? []).some((p) => dist(p, P[v]) < (opts.keepRadius ?? 0));
  for (let pass = 0; pass < (steps === "count" ? 0 : 200); pass++) {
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
      ])
        (et.get(ek(x, y)) ?? et.set(ek(x, y), []).get(ek(x, y))!).push(t);
    }
    const crease = (x: number, y: number) => {
      const k = ek(x, y);
      if (hard.has(k)) return true;
      const ts = et.get(k) ?? [];
      return ts.length !== 2 || dot(nrm(ts[0]), nrm(ts[1])) < creaseCos;
    };
    const nbrs = (v: number) => {
      const s = new Set<number>();
      for (const t of vt[v]) for (const x of tri(t)) if (x !== v) s.add(x);
      return s;
    };
    // a point end: the corner's angles sum to well under a half turn over 4 or more triangles
    const apex = (v: number) => {
      if (vt[v].length < 4) return false;
      let s = 0;
      for (const t of vt[v]) {
        const q = tri(t);
        const i = q.indexOf(v);
        s += angles(P[q[0]], P[q[1]], P[q[2]])[i];
      }
      return s < 150;
    };
    const tryCollapse = (u: number, v: number): boolean => {
      if (apex(u) || kept(u)) return false;
      const nu = nbrs(u);
      const nv = nbrs(v);
      let common = 0;
      for (const x of nu) if (nv.has(x)) common++;
      if (common !== 2) return false;
      const step = dist(P[u], P[v]);
      // creases at u: each must keep its line (v on it) unless the move is within the tolerance
      for (const x of nu) {
        if (x === v || !crease(u, x)) continue;
        if (step <= tol) continue;
        // the crease x-u becomes x-v: u must lie on that piece within the tolerance
        const e = sub(P[v], P[x]);
        const s = dot(sub(P[u], P[x]), e) / (dot(e, e) || 1);
        if (s < 0 || s > 1) return false;
        const off = sub(P[u], [
          P[x][0] + e[0] * s,
          P[x][1] + e[1] * s,
          P[x][2] + e[2] * s,
        ]);
        if (len(off) > tol) return false;
      }
      if (
        step > tol &&
        [...nu].some((x) => x !== v && crease(u, x)) &&
        !crease(u, v)
      )
        return false;
      // a crease that ends at u would lose its last piece
      if (
        step > tol &&
        crease(u, v) &&
        ![...nu].some((x) => x !== v && crease(u, x))
      )
        return false;
      for (const t of vt[u]) {
        const [a, b, c] = tri(t);
        if (a === v || b === v || c === v) continue;
        const q = (x: number) => (x === u ? P[v] : P[x]);
        const n1 = cross(sub(q(b), q(a)), sub(q(c), q(a)));
        if (len(n1) < 1e-14) return false;
        const turn = step <= tol ? 30 : 2;
        if (dot(nrm(t), unit(n1)) < Math.cos(turn * DEG)) return false;
        if (Math.min(...angles(q(a), q(b), q(c))) < 0.5) return false;
      }
      for (const t of vt[u]) {
        const [a, b, c] = tri(t);
        if (a === v || b === v || c === v) alive[t] = false;
        else
          for (let k = 0; k < 3; k++) if (T[t * 3 + k] === u) T[t * 3 + k] = v;
      }
      for (const x of nu)
        if (hard.has(ek(u, x))) {
          hard.delete(ek(u, x));
          if (x !== v) hard.add(ek(v, x));
        }
      return true;
    };
    // two triangles in one plane: the plane's normal (a triangle without area takes the other's)
    const EPS = 1e-10;
    const area2 = (t: number) => {
      const [a, b, c] = tri(t);
      return len(cross(sub(P[b], P[a]), sub(P[c], P[a])));
    };
    const flatPair = (t: number, o: number): Vec3 | null => {
      const at = area2(t);
      const ao = area2(o);
      if (at <= EPS && ao <= EPS) return null;
      if (at <= EPS) return nrm(o);
      if (ao <= EPS) return nrm(t);
      return dot(nrm(t), nrm(o)) > Math.cos(1 * DEG) ? nrm(t) : null;
    };
    // the flip of pq to wz keeps both new triangles facing the plane's way, with area
    const flipKeeps = (p: number, q: number, w: number, z: number, n: Vec3) => {
      const n1 = cross(sub(P[z], P[p]), sub(P[w], P[p]));
      const n2 = cross(sub(P[q], P[z]), sub(P[w], P[z]));
      return len(n1) > EPS && len(n2) > EPS && dot(n1, n) > 0 && dot(n2, n) > 0;
    };
    // flips in flat facets: an edge inside one region whose two triangles lie in one plane is
    // turned when the quad is convex and the smaller angle of the two grows (Lawson's flips)
    let flipped = false;
    const turned = new Set<number>();
    for (const [key, ts] of et) {
      if (ts.length !== 2 || hard.has(key)) continue;
      const [t, o] = ts;
      if (turned.has(t) || turned.has(o)) continue;
      if (!alive[t] || !alive[o] || R[t] !== R[o]) continue;
      const was = Math.min(minOf(t), minOf(o));
      if (was >= 30) continue;
      const nt = flatPair(t, o);
      if (!nt) continue;
      const x = Math.floor(key / V);
      const y = key % V;
      const qt = tri(t);
      // t's winding as (p, q, w) with pq the shared edge
      const i = qt.findIndex((v) => v !== x && v !== y);
      const w = qt[i];
      const p = qt[(i + 1) % 3];
      const q = qt[(i + 2) % 3];
      const z = tri(o).find((v) => v !== x && v !== y)!;
      if ((et.get(ek(w, z)) ?? []).length) continue;
      if (!flipKeeps(p, q, w, z, nt)) continue;
      const now = Math.min(
        ...angles(P[p], P[z], P[w]),
        ...angles(P[z], P[q], P[w]),
      );
      if (now <= was + 0.01) continue;
      T.splice(t * 3, 3, p, z, w);
      T.splice(o * 3, 3, z, q, w);
      flips++;
      flipped = true;
      turned.add(t);
      turned.add(o);
      et.set(ek(w, z), [-1, -1]);
    }
    if (flipped) continue;
    const touched = new Uint8Array(V);
    const bad: { t: number; m: number }[] = [];
    for (let t = 0; t < alive.length; t++)
      if (alive[t] && isBad(t)) bad.push({ t, m: minOf(t) });
    if (!bad.length) break;
    bad.sort((x, y) => x.m - y.m);
    let changed = false;
    for (const { t } of bad) {
      if (!alive[t] || !isBad(t)) continue;
      const [a, b, c] = tri(t);
      if (touched[a] || touched[b] || touched[c]) continue;
      const ang = angles(P[a], P[b], P[c]);
      const vs = [a, b, c];
      // a corner of a point end is left alone
      const small = vs[ang.indexOf(Math.min(...ang))];
      if (apex(small) && Math.max(...ang) < 120) continue;
      let done = false;
      const big = Math.max(...ang);
      if (big < 120) {
        // needle: collapse the shortest edge
        const e: [number, number, number][] = [
          [a, b, dist(P[a], P[b])],
          [b, c, dist(P[b], P[c])],
          [c, a, dist(P[c], P[a])],
        ];
        e.sort((x, y) => x[2] - y[2]);
        const [u, v] = e[0];
        done = steps === "all" && (tryCollapse(u, v) || tryCollapse(v, u));
        if (done) collapses++;
      } else {
        // cap: w is the corner at the big angle, pq the long edge (in t's winding)
        const iw = ang.indexOf(big);
        const w = vs[iw];
        const p = vs[(iw + 1) % 3];
        const q = vs[(iw + 2) % 3];
        const ts = et.get(ek(p, q)) ?? [];
        const o = ts.length === 2 ? (ts[0] === t ? ts[1] : ts[0]) : -1;
        if (o >= 0 && alive[o]) {
          const z = tri(o).find((x) => x !== p && x !== q)!;
          const free = !(et.get(ek(w, z)) ?? []).length;
          const plane =
            !hard.has(ek(p, q)) && R[t] === R[o] ? flatPair(t, o) : null;
          if (free && plane && flipKeeps(p, q, w, z, plane)) {
            // t = (p, q, w), o = (q, p, z) -> (p, z, w) and (z, q, w)
            const beforeMin = Math.min(minOf(t), minOf(o));
            const a1 = angles(P[p], P[z], P[w]);
            const a2 = angles(P[z], P[q], P[w]);
            if (Math.min(...a1, ...a2) > beforeMin) {
              T.splice(t * 3, 3, p, z, w);
              T.splice(o * 3, 3, z, q, w);
              flips++;
              done = true;
            }
          }
          if (!done && free && steps !== "flips") {
            // w on the long edge within the tolerance: the triangle across is split at w
            const e = sub(P[q], P[p]);
            const s = Math.max(
              0,
              Math.min(1, dot(sub(P[w], P[p]), e) / (dot(e, e) || 1)),
            );
            const foot: Vec3 = [
              P[p][0] + e[0] * s,
              P[p][1] + e[1] * s,
              P[p][2] + e[2] * s,
            ];
            if (dist(foot, P[w]) <= tol && s > 0.01 && s < 0.99 && !kept(w)) {
              P[w] = foot;
              alive[t] = false;
              // o = (q, p, z) -> (q, w, z) and (w, p, z); the new one takes a dead slot
              T.splice(o * 3, 3, q, w, z);
              T.push(w, p, z);
              R.push(R[o]);
              alive.push(true);
              if (hard.has(ek(p, q))) {
                hard.delete(ek(p, q));
                hard.add(ek(p, w));
                hard.add(ek(w, q));
              }
              splits++;
              done = true;
            }
          }
        }
        if (!done) {
          // or collapse w onto the nearer end of the long edge when no crease moves
          const [u1, u2] =
            dist(P[w], P[p]) < dist(P[w], P[q]) ? [p, q] : [q, p];
          done = steps === "all" && (tryCollapse(w, u1) || tryCollapse(w, u2));
          if (done) collapses++;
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
    const na = used.get(Math.floor(k / V));
    const nb = used.get(k % V);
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
  // point ends: the corner of a fan of 4 or more triangles whose angles sum under 150 degrees
  const measure = (mm: RegionMesh) => {
    const wm = weldMap(mm);
    const sum = new Map<number, number>();
    const cnt = new Map<number, number>();
    const all: { v: number[]; a: number[] }[] = [];
    for (let t = 0; t < mm.triangles.length; t += 3) {
      const v = [0, 1, 2].map((i) => wm[mm.triangles[t + i]]);
      const q = (i: number): Vec3 => [
        mm.positions[mm.triangles[t + i] * 3],
        mm.positions[mm.triangles[t + i] * 3 + 1],
        mm.positions[mm.triangles[t + i] * 3 + 2],
      ];
      const a = angles(q(0), q(1), q(2));
      all.push({ v, a });
      for (let i = 0; i < 3; i++) {
        sum.set(v[i], (sum.get(v[i]) ?? 0) + a[i]);
        cnt.set(v[i], (cnt.get(v[i]) ?? 0) + 1);
      }
    }
    let smallest = 180;
    let left = 0;
    let fan = 0;
    let fanSmallest = 180;
    const where = new Map<string, number>();
    const tips = new Map<number, { n: number; min: number; region: string }>();
    for (const [ti, { v, a }] of all.entries()) {
      const mn = Math.min(...a);
      const at = v[a.indexOf(mn)];
      if ((cnt.get(at) ?? 0) >= 4 && (sum.get(at) ?? 360) < 150) {
        fanSmallest = Math.min(fanSmallest, mn);
        if (mn < minDeg) {
          fan++;
          const tip = tips.get(at) ?? {
            n: 0,
            min: 180,
            region: mm.regions[mm.region[ti]]?.name ?? "?",
          };
          tip.n++;
          tip.min = Math.min(tip.min, mn);
          tips.set(at, tip);
        }
        continue;
      }
      smallest = Math.min(smallest, mn);
      if (mn < minDeg) {
        left++;
        const name = mm.regions[mm.region[ti]]?.name ?? "?";
        where.set(name, (where.get(name) ?? 0) + 1);
      }
    }
    const tipText = [...tips].map(([v, t]) => {
      const p = [0, 1, 2].map((q) => mm.positions[v * 3 + q].toFixed(3));
      return `${t.region} tip at (${p.join(", ")}) m, ${t.n} down to ${t.min.toFixed(1)} deg`;
    });
    return {
      smallest,
      left,
      fan,
      fanSmallest,
      tipText,
      leftIn: [...where].map(([n, c]) => `${n} ${c}`),
    };
  };
  void creaseLines;
  const fanText = (s: {
    fan: number;
    fanSmallest: number;
    tipText: string[];
  }) =>
    s.fan
      ? `; ${s.fan} triangles of point ends under ${minDeg} deg are left as they are (${s.tipText.slice(0, 4).join("; ")}${s.tipText.length > 4 ? ` and ${s.tipText.length - 4} more tips` : ""}: narrow facets that meet at the tip, a cut would change the shape; state the round as a corner to have none)`
      : "";
  if (!out.check.ok) {
    const s = measure(m);
    return {
      mesh: m,
      before,
      collapses: 0,
      flips: 0,
      splits: 0,
      ...s,
      reply: `slivers: not removed (the result was not valid: ${out.check.message ?? "check failed"}); ${s.left} triangles under ${minDeg} deg, smallest ${s.smallest.toFixed(1)} deg${fanText(s)}.`,
    };
  }
  const s = measure(out);
  before = measure(m).left;
  return {
    mesh: out,
    before,
    collapses,
    flips,
    splits,
    ...s,
    reply: `slivers: ${before} triangles under ${minDeg} deg or without area before; ${collapses} short edges collapsed, ${flips} edges flipped in flat facets, ${splits} corners set onto the edge across; ${s.left} left under ${minDeg} deg${s.left ? ` (in ${s.leftIn.slice(0, 8).join(", ")}${s.leftIn.length > 8 ? ` and ${s.leftIn.length - 8} more regions` : ""}: no step keeps every crease; a corner off a straight crease by more than ${(tol * 1000).toFixed(0)} mm, or a flat face whose short edge has no near corner)` : ""}, smallest angle ${s.smallest.toFixed(1)} deg${fanText(s)}.`,
  };
}

/**
 * The crease lines of a mesh: edges whose two facets (both with area) meet at more than `deg`
 * and at most `maxDeg` (a fold of a facet onto its neighbour meets at 180).
 */
export function creaseSegments(
  m: RegionMesh,
  deg = 10,
  maxDeg = 180,
): [Vec3, Vec3][] {
  const weld = weldMap(m);
  const V = m.positions.length / 3;
  const at = (v: number): Vec3 => [
    m.positions[v * 3],
    m.positions[v * 3 + 1],
    m.positions[v * 3 + 2],
  ];
  const n: Vec3[] = [];
  const et = new Map<number, number[]>();
  for (let t = 0; t < m.triangles.length / 3; t++) {
    const [a, b, c] = [0, 1, 2].map((i) => weld[m.triangles[t * 3 + i]]);
    const cr = cross(sub(at(b), at(a)), sub(at(c), at(a)));
    // a triangle without area has no direction: its edges are no crease
    n.push(len(cr) > 1e-10 ? unit(cr) : [Number.NaN, 0, 0]);
    for (const [x, y] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const k = x < y ? x * V + y : y * V + x;
      (et.get(k) ?? et.set(k, []).get(k)!).push(t);
    }
  }
  const out: [Vec3, Vec3][] = [];
  for (const [k, ts] of et)
    if (
      ts.length === 2 &&
      !Number.isNaN(n[ts[0]][0]) &&
      !Number.isNaN(n[ts[1]][0]) &&
      dot(n[ts[0]], n[ts[1]]) < Math.cos(deg * DEG) &&
      dot(n[ts[0]], n[ts[1]]) >= Math.cos(maxDeg * DEG) - 1e-12
    )
      out.push([at(Math.floor(k / V)), at(k % V)]);
  return out;
}
