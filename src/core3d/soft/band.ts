// Raised bands on a body's surface: a stated line (3D points, carried onto the surface by the
// closest point or along a stated direction) becomes a strip of a stated width and height with an
// optional bevel on its top edges. The strip follows the surface: every cross-section is laid on
// the surface point by point and lifted along the face normal (on a crease by the mean normal,
// lengthened so the strip keeps its height off both faces), and a section is set on every crease
// the line crosses, along the crease, so the top of the strip creases where the body does. A
// closed line makes a rim. An open end that stops on another band runs on by half that band's
// width, so the two meet in a clean corner. The strips are united with the body (seams kept).
//
// A canopy frame is bands along sill, ridge and cross lines; with `glazing` the patches of the
// body that the bands close in become regions `<op>:glazing.1` ... (front first), which take a
// `flat` colour. A rail on a plate is the same kind.
//
// Regions `<op>:<band>.top`, `<op>:<band>.bevel`, `<op>:<band>.side` (and `.end` on open ends).
// Lines `<op>:chine.<band>.left` / `.right` (the top's edges).
import { KernelError } from "../kernel/exact/errors.ts";
import type { MeshKernel } from "../kernel/mesh/index.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import { weldMap } from "../kernel/mesh/validity.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { earClip } from "./cap.ts";
import {
  add,
  at3,
  closestOnPolyline,
  cross,
  dist,
  dot,
  len,
  metres,
  mul,
  norm,
  pointOf,
  signedVolume,
  sub,
} from "./geom.ts";
import type { V2 } from "./geom.ts";
import { joinBodies } from "./join.ts";
import { SurfaceIndex, surfaceLine } from "./surface.ts";
import type { LinePoint } from "./surface.ts";
import type { NamedLine, SoftBody } from "./types.ts";

export interface BandSpec {
  /** The band's name (its regions are `<op>:<name>.top` ...). */
  name: string;
  /** The line, metres: 2 or more points near the surface (carried onto it). */
  points: Vec3[];
  /** true: the line closes on itself (a rim). */
  closed?: boolean;
  /** Width across the surface, metres. */
  width: number;
  /** Height off the surface, metres. */
  height: number;
  /** Bevel of the top's two edges, metres (default 0: square). */
  bevel?: number;
  /** Carry the points onto the surface along this direction (else to the closest point). */
  along?: Vec3;
  /** Sample spacing along the line, metres (default the width, at least 2 cm). */
  step?: number;
}

export interface BandsSpec {
  bands: BandSpec[];
  /**
   * Name the patches of the body closed in by the bands as regions `<op>:<name>.1` ... (front
   * first). true: name "glazing". `within`: only patches of these regions of the body.
   */
  glazing?: boolean | { name?: string; within?: string[] };
}

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("soft.band", cause, place, retry);

interface Built {
  mesh: RegionMesh;
  lines: NamedLine[];
  facts: string;
}

/** Index of the closest stated line among the other bands to p, and its distance. */
function nearestOther(
  p: Vec3,
  bands: BandSpec[],
  self: number,
): { i: number; d: number; q: Vec3 } {
  let best = { i: -1, d: Infinity, q: p };
  bands.forEach((b, i) => {
    if (i === self) return;
    const line = b.closed ? [...b.points, b.points[0]] : b.points;
    const c = closestOnPolyline(p, line);
    if (c.d < best.d) best = { i, d: c.d, q: c.q };
  });
  return best;
}

function tangentOf(i: number, L: LinePoint[], closed: boolean): Vec3 {
  const n = L.length;
  const a = closed ? L[(i - 1 + n) % n] : L[Math.max(i - 1, 0)];
  const c = closed ? L[(i + 1) % n] : L[Math.min(i + 1, n - 1)];
  return norm(sub(c.at, a.at));
}

