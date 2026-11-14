// Kind `facets`: a body stated by named corners and the edges between them, as faceted art draws
// it. Every smallest closed loop of edges, as seen through the view (the solved picture camera),
// is one flat face of the visible side; faces may also be stated outright as corner loops. A loop
// of more than 3 corners is made planar by moving its corners along their view rays (so the
// picture does not change) within a stated tolerance; when that is not enough it is split along a
// stated diagonal, or the shortest one, and the reply says which. The tool never adds a diagonal
// silently. The far side comes by the mirror when the body lies across the centre plane; what is
// still open is closed per open loop by a stated rule (facets-close.ts). Closed, valid, outward.
//
// Regions: `<op>:f<k>` per visible face (or the name of a stated group holding all its corners),
// `<op>:f<k>.m` mirrored, `<op>:<loop>.side` / `.cap` / `.hull` for closing faces. Every stated
// edge is a hard edge and a named line `<op>:crease.<a>.<b>`; every corner is a landmark.
import { KernelError } from "../kernel/exact/errors.ts";
import { afterOp } from "../kernel/mesh/solid.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { earClip } from "./cap.ts";
import {
  add,
  cross,
  dist,
  dot,
  len,
  metres,
  mul,
  norm,
  signedVolume,
  sub,
} from "./geom.ts";
import type { V2 } from "./geom.ts";
import { closeLoops, openLoops, type CloseRule } from "./facets-close.ts";
import {
  mirrorAbout,
  mirrorRule,
  resolvePlane,
  snapOnto,
  type ResolvedPlane,
} from "./facets-mirror.ts";
import type { Landmark, NamedLine, SoftBody } from "./types.ts";

export type { CloseRule } from "./facets-close.ts";

/** The view the visible side is seen through: a perspective eye and target, or a direction. */
export interface FacetView {
  /** Perspective: the camera position, metres. */
  eye?: Vec3;
  /** Perspective: a point the camera looks at. */
  at?: Vec3;
  /** Orthographic: the direction the camera looks along. */
  dir?: Vec3;
  up?: Vec3;
}

export interface FacetsSpec {
  /** Named corners, metres (lifted points or stated coordinates). */
  corners: Record<string, Vec3>;
  /** Edges: pairs of corner names, or a chain of names (a lifted line through its corners). */
  edges: string[][];
  /** Faces stated outright as corner loops (hidden faces, or faces the view cannot separate). */
  faces?: string[][];
  /** Diagonals the agent states: a non-planar loop holding both ends is split along this one. */
  diagonals?: string[][];
  view: FacetView;
  /** How far a corner may move along its view ray to make a face planar, metres (default 2 % of the body's size). */
  tolerance?: number;
  /** Across the centre plane x = 0: false never mirrors; default mirrors when a corner lies within `snap` of it. */
  symmetry?: boolean | { snap?: number };
  /** Corners that do not move when faces are made planar. */
  fixed?: string[];
  /** Closing rule for the open border: one for every loop, or per loop name (`open1`, ...; key `*` for the rest). */
  close?: CloseRule | Record<string, CloseRule>;
  /** Region names: a face whose corners all lie in a group takes the group's name. */
  groups?: Record<string, string[]>;
  /** Names of the stated `faces`, in order (a graph's face numbers: replies and regions use them). */
  face_names?: string[];
  /** Names of the stated `edges`, in order (a graph's edge numbers, for replies). */
  edge_names?: string[];
  /** A face that is not flat within the tolerance is split along its best diagonal (default: refused with that offer). */
  split_nonflat?: boolean;
}

/** A polygon face of the body under construction: corner indices, region role, how it was made. */
export interface Face {
  v: number[];
  role: string;
  kind: "visible" | "stated" | "mirror" | "close";
}

/** The body under construction, shared with the closing rules. */
export interface Build {
  op: string;
  P: Vec3[];
  names: string[];
  faces: Face[];
  /** Undirected stated edges ("a,b" with a < b, vertex indices). */
  stated: Set<string>;
  tol: number;
  toViewer: (p: Vec3) => Vec3;
  report: string[];
}

export const ekey = (a: number, b: number) =>
  a < b ? `${a},${b}` : `${b},${a}`;

export const fail = (
  what: string,
  cause: string,
  place: string,
  retry: string,
) => new KernelError(`facets.${what}` as never, cause, place, retry);

interface Proj {
  to2: (p: Vec3) => V2;
  ray: (p: Vec3) => Vec3;
  toViewer: (p: Vec3) => Vec3;
}

