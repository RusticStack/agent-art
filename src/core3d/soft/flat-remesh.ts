// Flat faces meshed again as a whole: every flat patch (triangles of one region, joined across
// edges that are not hard, all corners within a tolerance of one plane) that holds a triangle
// under the angle limit or without area is triangulated again between its borders (constrained
// Delaunay, corners inserted inside where needed, border edges split at their middle when a
// corner inside would come too near them). A split border edge splits the triangle across it
// too, so the mesh stays closed and every crease stays where it is. When every corner has its
// mirror image (x -> -x), a patch whose border is mirrored by another patch's gets the mirrored
// mesh, and a patch across the centre is meshed on one half and mirrored, so the corners stay
// mirror exact. A patch whose mirror image is cut otherwise is meshed alone.
import { weldMap } from "../kernel/mesh/validity.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { cross, dot, len, sub } from "./geom.ts";
import { triangulatePolygon, type P2 } from "./cdt.ts";

export type FlatRemeshOptions = {
  /** Triangles under this corner angle are slivers, degrees (default 5). */
  minDeg?: number;
  /** Corners inside a patch are inserted until no triangle is under this, degrees (default 1.5 times the limit). */
  goal?: number;
  /** Corners of a patch may lie this far off its plane, metres (default 0.1 mm). */
  flat?: number;
  /** Regions (indices) whose flat patches are meshed again even without slivers. */
  force?: number[];
  /** Patches with a corner this near one of these places are left as they are. */
  keep?: Vec3[];
  keepRadius?: number;
};

export type FlatRemeshResult = {
  /** Welded mesh (one vertex per place). */
  mesh: RegionMesh;
  patches: number;
  inserted: number;
  splits: number;
  /** Patches with slivers that could not be meshed again (touching borders), by region. */
  refused: string[];
};

const DEG = Math.PI / 180;

function minAngle(a: Vec3, b: Vec3, c: Vec3): number {
  const ang = (p: Vec3, q: Vec3, r: Vec3) => {
    const u = sub(q, p);
    const w = sub(r, p);
    const l = len(u) * len(w);
    return l > 0
      ? Math.acos(Math.max(-1, Math.min(1, dot(u, w) / l))) / DEG
      : 0;
  };
  return Math.min(ang(a, b, c), ang(b, c, a), ang(c, a, b));
}

