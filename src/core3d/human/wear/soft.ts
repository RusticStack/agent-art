// Soft wearables (cloth, leather, straps): a shell fitted to named body regions.
//
// The statement names the regions it covers and the openings as stated cuts (a plane through a
// landmark or a bone point, `out` the way out of the garment, optionally only within some
// regions, optionally with a rolled band along the edge). The covered body surface is split to
// the stated facet size, cut cleanly along each opening, and lifted off the body by a clearance
// field (a base clearance and zones near points or over regions, plus what the layers under it
// take). Stiffness lets the cloth bridge hollows instead of following every dip (the body is
// never entered). Folds are stated: hang folds below a point, compression rings round a bend, a
// cinch at a belt line. A hang carries the cloth on below an opening, straight down from the
// widest point above (a stated simple drape, not a simulation). Every piece is closed: an outer
// and an inner surface joined by a rim along each opening, so no edge is paper thin.
//
// Every vertex is stated in body coordinates (anchors.ts): the same piece rebuilds on any person
// of the same base; weights and the body's correctives are carried over from the anchors.

import type { V3 } from "../../rig/math.ts";
import type { Weights } from "../../rig/weights.ts";
import { INFLUENCES, packWeights } from "../../rig/weights.ts";
import { TriTree, faceNormals } from "../../rig/geom.ts";
import { crossPairs } from "./cross.ts";
import type { Corrective } from "../../rig/corrective.ts";
import type { WearBody, WearDir, WearPoint } from "./body.ts";
import {
  add3,
  dirOf,
  dot3,
  leafSet,
  len3,
  pointOf,
  scale3,
  sub3,
  unit3,
  cross3,
} from "./body.ts";
import type { SettleSpec } from "./drape.ts";
import { evenFacets, fillHollows, settle, smoothShell } from "./drape.ts";
import type { SoleSpec } from "./sole.ts";
import { soleFor } from "./sole.ts";
import type { Added, EdgeSpec, PatchSpec, SeamSpec } from "./detail.ts";
import { edgeStrips, laySurface, patch, seamLines } from "./detail.ts";
import type { Anchors } from "./anchor.ts";
import {
  anchorNormal,
  anchorPoint,
  atAnchors,
  baryIn,
  corner,
  makeAnchors,
  toLocal,
} from "./anchor.ts";

export type Layer = "under" | "mid" | "outer" | "gear";
export const LAYERS: readonly Layer[] = ["under", "mid", "outer", "gear"];

/** An opening: a plane through `at`, `out` the way out of the garment there. */
export interface CutSpec {
  name: string;
  at: WearPoint;
  out: WearDir;
  /** Only body faces of these regions are cut (default every face of the piece). */
  within?: string[];
  /** A rolled band along this edge: `width` metres in from it, `roll` metres thicker. */
  band?: { width: number; roll: number };
}

/** A clearance zone: near a point (with a falloff radius) or over regions. */
export interface ZoneSpec {
  clearance: number;
  near?: WearPoint;
  radius?: number;
  region?: string[];
}

export type FoldSpec =
  | {
      kind: "hang";
      /** Folds fall below this point. */
      from: WearPoint;
      count: number;
      depth: number;
      length: number;
      /** Width the folds spread over across the body, metres. */
      width: number;
    }
  | {
      kind: "compress";
      /** Bunched rings round a bend (elbow, knee). */
      at: WearPoint;
      axis: WearDir;
      count: number;
      depth: number;
      length: number;
    }
  | {
      kind: "cinch";
      /** A belt line: the cloth pulled in along a band, pleats above and below. */
      at: WearPoint;
      axis: WearDir;
      width: number;
      pull: number;
      count: number;
      depth: number;
    }
  | {
      kind: "bulge";
      /** A soft bump (a pocket's fill, a hood's peak): `depth` out within `radius`. */
      at: WearPoint;
      radius: number;
      depth: number;
      /** "round" (default) or "point" (a peak: falls off in a straight line). */
      shape?: "round" | "point";
    }
  | {
      kind: "pull";
      /** Pull folds: ridges radiating from a stress point toward `to` (a crotch, an armpit, a button). */
      at: WearPoint;
      to: WearPoint;
      count: number;
      depth: number;
      /** Spread of the fan, degrees each side of the line (default 30). */
      spread?: number;
    };

/** Cloth carried on below an opening, falling straight from the widest point above. */
export interface HangSpec {
  /** The opening (cut name) the cloth hangs from. */
  from: string;
  /** Hem height: the height of this point. */
  to: WearPoint;
  /** Regions the falling cloth must clear (default torso and both legs). */
  catch?: string[];
  clearance?: number;
  /** Outward spread per metre of drop (default 0.08). */
  flare?: number;
  folds?: { count: number; depth: number };
  /** Share of the body below the cloth follows when it moves (0: the cloth moves with its top). */
  follow?: number;
  /** Plan centre of the fall (default the hips bone head). */
  centre?: WearPoint;
}

/** A fall: cloth over `region` hangs from its widest point above along `axis`. */
export interface FallSpec {
  region: string[];
  /** A point on the fall's line (default the middle of the region's covered vertices). */
  centre?: WearPoint;
  /** The line's direction, pointing up (default "up"). */
  axis?: WearDir;
  /** Inward slope allowed per metre of drop (default 0.12). */
  taper?: number;
  /** Half-width of the sector a point looks up through, degrees (default 10). */
  sector?: number;
}

/** A panel of the piece for paint: faces on the far side of a plane, or over regions. */
export interface PanelSpec {
  name: string;
  region?: string[];
  at?: WearPoint;
  out?: WearDir;
}

export interface SoftSpec {
  name: string;
  kind: "soft";
  layer: Layer;
  regions: string[];
  cuts: CutSpec[];
  clearance: number;
  zones?: ZoneSpec[];
  thickness: number;
  /** Target facet edge, metres (default 0.035). */
  facet?: number;
  /** 0 follows every dip of the body, 1 bridges hollows (default 0.35). */
  stiffness?: number;
  folds?: FoldSpec[];
  hang?: HangSpec;
  panels?: PanelSpec[];
  /** Pieces with fewer faces than this share of the largest are dropped (default 0.02). */
  keep?: number;
  /**
   * Falls: over these regions the cloth hangs straight down from what holds it (bust, shoulder
   * blades, seat, calf) instead of following the hollows below; `taper` is how far it may come back
   * in per metre of drop (default 0.12), `axis` the fall's line (default straight down through the
   * region's middle).
   */
  fall?: FallSpec[];
  /** Smoothing passes that take the body's facets out of the shell (default 4; 0 none). */
  smooth?: number;
  /** Passes evening the piece's own facets along its surface (default 3). */
  even?: number;
  /** The settle step: the built cloth falls onto the body and layers under it (false: none). */
  drape?: SettleSpec | false;
  /** Edge strips along openings: collar, cuffs, waistband, hood rim. */
  edges?: EdgeSpec[];
  /** Patches on the cloth: pockets, flaps, plackets, belt loops. */
  patches?: PatchSpec[];
  /** Seam lines for the normal map. */
  seams?: SeamSpec[];
  /** Ridges: the surface raised along where a plane crosses it (a plate's rib, a panel line). */
  ridges?: RidgeSpec[];
  /**
   * Hollows filled over these regions: the shell only moves out until it is a calm convex form
   * (a boot's last over the toes, a mitten), `passes` rounds (default 30); it stays `room`
   * metres outside the regions' hull (default clearance plus thickness).
   */
  fill?: { region: string[]; passes?: number; room?: number };
  /** A sole built from the piece's own outline at the welt, part of the piece (a boot). */
  sole?: SoleSpec;
  /**
   * Shells per digit: every point of the cloth stays within `share` (default 0.5) of the free room
   * along its normal to the next body part (a finger's side facing the next finger, a toe), and the
   * cloth thins there, so the shells of two fingers meet in contact instead of crossing.
   */
  room?: { share?: number };
}

/** A ridge: `height` out (negative: a groove) within `width` of a plane through `at` facing `out`. */
export interface RidgeSpec {
  at: WearPoint;
  out: WearDir;
  height: number;
  width: number;
  /** Only within this distance of `at`, metres. */
  reach?: number;
}

/** Face roles of a built piece. */
export const ROLE = { outer: 0, inner: 1, rim: 2, band: 3, detail: 4 } as const;

export interface WearPiece {
  name: string;
  kind: "soft" | "rigid";
  layer: Layer;
  /** Rest positions on the body it was built for. */
  positions: Float64Array;
  triangles: Uint32Array;
  /** Per face: ROLE value. */
  role: Uint8Array;
  /** Per face: panel index into `panels`. */
  panel: Uint16Array;
  panels: string[];
  anchors: Anchors;
  /** Offsets from the anchors in their frames (rebuilds the piece on another person). */
  local: Float64Array;
  weights: Weights;
  correctives: Corrective[];
  /** The bone a rigid piece is bound to. */
  bone?: string;
  /** A soft shell's outer vertex count N: outer 0..N-1, inner N..2N-1 (pairs), details after. */
  shell?: number;
  /** Per vertex: the vertex it moves with in a fix (details follow the cloth; -1 itself). */
  follow?: Int32Array;
  /** Seam lines (face per segment, 6 numbers per segment), for the normal map. */
  seams?: { name: string; face: number[]; seg: number[] }[];
  /** Measures at rest: clearance min (m), faces, vertices. */
  facts: { clearanceMin: number; faces: number; vertices: number; ms: number };
  reply: string;
}