function viewOf(v: FacetView, op: string): Proj {
  const up = v.up ?? [0, 1, 0];
  if (v.eye && v.at) {
    const eye = v.eye;
    const f = norm(sub(v.at, eye));
    const r = norm(cross(f, up));
    const u = cross(r, f);
    return {
      to2: (p) => {
        const d = sub(p, eye);
        const z = dot(d, f);
        return [dot(d, r) / z, dot(d, u) / z];
      },
      ray: (p) => norm(sub(p, eye)),
      toViewer: (p) => norm(sub(eye, p)),
    };
  }
  if (v.dir) {
    const f = norm(v.dir);
    const r = norm(cross(f, up));
    const u = cross(r, f);
    return {
      to2: (p) => [dot(p, r), dot(p, u)],
      ray: () => f,
      toViewer: () => mul(f, -1),
    };
  }
  throw fail(
    "view",
    "a facet body needs the view its faces are seen through",
    op,
    '"view":{"eye":[x,y,z],"at":[x,y,z]} (the picture camera) or {"dir":[x,y,z]}',
  );
}

const area2 = (q: V2[]) => {
  let a = 0;
  for (let i = 0; i < q.length; i++) {
    const p = q[i];
    const n = q[(i + 1) % q.length];
    a += p[0] * n[1] - n[0] * p[1];
  }
  return a / 2;
};

/** Newell normal (not unit) and centroid of a 3D loop. */
export function newell(pts: Vec3[]): { n: Vec3; c: Vec3 } {
  let n: Vec3 = [0, 0, 0];
  let c: Vec3 = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    n = add(n, [
      (a[1] - b[1]) * (a[2] + b[2]),
      (a[2] - b[2]) * (a[0] + b[0]),
      (a[0] - b[0]) * (a[1] + b[1]),
    ]);
    c = add(c, a);
  }
  return { n, c: mul(c, 1 / pts.length) };
}

/** Largest distance of a loop's points from its Newell plane, metres. */
export function offPlane(pts: Vec3[]): number {
  const { n, c } = newell(pts);
  const u = norm(n);
  return Math.max(...pts.map((p) => Math.abs(dot(sub(p, c), u))));
}

function segCross(a: V2, b: V2, c: V2, d: V2): boolean {
  const o = (p: V2, q: V2, r: V2) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c);
  const d2 = o(a, b, d);
  const d3 = o(c, d, a);
  const d4 = o(c, d, b);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** The faces of a planar straight-line graph: bounded loops, interior on the left (counter-clockwise). */
export function graphFaces(
  q: V2[],
  edges: [number, number][],
): { faces: number[][]; dangling: [number, number][] } {
  const adj = new Map<number, Set<number>>();
  for (const [a, b] of edges) {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  }
  // dangling ends removed one after another
  const dangling: [number, number][] = [];
  for (let again = true; again;) {
    again = false;
    for (const [v, s] of adj)
      if (s.size === 1) {
        const w = [...s][0];
        dangling.push([v, w]);
        adj.get(w)!.delete(v);
        adj.delete(v);
        again = true;
      } else if (s.size === 0) adj.delete(v);
  }
  const sorted = new Map<number, number[]>();
  for (const [v, s] of adj)
    sorted.set(
      v,
      [...s].sort(
        (a, b) =>
          Math.atan2(q[a][1] - q[v][1], q[a][0] - q[v][0]) -
          Math.atan2(q[b][1] - q[v][1], q[b][0] - q[v][0]),
      ),
    );
  const used = new Set<string>();
  const faces: number[][] = [];
  for (const [v0, s] of sorted)
    for (const w0 of s) {
      if (used.has(`${v0}>${w0}`)) continue;
      const loop: number[] = [];
      let u = v0;
      let v = w0;
      for (let guard = 0; guard < 10000; guard++) {
        used.add(`${u}>${v}`);
        loop.push(u);
        const nb = sorted.get(v)!;
        const i = nb.indexOf(u);
        const w = nb[(i - 1 + nb.length) % nb.length];
        u = v;
        v = w;
        if (u === v0 && v === w0) break;
      }
      if (area2(loop.map((i) => q[i])) > 1e-12) faces.push(loop);
    }
  return { faces, dangling };
}

/** Corner names of a loop, for replies. */
const loopText = (B: { names: string[] }, v: number[]) =>
  v.map((i) => B.names[i]).join(", ");