const unit = (v: Vec3): Vec3 => {
  const l = len(v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** Meshes the flat patches that hold slivers again; see the file head. */
export function remeshFlats(
  m: RegionMesh,
  opts: FlatRemeshOptions = {},
): FlatRemeshResult {
  const minDeg = opts.minDeg ?? 5;
  const goal = opts.goal ?? minDeg * 1.5;
  const tolD = opts.flat ?? 1e-4;
  const weld = weldMap(m);
  const P: Vec3[] = [];
  const V0 = m.positions.length / 3;
  for (let v = 0; v < V0; v++)
    P.push([
      m.positions[v * 3],
      m.positions[v * 3 + 1],
      m.positions[v * 3 + 2],
    ]);
  const T: number[] = Array.from(m.triangles, (v) => weld[v]);
  const R: number[] = Array.from(m.region);
  const alive: boolean[] = new Array(T.length / 3).fill(true);
  const done: boolean[] = new Array(T.length / 3).fill(false);
  const N = 1 << 24;
  const uk = (a: number, b: number) => (a < b ? a * N + b : b * N + a);
  const dk = (a: number, b: number) => a * N + b;
  const hard = new Set<number>();
  for (let i = 0; i < m.hardEdges.length; i += 2)
    hard.add(uk(weld[m.hardEdges[i]], weld[m.hardEdges[i + 1]]));
  const tri = (t: number): [number, number, number] => [
    T[t * 3],
    T[t * 3 + 1],
    T[t * 3 + 2],
  ];
  const areaOf = (t: number) => {
    const [a, b, c] = tri(t);
    return len(cross(sub(P[b], P[a]), sub(P[c], P[a]))) / 2;
  };
  const isBad = (t: number) => {
    const [a, b, c] = tri(t);
    return areaOf(t) < 1e-12 || minAngle(P[a], P[b], P[c]) < minDeg;
  };

  // mirror map (x -> -x) when every corner and every triangle has its mirror image
  let mir: number[] | null = null;
  {
    // cells of 1 um; a mirror image is looked for in the cell and its neighbours
    const cell = (p: Vec3) => p.map((x) => Math.floor(x * 1e6));
    const at = new Map<string, number[]>();
    for (let v = 0; v < V0; v++)
      if (weld[v] === v) {
        const k = cell(P[v]).join(",");
        (at.get(k) ?? at.set(k, []).get(k)!).push(v);
      }
    const find = (p: Vec3): number => {
      const c = cell(p);
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++)
          for (let l = -1; l <= 1; l++)
            for (const v of at.get(`${c[0] + i},${c[1] + j},${c[2] + l}`) ?? [])
              if (
                Math.abs(P[v][0] - p[0]) < 1e-6 &&
                Math.abs(P[v][1] - p[1]) < 1e-6 &&
                Math.abs(P[v][2] - p[2]) < 1e-6
              )
                return v;
      return -1;
    };
    const mm: number[] = new Array(V0).fill(-1);
    let ok = true;
    for (let v = 0; v < V0 && ok; v++) {
      if (weld[v] !== v) continue;
      const w = find([-P[v][0], P[v][1], P[v][2]]);
      if (w < 0) ok = false;
      else mm[v] = w;
    }
    if (ok) mir = mm;
  }

  let patches = 0;
  let inserted = 0;
  let splits = 0;
  const refused = new Map<string, number>();
  const newVertex = (p: Vec3): number => P.push(p) - 1;
  const addTri = (a: number, b: number, c: number, r: number): number => {
    T.push(a, b, c);
    R.push(r);
    alive.push(true);
    done.push(true);
    return alive.length - 1;
  };

  for (let round = 0; round < 400; round++) {
    // edges and patches
    const et = new Map<number, number[]>();
    const owner = new Map<number, number>();
    for (let t = 0; t < alive.length; t++) {
      if (!alive[t]) continue;
      const [a, b, c] = tri(t);
      for (const [x, y] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        (et.get(uk(x, y)) ?? et.set(uk(x, y), []).get(uk(x, y))!).push(t);
        owner.set(dk(x, y), t);
      }
    }
    const patchOf = new Int32Array(alive.length).fill(-1);
    const seeds = [...alive.keys()]
      .filter((t) => alive[t])
      .sort((x, y) => areaOf(y) - areaOf(x) || x - y);
    const members: number[][] = [];
    for (const s of seeds) {
      if (patchOf[s] >= 0) continue;
      const id = members.length;
      const list = [s];
      patchOf[s] = id;
      const [a, b, c] = tri(s);
      const n = unit(cross(sub(P[b], P[a]), sub(P[c], P[a])));
      const o = P[a];
      // on the plane and facing its way (a facet folded back onto the plane is not part of it)
      const onPlane = (t: number) => {
        const [x, y, z] = tri(t);
        const cr = cross(sub(P[y], P[x]), sub(P[z], P[x]));
        if (len(cr) > 1e-12 && dot(cr, n) < Math.cos(DEG) * len(cr))
          return false;
        return tri(t).every((v) => Math.abs(dot(sub(P[v], o), n)) <= tolD);
      };
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        const [x, y, z] = tri(t);
        for (const [p, q] of [
          [x, y],
          [y, z],
          [z, x],
        ]) {
          const k = uk(p, q);
          if (hard.has(k)) continue;
          const ts = et.get(k)!;
          if (ts.length !== 2) continue;
          const u = ts[0] === t ? ts[1] : ts[0];
          if (patchOf[u] >= 0 || R[u] !== R[t] || !onPlane(u)) continue;
          patchOf[u] = id;
          list.push(u);
        }
      }
      members.push(list);
    }
    // the first patch with a sliver not yet meshed again
    let pick = -1;
    for (let id = 0; id < members.length && pick < 0; id++) {
      const list = members[id];
      if (list.length < 2) continue;
      const forced =
        !!opts.force?.includes(R[list[0]]) && list.some((t) => !done[t]);
      if (!forced && !list.some((t) => isBad(t) && !done[t])) continue;
      if (
        opts.keep?.length &&
        list.some((t) =>
          tri(t).some((v) =>
            opts.keep!.some(
              (p) =>
                Math.hypot(P[v][0] - p[0], P[v][1] - p[1], P[v][2] - p[2]) <
                (opts.keepRadius ?? 0),
            ),
          ),
        )
      ) {
        for (const t of list) done[t] = true;
        continue;
      }
      pick = id;
    }
    if (pick < 0) break;
    const list = members[pick];
    const mark = () => {
      for (const t of list) done[t] = true;
    };
    // border loops from the directed edges that have no patch triangle across
    const borderOf = (ts: number[]): Map<number, number> | null => {
      const inside = new Set(ts);
      const nx = new Map<number, number>();
      for (const t of ts) {
        const [a, b, c] = tri(t);
        for (const [x, y] of [
          [a, b],
          [b, c],
          [c, a],
        ]) {
          const o = owner.get(dk(y, x));
          if (o !== undefined && inside.has(o)) continue;
          if ((et.get(uk(x, y)) ?? []).length !== 2) return null;
          if (nx.has(x)) return null;
          nx.set(x, y);
        }
      }
      return nx;
    };
    const next = borderOf(list);
    const regionName = m.regions[R[list[0]]]?.name ?? "?";
    if (!next) {
      refused.set(regionName, (refused.get(regionName) ?? 0) + 1);
      mark();
      continue;
    }
    // its mirror image: the patch whose border is this border mirrored (x -> -x)
    let mirrorList: number[] | null = null;
    let half = false;
    if (mir) {
      const M = mir;
      const [x0, y0] = next.entries().next().value as [number, number];
      const o = owner.get(dk(M[y0], M[x0]));
      const q = o === undefined ? -1 : patchOf[o];
      const qn = q >= 0 ? borderOf(members[q]) : null;
      let same = !!qn && qn.size === next.size;
      if (qn && same)
        for (const [x, y] of next)
          if (qn.get(M[y]) !== M[x]) {
            same = false;
            break;
          }
      // not mirrored here (an uneven cut): meshed alone
      if (same && q === pick) half = true;
      else if (same) mirrorList = members[q];
    }
    const loops: number[][] = [];
    const seen = new Set<number>();
    for (const s of next.keys()) {
      if (seen.has(s)) continue;
      const loop: number[] = [];
      let v = s;
      while (!seen.has(v)) {
        seen.add(v);
        loop.push(v);
        v = next.get(v)!;
      }
      loops.push(loop);
    }
    // the plane: area-weighted normal, a frame in it
    let nrm: Vec3 = [0, 0, 0];
    let cen: Vec3 = [0, 0, 0];
    let area = 0;
    for (const t of list) {
      const [a, b, c] = tri(t);
      const cr = cross(sub(P[b], P[a]), sub(P[c], P[a]));
      const ar = len(cr) / 2;
      nrm = [nrm[0] + cr[0], nrm[1] + cr[1], nrm[2] + cr[2]];
      for (let q = 0; q < 3; q++)
        cen[q] += (ar * (P[a][q] + P[b][q] + P[c][q])) / 3;
      area += ar;
    }
    nrm = unit(nrm);
    cen = area > 0 ? [cen[0] / area, cen[1] / area, cen[2] / area] : P[list[0]];
    let u: Vec3;
    if (half) {
      if (Math.abs(nrm[0]) > 1e-6) {
        mark();
        continue;
      }
      nrm = [0, nrm[1], nrm[2]];
      nrm = unit(nrm);
      u = [1, 0, 0];
      cen = [0, cen[1], cen[2]];
    } else {
      const ax: Vec3 = Math.abs(nrm[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      u = unit(cross(cross(nrm, ax), nrm));
      if (dot(u, ax) < 0) u = [-u[0], -u[1], -u[2]];
    }
    const w = cross(nrm, u);
    const local = new Map<number, number>();
    const pts: P2[] = [];
    const p3: Vec3[] = [];
    const glob: number[] = [];
    const L = loops.map((l) =>
      l.map((v) => {
        let i = local.get(v);
        if (i === undefined) {
          i = pts.length;
          local.set(v, i);
          const d = sub(P[v], cen);
          pts.push([dot(d, u), dot(d, w)]);
          p3.push(P[v]);
          glob.push(v);
        }
        return i;
      }),
    );
    let before = 180;
    for (const t of list) {
      const [a, b, c] = tri(t);
      before = Math.min(
        before,
        areaOf(t) < 1e-12 ? 0 : minAngle(P[a], P[b], P[c]),
      );
    }
    // a border edge is split only when the triangle across gets no worse than the limit
    const canSplit = (ai: number, bi: number, at: Vec3[]): boolean => {
      const ga = glob[ai];
      const gb = glob[bi];
      const o = owner.get(dk(gb, ga));
      if (o === undefined) return false;
      // across lies in another flat face not yet meshed again: that one is meshed when it needs it
      if (members[patchOf[o]].length >= 2 && !done[o]) return true;
      const r = tri(o).find((v) => v !== ga && v !== gb)!;
      const A = P[ga];
      const path = [
        A,
        ...at
          .slice()
          .sort(
            (x, y) =>
              Math.hypot(x[0] - A[0], x[1] - A[1], x[2] - A[2]) -
              Math.hypot(y[0] - A[0], y[1] - A[1], y[2] - A[2]),
          ),
        P[gb],
      ];
      const was = minAngle(P[ga], P[gb], P[r]);
      let now = 180;
      for (let j = 0; j + 1 < path.length; j++)
        now = Math.min(now, minAngle(path[j], path[j + 1], P[r]));
      return now >= Math.min(minDeg, was);
    };
    const res = triangulatePolygon(pts, p3, L, { goal, half, canSplit });
    const forcedPick = !!opts.force?.includes(R[list[0]]);
    if (!res || (!forcedPick && res.smallest <= before + 1e-6)) {
      if (!res)
        refused.set(
          m.regions[R[list[0]]]?.name ?? "?",
          (refused.get(m.regions[R[list[0]]]?.name ?? "?") ?? 0) + 1,
        );
      mark();
      if (mirrorList) for (const t of mirrorList) done[t] = true;
      continue;
    }
    // apply: new corners, the patch's triangles, the split edges and the triangles across them
    const gl = (i: number, made: Map<number, number>): number => {
      if (i < res.border) return glob[i];
      let g = made.get(i);
      if (g === undefined) {
        g = newVertex(res.p3[i]);
        made.set(i, g);
      }
      return g;
    };
    const made = new Map<number, number>();
    const firstNew = alive.length;
    const reg = R[list[0]];
    for (const t of list) alive[t] = false;
    if (mirrorList && !half) for (const t of mirrorList) alive[t] = false;
    const mregion = mirrorList ? R[mirrorList[0]] : reg;
    const madeTris: [number, number, number][] = [];
    for (const [a, b, c] of res.tris) {
      const g: [number, number, number] = [
        gl(a, made),
        gl(b, made),
        gl(c, made),
      ];
      madeTris.push(g);
      addTri(g[0], g[1], g[2], reg);
    }
    const splitList: { a: number; b: number; pts: number[] }[] = res.splits.map(
      (s) => ({
        a: glob[s.a],
        b: glob[s.b],
        pts: s.points.map((i) => gl(i, made)),
      }),
    );
    // the mirror map for the new corners, then the mirror image of everything made
    if (mir) while (mir.length < P.length) mir.push(-1);
    if (mir && (half || mirrorList)) {
      const M = mir;
      for (const g of made.values()) {
        if (Math.abs(P[g][0]) < 1e-9) {
          P[g] = [0, P[g][1], P[g][2]];
          M[g] = g;
        } else {
          const h = newVertex([-P[g][0], P[g][1], P[g][2]]);
          M.push(-1);
          M[g] = h;
          M[h] = g;
        }
      }
      for (const [a, b, c] of madeTris)
        addTri(M[a], M[c], M[b], half ? reg : mregion);
      const extra: typeof splitList = [];
      const have = new Set(splitList.map((s) => uk(s.a, s.b)));
      for (const s of splitList) {
        const k = uk(M[s.a], M[s.b]);
        if (k === uk(s.a, s.b)) {
          // an edge across the centre: its points on both halves, in order from a
          const all = [...new Set([...s.pts, ...s.pts.map((g) => M[g])])];
          const A = P[s.a];
          all.sort(
            (x, y) =>
              Math.hypot(P[x][0] - A[0], P[x][1] - A[1], P[x][2] - A[2]) -
              Math.hypot(P[y][0] - A[0], P[y][1] - A[1], P[y][2] - A[2]),
          );
          s.pts = all;
          continue;
        }
        if (have.has(k)) continue;
        have.add(k);
        extra.push({ a: M[s.a], b: M[s.b], pts: s.pts.map((g) => M[g]) });
      }
      splitList.push(...extra);
    }
    const hasEdge = (t: number, a: number, b: number) => {
      const q = tri(t);
      return q.includes(a) && q.includes(b);
    };
    for (const s of splitList) {
      // the triangle across: the live one still holding the whole edge
      let across = -1;
      for (const t of et.get(uk(s.a, s.b)) ?? [])
        if (alive[t] && hasEdge(t, s.a, s.b)) across = t;
      for (let t = firstNew; t < alive.length && across < 0; t++)
        if (alive[t] && hasEdge(t, s.a, s.b)) across = t;
      if (across < 0) continue;
      const [x, y, z] = tri(across);
      // its winding: (p, q, r) with p -> q the split edge
      const i = [x, y, z].findIndex(
        (v, k) =>
          (v === s.a && [x, y, z][(k + 1) % 3] === s.b) ||
          (v === s.b && [x, y, z][(k + 1) % 3] === s.a),
      );
      const p = [x, y, z][i];
      const q = [x, y, z][(i + 1) % 3];
      const r = [x, y, z][(i + 2) % 3];
      const chain = p === s.a ? s.pts : s.pts.slice().reverse();
      const path = [p, ...chain, q];
      alive[across] = false;
      // the triangles across may lie in another flat patch: that one may be meshed again
      for (let j = 0; j + 1 < path.length; j++)
        done[addTri(path[j], path[j + 1], r, R[across])] = false;
      if (hard.has(uk(s.a, s.b))) {
        hard.delete(uk(s.a, s.b));
        for (let j = 0; j + 1 < path.length; j++)
          hard.add(uk(path[j], path[j + 1]));
      }
      splits += s.pts.length;
    }
    inserted += made.size;
    patches += mirrorList && !half ? 2 : 1;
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
    const na = used.get(Math.floor(k / N));
    const nb = used.get(k % N);
    if (na !== undefined && nb !== undefined)
      he.push(Math.min(na, nb), Math.max(na, nb));
  }
  return {
    mesh: {
      positions: Float64Array.from(pos),
      triangles: Uint32Array.from(tris),
      region: Uint32Array.from(reg),
      regions: m.regions,
      hardEdges: Uint32Array.from(he),
    },
    patches,
    inserted,
    splits,
    refused: [...refused].map(([n, c]) => `${n} ${c}`),
  };
}