/** One band as a closed strip mesh, its regions named. */
function buildStrip(
  S: SurfaceIndex,
  op: string,
  b: BandSpec,
  pts: Vec3[],
): Built {
  const w = b.width;
  const h = b.height;
  const bev = Math.min(Math.max(b.bevel ?? 0, 0), 0.45 * w, 0.9 * h);
  const step = b.step ?? Math.max(w, 0.02);
  const closed = !!b.closed;
  let line = surfaceLine(S, pts, {
    step,
    closed,
    along: b.along,
    keepWithin: 0.25 * h,
  });
  // a crease the line runs along (not across) gives no section of its own
  line = line.map((p, i) =>
    p.crease && Math.abs(dot(p.crease, tangentOf(i, line, closed))) > 0.5
      ? { ...p, crease: undefined }
      : p,
  );
  // drop samples that a skewed section on a crease would cross
  const creaseIdx = line
    .map((p, i) => (p.crease ? i : -1))
    .filter((i) => i >= 0);
  const tangentAt = (i: number, L: LinePoint[]): Vec3 => {
    const n = L.length;
    const a = closed ? L[(i - 1 + n) % n] : L[Math.max(i - 1, 0)];
    const c = closed ? L[(i + 1) % n] : L[Math.min(i + 1, n - 1)];
    return norm(sub(c.at, a.at));
  };
  if (creaseIdx.length) {
    const drop = new Set<number>();
    for (const ci of creaseIdx) {
      const T = tangentAt(ci, line);
      const c = line[ci].crease as Vec3;
      const cosA = Math.abs(dot(norm(sub(T, mul(c, dot(T, c)))), T));
      const sinSkew = Math.abs(dot(c, T));
      const reach = (w / 2) * (sinSkew / Math.max(cosA, 0.3)) + 0.25 * step;
      line.forEach((p, i) => {
        if (i !== ci && !p.crease && dist(p.at, line[ci].at) < reach)
          drop.add(i);
      });
    }
    // keep the ends of an open line
    drop.delete(0);
    drop.delete(line.length - 1);
    line = line.filter((_, i) => !drop.has(i));
  }
  // at a sharp turn the section lies on the bisector, reaching w/2 / cos(half turn) inward:
  // samples closer than that on either side would cross it, so they go (sharpest turn first)
  for (let pass = 0; pass < 4; pass++) {
    const n0 = line.length;
    let worst = -1;
    let worstCos = 1;
    for (let i = 0; i < n0; i++) {
      if (!closed && (i === 0 || i === n0 - 1)) continue;
      const a = line[(i - 1 + n0) % n0].at;
      const c = line[(i + 1) % n0].at;
      const tin = norm(sub(line[i].at, a));
      const tout = norm(sub(c, line[i].at));
      const cs = dot(tin, tout);
      const half = Math.sqrt(Math.max(0, (1 + cs) / 2));
      const reach =
        ((w / 2) * Math.sqrt(Math.max(0, 1 - half * half))) /
        Math.max(half, 0.3);
      const near = (j: number) => dist(line[j].at, line[i].at) < reach;
      if (
        cs < 0.87 &&
        (near((i - 1 + n0) % n0) || near((i + 1) % n0)) &&
        cs < worstCos
      ) {
        worst = i;
        worstCos = cs;
      }
    }
    if (worst < 0) break;
    const a = line[worst].at;
    const half = Math.sqrt(Math.max(0, (1 + worstCos) / 2));
    const reach =
      ((w / 2) * Math.sqrt(Math.max(0, 1 - half * half))) / Math.max(half, 0.3);
    line = line.filter(
      (p, i) =>
        i === worst ||
        (!closed && (i === 0 || i === n0 - 1)) ||
        dist(p.at, a) >= reach,
    );
  }
  if (line.length < 2)
    throw fail(
      `band ${b.name} is shorter than one step on the surface`,
      `${op}, band ${b.name}`,
      "give a longer line or a smaller step",
    );
  // lateral offsets: the edges, the bevel's inner edge, and inner points every step
  const inner = Math.max(w / 2 - bev, 0);
  const nIn = Math.max(1, Math.ceil((2 * inner) / step));
  const topOffs: number[] = [];
  for (let k = 0; k <= nIn; k++) topOffs.push(-inner + (2 * inner * k) / nIn);
  const sideTop = bev > 0 ? h - bev : h;
  const embed = Math.min(0.5 * h, 0.25 * w);
  // profile ring: (offset, height, region of the edge that follows)
  type Q = { o: number; ht: number; next: string; corner: boolean };
  const ring: Q[] = [];
  if (bev > 0)
    ring.push({ o: -w / 2, ht: sideTop, next: "bevel", corner: true });
  topOffs.forEach((o, k) =>
    ring.push({
      o,
      ht: h,
      next: k === topOffs.length - 1 ? (bev > 0 ? "bevel" : "side") : "top",
      corner: k === 0 || k === topOffs.length - 1,
    }),
  );
  if (bev > 0) ring.push({ o: w / 2, ht: sideTop, next: "side", corner: true });
  // bottom (sunk under the surface; the union takes it away)
  const bot = [...topOffs].reverse();
  if (bev > 0) {
    ring.push({ o: w / 2, ht: -embed, next: "bottom", corner: true });
    bot.forEach((o) =>
      ring.push({ o, ht: -embed, next: "bottom", corner: false }),
    );
    ring.push({ o: -w / 2, ht: -embed, next: "side", corner: true });
  } else {
    // the top's ends are the edges themselves
    ring[0].o = -w / 2;
    ring[topOffs.length - 1].o = w / 2;
    ring.push({ o: w / 2, ht: -embed, next: "bottom", corner: true });
    bot
      .slice(1, -1)
      .forEach((o) =>
        ring.push({ o, ht: -embed, next: "bottom", corner: false }),
      );
    ring.push({ o: -w / 2, ht: -embed, next: "side", corner: true });
  }
  const offs = [...new Set(ring.map((q) => q.o))];
  const pos: number[] = [];
  const secs: number[][] = [];
  const frames: { T: Vec3; L: Vec3; U: Vec3; C: Vec3 }[] = [];
  const n = line.length;
  // lift directions, smoothed over two samples either side (a sample beside a wall would tilt
  // alone); a sample on a crease keeps its own
  const lifts = line.map((c) => S.liftAt(c, c.crease ? 0 : w / 2));
  const smooth = lifts.map((l, i) => {
    if (line[i].crease) return l;
    let s: Vec3 = [0, 0, 0];
    for (let d = -2; d <= 2; d++) {
      const j = closed ? (i + d + n) % n : i + d;
      if (j < 0 || j >= n || line[j].crease) continue;
      s = add(s, lifts[j].dir);
    }
    const dir = norm(s);
    return {
      dir,
      scale: Math.min(l.scale, 1 / Math.max(dot(dir, l.dir), 0.35)),
    };
  });
  for (let i = 0; i < n; i++) {
    const c = line[i];
    const lift = smooth[i];
    const U = lift.dir;
    const T0 = tangentAt(i, line);
    const T = norm(sub(T0, mul(U, dot(T0, U))));
    let L = norm(cross(U, T));
    // a corner of the line: the section lies on the bisector, widened so the band keeps its width
    let lscale = 1;
    if (closed || (i > 0 && i < n - 1)) {
      const prev = line[(i - 1 + n) % n].at;
      const next = line[(i + 1) % n].at;
      const tin = norm(sub(c.at, prev));
      const tout = norm(sub(next, c.at));
      const bis = norm(add(tin, tout));
      if (len(add(tin, tout)) > 1e-6)
        lscale = 1 / Math.max(dot(bis, tout), 0.5);
    }
    if (c.crease) {
      let cd = c.crease;
      if (dot(cd, L) < 0) cd = mul(cd, -1);
      lscale = 1 / Math.max(dot(cd, L), 0.3);
      L = cd;
    }
    frames.push({ T, L, U, C: c.at });
    // per offset: the surface under it along the section's lift direction (one direction per
    // section, so the profile never folds over a concave corner)
    // (a band beside a wall climbs it by at most half its width; the bottom is level at the lowest)
    const at = new Map<number, { q: Vec3; t: number }>();
    const u = mul(U, lift.scale);
    let lowest = 0;
    for (const o of offs) {
      const q = add(c.at, mul(L, o * lscale));
      const hit = o === 0 ? null : S.cast(q, U);
      let t = hit ? dot(sub(hit.at, q), U) : 0;
      if (!(Math.abs(t) < 0.75 * w)) t = 0;
      t = Math.max(-w, Math.min(0.5 * w, t));
      lowest = Math.min(lowest, t);
      at.set(o, { q, t });
    }
    secs.push(
      ring.map((q) => {
        const s = at.get(q.o) as { q: Vec3; t: number };
        const p =
          q.ht < 0
            ? add(add(s.q, mul(U, lowest)), mul(u, q.ht))
            : add(add(s.q, mul(U, s.t)), mul(u, q.ht));
        pos.push(p[0], p[1], p[2]);
        return pos.length / 3 - 1;
      }),
    );
  }
  const tris: number[] = [];
  const reg: string[] = [];
  const hard: number[] = [];
  const R = ring.length;
  const spans = closed ? n : n - 1;
  for (let i = 0; i < spans; i++) {
    const A = secs[i];
    const B = secs[(i + 1) % n];
    for (let r = 0; r < R; r++) {
      const s = (r + 1) % R;
      const rg = `${op}:${b.name}.${ring[r].next}`;
      tris.push(A[r], B[r], B[s], A[r], B[s], A[s]);
      reg.push(rg, rg);
      if (ring[r].corner) hard.push(A[r], B[r]);
    }
  }
  // creases across the top where the line crosses a crease of the body
  line.forEach((p, i) => {
    if (!p.crease) return;
    for (let r = 0; r < R; r++)
      if (ring[r].ht > 0 && ring[(r + 1) % R].ht > 0)
        hard.push(secs[i][r], secs[i][(r + 1) % R]);
  });
  // side quads face outward: test one against its section's middle
  {
    const a = pointOf(pos, tris[0]);
    const bq = pointOf(pos, tris[1]);
    const cq = pointOf(pos, tris[2]);
    const nn = cross(sub(bq, a), sub(cq, a));
    const mid = frames[0].C;
    if (dot(nn, sub(a, mid)) < 0)
      for (let t = 0; t < tris.length; t += 3) {
        const x = tris[t + 1];
        tris[t + 1] = tris[t + 2];
        tris[t + 2] = x;
      }
  }
  if (!closed) {
    for (const [i, out] of [
      [0, -1],
      [n - 1, 1],
    ] as [number, number][]) {
      const f = frames[i];
      const ring2: V2[] = secs[i].map((v) => {
        const d = sub(pointOf(pos, v), f.C);
        return [dot(d, f.L), dot(d, f.U)] as V2;
      });
      const want = mul(f.T, out);
      for (const [x, y, z] of earClip(ring2)) {
        const A = secs[i][x];
        let B = secs[i][y];
        let C = secs[i][z];
        const nn = cross(
          sub(pointOf(pos, B), pointOf(pos, A)),
          sub(pointOf(pos, C), pointOf(pos, A)),
        );
        if (dot(nn, want) < 0) [B, C] = [C, B];
        tris.push(A, B, C);
        reg.push(`${op}:${b.name}.end`);
      }
      for (let r = 0; r < R; r++) hard.push(secs[i][r], secs[i][(r + 1) % R]);
    }
  }
  const names = [...new Set(reg)];
  const idx = new Map(names.map((nm, i) => [nm, i]));
  const mesh: RegionMesh = {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tris),
    region: Uint32Array.from(reg.map((r) => idx.get(r) as number)),
    regions: names.map((name) => ({ name, op })),
    hardEdges: Uint32Array.from(
      hard.flatMap((v, i) =>
        i % 2 ? [] : [Math.min(v, hard[i + 1]), Math.max(v, hard[i + 1])],
      ),
    ),
  };
  if (signedVolume(mesh.positions, mesh.triangles) < 0)
    for (let t = 0; t < mesh.triangles.length; t += 3) {
      const x = mesh.triangles[t + 1];
      mesh.triangles[t + 1] = mesh.triangles[t + 2];
      mesh.triangles[t + 2] = x;
    }
  mesh.check = checkMesh(mesh);
  if (!mesh.check.ok) {
    const f = mesh.check.faults[0];
    throw fail(
      `band ${b.name} does not make a valid strip: ${mesh.check.message}`,
      f ? `${op}, band ${b.name} at ${at3(f.at)}` : `${op}, band ${b.name}`,
      "give a smaller width or bevel, a larger step, or a line that turns less sharply",
    );
  }
  const P = (v: number) => pointOf(pos, v);
  const left = secs.map((s) => P(s[bev > 0 ? 1 : 0]));
  const right = secs.map((s) =>
    P(s[bev > 0 ? topOffs.length : topOffs.length - 1]),
  );
  if (closed) {
    left.push(left[0]);
    right.push(right[0]);
  }
  let length = 0;
  for (let i = 0; i < spans; i++)
    length += dist(line[i].at, line[(i + 1) % n].at);
  const creases = line.filter((p) => p.crease).length;
  return {
    mesh,
    lines: [
      { name: `${op}:chine.${b.name}.left`, kind: "chine", points: left },
      { name: `${op}:chine.${b.name}.right`, kind: "chine", points: right },
    ],
    facts: `${b.name} ${closed ? "rim" : "band"} ${metres(length)} on the surface, ${metres(w)} wide, ${metres(h)} high${bev > 0 ? `, bevel ${metres(bev)}` : ""}, ${creases} crease${creases === 1 ? "" : "s"} crossed`,
  };
}