/** Splits a loop along a stated diagonal it holds, else its shortest diagonal that stays inside. */
function splitLoop(
  v: number[],
  P: Vec3[],
  to2: (p: Vec3) => V2,
  stated: [number, number][],
): {
  a: number[];
  b: number[];
  diag: [number, number];
  stated: boolean;
} | null {
  const n = v.length;
  const q = v.map((i) => to2(P[i]));
  const sign = Math.sign(area2(q)) || 1;
  const ok = (i: number, j: number) => {
    if ((j - i + n) % n < 2 || (i - j + n) % n < 2) return false;
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n;
      if ([k, k2].includes(i) || [k, k2].includes(j)) continue;
      if (segCross(q[i], q[j], q[k], q[k2])) return false;
    }
    // the diagonal leaves i into the polygon's inside
    const a = (i - 1 + n) % n;
    const b = (i + 1) % n;
    const convex = area2([q[a], q[i], q[b]]) * sign > 0;
    const inA = area2([q[i], q[b], q[j]]) * sign > 0;
    const inB = area2([q[a], q[i], q[j]]) * sign > 0;
    return convex ? inA && inB : inA || inB;
  };
  const cut = (i: number, j: number) => {
    const A: number[] = [];
    for (let k = i; k !== j; k = (k + 1) % n) A.push(v[k]);
    A.push(v[j]);
    const Bl: number[] = [];
    for (let k = j; k !== i; k = (k + 1) % n) Bl.push(v[k]);
    Bl.push(v[i]);
    return { a: A, b: Bl };
  };
  for (const [x, y] of stated) {
    const i = v.indexOf(x);
    const j = v.indexOf(y);
    if (i >= 0 && j >= 0 && ok(i, j))
      return { ...cut(i, j), diag: [x, y], stated: true };
  }
  // the best diagonal: the halves flattest, then the shortest
  let best: [number, number] | null = null;
  let bl = Infinity;
  const size = Math.max(...v.map((x) => dist(P[x], P[v[0]])), 1e-9);
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++)
      if (ok(i, j)) {
        const h = cut(i, j);
        const off = Math.max(
          offPlane(h.a.map((x) => P[x])),
          offPlane(h.b.map((x) => P[x])),
        );
        const l = off * 1000 + dist(P[v[i]], P[v[j]]) / size;
        if (l < bl - 1e-9) {
          bl = l;
          best = [i, j];
        }
      }
  if (!best) return null;
  return {
    ...cut(best[0], best[1]),
    diag: [v[best[0]], v[best[1]]],
    stated: false,
  };
}

/** Moves free corners along their view rays so every face of more than 3 corners is planar. */
function flatten(
  P0: Vec3[],
  faces: Face[],
  ray: (p: Vec3) => Vec3,
  fixed: Set<number>,
): { P: Vec3[]; move: number[] } {
  const P = P0.map((p) => [...p] as Vec3);
  const D = P0.map((p) => ray(p));
  const t = new Float64Array(P.length);
  const big = faces.filter((f) => f.v.length > 3);
  if (!big.length) return { P, move: [...t] };
  for (let it = 0; it < 200; it++) {
    const planes = big.map((f) => {
      const { n, c } = newell(f.v.map((i) => P[i]));
      return { f, n: norm(n), c };
    });
    let change = 0;
    const num = new Float64Array(P.length);
    const den = new Float64Array(P.length);
    for (const pl of planes)
      for (const i of pl.f.v) {
        const a = dot(pl.n, D[i]);
        const b = dot(pl.n, sub(P[i], pl.c));
        num[i] += a * b;
        den[i] += a * a;
      }
    for (let i = 0; i < P.length; i++) {
      if (fixed.has(i) || den[i] < 1e-12) continue;
      const dt = -num[i] / den[i];
      t[i] += dt;
      P[i] = add(P0[i], mul(D[i], t[i]));
      change = Math.max(change, Math.abs(dt));
    }
    if (change < 1e-7) break;
  }
  return { P, move: [...t].map(Math.abs) };
}

/** Triangles of a planar (or nearly planar) polygon, by ear clipping in its own plane. */
export function triangulate(pts: Vec3[]): [number, number, number][] {
  if (pts.length === 3) return [[0, 1, 2]];
  const { n } = newell(pts);
  const N = norm(n);
  const a: Vec3 =
    Math.abs(N[0]) < 0.9
      ? norm(cross(N, [1, 0, 0]))
      : norm(cross(N, [0, 1, 0]));
  const b = cross(N, a);
  const ring: V2[] = pts.map((p) => [dot(p, a), dot(p, b)]);
  // earClip keeps the ring's own winding; (a, b, N) is right-handed, so a loop counter-clockwise
  // about N stays so
  return earClip(ring);
}

