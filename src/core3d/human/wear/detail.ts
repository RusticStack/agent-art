// Construction details of a garment as real geometry: edge strips swept along an opening (collar
// stand and fall, cuff, waistband, hood rim), patches laid on the cloth (pockets, flaps, a fly's
// placket, belt loops, yokes), and seam lines (where a stated plane crosses the cloth) kept for
// the normal map. Every detail vertex follows one vertex of the piece (its anchor, its weights and
// its corrective keys), so details move with the cloth they sit on.
import type { V3 } from "../../rig/math.ts";
import { TriTree, faceNormals } from "../../rig/geom.ts";
import type { WearBody, WearDir, WearPoint } from "./body.ts";
import {
  add3,
  cross3,
  dirOf,
  dot3,
  len3,
  pointOf,
  scale3,
  sub3,
  unit3,
} from "./body.ts";
import { corner } from "./anchor.ts";

/** An edge strip along an opening: a cut's name and the strip's cross-section. */
export interface EdgeSpec {
  /** The cut (opening) the strip runs along. */
  cut: string;
  /**
   * "band" (a hem, cuff or waistband lying on the cloth at the edge), "collar" (a stand up the
   * neck and a fall folded down over it), "rim" (a rolled lip turned outward: a hood's opening).
   */
  kind: "band" | "collar" | "rim";
  /** Width of the band, or the collar's stand, metres. */
  height: number;
  /** Thickness, metres. */
  thickness: number;
  /** A collar's fall: how far it folds down over the stand, metres (default 1.4 x height). */
  fall?: number;
  /** A collar's spread: how far the fall's edge stands off the cloth, metres (default 0.4 x fall). */
  spread?: number;
}

/** A patch laid on the cloth: a pocket, a flap, a placket, a belt loop, a yoke. */
export interface PatchSpec {
  name: string;
  /** Its centre (moved onto the cloth). */
  at: WearPoint;
  /** Width and height, metres. */
  size: [number, number];
  /** Its up direction on the cloth (default "up"). */
  up?: WearDir;
  /** How far it stands off the cloth, metres (default 0.003). */
  thickness?: number;
  /** Extra stand-off along its bottom edge (a flap's lip or a filled pocket's belly), metres. */
  lip?: number;
  /** Grid cells across and down (default from the size, about 12 mm each). */
  cells?: [number, number];
}

/** A seam: where a plane through `at` facing `out` crosses the cloth (drawn in the normal map). */
export interface SeamSpec {
  name: string;
  at: WearPoint;
  out: WearDir;
  /** Only within this distance of `at`, metres (default no limit). */
  reach?: number;
}

/** Geometry added to a piece: positions, faces (indices into P), the piece vertex each follows. */
export interface Added {
  P: number[];
  T: number[];
  host: number[];
}

/** Sweeps closed profiles (points in the (u, n) plane) along a chain of frames. */
export function sweep(
  points: V3[],
  us: V3[],
  ns: V3[],
  hosts: number[],
  profile: [number, number][],
  closed: boolean,
  out: Added,
): void {
  const m = profile.length;
  const base = out.P.length / 3;
  const L = points.length;
  for (let i = 0; i < L; i++)
    for (const [a, b] of profile) {
      const q = add3(points[i], add3(scale3(us[i], a), scale3(ns[i], b)));
      out.P.push(q[0], q[1], q[2]);
      out.host.push(hosts[i]);
    }
  const id = (i: number, j: number) => base + (i % L) * m + (j % m);
  const segs = closed ? L : L - 1;
  for (let i = 0; i < segs; i++)
    for (let j = 0; j < m; j++) {
      const a = id(i, j),
        b = id(i, j + 1),
        c = id(i + 1, j),
        d = id(i + 1, j + 1);
      out.T.push(a, c, b, b, c, d);
    }
  if (!closed) {
    // caps: fans over the first and last profile
    for (let j = 1; j < m - 1; j++) {
      out.T.push(id(0, 0), id(0, j), id(0, j + 1));
      out.T.push(id(L - 1, 0), id(L - 1, j + 1), id(L - 1, j));
    }
  }
}