/** The patches of `within` regions closed in by band regions, as new regions `<op>:<name>.i`. */
function namePanes(
  mesh: RegionMesh,
  op: string,
  name: string,
  isBand: (r: string) => boolean,
  within: ((r: string) => boolean) | null,
): { count: number; areas: number[] } {
  const T = mesh.triangles;
  const nT = T.length / 3;
  const weld = weldMap(mesh);
  const V = mesh.positions.length / 3;
  const edgeTris = new Map<number, number[]>();
  for (let t = 0; t < nT; t++)
    for (let e = 0; e < 3; e++) {
      const a = weld[T[t * 3 + e]];
      const b = weld[T[t * 3 + ((e + 1) % 3)]];
      const k = Math.min(a, b) * V + Math.max(a, b);
      (edgeTris.get(k) ?? edgeTris.set(k, []).get(k)!).push(t);
    }
  const rname = (t: number) => mesh.regions[mesh.region[t]].name;
  const base = (t: number) => !isBand(rname(t));
  const comp = new Int32Array(nT).fill(-1);
  const comps: { tris: number[]; closedIn: boolean; area: number; c: Vec3 }[] =
    [];
  for (let t0 = 0; t0 < nT; t0++) {
    if (comp[t0] >= 0 || !base(t0)) continue;
    const id = comps.length;
    const info = {
      tris: [] as number[],
      closedIn: true,
      area: 0,
      c: [0, 0, 0] as Vec3,
    };
    comps.push(info);
    const stack = [t0];
    comp[t0] = id;
    while (stack.length) {
      const t = stack.pop() as number;
      info.tris.push(t);
      const a = pointOf(mesh.positions, T[t * 3]);
      const b = pointOf(mesh.positions, T[t * 3 + 1]);
      const c = pointOf(mesh.positions, T[t * 3 + 2]);
      const ar = len(cross(sub(b, a), sub(c, a))) / 2;
      info.area += ar;
      info.c = add(info.c, mul(add(add(a, b), c), ar / 3));
      for (let e = 0; e < 3; e++) {
        const x = weld[T[t * 3 + e]];
        const y = weld[T[t * 3 + ((e + 1) % 3)]];
        for (const u of edgeTris.get(Math.min(x, y) * V + Math.max(x, y)) ??
          []) {
          if (u === t) continue;
          if (!base(u)) continue;
          if (comp[u] < 0) {
            comp[u] = id;
            stack.push(u);
          }
        }
      }
    }
    info.c = mul(info.c, 1 / Math.max(info.area, 1e-12));
    if (within) info.closedIn = info.tris.every((t) => within(rname(t)));
  }
  if (comps.length < 2) return { count: 0, areas: [] };
  const largest = comps.reduce(
    (m, c, i) => (c.area > comps[m].area ? i : m),
    0,
  );
  const panes = comps
    .filter((c, i) => i !== largest && c.closedIn)
    .sort((a, b) => b.c[2] - a.c[2] || b.c[0] - a.c[0] || b.c[1] - a.c[1]);
  panes.forEach((p, i) => {
    const r = mesh.regions.length;
    mesh.regions.push({ name: `${op}:${name}.${i + 1}`, op });
    for (const t of p.tris) mesh.region[t] = r;
  });
  return { count: panes.length, areas: panes.map((p) => p.area) };
}