export function buildFacets(op: string, spec: FacetsSpec): SoftBody {
  const names = Object.keys(spec.corners ?? {});
  if (names.length < 4)
    throw fail(
      "corners",
      `a facet body needs at least 4 corners, got ${names.length}`,
      op,
      '"corners":{"a":[x,y,z],...} with lifted or stated points',
    );
  const idx = new Map(names.map((n, i) => [n, i]));
  const P0: Vec3[] = names.map((n) => {
    const p = spec.corners[n];
    if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite))
      throw fail(
        "corners",
        `corner ${n} is not [x, y, z]`,
        op,
        `"${n}":[x,y,z]`,
      );
    return [p[0], p[1], p[2]];
  });
  const V = viewOf(spec.view ?? {}, op);
  const of = (n: string, what: string): number => {
    const i = idx.get(n);
    if (i === undefined)
      throw fail(
        "edges",
        `${what}: no corner "${n}"`,
        op,
        `corners: ${names.slice(0, 20).join(", ")}${names.length > 20 ? ", ..." : ""}`,
      );
    return i;
  };
  // ---- stated edges ----
  const stated = new Set<string>();
  const edgeList: [number, number][] = [];
  for (const [k, ch] of (spec.edges ?? []).entries()) {
    if (!Array.isArray(ch) || ch.length < 2)
      throw fail(
        "edges",
        `edges[${k}] needs 2 or more corner names`,
        op,
        '["a","b"]',
      );
    for (let i = 0; i + 1 < ch.length; i++) {
      const a = of(ch[i], `edges[${k}]`);
      const b = of(ch[i + 1], `edges[${k}]`);
      if (a === b || stated.has(ekey(a, b))) continue;
      stated.add(ekey(a, b));
      edgeList.push([a, b]);
    }
  }
  const box = P0.reduce((m, p) => Math.max(m, ...P0.map((q) => dist(p, q))), 0);
  const tol = spec.tolerance ?? Math.max(0.005, 0.02 * box);
  const report: string[] = [];
  // ---- mirror_about: the plane, and corners near it snapped onto it (shared with the mirror) ----
  const mir = mirrorRule(spec.close);
  let mPlane: ResolvedPlane | null = null;
  const fixed = new Set((spec.fixed ?? []).map((n) => of(n, "fixed")));
  if (mir) {
    mPlane = resolvePlane(mir.plane, names, P0, op, "mirror_about.plane");
    const s = snapOnto(
      P0,
      names,
      mPlane,
      mir.snap ?? Math.max(0.01, 0.03 * box),
    );
    for (const i of s.on) fixed.add(i);
    if (s.text.length)
      report.push(`snapped onto the mirror plane: ${s.text.join(", ")}.`);
  }
  // ---- centre plane: corners near it snapped onto it along their rays ----
  const snapTol =
    mir || spec.symmetry === false
      ? -1
      : typeof spec.symmetry === "object" && spec.symmetry.snap !== undefined
        ? spec.symmetry.snap
        : // 3 % of the size, but never a tenth of the body's half width (a narrow end stays off it)
          Math.max(
            0.01,
            Math.min(
              0.03 * box,
              0.1 * Math.max(...P0.map((p) => Math.abs(p[0]))),
            ),
          );
  const onPlane = new Set<number>();
  const snapped: string[] = [];
  P0.forEach((p, i) => {
    if (Math.abs(p[0]) > snapTol) return;
    const d = V.ray(p);
    const q: Vec3 =
      Math.abs(d[0]) > 1e-6 ? add(p, mul(d, -p[0] / d[0])) : [0, p[1], p[2]];
    if (dist(p, q) > Math.max(snapTol * 3, 1e-9)) q.splice(0, 3, 0, p[1], p[2]);
    if (Math.abs(p[0]) > 1e-9)
      snapped.push(`${names[i]} ${metres(dist(p, q))}`);
    P0[i] = q;
    onPlane.add(i);
    fixed.add(i);
  });
  const across = !mir && spec.symmetry !== false && onPlane.size > 0;
  if (across && P0.some((p) => p[0] < -1e-9) && P0.some((p) => p[0] > 1e-9))
    throw fail(
      "symmetry",
      "the corners lie on both sides of the centre plane; state one side only, the far side comes by the mirror",
      `${op}, corner ${names[P0.findIndex((p) => p[0] < -1e-9)]}`,
      'drop the far side\'s corners, or "symmetry":false for a body that is not mirrored',
    );
  // ---- edges must not cross in the view ----
  const q = P0.map(V.to2);
  for (let i = 0; i < edgeList.length; i++)
    for (let j = i + 1; j < edgeList.length; j++) {
      const [a, b] = edgeList[i];
      const [c, d] = edgeList[j];
      if (a === c || a === d || b === c || b === d) continue;
      if (segCross(q[a], q[b], q[c], q[d]))
        throw fail(
          "edges",
          `edges ${names[a]}-${names[b]} and ${names[c]}-${names[d]} cross in the view`,
          op,
          "add a corner where they meet and split both, or drop the one that is hidden (a hidden face is stated with faces)",
        );
    }
  // ---- faces: smallest loops of the view's graph, then stated ones ----
  const g = graphFaces(q, edgeList);
  const faces: Face[] = g.faces.map((v) => ({ v, role: "", kind: "visible" }));
  const keyOf = (v: number[]) => [...v].sort((a, b) => a - b).join(",");
  const have = new Set(faces.map((f) => keyOf(f.v)));
  // a stated face's name (a graph's face number) names the seen face with the same corners too
  const named = new Map<string, string>();
  for (const [k, loop] of (spec.faces ?? []).entries()) {
    const v = loop.map((n) => of(n, `faces[${k}]`));
    if (v.length < 3)
      throw fail(
        "faces",
        `faces[${k}] needs 3 or more corners`,
        op,
        '["a","b","c"]',
      );
    if (spec.face_names?.[k]) named.set(keyOf(v), spec.face_names[k]);
    for (let i = 0; i < v.length; i++)
      stated.add(ekey(v[i], v[(i + 1) % v.length]));
    if (have.has(keyOf(v))) continue;
    have.add(keyOf(v));
    faces.push({ v, role: "", kind: "stated" });
  }
  if (!faces.length)
    throw fail(
      "faces",
      "the edges close no loop in the view",
      op,
      "state edges that close loops (each face's border), or state faces outright",
    );
  if (g.dangling.length)
    report.push(
      `dangling edges (in no face): ${g.dangling.map(([a, b]) => `${names[a]}-${names[b]}`).join(", ")}.`,
    );
  // stated faces: winding agrees with a neighbouring face, else faces the viewer
  const dir = new Set<string>();
  for (const f of faces)
    if (f.kind === "visible")
      f.v.forEach((a, i) => dir.add(`${a}>${f.v[(i + 1) % f.v.length]}`));
  // the tool makes the winding consistent: a stated face next to a decided one runs each shared
  // edge the other way; one with no decided neighbour yet waits, and only when none can be decided
  // so does the next one face the viewer
  const todo = faces.filter((f) => f.kind === "stated");
  const touches = (f: Face) =>
    f.v.some(
      (a, i) =>
        dir.has(`${a}>${f.v[(i + 1) % f.v.length]}`) ||
        dir.has(`${f.v[(i + 1) % f.v.length]}>${a}`),
    );
  while (todo.length) {
    let k = todo.findIndex(touches);
    const byView = k < 0;
    if (byView) k = 0;
    const f = todo.splice(k, 1)[0];
    const clash = f.v.filter((a, i) =>
      dir.has(`${a}>${f.v[(i + 1) % f.v.length]}`),
    ).length;
    const agree = f.v.filter((a, i) =>
      dir.has(`${f.v[(i + 1) % f.v.length]}>${a}`),
    ).length;
    const { n, c } = newell(f.v.map((i) => P0[i]));
    if (byView ? dot(n, V.toViewer(c)) < 0 : clash > agree) f.v.reverse();
    f.v.forEach((a, i) => dir.add(`${a}>${f.v[(i + 1) % f.v.length]}`));
  }
  // ---- planar faces: corners along their rays, else a split ----
  const diags = (spec.diagonals ?? []).map(
    (d, k) =>
      [of(d[0], `diagonals[${k}]`), of(d[1], `diagonals[${k}]`)] as [
        number,
        number,
      ],
  );
  let P = P0;
  let moves: number[] = P0.map(() => 0);
  for (let round = 0; round < 64; round++) {
    const r = flatten(P0, faces, V.ray, fixed);
    const worstMove = Math.max(...r.move);
    const resid = faces.map((f) =>
      f.v.length > 3 ? offPlane(f.v.map((i) => r.P[i])) : 0,
    );
    if (worstMove <= tol && Math.max(...resid) <= Math.max(1e-4, tol * 0.05)) {
      P = r.P;
      moves = r.move;
      break;
    }
    // split the face that is least planar as stated
    let wi = -1;
    let wv = -1;
    faces.forEach((f, i) => {
      if (f.v.length <= 3) return;
      const o = offPlane(f.v.map((k) => P0[k]));
      if (o > wv) {
        wv = o;
        wi = i;
      }
    });
    if (wi < 0) {
      P = r.P;
      moves = r.move;
      break;
    }
    const f = faces[wi];
    const s = splitLoop(f.v, P0, V.to2, diags);
    if (!s)
      throw fail(
        "planar",
        `face ${loopText({ names }, f.v)} is ${metres(wv)} off a plane and has no diagonal inside it`,
        `${op}, corner ${names[f.v[0]]}`,
        "state the face's corners again (a loop that crosses itself in the view), or a larger tolerance",
      );
    if (!s.stated && !spec.split_nonflat) {
      const pts = f.v.map((k) => P0[k]);
      const { n: nn, c: cc } = newell(pts);
      const u = norm(nn);
      const w = f.v.reduce((m, k) =>
        Math.abs(dot(sub(P0[k], cc), u)) > Math.abs(dot(sub(P0[m], cc), u))
          ? k
          : m,
      );
      const fname = named.get(keyOf(f.v));
      const [da, db] = [names[s.diag[0]], names[s.diag[1]]];
      throw fail(
        "planar",
        `${fname ? `face ${fname}` : `the face ${loopText({ names }, f.v)}`} is not flat: ${names[w]} is ${metres(Math.abs(dot(sub(P0[w], cc), u)))} off its plane (moving corners along their view rays by up to ${metres(tol)} is not enough)`,
        `${op}, corner ${names[w]}`,
        `add a crease ${da}-${db} (its best diagonal: "diagonals":[["${da}","${db}"]], or "split_nonflat":true splits every such face), or free ${names[w]} (a larger "tolerance", or lift it again)`,
      );
    }
    stated.add(ekey(s.diag[0], s.diag[1]));
    const other = f.v.filter((x) => !s.diag.includes(x));
    report.push(
      `face ${loopText({ names }, f.v)}: ${metres(wv)} off a plane (moves over ${metres(tol)} needed); split along ${names[s.diag[0]]}-${names[s.diag[1]]}${s.stated ? " (stated)" : ` (the best diagonal${f.v.length === 4 ? `; "diagonals":[["${names[other[0]]}","${names[other[1]]}"]] states the other` : ""})`}.`,
    );
    const fn = f.role || named.get(keyOf(f.v));
    faces.splice(
      wi,
      1,
      { ...f, v: s.a, role: fn ? `${fn}a` : "" },
      { ...f, v: s.b, role: fn ? `${fn}b` : "" },
    );
  }
  const moved = moves
    .map((m, i) => ({ m, n: names[i] }))
    .filter((x) => x.m > 1e-3)
    .sort((a, b) => b.m - a.m);
  if (moved.length)
    report.push(
      `made planar: ${moved.length} corners moved along their view rays, ${moved
        .slice(0, 8)
        .map((x) => `${x.n} ${metres(x.m)}`)
        .join(
          ", ",
        )}${moved.length > 8 ? `, and ${moved.length - 8} more` : ""} (tolerance ${metres(tol)}).`,
    );
  if (snapped.length)
    report.push(`snapped onto the centre plane: ${snapped.join(", ")}.`);
  // ---- regions of the visible faces ----
  const groups = Object.entries(spec.groups ?? {}).map(([g2, ns]) => ({
    name: g2,
    set: new Set(ns.map((n) => of(n, `groups.${g2}`))),
  }));
  faces.forEach((f, k) => {
    const gr = groups.find((x) => f.v.every((i) => x.set.has(i)));
    f.role = gr
      ? gr.name
      : f.role ||
        named.get(keyOf(f.v)) ||
        (named.size ? `seen${k + 1}` : `f${k + 1}`);
  });
  const Bd: Build = {
    op,
    P: P.map((p) => [...p] as Vec3),
    names: [...names],
    faces,
    stated,
    tol,
    toViewer: V.toViewer,
    report,
  };
  // ---- the far side by the mirror ----
  if (across) {
    const twin = new Map<number, number>();
    const tw = (i: number) => {
      if (onPlane.has(i)) return i;
      let j = twin.get(i);
      if (j === undefined) {
        j = Bd.P.length;
        Bd.P.push([-Bd.P[i][0], Bd.P[i][1], Bd.P[i][2]]);
        Bd.names.push(`${Bd.names[i]}.m`);
        twin.set(i, j);
      }
      return j;
    };
    const visible = Bd.faces.slice();
    let inPlane = 0;
    for (const f of visible) {
      if (f.v.every((i) => onPlane.has(i))) {
        inPlane++;
        continue;
      }
      Bd.faces.push({
        v: f.v.map(tw).reverse(),
        role: `${f.role}.m`,
        kind: "mirror",
      });
    }
    if (inPlane) {
      Bd.faces = Bd.faces.filter((f) => !f.v.every((i) => onPlane.has(i)));
      report.push(
        `${inPlane} faces lie in the centre plane: left out (inside the mirrored body).`,
      );
    }
    for (const e of [...stated]) {
      const [a, b] = e.split(",").map(Number);
      if (!onPlane.has(a) || !onPlane.has(b)) stated.add(ekey(tw(a), tw(b)));
    }
  }
  if (mir && mPlane) {
    const lines = mirrorAbout(Bd, mir, mPlane);
    const fault = edgeFault(Bd, spec, names.length, true);
    if (fault) throw fault;
    const left = openLoops(Bd);
    const closing = left.length ? closeLoops(Bd, left, undefined) : [];
    return assemble(Bd, spec, [...lines, ...closing], left.length);
  }
  const fault0 = edgeFault(Bd, spec, names.length, true);
  if (fault0) throw fault0;
  const loops0 = openLoops(Bd);
  const closing = closeLoops(Bd, loops0, spec.close);
  return assemble(Bd, spec, closing, loops0.length);
}