/** Orients a swept tube outward: flips every face if the first ring winds inward. */
function orient(out: Added, from: number, centreOf: (f: number) => V3): void {
  let s = 0;
  for (let f = from; f < out.T.length / 3; f++) {
    const a = corner(out.P, out.T[3 * f]),
      b = corner(out.P, out.T[3 * f + 1]),
      c = corner(out.P, out.T[3 * f + 2]);
    const n = cross3(sub3(b, a), sub3(c, a));
    const mid = scale3(add3(add3(a, b), c), 1 / 3);
    s += dot3(n, sub3(mid, centreOf(f)));
  }
  if (s < 0)
    for (let f = from; f < out.T.length / 3; f++) {
      const t = out.T[3 * f + 1];
      out.T[3 * f + 1] = out.T[3 * f + 2];
      out.T[3 * f + 2] = t;
    }
}

/** Chains of boundary edges (a -> b) whose ends both satisfy `on`; loops repeat no vertex. */
export function edgeChains(
  edges: [number, number][],
  on: (v: number) => boolean,
): { chain: number[]; closed: boolean }[] {
  const next = new Map<number, number>();
  const prev = new Map<number, number>();
  for (const [a, b] of edges)
    if (on(a) && on(b)) {
      next.set(a, b);
      prev.set(b, a);
    }
  const seen = new Set<number>();
  const out: { chain: number[]; closed: boolean }[] = [];
  const starts = [...next.keys()].filter((v) => !prev.has(v));
  for (const s of [...starts, ...next.keys()]) {
    if (seen.has(s)) continue;
    const c = [s];
    seen.add(s);
    let v = s;
    while (next.has(v) && !seen.has(next.get(v)!)) {
      v = next.get(v)!;
      c.push(v);
      seen.add(v);
    }
    if (c.length > 1) out.push({ chain: c, closed: next.get(v) === s });
  }
  return out;
}

/** The cross-sections of an edge strip (closed polygons in (u: away from the cloth, n: out)). */
export function edgeProfiles(e: EdgeSpec): [number, number][][] {
  const h = e.height,
    t = e.thickness;
  if (e.kind === "band")
    return [
      [
        [-h, -0.3 * t],
        [-0.3 * t, -0.3 * t],
        [0.15 * t, 0.35 * t],
        [-0.2 * t, t],
        [-h + 0.4 * t, t],
        [-h - 0.2 * t, 0.35 * t],
      ],
    ];
  if (e.kind === "rim")
    return [
      [
        [-h, -0.4 * t],
        [0, -0.6 * t],
        [0.6 * t, 0.2 * t],
        [0.2 * t, 1.1 * t],
        [-0.6 * t, 1.3 * t],
        [-h, 0.8 * t],
      ],
    ];
  // collar: a stand up from the edge and a fall folded down over it, spreading out
  const f = e.fall ?? 1.4 * h;
  const s = e.spread ?? 0.4 * f;
  const stand: [number, number][] = [
    [-0.2 * h, -0.6 * t],
    [h, -0.6 * t],
    [h + 0.3 * t, 0.2 * t],
    [-0.2 * h, 0.4 * t],
  ];
  // the fall: from the stand's top (hinge) down and outward, thickness t
  const A: [number, number] = [h + 0.2 * t, 0.6 * t];
  const B: [number, number] = [h - f, s + 0.6 * t];
  const dx = B[0] - A[0],
    dy = B[1] - A[1];
  const l = Math.hypot(dx, dy) || 1;
  const px = (-dy / l) * t,
    py = (dx / l) * t;
  // the side of the fall away from the stand is outward (n positive)
  const sgn = py < 0 ? -1 : 1;
  const fall: [number, number][] = [
    A,
    [A[0] + sgn * px, A[1] + sgn * py],
    [B[0] + sgn * px, B[1] + sgn * py],
    B,
  ];
  return [stand, fall];
}

/**
 * Edge strips along the boundary chains of a cut. `P`, `F`: the piece's outer surface
 * (vertices 0..nv-1), `cutOf` per vertex, `outN` its outer normals, `outDir`: the cut's out
 * direction (the side away from the cloth).
 */