/** The mesh without its inner shells (pieces of negative volume, voids), checked again. */
function dropInnerShells(m: RegionMesh): { mesh: RegionMesh; dropped: number } {
  const T = m.triangles;
  const nT = T.length / 3;
  const weld = weldMap(m);
  const V = m.positions.length / 3;
  const byEdge = new Map<number, number[]>();
  for (let t = 0; t < nT; t++)
    for (let e = 0; e < 3; e++) {
      const a = weld[T[t * 3 + e]];
      const b = weld[T[t * 3 + ((e + 1) % 3)]];
      const key = Math.min(a, b) * V + Math.max(a, b);
      (byEdge.get(key) ?? byEdge.set(key, []).get(key)!).push(t);
    }
  const comp = new Int32Array(nT).fill(-1);
  const vols: number[] = [];
  for (let s = 0; s < nT; s++) {
    if (comp[s] >= 0) continue;
    const id = vols.length;
    vols.push(0);
    comp[s] = id;
    const stack = [s];
    while (stack.length) {
      const t = stack.pop() as number;
      const a = pointOf(m.positions, T[t * 3]);
      const b = pointOf(m.positions, T[t * 3 + 1]);
      const c = pointOf(m.positions, T[t * 3 + 2]);
      vols[id] += dot(a, cross(b, c)) / 6;
      for (let e = 0; e < 3; e++) {
        const x = weld[T[t * 3 + e]];
        const y = weld[T[t * 3 + ((e + 1) % 3)]];
        for (const u of byEdge.get(Math.min(x, y) * V + Math.max(x, y)) ?? [])
          if (comp[u] < 0) {
            comp[u] = id;
            stack.push(u);
          }
      }
    }
  }
  const keepT: number[] = [];
  for (let t = 0; t < nT; t++) if (vols[comp[t]] > 0) keepT.push(t);
  const dropped = vols.filter((v) => v <= 0).length;
  const tris = new Uint32Array(keepT.length * 3);
  const reg = new Uint32Array(keepT.length);
  keepT.forEach((t, i) => {
    tris.set(T.subarray(t * 3, t * 3 + 3), i * 3);
    reg[i] = m.region[t];
  });
  const out: RegionMesh = { ...m, triangles: tris, region: reg };
  out.check = checkMesh(out);
  return { mesh: out, dropped };
}