/**
 * Faces that cannot make one solid, named by the graph's numbers with the smallest change that
 * would pass: an edge run twice in the same direction (two faces overlap in the view), or an edge
 * of three or more faces. `open` allows edges of one face (the border still to close).
 */
function edgeFault(
  Bd: Build,
  spec: FacetsSpec,
  nCorners: number,
  open = false,
): KernelError | null {
  const use = new Map<string, { f: number; fwd: boolean }[]>();
  Bd.faces.forEach((f, fi) =>
    f.v.forEach((a, i) => {
      const b = f.v[(i + 1) % f.v.length];
      const k = ekey(a, b);
      const l = use.get(k) ?? [];
      l.push({ f: fi, fwd: a < b });
      use.set(k, l);
    }),
  );
  const edgeName = new Map<string, string>();
  const idx = new Map(Bd.names.slice(0, nCorners).map((n, i) => [n, i]));
  (spec.edges ?? []).forEach((ch, k) => {
    const nm = spec.edge_names?.[k];
    if (!nm || ch.length !== 2) return;
    const a = idx.get(ch[0]);
    const b = idx.get(ch[1]);
    if (a !== undefined && b !== undefined) edgeName.set(ekey(a, b), nm);
  });
  const en = (k: string) => {
    const [a, b] = k.split(",").map(Number);
    const nm = edgeName.get(k);
    return `${Bd.names[a]}-${Bd.names[b]}${nm ? ` (${nm})` : ""}`;
  };
  const fn = (fi: number) => {
    const f = Bd.faces[fi];
    return f.kind === "close" ? `the closing face ${f.role}` : `face ${f.role}`;
  };
  const seen = (fi: number) =>
    Bd.faces[fi].kind === "visible" || Bd.faces[fi].kind === "stated";
  for (const [k, l] of use) {
    if (l.length > 2) {
      const own = l.filter((x) => seen(x.f));
      return fail(
        "closed",
        `edge ${en(k)} is used by ${l.length} faces (${l.map((x) => Bd.faces[x.f].role).join(", ")}): a solid's edge has two`,
        `${Bd.op}, edge ${en(k)}`,
        own.length > 2
          ? `drop the edge that closes the extra face, or state the faces with "faces"`
          : `the closing faces meet the seen ones there: close with a plane farther from ${en(k)}, or state the face beside it`,
      );
    }
    if (l.length === 2 && l[0].fwd === l[1].fwd) {
      const [x, y] = l;
      const small =
        Bd.faces[x.f].v.length <= Bd.faces[y.f].v.length ? x.f : y.f;
      const other = small === x.f ? y.f : x.f;
      const keep = Bd.faces[small].v.filter(
        (v) => !Bd.faces[other].v.includes(v),
      );
      return fail(
        "closed",
        `${fn(x.f)} uses edge ${en(k)} in the same direction as ${fn(y.f)}: the two overlap (one lies over the other in the view, or the closing faces fold back over the seen ones)`,
        `${Bd.op}, edge ${en(k)}`,
        seen(x.f) && seen(y.f)
          ? `drop edge ${en(k)} if it is a stray line (the two faces become one), or split ${Bd.faces[small].role} at ${keep.length ? Bd.names[keep[0]] : Bd.names[Bd.faces[small].v[0]]} with an edge to the far corner; or state the faces with "faces"`
          : `close with a plane farther from the seen faces, or state the hidden face beside edge ${en(k)}`,
      );
    }
    if (l.length === 1 && !open)
      return fail(
        "closed",
        `edge ${en(k)} of ${fn(l[0].f)} is still open after closing`,
        `${Bd.op}, edge ${en(k)}`,
        "state the face beside it, or a closing rule that reaches it",
      );
  }
  return null;
}