// ------------------------------------------------------------------ working surface

interface Work {
  P: number[]; // rest positions
  tri: number[]; // anchor face per vertex
  bary: number[]; // 3 per vertex
  F: number[]; // 3 per face
  host: number[]; // body face per face
  cutOf: number[]; // per vertex: cut index it lies on (-1 none)
  band: number[]; // per vertex: 1 inside a rolled band
}

function addVertex(w: Work, body: WearBody, tri: number, b: V3): number {
  const p = anchorPoint(body.positions, body.triangles, tri, b);
  w.P.push(p[0], p[1], p[2]);
  w.tri.push(tri);
  w.bary.push(b[0], b[1], b[2]);
  w.cutOf.push(-1);
  w.band.push(0);
  return w.tri.length - 1;
}

const vp = (w: Work, v: number): V3 => [
  w.P[3 * v],
  w.P[3 * v + 1],
  w.P[3 * v + 2],
];

/** A point between two working vertices, anchored in the host face they share. */
function between(
  w: Work,
  body: WearBody,
  host: number,
  a: number,
  b: number,
  s: number,
): number {
  const pa = vp(w, a),
    pb = vp(w, b);
  const p = add3(pa, scale3(sub3(pb, pa), s));
  return addVertex(
    w,
    body,
    host,
    baryIn(body.positions, body.triangles, host, p),
  );
}

function startWork(body: WearBody, regions: string[]): Work {
  const leaves = leafSet(body, regions);
  const T = body.triangles;
  const w: Work = {
    P: [],
    tri: [],
    bary: [],
    F: [],
    host: [],
    cutOf: [],
    band: [],
  };
  const map = new Map<number, number>();
  for (let t = 0; t < T.length / 3; t++) {
    if (!leaves.has(body.leafOfFace[t])) continue;
    const ids = [0, 1, 2].map((k) => {
      const v = T[3 * t + k];
      let id = map.get(v);
      if (id === undefined) {
        const b: V3 = [0, 0, 0];
        b[k] = 1;
        id = addVertex(w, body, t, b);
        map.set(v, id);
      }
      return id;
    });
    w.F.push(...ids);
    w.host.push(t);
  }
  if (!w.F.length)
    throw new Error(`wear: regions ${regions.join(", ")} cover no body face`);
  return w;
}

function meanEdge(w: Work): number {
  let s = 0,
    n = 0;
  for (let f = 0; f < w.F.length / 3; f++)
    for (let k = 0; k < 3; k++) {
      s += len3(sub3(vp(w, w.F[3 * f + k]), vp(w, w.F[3 * f + ((k + 1) % 3)])));
      n++;
    }
  return s / (n || 1);
}

/** Splits every face in four (edge midpoints, anchored in the face's host). */
function subdivide(w: Work, body: WearBody): void {
  const mid = new Map<string, number>();
  const F = w.F,
    H = w.host;
  const nF: number[] = [],
    nH: number[] = [];
  const m = (a: number, b: number, h: number) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    let id = mid.get(key);
    if (id === undefined) {
      id = between(w, body, h, a, b, 0.5);
      if (w.cutOf[a] >= 0 && w.cutOf[a] === w.cutOf[b])
        w.cutOf[id] = w.cutOf[a];
      mid.set(key, id);
    }
    return id;
  };
  for (let f = 0; f < F.length / 3; f++) {
    const [a, b, c] = [F[3 * f], F[3 * f + 1], F[3 * f + 2]];
    const h = H[f];
    const ab = m(a, b, h),
      bc = m(b, c, h),
      ca = m(c, a, h);
    nF.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    nH.push(h, h, h, h);
  }
  w.F = nF;
  w.host = nH;
}

/** Cuts the surface by a plane: keeps where dot(p - o, n) <= 0 on faces in scope. */
function cutPlane(
  w: Work,
  body: WearBody,
  o: V3,
  n: V3,
  scope: Set<number> | null,
  ci: number,
  remove: boolean,
  shift = 0,
): void {
  const inScope = (f: number) =>
    !scope || scope.has(body.leafOfFace[w.host[f]]);
  const fv = (v: number) => dot3(sub3(vp(w, v), o), n) + shift;
  // snap vertices close to the plane onto it along a crossing edge (no slivers)
  const nv = w.tri.length;
  const edgeLen = new Float64Array(nv).fill(Infinity);
  const nbr: Map<number, number>[] = Array.from(
    { length: nv },
    () => new Map(),
  );
  for (let f = 0; f < w.F.length / 3; f++) {
    if (!inScope(f)) continue;
    for (let k = 0; k < 3; k++) {
      const a = w.F[3 * f + k],
        b = w.F[3 * f + ((k + 1) % 3)];
      const l = len3(sub3(vp(w, a), vp(w, b)));
      edgeLen[a] = Math.min(edgeLen[a], l);
      edgeLen[b] = Math.min(edgeLen[b], l);
      nbr[a].set(b, w.host[f]);
      nbr[b].set(a, w.host[f]);
    }
  }
  for (let v = 0; v < nv; v++) {
    if (!nbr[v].size) continue;
    const fa = fv(v);
    if (Math.abs(fa) < 1e-9 || Math.abs(fa) > 0.3 * edgeLen[v]) continue;
    let best = -1,
      bs = 2,
      bh = -1;
    for (const [u, h] of nbr[v]) {
      const fb = fv(u);
      if (fa * fb >= 0) continue;
      const s = fa / (fa - fb);
      if (s < bs) ((bs = s), (best = u), (bh = h));
    }
    if (best < 0) continue;
    const pa = vp(w, v),
      pb = vp(w, best);
    const p = add3(pa, scale3(sub3(pb, pa), bs));
    const b = baryIn(body.positions, body.triangles, bh, p);
    const q = anchorPoint(body.positions, body.triangles, bh, b);
    w.P[3 * v] = q[0];
    w.P[3 * v + 1] = q[1];
    w.P[3 * v + 2] = q[2];
    w.tri[v] = bh;
    w.bary.splice(3 * v, 3, b[0], b[1], b[2]);
  }
  const eps = 1e-7;
  const sign = (v: number) => {
    const x = fv(v);
    return x > eps ? 1 : x < -eps ? -1 : 0;
  };
  const cross = new Map<string, number>();
  const at = (a: number, b: number, h: number) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    let id = cross.get(key);
    if (id === undefined) {
      const fa = fv(a),
        fb = fv(b);
      id = between(w, body, h, a, b, fa / (fa - fb));
      cross.set(key, id);
    }
    return id;
  };
  const nF: number[] = [],
    nH: number[] = [];
  const push = (h: number, ...t: number[]) => {
    for (let i = 0; i < t.length; i += 3) {
      const tri = [t[i], t[i + 1], t[i + 2]];
      if (remove && tri.some((v) => sign(v) > 0)) continue;
      nF.push(...tri);
      nH.push(h);
    }
  };
  for (let f = 0; f < w.F.length / 3; f++) {
    const c = [w.F[3 * f], w.F[3 * f + 1], w.F[3 * f + 2]];
    const h = w.host[f];
    if (!inScope(f)) {
      nF.push(...c);
      nH.push(h);
      continue;
    }
    const s = c.map(sign);
    const pos = s.filter((x) => x > 0).length,
      neg = s.filter((x) => x < 0).length;
    if (!pos || !neg) {
      if (remove && pos) continue;
      nF.push(...c);
      nH.push(h);
      continue;
    }
    // rotate so corner 0 is alone on its side (or is the one on the plane)
    let r = 0;
    for (let k = 0; k < 3; k++) {
      const others = [s[(k + 1) % 3], s[(k + 2) % 3]];
      if (s[k] !== 0 && others.every((x) => x === -s[k])) r = k;
      if (s[k] === 0) r = k;
    }
    const [a, b, d] = [c[r], c[(r + 1) % 3], c[(r + 2) % 3]];
    if (sign(a) === 0) {
      // the plane runs through a and across edge b-d
      const x = at(b, d, h);
      push(h, a, b, x, a, x, d);
    } else {
      const x = at(a, b, h),
        y = at(a, d, h);
      push(h, a, x, y, x, b, d, x, d, y);
    }
  }
  w.F = nF;
  w.host = nH;
  if (!remove) return;
  // only vertices of faces in scope lie on this opening (a mirrored cut at the same height on the
  // other limb is not this one)
  const mine = new Uint8Array(w.tri.length);
  for (let f = 0; f < w.F.length / 3; f++)
    if (inScope(f)) for (let k = 0; k < 3; k++) mine[w.F[3 * f + k]] = 1;
  for (let v = 0; v < w.tri.length; v++)
    if (mine[v] && Math.abs(fv(v)) < 1e-6) w.cutOf[v] = ci;
}