/** Bands laid on a body and united with it (see the file head). */
export function addBands(
  k: MeshKernel,
  body: SoftBody,
  op: string,
  spec: BandsSpec,
): SoftBody {
  const bands = spec.bands ?? [];
  if (!bands.length)
    throw fail(
      "no bands stated",
      op,
      'bands: [{ name: "sill", points: [[x,y,z], ...], width: 0.08, height: 0.04 }]',
    );
  const seen = new Set<string>();
  for (const b of bands) {
    if (!b.name || seen.has(b.name))
      throw fail(
        `every band needs its own name (got "${b.name}")`,
        op,
        'name: "ridge"',
      );
    seen.add(b.name);
    if (
      !Array.isArray(b.points) ||
      b.points.length < 2 ||
      !b.points.every(
        (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite),
      )
    )
      throw fail(
        `band ${b.name} needs 2 or more points, each [x, y, z] in metres (got ${JSON.stringify(b.points)?.slice(0, 120)})`,
        `${op}, band ${b.name}`,
        "points: [[x,y,z], [x,y,z]]",
      );
    if (!(b.width > 0) || !(b.height > 0))
      throw fail(
        `band ${b.name} needs a width and a height above 0 m`,
        `${op}, band ${b.name}`,
        "width: 0.08, height: 0.04",
      );
  }
  const S = new SurfaceIndex(body.mesh);
  const built: Built[] = [];
  const notes: string[] = [];
  bands.forEach((b, i) => {
    // repeated points dropped (a closing point too)
    let pts: Vec3[] = [];
    for (const p of b.points)
      if (!pts.length || dist(p, pts[pts.length - 1]) > 1e-6)
        pts.push([...p] as Vec3);
    if (b.closed && pts.length > 2 && dist(pts[0], pts[pts.length - 1]) <= 1e-6)
      pts.pop();
    if (pts.length < 2)
      throw fail(
        `band ${b.name} has fewer than 2 distinct points`,
        `${op}, band ${b.name}`,
        "points: [[x,y,z], [x,y,z]]",
      );
    if (!b.closed) {
      // an end that stops on another band runs on by half that band's width
      for (const end of [0, pts.length - 1]) {
        const o = nearestOther(pts[end], bands, i);
        if (o.i < 0 || o.d > bands[o.i].width / 2 + b.width / 2) continue;
        const inner = end === 0 ? pts[1] : pts[pts.length - 2];
        let d0 = sub(pts[end], inner);
        if (b.along) {
          const a = norm(b.along);
          d0 = sub(d0, mul(a, dot(d0, a)));
        }
        const dir = norm(d0);
        // at the other's end (a corner) run on by half its width, so the outer corner fills;
        // along the other (a T) run on only to its centre line
        const ob = bands[o.i];
        const oEnds = ob.closed
          ? []
          : [ob.points[0], ob.points[ob.points.length - 1]];
        const corner = oEnds.some(
          (p) => dist(p, pts[end]) <= ob.width / 2 + b.width / 2,
        );
        const run = corner
          ? ob.width / 2
          : Math.max(0, Math.min(o.d, ob.width / 2));
        if (run < 1e-6) continue;
        pts[end] = add(pts[end], mul(dir, run));
        notes.push(
          `${b.name} ${end === 0 ? "start" : "end"} meets ${ob.name} ${corner ? "at a corner" : "along it"}: run on ${metres(run)}`,
        );
      }
    }
    built.push(buildStrip(S, op, b, pts));
  });
  const baseName = body.mesh.regions[0]?.op ?? "body";
  const parts = [
    { name: baseName, body },
    ...built.map((s, i) => ({
      name: `${op}.${bands[i].name}`,
      body: { mesh: s.mesh, lines: [], landmarks: [], report: [] } as SoftBody,
    })),
  ];
  let j: Pick<SoftBody, "mesh" | "lines" | "landmarks">;
  try {
    j = joinBodies(k, op, parts);
  } catch (e) {
    // a band over a dip of the body can close a pocket under it: the union is then a body with
    // a void shell; the pocket is filled (its shell dropped) and the reply says so
    if (!/floating/.test(String((e as Error).message))) throw e;
    const u = k.combineMany(
      "union",
      parts.map((p) => p.body.mesh),
      op,
    );
    const f = dropInnerShells(u);
    if (!f.mesh.check?.ok) throw e;
    j = { mesh: f.mesh, lines: body.lines, landmarks: body.landmarks };
    notes.push(
      `${f.dropped} closed pocket${f.dropped === 1 ? "" : "s"} between a band and the body filled (seams not named there)`,
    );
  }
  const mesh = j.mesh;
  const bandRegion = (r: string) => r.startsWith(`${op}:`);
  let paneNote = "";
  if (spec.glazing) {
    const g = typeof spec.glazing === "object" ? spec.glazing : {};
    const nm = g.name ?? "glazing";
    const within = g.within?.length
      ? (r: string) => (g.within as string[]).includes(r)
      : null;
    const p = namePanes(mesh, op, nm, bandRegion, within);
    paneNote = p.count
      ? `${nm}: ${p.count} pane${p.count === 1 ? "" : "s"} closed in by the bands (${p.areas.map((a, i) => `${op}:${nm}.${i + 1} ${a.toFixed(3)} m2`).join(", ")}), front first; give them a flat colour.`
      : `${nm}: no patch of the body is closed in by the bands (the lines must meet or cross so they enclose it).`;
  }
  const lines: NamedLine[] = [...j.lines, ...built.flatMap((b) => b.lines)];
  return {
    mesh,
    lines,
    landmarks: j.landmarks,
    report: [
      `bands ${op}: ${mesh.check?.ok ? "closed and valid" : `NOT valid (${mesh.check?.message})`}, ${bands.length} band${bands.length === 1 ? "" : "s"} united with ${baseName}, ${mesh.triangles.length / 3} triangles.`,
      ...built.map((b) => `${b.facts}.`),
      ...(paneNote ? [paneNote] : []),
      ...(notes.length ? [`corners: ${notes.join("; ")}.`] : []),
      `regions: ${[...new Set(mesh.regions.map((r) => r.name).filter((r) => r.startsWith(`${op}:`)))].map((r) => r.slice(op.length + 1)).join(", ")}.`,
    ],
    structure: { kind: "detail", op, base: body, detail: { band: spec } },
  };
}