export function edgeStrips(
  P: ArrayLike<number>,
  edges: [number, number][],
  outN: ArrayLike<number>,
  isOn: (v: number) => boolean,
  outDir: V3,
  spec: EdgeSpec,
  out: Added,
): number {
  let made = 0;
  for (const { chain, closed } of edgeChains(edges, isOn)) {
    if (chain.length < 3) continue;
    let pts = chain.map((v) => corner(P, v));
    const L = pts.length;
    // the edge of a faceted shell zigzags: calm the line (ends of an open run stay)
    for (let r = 0; r < 3; r++) {
      const c = pts.map((x) => [...x] as V3);
      pts = c.map((x, i) => {
        if (!closed && (i === 0 || i === L - 1)) return x;
        const a = c[(i - 1 + L) % L],
          b = c[(i + 1) % L];
        return scale3(add3(add3(a, b), scale3(x, 2)), 0.25);
      });
    }
    const us: V3[] = [],
      ns: V3[] = [];
    for (let i = 0; i < L; i++) {
      const a = pts[closed ? (i - 1 + L) % L : Math.max(0, i - 1)];
      const b = pts[closed ? (i + 1) % L : Math.min(L - 1, i + 1)];
      const t = unit3(sub3(b, a));
      const n0 = corner(outN, chain[i]);
      const n = unit3(sub3(n0, scale3(t, dot3(n0, t))));
      let u = unit3(cross3(n, t));
      if (dot3(u, outDir) < 0) u = scale3(u, -1);
      us.push(u);
      ns.push(n);
    }
    // a few rounds of calming the frames (a chain of facets turns in steps)
    for (let r = 0; r < 2; r++)
      for (const arr of [us, ns]) {
        const c = arr.map((x) => [...x] as V3);
        for (let i = 0; i < L; i++) {
          const a = c[closed ? (i - 1 + L) % L : Math.max(0, i - 1)];
          const b = c[closed ? (i + 1) % L : Math.min(L - 1, i + 1)];
          arr[i] = unit3(add3(add3(a, b), scale3(c[i], 2)));
        }
      }
    for (const prof of edgeProfiles(spec)) {
      const from = out.T.length / 3;
      const vbase = out.P.length / 3;
      sweep(pts, us, ns, chain, prof, closed, out);
      const m = prof.length;
      const cx = prof.reduce((s, p) => s + p[0], 0) / m;
      const cy = prof.reduce((s, p) => s + p[1], 0) / m;
      orient(out, from, (f) => {
        const v = out.T[3 * f] - vbase;
        const i = Math.floor(v / m);
        return add3(pts[i], add3(scale3(us[i], cx), scale3(ns[i], cy)));
      });
    }
    made++;
  }
  return made;
}

/** A surface to lay patches on: its tree, face normals and the piece vertex nearest each corner. */
export interface LaySurface {
  P: ArrayLike<number>;
  T: Uint32Array;
  tree: TriTree;
  fn: Float64Array;
  /** Per vertex of the surface: the piece vertex it follows. */
  host: ArrayLike<number>;
}

export function laySurface(
  P: ArrayLike<number>,
  T: Uint32Array,
  host: ArrayLike<number>,
): LaySurface {
  const m = { positions: P, triangles: T };
  return { P, T, tree: new TriTree(m), fn: faceNormals(m), host };
}