/** Drops vertices no face uses and small separate pieces. */
function compact(w: Work, keepShare: number): void {
  const nv = w.tri.length;
  const parent = Int32Array.from({ length: nv }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  for (let f = 0; f < w.F.length / 3; f++) {
    const a = find(w.F[3 * f]);
    parent[find(w.F[3 * f + 1])] = a;
    parent[find(w.F[3 * f + 2])] = a;
  }
  const count = new Map<number, number>();
  for (let f = 0; f < w.F.length / 3; f++) {
    const r = find(w.F[3 * f]);
    count.set(r, (count.get(r) ?? 0) + 1);
  }
  const big = Math.max(...count.values());
  const keepF: number[] = [],
    keepH: number[] = [];
  for (let f = 0; f < w.F.length / 3; f++) {
    if ((count.get(find(w.F[3 * f])) ?? 0) < keepShare * big) continue;
    // drop faces with no area
    const a = vp(w, w.F[3 * f]),
      b = vp(w, w.F[3 * f + 1]),
      c = vp(w, w.F[3 * f + 2]);
    if (len3(cross3(sub3(b, a), sub3(c, a))) < 1e-12) continue;
    keepF.push(w.F[3 * f], w.F[3 * f + 1], w.F[3 * f + 2]);
    keepH.push(w.host[f]);
  }
  const used = new Int32Array(nv).fill(-1);
  const out: Work = {
    P: [],
    tri: [],
    bary: [],
    F: [],
    host: keepH,
    cutOf: [],
    band: [],
  };
  for (const v of keepF) {
    if (used[v] >= 0) continue;
    used[v] = out.tri.length;
    out.P.push(w.P[3 * v], w.P[3 * v + 1], w.P[3 * v + 2]);
    out.tri.push(w.tri[v]);
    out.bary.push(w.bary[3 * v], w.bary[3 * v + 1], w.bary[3 * v + 2]);
    out.cutOf.push(w.cutOf[v]);
    out.band.push(w.band[v]);
  }
  out.F = keepF.map((v) => used[v]);
  Object.assign(w, out);
}

/**
 * A vertex where two openings touch (its faces form more than one fan) is split into one vertex
 * per fan, so every opening is its own loop and the rims close cleanly.
 */
function unpinch(w: Work): number {
  const nv = w.tri.length;
  const faces: number[][] = Array.from({ length: nv }, () => []);
  for (let f = 0; f < w.F.length / 3; f++)
    for (let k = 0; k < 3; k++) faces[w.F[3 * f + k]].push(f);
  let split = 0;
  for (let v = 0; v < nv; v++) {
    const fs = faces[v];
    if (fs.length < 2) continue;
    // fans: faces round v joined through an edge v-u they share
    const fan = new Map<number, number>();
    let fans = 0;
    for (const f of fs) {
      if (fan.has(f)) continue;
      const stack = [f];
      fan.set(f, fans);
      while (stack.length) {
        const g = stack.pop()!;
        const others = [0, 1, 2]
          .map((k) => w.F[3 * g + k])
          .filter((u) => u !== v);
        for (const h of fs) {
          if (fan.has(h)) continue;
          const ho = [0, 1, 2].map((k) => w.F[3 * h + k]);
          if (others.some((u) => ho.includes(u))) {
            fan.set(h, fans);
            stack.push(h);
          }
        }
      }
      fans++;
    }
    for (let k = 1; k < fans; k++) {
      const id = w.tri.length;
      w.P.push(w.P[3 * v], w.P[3 * v + 1], w.P[3 * v + 2]);
      w.tri.push(w.tri[v]);
      w.bary.push(w.bary[3 * v], w.bary[3 * v + 1], w.bary[3 * v + 2]);
      w.cutOf.push(w.cutOf[v]);
      w.band.push(w.band[v]);
      for (const f of fs)
        if (fan.get(f) === k)
          for (let j = 0; j < 3; j++)
            if (w.F[3 * f + j] === v) w.F[3 * f + j] = id;
      split++;
    }
  }
  return split;
}

/** Neighbour lists of a face list. */
export function vertexNeighbours(F: ArrayLike<number>, nv: number): number[][] {
  const s: Set<number>[] = Array.from({ length: nv }, () => new Set());
  for (let f = 0; f < F.length / 3; f++)
    for (let k = 0; k < 3; k++) {
      const a = F[3 * f + k],
        b = F[3 * f + ((k + 1) % 3)];
      s[a].add(b);
      s[b].add(a);
    }
  return s.map((x) => [...x]);
}

/** Directed boundary edges (a -> b as in their face). */
export function boundaryEdges(F: ArrayLike<number>): [number, number][] {
  const count = new Map<string, number>();
  for (let f = 0; f < F.length / 3; f++)
    for (let k = 0; k < 3; k++) {
      const a = F[3 * f + k],
        b = F[3 * f + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      count.set(key, (count.get(key) ?? 0) + 1);
    }
  const out: [number, number][] = [];
  for (let f = 0; f < F.length / 3; f++)
    for (let k = 0; k < 3; k++) {
      const a = F[3 * f + k],
        b = F[3 * f + ((k + 1) % 3)];
      if (count.get(a < b ? `${a},${b}` : `${b},${a}`) === 1) out.push([a, b]);
    }
  return out;
}

/** Vertex normals of a face list on given positions (area weighted). */
export function surfaceNormals(
  P: ArrayLike<number>,
  F: ArrayLike<number>,
  nv: number,
): Float64Array {
  const n = new Float64Array(nv * 3);
  for (let f = 0; f < F.length / 3; f++) {
    const a = F[3 * f],
      b = F[3 * f + 1],
      c = F[3 * f + 2];
    const fn = cross3(
      sub3(corner(P, b), corner(P, a)),
      sub3(corner(P, c), corner(P, a)),
    );
    for (const v of [a, b, c])
      for (let k = 0; k < 3; k++) n[3 * v + k] += fn[k];
  }
  for (let v = 0; v < nv; v++) {
    const l = Math.hypot(n[3 * v], n[3 * v + 1], n[3 * v + 2]) || 1;
    for (let k = 0; k < 3; k++) n[3 * v + k] /= l;
  }
  return n;
}

const smoothstep = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
/** A triangle wave 0..1..0 with period 1 (sharp ridges: faceted folds). */
const tri01 = (x: number) => 1 - Math.abs(2 * (x - Math.floor(x)) - 1);

/** Signed distance of a point to the body (closest point, sign by its face normal). */
export function bodyDistance(
  body: WearBody,
  p: V3,
): { d: number; n: V3; tri: number } {
  const c = body.tree.closest(p, 0.5);
  if (c.tri < 0) return { d: 1, n: [0, 1, 0], tri: -1 };
  const fn: V3 = [
    body.faceNormals[3 * c.tri],
    body.faceNormals[3 * c.tri + 1],
    body.faceNormals[3 * c.tri + 2],
  ];
  const d = sub3(p, c.point);
  // the side by the smooth normal at the closest point (thin parts judged by both faces)
  const vn = anchorPoint(body.normals, body.triangles, c.tri, c.bary);
  const s = dot3(d, len3(vn) > 1e-9 ? vn : fn) >= 0 ? 1 : -1;
  return {
    d: s * len3(d),
    n: len3(d) > 1e-9 ? scale3(unit3(d), s) : fn,
    tri: c.tri,
  };
}

/**
 * Per body vertex: how far the layers under a new piece stand off the body (metres). Built
 * from the lower pieces' outer surfaces (each outer vertex marks the body face it is closest
 * to), then grown one ring so the edges of a lower piece are covered too.
 */
export function occupancy(body: WearBody, under: WearPiece[]): Float64Array {
  const nv = body.positions.length / 3;
  const occ = new Float64Array(nv);
  const T = body.triangles;
  for (const p of under) {
    const out = new Uint8Array(p.positions.length / 3);
    for (let f = 0; f < p.role.length; f++)
      if (p.role[f] !== ROLE.inner)
        for (let k = 0; k < 3; k++) out[p.triangles[3 * f + k]] = 1;
    for (let v = 0; v < out.length; v++) {
      if (!out[v]) continue;
      const q = corner(p.positions, v);
      const c = body.tree.closest(q, 0.4);
      if (c.tri < 0) continue;
      const d = len3(sub3(q, c.point));
      for (let k = 0; k < 3; k++) {
        const u = T[3 * c.tri + k];
        occ[u] = Math.max(occ[u], d);
      }
    }
  }
  const nb = body.mesh ? vertexNeighbours(T, nv) : [];
  const grown = Float64Array.from(occ);
  for (let v = 0; v < nv; v++)
    for (const u of nb[v]) grown[v] = Math.max(grown[v], occ[u] * 0.85);
  return grown;
}

/** Builds a soft piece on a body. `under`: pieces already on the body below it. */
export function buildSoft(
  body: WearBody,
  spec: SoftSpec,
  under: WearPiece[] = [],
): WearPiece {
  const t0 = performance.now();
  if (!(spec.thickness > 0))
    throw new Error(
      `wear ${spec.name}: thickness must be above 0 m, e.g. 0.004`,
    );
  if (!(spec.clearance >= 0))
    throw new Error(
      `wear ${spec.name}: clearance must be 0 m or more, e.g. 0.006`,
    );
  const w = startWork(body, spec.regions);
  const facet = spec.facet ?? 0.025;
  const levels = Math.max(
    0,
    Math.min(3, Math.round(Math.log2(meanEdge(w) / facet) + 0.35)),
  );
  for (let i = 0; i < levels; i++) subdivide(w, body);
  // cuts: openings, then the inner line of each rolled band
  spec.cuts.forEach((c, ci) => {
    const o = pointOf(body, c.at);
    const n = dirOf(body, c.out);
    const scope = c.within ? leafSet(body, c.within) : null;
    cutPlane(w, body, o, n, scope, ci, true);
  });
  compact(w, spec.keep ?? 0.02);
  spec.cuts.forEach((c, ci) => {
    if (!c.band) return;
    const o = pointOf(body, c.at);
    const n = dirOf(body, c.out);
    const scope = c.within ? leafSet(body, c.within) : null;
    cutPlane(w, body, o, n, scope, ci, false, c.band.width);
    for (let v = 0; v < w.tri.length; v++) {
      const f = dot3(sub3(vp(w, v), o), n);
      if (
        f > -c.band.width - 1e-6 &&
        f < 1e-6 &&
        (!scope || scope.has(body.leafOfFace[w.tri[v]]))
      )
        w.band[v] = 1;
    }
  });
  compact(w, spec.keep ?? 0.02);
  unpinch(w);
  const nv = w.tri.length;
  const anchors = makeAnchors(nv);
  anchors.tri.set(w.tri);
  anchors.bary.set(w.bary);
  // clearance field
  const occ = occupancy(body, under);
  const occAt = atAnchors(body.triangles, anchors, occ, 1);
  const clear = new Float64Array(nv).fill(spec.clearance);
  for (const z of spec.zones ?? []) {
    if (z.region) {
      const leaves = leafSet(body, z.region);
      for (let v = 0; v < nv; v++)
        if (leaves.has(body.leafOfFace[w.tri[v]])) clear[v] = z.clearance;
    }
    if (z.near) {
      const c = pointOf(body, z.near);
      const r = z.radius ?? 0.1;
      for (let v = 0; v < nv; v++) {
        const s = 1 - smoothstep(len3(sub3(vp(w, v), c)) / r);
        clear[v] = clear[v] * (1 - s) + z.clearance * s;
      }
    }
  }
  const nb = vertexNeighbours(w.F, nv);
  // region zones meet softly: two passes of neighbour averaging
  for (let it = 0; it < 2; it++) {
    const c2 = Float64Array.from(clear);
    for (let v = 0; v < nv; v++) {
      let s = clear[v];
      for (const u of nb[v]) s += clear[u];
      c2[v] = s / (nb[v].length + 1);
    }
    clear.set(c2);
  }
  const need = new Float64Array(nv);
  const P = new Float64Array(nv * 3);
  for (let v = 0; v < nv; v++) {
    need[v] = occAt[v] + clear[v] + spec.thickness;
    const base = anchorPoint(
      body.positions,
      body.triangles,
      w.tri[v],
      w.bary,
      3 * v,
    );
    const n = anchorNormal(
      body.normals,
      body.triangles,
      w.tri[v],
      w.bary,
      3 * v,
    );
    for (let k = 0; k < 3; k++) P[3 * v + k] = base[k] + n[k] * need[v];
  }
  const onEdge = new Uint8Array(nv);
  const edges = boundaryEdges(w.F);
  const edgeNb: number[][] = Array.from({ length: nv }, () => []);
  for (const [a, b] of edges) {
    onEdge[a] = onEdge[b] = 1;
    edgeNb[a].push(b);
    edgeNb[b].push(a);
  }
  const keepOut = (floor: number) => {
    for (let v = 0; v < nv; v++) {
      const q = corner(P, v);
      const r = bodyDistance(body, q);
      const want = occAt[v] + Math.max(0, clear[v] * floor) + spec.thickness;
      if (r.d < want)
        for (let k = 0; k < 3; k++) P[3 * v + k] += r.n[k] * (want - r.d);
    }
  };
  // body corners standing up between the cloth's corners (a shoulder point, a nipple) push the
  // faces over them out, so no body point is within the clearance of the outer side
  const regionLeaves = leafSet(body, spec.regions);
  const coverPoke = (floor: number) => {
    for (let it = 0; it < 3; it++) {
      const tree = new TriTree({
        positions: P,
        triangles: Uint32Array.from(w.F),
      });
      const fnm = faceNormals({
        positions: P,
        triangles: Uint32Array.from(w.F),
      });
      let moved = 0;
      for (let u = 0; u < body.positions.length / 3; u++) {
        if (!regionLeaves.has(body.leafOfVertex[u])) continue;
        const q = corner(body.positions, u);
        const c = tree.closest(q, 0.06);
        if (c.tri < 0) continue;
        const n: V3 = [fnm[3 * c.tri], fnm[3 * c.tri + 1], fnm[3 * c.tri + 2]];
        // only body points under the cloth: the cloth faces the way the body does there (a nose
        // beside a hood's opening is not under it)
        const bn = corner(body.normals, u);
        if (dot3(bn, n) < 0.6) continue;
        const below = dot3(sub3(c.point, q), n); // how far the cloth's outside is above the body point
        const lateral = len3(sub3(sub3(c.point, q), scale3(n, below)));
        if (lateral > 0.01) continue; // beyond an opening's edge, not under the cloth
        const vs = [w.F[3 * c.tri], w.F[3 * c.tri + 1], w.F[3 * c.tri + 2]];
        const want =
          Math.min(...vs.map((v) => occAt[v] + clear[v] * floor)) +
          spec.thickness;
        if (below >= want || below < -0.03) continue;
        const push = want - below;
        for (let k = 0; k < 3; k++) {
          const s = Math.min(1, c.bary[k] * 1.5);
          for (let j = 0; j < 3; j++) P[3 * vs[k] + j] += n[j] * push * s;
        }
        moved++;
      }
      if (!moved) break;
    }
  };
  coverPoke(1);
  // stiffness: the cloth bridges hollows (never into the body)
  const iters = Math.round((spec.stiffness ?? 0.35) * 14);
  for (let it = 0; it < iters; it++) {
    const Q = Float64Array.from(P);
    for (let v = 0; v < nv; v++) {
      const list = onEdge[v] ? edgeNb[v] : nb[v];
      if (!list.length) continue;
      const m: V3 = [0, 0, 0];
      for (const u of list)
        for (let k = 0; k < 3; k++) m[k] += P[3 * u + k] / list.length;
      for (let k = 0; k < 3; k++)
        Q[3 * v + k] = 0.5 * P[3 * v + k] + 0.5 * m[k];
    }
    P.set(Q);
    keepOut(1);
  }
  coverPoke(1);
  // the piece's own form: the body's facets smoothed out, its own triangles evened
  const smoothN = spec.smooth ?? 4;
  if (smoothN > 0)
    smoothShell(P, w.F, nv, smoothN, new Uint8Array(nv), () => keepOut(1), nb);
  // falls: cloth hangs straight from what holds it, bridging the hollows below
  for (const fa of spec.fall ?? []) {
    const leaves = leafSet(body, fa.region);
    const ids: number[] = [];
    for (let v = 0; v < nv; v++)
      if (leaves.has(body.leafOfFace[w.tri[v]])) ids.push(v);
    if (!ids.length) continue;
    const up = dirOf(body, fa.axis ?? "up");
    let c: V3;
    if (fa.centre) c = pointOf(body, fa.centre);
    else {
      c = [0, 0, 0];
      for (const v of ids) c = add3(c, scale3(corner(P, v), 1 / ids.length));
    }
    const ref = unit3(
      cross3(up, Math.abs(up[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]),
    );
    const ref2 = cross3(up, ref);
    const taper = fa.taper ?? 0.12;
    const sector = ((fa.sector ?? 10) * Math.PI) / 180;
    const cyl = ids.map((v) => {
      const d = sub3(corner(P, v), c);
      const h = dot3(d, up);
      const rad = sub3(d, scale3(up, h));
      return {
        v,
        h,
        r: len3(rad),
        a: Math.atan2(dot3(rad, ref2), dot3(rad, ref)),
      };
    });
    // from the top down: each point is at least as far out as the points above it in its sector
    cyl.sort((x, y) => y.h - x.h);
    for (let i = 0; i < cyl.length; i++) {
      const p = cyl[i];
      let need = 0;
      for (let j = 0; j < i; j++) {
        const q = cyl[j];
        let da = Math.abs(q.a - p.a);
        if (da > Math.PI) da = 2 * Math.PI - da;
        if (da > sector) continue;
        need = Math.max(need, q.r * Math.cos(da) - taper * (q.h - p.h));
      }
      if (need > p.r && p.r > 1e-6) {
        const d = sub3(corner(P, p.v), c);
        const rad = sub3(d, scale3(up, p.h));
        const s = (need - p.r) / p.r;
        for (let k = 0; k < 3; k++) P[3 * p.v + k] += rad[k] * s;
        p.r = need;
      }
    }
  }
  const evenN = spec.even ?? 3;
  if (evenN > 0) {
    evenFacets(P, w.F, nv, evenN, onEdge, nb);
    keepOut(1);
  }
  // folds along the surface normal
  const sn = surfaceNormals(P, w.F, nv);
  const disp = new Float64Array(nv);
  for (const fo of spec.folds ?? []) {
    if (fo.kind === "hang") {
      const c = pointOf(body, fo.from);
      for (let v = 0; v < nv; v++) {
        const q = corner(P, v);
        const below = c[1] - q[1];
        if (below <= 0 || below > fo.length) continue;
        const across = Math.atan2(q[0] - c[0], q[2] - c[2]);
        const lateral = len3([q[0] - c[0], 0, q[2] - c[2]]);
        const spread =
          1 - smoothstep(Math.abs(lateral * Math.sin(across)) / (fo.width / 2));
        const g =
          smoothstep(below / (0.3 * fo.length)) *
          (1 - smoothstep((below - 0.6 * fo.length) / (0.4 * fo.length)));
        const phase =
          ((q[0] - c[0]) / fo.width) * fo.count + 0.15 * Math.sin(below * 9);
        disp[v] += fo.depth * g * spread * tri01(phase);
      }
    } else if (fo.kind === "compress") {
      const c = pointOf(body, fo.at);
      const ax = dirOf(body, fo.axis);
      for (let v = 0; v < nv; v++) {
        const d = sub3(corner(P, v), c);
        const along = dot3(d, ax);
        if (Math.abs(along) > fo.length / 2) continue;
        const radial = unit3(sub3(d, scale3(ax, along)));
        const ref = unit3(
          cross3(ax, Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]),
        );
        const ang = Math.atan2(
          dot3(cross3(ref, radial), ax),
          dot3(ref, radial),
        );
        const g = 1 - smoothstep(Math.abs(along) / (fo.length / 2));
        const phase = (along / fo.length) * fo.count + 0.18 * Math.sin(3 * ang);
        disp[v] += fo.depth * g * tri01(phase);
      }
    } else if (fo.kind === "cinch") {
      const c = pointOf(body, fo.at);
      const ax = dirOf(body, fo.axis);
      for (let v = 0; v < nv; v++) {
        const d = sub3(corner(P, v), c);
        const along = dot3(d, ax);
        const band = 1 - smoothstep(Math.abs(along) / (fo.width / 2));
        disp[v] -= fo.pull * band;
        const reach = Math.abs(along) - fo.width / 2;
        if (reach > 0 && reach < 0.12) {
          const radial = unit3(sub3(d, scale3(ax, along)));
          const ang = Math.atan2(radial[0], radial[2]);
          disp[v] +=
            fo.depth *
            (1 - reach / 0.12) *
            tri01((ang / (2 * Math.PI)) * fo.count);
        }
      }
    } else if (fo.kind === "bulge") {
      const c = pointOf(body, fo.at);
      for (let v = 0; v < nv; v++) {
        const x = len3(sub3(corner(P, v), c)) / fo.radius;
        const s = fo.shape === "point" ? Math.max(0, 1 - x) : 1 - smoothstep(x);
        disp[v] += fo.depth * s;
      }
    } else if (fo.kind === "pull") {
      const c = pointOf(body, fo.at);
      const to = pointOf(body, fo.to);
      const L = len3(sub3(to, c)) || 1e-6;
      const ax = scale3(sub3(to, c), 1 / L);
      const spread = ((fo.spread ?? 30) * Math.PI) / 180;
      for (let v = 0; v < nv; v++) {
        const rel = sub3(corner(P, v), c);
        const along = dot3(rel, ax);
        if (along <= 0 || along > L) continue;
        const side = unit3(cross3(ax, corner(sn, v)));
        const ang = Math.atan2(dot3(rel, side), along);
        if (Math.abs(ang) > spread) continue;
        const phase = (ang / spread / 2 + 0.5) * fo.count;
        const fade =
          smoothstep(along / (0.15 * L)) *
          (1 - smoothstep((along - 0.5 * L) / (0.5 * L))) *
          (1 - smoothstep((Math.abs(ang) - 0.7 * spread) / (0.3 * spread)));
        disp[v] += fo.depth * fade * tri01(phase);
      }
    }
  }
  for (const r of spec.ridges ?? []) {
    const o = pointOf(body, r.at);
    const n = dirOf(body, r.out);
    for (let v = 0; v < nv; v++) {
      const q = corner(P, v);
      if (r.reach !== undefined && len3(sub3(q, o)) > r.reach) continue;
      const d = Math.abs(dot3(sub3(q, o), n));
      if (d < r.width / 2) disp[v] += r.height * (1 - d / (r.width / 2));
    }
  }
  for (let v = 0; v < nv; v++)
    for (let k = 0; k < 3; k++) P[3 * v + k] += sn[3 * v + k] * disp[v];
  keepOut(0.4);
  coverPoke(0.4);
  // hang: cloth carried on below an opening
  let F = w.F.slice();
  let anchorTri = Array.from(w.tri);
  let anchorBary = Array.from(w.bary);
  let band = Array.from(w.band);
  let positions = Array.from(P);
  const free: number[] = new Array(nv).fill(0);
  const hangInfo: string[] = [];
  if (spec.hang) {
    const h = spec.hang;
    const ci = spec.cuts.findIndex((c) => c.name === h.from);
    if (ci < 0)
      throw new Error(
        `wear ${spec.name}: hang from "${h.from}": no such cut; cuts are ${spec.cuts.map((c) => c.name).join(", ")}`,
      );
    const r = hangFrom(body, spec, h, ci, w, positions, edges);
    F = F.concat(r.F);
    for (let i = 0; i < r.top.length; i++) {
      const top = r.top[i];
      anchorTri.push(anchorTri[top]);
      anchorBary.push(
        anchorBary[3 * top],
        anchorBary[3 * top + 1],
        anchorBary[3 * top + 2],
      );
      band.push(r.band[i]);
      free.push(r.depth[i]);
      positions.push(r.P[3 * i], r.P[3 * i + 1], r.P[3 * i + 2]);
    }
    hangInfo.push(r.reply);
  }
  const N = anchorTri.length;
  // settle: the cloth falls onto its supports (shoulders, bust, seat, a held band) and hangs
  let settleInfo = "";
  if (spec.drape !== false) {
    const d = spec.drape ?? {};
    const held = new Uint8Array(N);
    for (const name of d.hold ?? []) {
      const ci = spec.cuts.findIndex((c) => c.name === name);
      if (ci < 0)
        throw new Error(
          `wear ${spec.name}: drape holds "${name}": no such cut; cuts are ${spec.cuts.map((c) => c.name).join(", ")}`,
        );
      const c = spec.cuts[ci];
      const o = pointOf(body, c.at);
      const n = dirOf(body, c.out);
      const reach = (c.band?.width ?? 0.01) + 0.002;
      for (let v = 0; v < nv; v++)
        if (dot3(sub3(vp(w, v), o), n) > -reach) held[v] = 1;
    }
    const want = new Float64Array(N);
    const hangClear = spec.hang?.clearance ?? 0.03;
    for (let v = 0; v < N; v++)
      want[v] =
        v < nv
          ? occAt[v] + 0.5 * clear[v] + spec.thickness
          : 0.5 * hangClear + spec.thickness;
    const arms = leafSet(body, ["left_arm", "right_arm"]);
    const PP = Float64Array.from(positions);
    const r = settle(
      body,
      PP,
      F,
      N,
      want,
      held,
      d,
      spec.hang ? (v, leaf) => v >= nv && arms.has(leaf) : null,
    );
    // calm what the settle left (small bumps), never nearer the body than wanted
    smoothShell(PP, F, N, 2, held, () => {
      for (let v = 0; v < N; v++) {
        if (held[v]) continue;
        const q = corner(PP, v);
        const b = bodyDistance(body, q);
        if (b.tri < 0 || b.d >= want[v]) continue;
        if (spec.hang && v >= nv && arms.has(body.leafOfFace[b.tri])) continue;
        for (let k = 0; k < 3; k++) PP[3 * v + k] += b.n[k] * (want[v] - b.d);
      }
    });
    positions = Array.from(PP);
    settleInfo = `settled ${d.iterations ?? 40} iterations: mean move ${(r.mean * 1000).toFixed(1)} mm, largest ${(r.moved * 1000).toFixed(1)} mm, ${r.touching} of ${N} points resting on the body, ${r.ms} ms`;
  }
  // filled hollows: over the stated regions the shell becomes a calm convex form (a last)
  if (spec.fill) {
    const leaves = leafSet(body, spec.fill.region);
    const on = new Uint8Array(N);
    for (let v = 0; v < nv; v++)
      if (leaves.has(body.leafOfFace[anchorTri[v]]) && !w.band[v]) on[v] = 1;
    const PP = Float64Array.from(positions);
    // the floor: each point stays `room` off the body (the membrane spans a slit between toes at
    // the toes' tops: once lifted, the nearest skin is the toe top under it)
    const room = spec.fill.room ?? spec.clearance + spec.thickness;
    fillHollows(PP, F, N, spec.fill.passes ?? 30, on, () => {
      for (let v = 0; v < N; v++) {
        if (!on[v]) continue;
        const b = bodyDistance(body, corner(PP, v));
        if (b.tri < 0 || b.d >= room) continue;
        for (let k = 0; k < 3; k++) PP[3 * v + k] += b.n[k] * (room - b.d);
      }
    });
    positions = Array.from(PP);
  }
  // thickness: inner surface, rolled bands thicker, rims along every opening
  const outer = Float64Array.from(positions);
  const gap = Math.max(0.001, 0.4 * spec.clearance);
  // shells per digit: the free room along each point's normal to the next body part
  const room = new Float64Array(N).fill(Infinity);
  if (spec.room) {
    const share = spec.room.share ?? 0.5;
    // the digits under the piece (fingers, thumb, toes by leaf name), each its own surface: the
    // room of a point on one digit is also the gap to the nearest other digit, whichever way
    const digitOf = (leaf: number) =>
      (body.leafNames[leaf] ?? "").match(
        /^(?:left|right)_(thumb|index|middle|ring|little|toe_\d)(?:_\d)?$/,
      )?.[1] ?? "";
    const digitFaces = new Map<string, number[]>();
    for (let t = 0; t < body.triangles.length / 3; t++) {
      const d = digitOf(body.leafOfFace[t]);
      if (!d || !regionLeaves.has(body.leafOfFace[t])) continue;
      const l = digitFaces.get(d) ?? [];
      for (let k = 0; k < 3; k++) l.push(body.triangles[3 * t + k]);
      digitFaces.set(d, l);
    }
    const digitTrees = [...digitFaces].map(([d, l]) => ({
      d,
      tree: new TriTree({
        positions: body.positions,
        triangles: Uint32Array.from(l),
      }),
    }));
    // a point on a digit: the gap to the nearest other digit; a point off the digits (the web
    // between two fingers, the knuckles): the gap to the second nearest
    if (digitTrees.length > 1)
      for (let v = 0; v < nv; v++) {
        const own = digitOf(body.leafOfFace[anchorTri[v]]);
        const b = anchorPoint(
          body.positions,
          body.triangles,
          anchorTri[v],
          anchorBary,
          3 * v,
        );
        const ds: number[] = [];
        for (const x of digitTrees) {
          if (x.d === own) continue;
          const c = x.tree.closest(b, 0.03);
          if (c.tri >= 0) ds.push(c.dist);
        }
        ds.sort((a, b2) => a - b2);
        const r = own ? ds[0] : ds[1];
        if (r !== undefined) room[v] = Math.min(room[v], r);
      }
    for (let v = 0; v < nv; v++) {
      const b = anchorPoint(
        body.positions,
        body.triangles,
        anchorTri[v],
        anchorBary,
        3 * v,
      );
      const n = anchorNormal(
        body.normals,
        body.triangles,
        anchorTri[v],
        anchorBary,
        3 * v,
      );
      const o = add3(b, scale3(n, 0.0004));
      const far = 0.03;
      if (body.tree.anyHit(o, n, far, anchorTri[v])) {
        let lo = 0,
          hi = far;
        for (let it = 0; it < 10; it++) {
          const m = (lo + hi) / 2;
          if (body.tree.anyHit(o, n, m, anchorTri[v])) hi = m;
          else lo = m;
        }
        room[v] = Math.min(room[v], lo + 0.0004);
      }
      if (room[v] === Infinity) continue;
      // no farther out than its share of the room
      const q = corner(outer, v);
      const along = dot3(sub3(q, b), n);
      const lim = share * room[v];
      if (along > lim)
        for (let k = 0; k < 3; k++) outer[3 * v + k] -= n[k] * (along - lim);
    }
  }
  const gn = surfaceNormals(outer, F, N);
  const inner = new Float64Array(N * 3);
  for (let v = 0; v < N; v++) {
    // where the room is short the cloth thins and keeps a smaller gap
    const gv = Math.max(0.0002, Math.min(gap, 0.25 * room[v]));
    const tv = Math.max(0.0003, Math.min(spec.thickness, 0.5 * room[v] - gv));
    for (let k = 0; k < 3; k++)
      inner[3 * v + k] = outer[3 * v + k] - gn[3 * v + k] * tv;
    // the inner side never comes nearer the body than the gap
    const r = bodyDistance(body, corner(inner, v));
    if (r.d < gv)
      for (let k = 0; k < 3; k++) inner[3 * v + k] += r.n[k] * (gv - r.d);
  }
  const roll = new Float64Array(N);
  spec.cuts.forEach((c) => {
    if (!c.band) return;
    for (let v = 0; v < N; v++)
      if (band[v]) roll[v] = Math.max(roll[v], c.band.roll);
  });
  for (let v = 0; v < N; v++)
    for (let k = 0; k < 3; k++) outer[3 * v + k] += gn[3 * v + k] * roll[v];
  const allEdges = boundaryEdges(F);
  const tris: number[] = [];
  const role: number[] = [];
  for (let f = 0; f < F.length / 3; f++) {
    tris.push(F[3 * f], F[3 * f + 1], F[3 * f + 2]);
    const isBand = band[F[3 * f]] && band[F[3 * f + 1]] && band[F[3 * f + 2]];
    role.push(isBand ? ROLE.band : ROLE.outer);
  }
  for (let f = 0; f < F.length / 3; f++) {
    tris.push(F[3 * f] + N, F[3 * f + 2] + N, F[3 * f + 1] + N);
    role.push(ROLE.inner);
  }
  for (const [a, b] of allEdges) {
    tris.push(b, a, a + N, b, a + N, b + N);
    role.push(ROLE.rim, ROLE.rim);
  }
  // construction details: edge strips along openings, patches on the cloth, seam lines
  const add: Added = { P: [], T: [], host: [] };
  const detailInfo: string[] = [];
  for (const e of spec.edges ?? []) {
    const ci = spec.cuts.findIndex((c) => c.name === e.cut);
    if (ci < 0)
      throw new Error(
        `wear ${spec.name}: edge on "${e.cut}": no such cut; cuts are ${spec.cuts.map((c) => c.name).join(", ")}`,
      );
    const made = edgeStrips(
      outer,
      allEdges,
      gn,
      (v) => v < nv && w.cutOf[v] === ci,
      dirOf(body, spec.cuts[ci].out),
      e,
      add,
    );
    detailInfo.push(
      `${e.kind} on ${e.cut}${made ? ` (${made} run${made > 1 ? "s" : ""})` : " (NO EDGE FOUND: the opening was cut away)"}`,
    );
  }
  if (spec.patches?.length) {
    const lay = laySurface(
      outer,
      Uint32Array.from(F),
      Int32Array.from({ length: N }, (_, i) => i),
    );
    for (const p of spec.patches) detailInfo.push(patch(body, lay, p, add));
  }
  if (spec.sole) detailInfo.push(soleFor(body, outer, N, spec.sole, add));
  const D = add.P.length / 3;
  for (let f = 0; f < add.T.length / 3; f++) {
    tris.push(
      add.T[3 * f] + 2 * N,
      add.T[3 * f + 1] + 2 * N,
      add.T[3 * f + 2] + 2 * N,
    );
    role.push(ROLE.detail);
  }
  const allP = new Float64Array(N * 6 + D * 3);
  allP.set(outer, 0);
  allP.set(inner, N * 3);
  allP.set(add.P, N * 6);
  const anchors2 = makeAnchors(2 * N + D);
  const follow = new Int32Array(2 * N + D).fill(-1);
  for (let s = 0; s < 2; s++)
    for (let v = 0; v < N; v++) {
      anchors2.tri[s * N + v] = anchorTri[v];
      for (let k = 0; k < 3; k++)
        anchors2.bary[3 * (s * N + v) + k] = anchorBary[3 * v + k];
    }
  for (let i = 0; i < D; i++) {
    const h = add.host[i];
    follow[2 * N + i] = h;
    anchors2.tri[2 * N + i] = anchorTri[h];
    for (let k = 0; k < 3; k++)
      anchors2.bary[3 * (2 * N + i) + k] = anchorBary[3 * h + k];
  }
  const triangles = Uint32Array.from(tris);
  // the inner side clear of the body: a pair (outer, inner) steps out together where the inner
  // side is nearer than the gap (the settle and the smoothing can leave a few)
  const clearInner = () => {
    for (let it = 0; it < 8; it++)
      for (let v = 0; v < N; v++) {
        const gv = Math.max(0.0002, Math.min(gap, 0.25 * room[v]));
        const r = bodyDistance(body, corner(allP, N + v));
        if (r.tri < 0 || r.d >= gv) continue;
        // out along the closest face's way, or the anchor's normal when inside (a thin ankle or
        // wrist flips the closest face from step to step)
        const dir =
          r.d < 0
            ? anchorNormal(
                body.normals,
                body.triangles,
                anchorTri[v],
                anchorBary,
                3 * v,
              )
            : r.n;
        for (const u of [v, N + v])
          for (let k = 0; k < 3; k++) allP[3 * u + k] += dir[k] * (gv - r.d);
      }
  };
  clearInner();
  const resolved = resolveRest(
    body,
    allP,
    triangles,
    N,
    anchors2,
    under,
    0.0015,
    24,
  );
  clearInner();
  const freeAll = new Float64Array(2 * N + D);
  for (let v = 0; v < N; v++) freeAll[v] = freeAll[v + N] = free[v];
  for (let i = 0; i < D; i++) freeAll[2 * N + i] = free[add.host[i]];
  const seams = (spec.seams ?? []).map((s) => ({
    name: s.name,
    ...seamLines(body, allP, triangles, (f) => role[f] === ROLE.outer, s),
  }));
  // panels
  const panels = ["main", ...(spec.panels ?? []).map((p) => p.name)];
  const panel = new Uint16Array(role.length);
  (spec.panels ?? []).forEach((p, i) => {
    const leaves = p.region ? leafSet(body, p.region) : null;
    const o = p.at ? pointOf(body, p.at) : null;
    const n = p.out ? dirOf(body, p.out) : null;
    for (let f = 0; f < role.length; f++) {
      const v = triangles[3 * f];
      if (leaves && !leaves.has(body.leafOfFace[anchors2.tri[v]])) continue;
      if (o && n) {
        const c = scale3(
          add3(
            add3(
              corner(allP, triangles[3 * f]),
              corner(allP, triangles[3 * f + 1]),
            ),
            corner(allP, triangles[3 * f + 2]),
          ),
          1 / 3,
        );
        if (dot3(sub3(c, o), n) < 0) continue;
      }
      panel[f] = i + 1;
    }
  });
  const piece = finishPiece(body, {
    name: spec.name,
    kind: "soft",
    layer: spec.layer,
    positions: allP,
    triangles,
    role: Uint8Array.from(role),
    panel,
    panels,
    anchors: anchors2,
    free: freeAll,
    follow: spec.hang?.follow ?? 0.3,
    t0,
  });
  piece.shell = N;
  piece.follow = follow;
  if (seams.length) piece.seams = seams;
  piece.reply = `${piece.reply}${settleInfo ? `\n${settleInfo}` : ""}${detailInfo.length ? `\ndetails: ${detailInfo.join("; ")}` : ""}${seams.length ? `\nseams: ${seams.map((s) => `${s.name} ${s.face.length} segments`).join(", ")}` : ""}\n${levels} split(s) of the body faces to a ${Math.round(facet * 1000)} mm facet; ${spec.cuts.length} opening(s); clearance ${Math.round(spec.clearance * 1000)} mm${spec.zones?.length ? ` with ${spec.zones.length} zone(s)` : ""}; thickness ${Math.round(spec.thickness * 1000)} mm; ${resolved ? `${resolved} face pairs still cross at rest (run fixFit)` : "no crossing at rest"}${under.length ? `; over ${under.map((u) => u.name).join(", ")}` : ""}${hangInfo.length ? `\n${hangInfo.join("\n")}` : ""}`;
  return piece;
}

/**
 * Where a face of the piece still crosses the body (or a piece under it) at rest, its corners
 * (outer and inner together) step out along the body's normal, a few times. Returns the
 * crossings left.
 */
const FOOT = /^(?:left|right)_(?:toe_[1-5]|foot)$/;

export function resolveRest(
  body: WearBody,
  P: Float64Array,
  T: Uint32Array,
  N: number,
  anchors: Anchors,
  under: WearPiece[],
  step = 0.0015,
  rounds = 10,
): number {
  let left = 0;
  // points on an open edge of the outer side (a cut rim): with no cloth beyond them to hold them
  // straight, they step out along their own skin as well as away from the other part
  const rim = new Set<number>();
  if (N) {
    const edges = new Map<number, number>();
    for (let t = 0; t < T.length; t += 3) {
      if (T[t] >= N || T[t + 1] >= N || T[t + 2] >= N) continue;
      for (let k = 0; k < 3; k++) {
        const p = T[t + k];
        const q = T[t + ((k + 1) % 3)];
        const e = Math.min(p, q) * N + Math.max(p, q);
        edges.set(e, (edges.get(e) ?? 0) + 1);
      }
    }
    for (const [e, n] of edges)
      if (n === 1) {
        rim.add(Math.floor(e / N));
        rim.add(e % N);
      }
  }
  for (let it = 0; it < rounds; it++) {
    const hit = new Set<number>();
    left = 0;
    const c = crossPairs(P, T, body.positions, body.triangles);
    left += c.count;
    for (const t of c.a) hit.add(t);
    // a face crossing the skin of another part (the next finger) steps away from that skin; one
    // crossing the skin it stands on steps out along that skin's normal
    const away = new Map<number, V3>();
    for (const [fa, fb] of c.pairs)
      for (let k = 0; k < 3; k++) {
        const v0 = T[3 * fa + k];
        const v = N && v0 < 2 * N ? v0 % N : v0;
        // only skin of another part than the one the point stands on
        if (body.leafOfFace[fb] === body.leafOfFace[anchors.tri[v0]]) continue;
        // ...and not from a point standing on the foot (the foot is under one calm last: a sideways
        // step there opens a boot's shell)
        if (FOOT.test(body.leafNames[body.leafOfFace[anchors.tri[v0]]] ?? ""))
          continue;
        const a = away.get(v) ?? [0, 0, 0];
        for (let j = 0; j < 3; j++) a[j] += body.faceNormals[3 * fb + j];
        away.set(v, a);
      }
    for (const u of under) {
      const cu = crossPairs(P, T, u.positions, u.triangles);
      left += cu.count;
      for (const t of cu.a) hit.add(t);
    }
    if (!hit.size) break;
    const move = new Set<number>();
    for (const t of hit)
      for (let k = 0; k < 3; k++) {
        const v = T[3 * t + k];
        if (N && v < 2 * N) {
          move.add(v % N);
          move.add((v % N) + N);
        } else move.add(v);
      }
    for (const v of move) {
      const a = away.get(N && v < 2 * N ? v % N : v);
      const own = anchorNormal(
        body.normals,
        body.triangles,
        anchors.tri[v],
        anchors.bary,
        3 * v,
      );
      // away from the other part; a rim point (a cut tip between two fingers) out along its own
      // skin as well, so it leaves the gap instead of swinging in it
      const n =
        a && len3(a) > 1e-9
          ? rim.has(N && v < 2 * N ? v % N : v)
            ? unit3(add3(unit3(a), own))
            : unit3(a)
          : own;
      for (let k = 0; k < 3; k++) P[3 * v + k] += n[k] * step;
    }
  }
  return left;
}

/** The cloth below an opening: rings falling to the hem, clear of the body below. */
function hangFrom(
  body: WearBody,
  spec: SoftSpec,
  h: HangSpec,
  ci: number,
  w: Work,
  P: number[],
  edges: [number, number][],
): {
  P: number[];
  F: number[];
  top: number[];
  band: number[];
  depth: number[];
  reply: string;
} {
  const on = (v: number) => w.cutOf[v] === ci;
  const next = new Map<number, number>();
  const prev = new Map<number, number>();
  for (const [a, b] of edges)
    if (on(a) && on(b)) {
      next.set(a, b);
      prev.set(b, a);
    }
  if (!next.size)
    throw new Error(
      `wear ${spec.name}: hang from "${h.from}": the opening has no edge left (another cut removed it); move the cut`,
    );
  // chains: start where no predecessor (open), else anywhere (a loop)
  const chains: number[][] = [];
  const seen = new Set<number>();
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
    const closed = next.get(v) === s;
    if (c.length > 1) chains.push(closed ? [...c, s] : c);
  }
  const centre = pointOf(body, h.centre ?? { bone: "hips" });
  const hem = pointOf(body, h.to)[1];
  const clearance = h.clearance ?? 0.03;
  const flare = h.flare ?? 0.08;
  const leaves = leafSet(body, h.catch ?? ["torso", "left_leg", "right_leg"]);
  const cat: { a: number; r: number; y: number }[] = [];
  const BP = body.positions;
  for (let v = 0; v < BP.length / 3; v++) {
    if (!leaves.has(body.leafOfVertex[v])) continue;
    const dx = BP[3 * v] - centre[0],
      dz = BP[3 * v + 2] - centre[2];
    cat.push({
      a: Math.atan2(dx, dz),
      r: Math.hypot(dx, dz),
      y: BP[3 * v + 1],
    });
  }
  const hull = (a: number, y0: number, y1: number) => {
    let r = 0;
    for (const c of cat) {
      if (c.y < y0 || c.y > y1) continue;
      let d = Math.abs(c.a - a);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if (d > 0.5) continue;
      r = Math.max(r, c.r * Math.cos(d));
    }
    return r;
  };
  const facet = spec.facet ?? 0.035;
  const outP: number[] = [],
    outF: number[] = [],
    top: number[] = [],
    band: number[] = [],
    depth: number[] = [];
  const base = w.tri.length;
  // runs of the opening broken by another opening (an armhole) are joined across the gap: the
  // cloth below the gap hangs from a free top edge
  type Col = { v: number; p: V3; src: number };
  let runs: Col[][] = chains.map((c) =>
    c.map((v) => ({ v, p: corner(P, v), src: v })),
  );
  const isLoop = (r: Col[]) => r.length > 2 && r[0].v === r[r.length - 1].v;
  for (let merged = true; merged;) {
    merged = false;
    let best: [number, number, number] | null = null;
    for (let i = 0; i < runs.length; i++)
      for (let j = 0; j < runs.length; j++) {
        if (i === j || isLoop(runs[i]) || isLoop(runs[j])) continue;
        const d = len3(sub3(runs[j][0].p, runs[i][runs[i].length - 1].p));
        if (d < 0.25 && (!best || d < best[2])) best = [i, j, d];
      }
    if (best) {
      const [i, j, d] = best;
      const A = runs[i],
        Bc = runs[j];
      const n = Math.max(0, Math.ceil(d / facet) - 1);
      const a = A[A.length - 1],
        b = Bc[0];
      const bridge: Col[] = [];
      for (let k = 1; k <= n; k++) {
        const s = k / (n + 1);
        bridge.push({
          v: -1,
          p: add3(a.p, scale3(sub3(b.p, a.p), s)),
          src: s < 0.5 ? a.src : b.src,
        });
      }
      runs = runs.filter((_, k) => k !== i && k !== j);
      runs.push([...A, ...bridge, ...Bc]);
      merged = true;
    }
  }
  let rings = 0;
  for (const run of runs) {
    const chain = run.map((c) => c.src);
    const tops = run.map((c) => c.p);
    const drop = Math.max(...tops.map((q) => q[1] - hem));
    if (drop <= facet) continue;
    const K = Math.max(2, Math.round(drop / (facet * 1.4)));
    rings = Math.max(rings, K);
    const cols = chain.length;
    const ang = tops.map((q) => Math.atan2(q[0] - centre[0], q[2] - centre[2]));
    const rad = tops.map((q) => Math.hypot(q[0] - centre[0], q[2] - centre[2]));
    const id: number[][] = Array.from({ length: K + 1 }, () => []);
    const R: number[][] = [];
    for (let i = 0; i < cols; i++) {
      if (run[i].v >= 0) id[0][i] = run[i].v;
      else {
        id[0][i] = base + top.length;
        outP.push(...run[i].p);
        top.push(run[i].src);
        band.push(1);
        depth.push(0.001);
      }
    }
    let prevR = rad.slice();
    for (let k = 1; k <= K; k++) {
      const s = k / K;
      // rows broken a little (a stated pattern, not a grid): large irregular facets
      const ys = tops.map(
        (q, i) =>
          q[1] +
          (hem - q[1]) * s +
          (k < K ? 0.3 * facet * Math.sin(i * 2.399 + k * 1.7) : 0),
      );
      // falls straight from the widest point above, spreading `flare` per metre of drop
      const r = prevR.map(
        (r0, i) =>
          Math.max(r0, hull(ang[i], ys[i] - facet, tops[i][1]) + clearance) +
          (flare * (tops[i][1] - hem)) / K,
      );
      // calm the ring: neighbour average, never inside what the body needs
      const sm = r.map((x, i) => {
        const a = r[Math.max(0, i - 1)],
          b = r[Math.min(cols - 1, i + 1)];
        return Math.max(x, (a + 2 * x + b) / 4);
      });
      prevR = sm;
      R.push(sm);
      for (let i = 0; i < cols; i++) {
        let rr = sm[i];
        if (h.folds)
          rr +=
            h.folds.depth *
            s *
            tri01((ang[i] / (2 * Math.PI)) * h.folds.count * 2);
        const isLast = k === K;
        id[k][i] = base + top.length;
        outP.push(
          centre[0] + rr * Math.sin(ang[i]),
          ys[i],
          centre[2] + rr * Math.cos(ang[i]),
        );
        top.push(chain[i]);
        band.push(isLast ? 1 : 0);
        depth.push(s);
      }
      // close the loop's seam vertex: a closed chain repeats its first vertex at the end
      if (chain[0] === chain[cols - 1]) id[k][cols - 1] = id[k][0];
    }
    for (let k = 0; k < K; k++)
      for (let i = 0; i < cols - 1; i++) {
        const a = id[k][i],
          b = id[k][i + 1],
          c = id[k + 1][i],
          d = id[k + 1][i + 1];
        // the chain runs a -> b as in the patch's face: the strip below has b -> a
        outF.push(b, a, c, b, c, d);
      }
  }
  return {
    P: outP,
    F: outF,
    top,
    band,
    depth,
    reply: `hang from ${h.from}: ${runs.length} run(s) (${chains.length} piece(s) of the opening, joined across gaps) carried down ${rings} ring(s) to the hem at ${hem.toFixed(3)} m, ${Math.round(clearance * 1000)} mm clear of ${(h.catch ?? ["torso", "left_leg", "right_leg"]).join(", ")}`,
  };
}

/**
 * Weights, correctives and local offsets from the anchors; the rest clearance; the reply.
 * `free`: per vertex 0 (on the body) to 1 (the bottom of a hang): those take `follow` of the
 * body below them, the rest from their anchor at the top.
 */
export function finishPiece(
  body: WearBody,
  a: {
    name: string;
    kind: "soft" | "rigid";
    layer: Layer;
    positions: Float64Array;
    triangles: Uint32Array;
    role: Uint8Array;
    panel: Uint16Array;
    panels: string[];
    anchors: Anchors;
    free?: Float64Array;
    follow?: number;
    bone?: string;
    t0: number;
  },
): WearPiece {
  const nv = a.positions.length / 3;
  const sk = body.skeleton;
  const B = sk.bones.length;
  let weights: Weights;
  if (a.kind === "rigid" && a.bone) {
    const b = sk.byName.get(a.bone);
    if (b === undefined) throw new Error(`wear ${a.name}: no bone "${a.bone}"`);
    const joints = new Int16Array(nv * INFLUENCES).fill(-1);
    const shares = new Float64Array(nv * INFLUENCES);
    for (let v = 0; v < nv; v++) {
      joints[v * INFLUENCES] = b;
      shares[v * INFLUENCES] = 1;
    }
    weights = { joints, shares };
  } else {
    // dense body weights per vertex, read at the anchors
    const bodyDense = new Float64Array((body.positions.length / 3) * B);
    const W = body.weights;
    for (let v = 0; v < body.positions.length / 3; v++)
      for (let k = 0; k < INFLUENCES; k++) {
        const j = W.joints[v * INFLUENCES + k];
        if (j >= 0) bodyDense[v * B + j] += W.shares[v * INFLUENCES + k];
      }
    const at = atAnchors(body.triangles, a.anchors, bodyDense, B);
    if (a.free) {
      // a hang's lower part: blend toward the body straight below it
      const follow = a.follow ?? 0.3;
      // a hang moves with the trunk and legs, never with an arm
      const arm = sk.bones.map((b) =>
        /^(shoulder|upper_arm|forearm|hand|thumb|index|middle|ring|little)/.test(
          b.name,
        ),
      );
      const chest = sk.byName.get("upper_chest") ?? 0;
      for (let v = 0; v < nv; v++) {
        if (!(a.free[v] > 0)) continue;
        let sum = 0;
        for (let j = 0; j < B; j++) {
          if (arm[j]) at[v * B + j] = 0;
          sum += at[v * B + j];
        }
        if (sum > 1e-9) for (let j = 0; j < B; j++) at[v * B + j] /= sum;
        else at[v * B + chest] = 1;
        const s = a.free[v] * follow;
        if (!s) continue;
        const c = body.tree.closest(corner(a.positions, v), 1);
        if (c.tri < 0) continue;
        for (let j = 0; j < B; j++) {
          if (arm[j]) continue;
          let x = 0;
          for (let k = 0; k < 3; k++)
            x += bodyDense[body.triangles[3 * c.tri + k] * B + j] * c.bary[k];
          at[v * B + j] = at[v * B + j] * (1 - s) + x * s;
        }
      }
    }
    const dense = Array.from({ length: B }, (_, j) => {
      const col = new Float64Array(nv);
      for (let v = 0; v < nv; v++) col[v] = at[v * B + j];
      return col;
    });
    weights = packWeights(dense, nv, 0.01);
  }
  // correctives: the body's, read at the anchors (a rigid piece takes none)
  const correctives: Corrective[] = [];
  if (a.kind === "soft")
    for (const c of body.correctives) {
      const off = atAnchors(body.triangles, a.anchors, c.offsets, 3);
      let largest = 0,
        at: V3 = [0, 0, 0],
        moved = 0;
      for (let v = 0; v < nv; v++) {
        const l = Math.hypot(off[3 * v], off[3 * v + 1], off[3 * v + 2]);
        if (l > 5e-5) moved++;
        if (l > largest) ((largest = l), (at = corner(a.positions, v)));
      }
      // every key is kept, moving or not: keys of one bone blend by distance, so a missing one
      // would change the mix in other poses
      correctives.push({
        name: c.name,
        driver: c.driver,
        offsets: off,
        vertices: moved,
        largest,
        at,
      });
    }
  const local = toLocal(
    body.positions,
    body.normals,
    body.triangles,
    a.anchors,
    a.positions,
  );
  // rest clearance of the inner side (rigid: every vertex)
  let cmin = Infinity;
  for (let f = 0; f < a.role.length; f++) {
    if (a.kind === "soft" && a.role[f] !== ROLE.inner) continue;
    for (let k = 0; k < 3; k++) {
      const d = bodyDistance(
        body,
        corner(a.positions, a.triangles[3 * f + k]),
      ).d;
      cmin = Math.min(cmin, d);
    }
  }
  const ms = Math.round(performance.now() - a.t0);
  return {
    name: a.name,
    kind: a.kind,
    layer: a.layer,
    positions: a.positions,
    triangles: a.triangles,
    role: a.role,
    panel: a.panel,
    panels: a.panels,
    anchors: a.anchors,
    local,
    weights,
    correctives,
    ...(a.bone ? { bone: a.bone } : {}),
    facts: { clearanceMin: cmin, faces: a.role.length, vertices: nv, ms },
    reply: `${a.name} (${a.kind}, ${a.layer}): ${a.role.length} faces, ${nv} vertices, closed; rest clearance min ${(cmin * 1000).toFixed(1)} mm${cmin < 0 ? " INSIDE THE BODY: raise clearance or run fixFit" : ""}; ${correctives.length} correctives carried; ${ms} ms`,
  };
}