function assemble(
  Bd: Build,
  spec: FacetsSpec,
  closing: string[],
  nLoops: number,
): SoftBody {
  const fault = edgeFault(
    Bd,
    spec,
    spec.corners ? Object.keys(spec.corners).length : 0,
  );
  if (fault) throw fault;
  // corners in no face (cut away or beyond a mirror plane) are left out
  const usedV = new Set(Bd.faces.flatMap((f) => f.v));
  if (usedV.size < Bd.P.length) {
    const re = new Map<number, number>();
    const P2: Vec3[] = [];
    const N2: string[] = [];
    Bd.P.forEach((p, i) => {
      if (!usedV.has(i)) return;
      re.set(i, P2.length);
      P2.push(p);
      N2.push(Bd.names[i]);
    });
    Bd.P = P2;
    Bd.names = N2;
    for (const f of Bd.faces) f.v = f.v.map((i) => re.get(i)!);
    const st2 = new Set<string>();
    for (const k of Bd.stated) {
      const [a, b] = k.split(",").map(Number);
      if (re.has(a) && re.has(b)) st2.add(ekey(re.get(a)!, re.get(b)!));
    }
    Bd.stated = st2;
  }
  const { op, P, faces } = Bd;
  // coplanar neighbouring closing faces with no stated edge between them share a region
  const unit = faces.map((f) => norm(newell(f.v.map((i) => P[i])).n));
  const owner = new Map<string, number>();
  const parent = faces.map((_, i) => i);
  const find = (i: number): number =>
    parent[i] === i ? i : (parent[i] = find(parent[i]));
  faces.forEach((f, fi) =>
    f.v.forEach((a, i) => {
      const k = ekey(a, f.v[(i + 1) % f.v.length]);
      const o = owner.get(k);
      if (o === undefined) owner.set(k, fi);
      else if (
        !Bd.stated.has(k) &&
        faces[o].kind === "close" &&
        f.kind === "close" &&
        dot(unit[o], unit[fi]) > Math.cos((0.5 * Math.PI) / 180)
      )
        parent[find(fi)] = find(o);
    }),
  );
  const roleOf = faces.map((f, i) => faces[find(i)].role || f.role);
  const regionNames: string[] = [];
  const regionIdx = new Map<string, number>();
  const positions: number[] = [];
  for (const p of P) positions.push(...p);
  const tris: number[] = [];
  const region: number[] = [];
  const faceOfTri: number[] = [];
  faces.forEach((f, fi) => {
    const name = `${op}:${roleOf[fi]}`;
    let r = regionIdx.get(name);
    if (r === undefined) {
      r = regionNames.length;
      regionNames.push(name);
      regionIdx.set(name, r);
    }
    for (const [a, b, c] of triangulate(f.v.map((i) => P[i]))) {
      tris.push(f.v[a], f.v[b], f.v[c]);
      region.push(r);
      faceOfTri.push(fi);
    }
  });
  // hard edges: every border between two faces that are not merged
  const hard: number[] = [];
  const both = new Map<string, number[]>();
  faces.forEach((f, fi) =>
    f.v.forEach((a, i) => {
      const k = ekey(a, f.v[(i + 1) % f.v.length]);
      both.set(k, [...(both.get(k) ?? []), fi]);
    }),
  );
  for (const [k, fs] of both) {
    if (fs.length === 2 && find(fs[0]) === find(fs[1]) && !Bd.stated.has(k))
      continue;
    const [a, b] = k.split(",").map(Number);
    hard.push(a, b);
  }
  const mesh: RegionMesh = {
    positions: Float64Array.from(positions),
    triangles: Uint32Array.from(tris),
    region: Uint32Array.from(region),
    regions: regionNames.map((name) => ({ name, op })),
    hardEdges: Uint32Array.from(hard),
  };
  let vol = signedVolume(mesh.positions, mesh.triangles);
  if (vol < 0) {
    for (let t = 0; t < mesh.triangles.length; t += 3) {
      const s = mesh.triangles[t + 1];
      mesh.triangles[t + 1] = mesh.triangles[t + 2];
      mesh.triangles[t + 2] = s;
    }
    vol = -vol;
    Bd.report.push(
      "turned inside out after closing: every face flipped (check the view).",
    );
  }
  afterOp(mesh);
  if (!mesh.check?.ok) {
    const f0 = mesh.check?.faults[0];
    throw fail(
      "closed",
      `the facet body is not a valid closed solid: ${mesh.check?.message}`,
      f0
        ? `${op}, region ${f0.region} at (${f0.at.map((x) => x.toFixed(3)).join(", ")}) m`
        : op,
      "check the open loops and their closing rules in the reply of a build with fewer faces, or state the face that is missing",
    );
  }
  const lines: NamedLine[] = [...Bd.stated].map((k) => {
    const [a, b] = k.split(",").map(Number);
    return {
      name: `${op}:crease.${Bd.names[a]}.${Bd.names[b]}`,
      kind: "crease",
      points: [P[a], P[b]],
    };
  });
  const landmarks: Landmark[] = Bd.names.map((n, i) => ({ name: n, at: P[i] }));
  const nVis = faces.filter(
    (f) => f.kind === "visible" || f.kind === "stated",
  ).length;
  const nMir = faces.filter((f) => f.kind === "mirror").length;
  const nClose = faces.filter((f) => f.kind === "close").length;
  return {
    mesh,
    lines,
    landmarks,
    report: [
      `facets ${op}: closed and valid, ${faces.length} faces (${nVis} stated or seen, ${nMir} mirrored, ${nClose} closing ${nLoops} open loop${nLoops === 1 ? "" : "s"}), volume ${+vol.toFixed(4)} m3, ${mesh.triangles.length / 3} triangles.`,
      ...Bd.report,
      ...closing,
      `regions: ${regionNames
        .map((n) => n.slice(op.length + 1))
        .slice(0, 24)
        .join(
          ", ",
        )}${regionNames.length > 24 ? `, and ${regionNames.length - 24} more` : ""}.`,
    ],
    structure: { kind: "facets", op, spec },
  };
}

/** For tests and replies: a body's length scale. */
export const sizeOf = (P: Vec3[]) =>
  P.reduce((m, p) => Math.max(m, ...P.map((q) => len(sub(p, q)))), 0);