/** A patch: a slab laid on the surface, standing off by its thickness, sides closed. */
export function patch(
  body: WearBody,
  s: LaySurface,
  spec: PatchSpec,
  out: Added,
): string {
  const [w, h] = spec.size;
  const t = spec.thickness ?? 0.003;
  const lip = spec.lip ?? 0;
  const nx = spec.cells?.[0] ?? Math.max(2, Math.round(w / 0.012));
  const ny = spec.cells?.[1] ?? Math.max(2, Math.round(h / 0.012));
  const c0 = pointOf(body, spec.at);
  const hit0 = s.tree.closest(c0, 0.5);
  if (hit0.tri < 0)
    throw new Error(
      `wear patch ${spec.name}: no cloth within 0.5 m of its point; move "at" onto the piece`,
    );
  const n0: V3 = [
    s.fn[3 * hit0.tri],
    s.fn[3 * hit0.tri + 1],
    s.fn[3 * hit0.tri + 2],
  ];
  const up0 = dirOf(body, spec.up ?? "up");
  let u = sub3(up0, scale3(n0, dot3(up0, n0)));
  if (len3(u) < 1e-6) u = [0, 0, 1];
  u = unit3(u);
  const r = unit3(cross3(u, n0));
  const base = out.P.length / 3;
  const top: number[][] = [],
    bot: number[][] = [];
  for (let j = 0; j <= ny; j++) {
    top.push([]);
    bot.push([]);
    for (let i = 0; i <= nx; i++) {
      const x = (i / nx - 0.5) * w,
        y = (j / ny - 0.5) * h;
      let q = add3(hit0.point, add3(scale3(r, x), scale3(u, y)));
      // onto the surface (twice: the cloth curves)
      let c = s.tree.closest(q, 0.3);
      for (let k = 0; k < 2 && c.tri >= 0; k++) {
        const nn: V3 = [
          s.fn[3 * c.tri],
          s.fn[3 * c.tri + 1],
          s.fn[3 * c.tri + 2],
        ];
        q = add3(c.point, scale3(nn, 0));
        c = s.tree.closest(q, 0.3);
      }
      const nn: V3 =
        c.tri >= 0
          ? [s.fn[3 * c.tri], s.fn[3 * c.tri + 1], s.fn[3 * c.tri + 2]]
          : n0;
      const p = c.tri >= 0 ? c.point : q;
      let hv = 0;
      if (c.tri >= 0) {
        let best = -1;
        for (let k = 0; k < 3; k++)
          if (best < 0 || c.bary[k] > c.bary[best]) best = k;
        hv = s.host[s.T[3 * c.tri + best]];
      }
      // stand-off: the thickness, plus the lip toward the bottom edge
      const edge = Math.min(i, nx - i, j, ny - j) === 0;
      const lift = (edge ? 0.55 : 1) * t + lip * (1 - j / ny) ** 2;
      const a = add3(p, scale3(nn, 0.0012));
      const b = add3(p, scale3(nn, 0.0012 + lift));
      bot[j].push(out.P.length / 3);
      out.P.push(a[0], a[1], a[2]);
      out.host.push(hv);
      top[j].push(out.P.length / 3);
      out.P.push(b[0], b[1], b[2]);
      out.host.push(hv);
    }
  }
  const from = out.T.length / 3;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      out.T.push(top[j][i], top[j][i + 1], top[j + 1][i + 1]);
      out.T.push(top[j][i], top[j + 1][i + 1], top[j + 1][i]);
      out.T.push(bot[j][i], bot[j + 1][i + 1], bot[j][i + 1]);
      out.T.push(bot[j][i], bot[j + 1][i], bot[j + 1][i + 1]);
    }
  // sides round the border
  const ring: [number, number][] = [];
  for (let i = 0; i < nx; i++) ring.push([0, i]);
  for (let j = 0; j < ny; j++) ring.push([j, nx]);
  for (let i = nx; i > 0; i--) ring.push([ny, i]);
  for (let j = ny; j > 0; j--) ring.push([j, 0]);
  for (let k = 0; k < ring.length; k++) {
    const [j0, i0] = ring[k],
      [j1, i1] = ring[(k + 1) % ring.length];
    out.T.push(bot[j0][i0], bot[j1][i1], top[j1][i1]);
    out.T.push(bot[j0][i0], top[j1][i1], top[j0][i0]);
  }
  // the top must face out of the cloth
  const f0 = from;
  const a = corner(out.P, out.T[3 * f0]),
    b = corner(out.P, out.T[3 * f0 + 1]),
    c = corner(out.P, out.T[3 * f0 + 2]);
  if (dot3(cross3(sub3(b, a), sub3(c, a)), n0) < 0)
    for (let f = from; f < out.T.length / 3; f++) {
      const x = out.T[3 * f + 1];
      out.T[3 * f + 1] = out.T[3 * f + 2];
      out.T[3 * f + 2] = x;
    }
  return `${spec.name} ${Math.round(w * 1000)} x ${Math.round(h * 1000)} mm, ${(out.P.length / 3 - base) / 2} points`;
}

/** Seam segments: where the plane crosses each face (6 numbers per segment, face per segment). */
export function seamLines(
  body: WearBody,
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  faces: (f: number) => boolean,
  spec: SeamSpec,
): { face: number[]; seg: number[] } {
  const o = pointOf(body, spec.at);
  const n = dirOf(body, spec.out);
  const face: number[] = [],
    seg: number[] = [];
  for (let f = 0; f < T.length / 3; f++) {
    if (!faces(f)) continue;
    const c = [0, 1, 2].map((k) => corner(P, T[3 * f + k]));
    if (
      spec.reach !== undefined &&
      c.every((q) => len3(sub3(q, o)) > spec.reach!)
    )
      continue;
    const d = c.map((q) => dot3(sub3(q, o), n));
    const pts: V3[] = [];
    for (let k = 0; k < 3; k++) {
      const a = d[k],
        b = d[(k + 1) % 3];
      if ((a < 0 && b >= 0) || (a >= 0 && b < 0)) {
        const s = a / (a - b);
        pts.push(add3(c[k], scale3(sub3(c[(k + 1) % 3], c[k]), s)));
      }
    }
    if (pts.length === 2) {
      face.push(f);
      seg.push(...pts[0], ...pts[1]);
    }
  }
  return { face, seg };
}
