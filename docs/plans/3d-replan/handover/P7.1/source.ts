// P7.1 build, step 1 (development time, not product code): read the open human-maker base mesh
// (hm08, CC0) with its targets, skeleton and weights, and make the dense closed body both bases
// are faceted from. The data folder comes in as an argument; nothing here names a local folder.
//
// Every dense vertex is a combination of source vertices (a list of id and weight), so the female,
// the male, the plain default female (the statement frame) and every expression target are read
// at the same dense ids by evaluating the combination on that shape.
import fs from "node:fs";
import path from "node:path";

export type V3 = [number, number, number];
/** How far round the eyeball (in eyeball radii) the pocket faces are dropped. */
export let EYE_REACH = 1.25;
export const setEyeReach = (r: number) => (EYE_REACH = r);
export type Combo = [number, number][]; // [source vertex id, weight]

export interface Source {
  dir: string;
  v: V3[]; // base.obj vertices, decimetres
  faces: { v: number[]; g: string }[];
  bones: Record<string, { head: string; tail: string; parent: string | null }>;
  joints: Record<string, number[]>; // joint name -> source vertex ids (mean = joint)
  weights: Record<string, [number, number][]>; // bone -> [vertex, weight]
}

export function readSource(dir: string): Source {
  const v: V3[] = [];
  const faces: { v: number[]; g: string }[] = [];
  let g = "";
  for (const line of fs.readFileSync(path.join(dir, "3dobjs", "base.obj"), "utf8").split(/\r?\n/)) {
    if (line.startsWith("v ")) {
      const p = line.split(/\s+/);
      v.push([+p[1], +p[2], +p[3]]);
    } else if (line.startsWith("g ")) g = line.slice(2).trim();
    else if (line.startsWith("f ")) {
      const p = line.trim().split(/\s+/).slice(1);
      faces.push({ v: p.map((s) => +s.split("/")[0] - 1), g });
    }
  }
  const skel = JSON.parse(fs.readFileSync(path.join(dir, "rigs", "default.mhskel"), "utf8"));
  const mhw = JSON.parse(fs.readFileSync(path.join(dir, "rigs", "default_weights.mhw"), "utf8"));
  return { dir, v, faces, bones: skel.bones, joints: skel.joints, weights: mhw.weights };
}

/** Offsets of a target file (decimetres), as id -> [dx, dy, dz]. */
export function readTarget(file: string): Map<number, V3> {
  const out = new Map<number, V3>();
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line || line[0] === "#") continue;
    const p = line.trim().split(/\s+/);
    if (p.length < 4) continue;
    out.set(+p[0], [+p[1], +p[2], +p[3]]);
  }
  return out;
}

export type TargetList = [string, number][]; // relative target path, weight

/** Source positions in metres for a list of targets (feet not yet on the ground). */
export function shapeOf(src: Source, list: TargetList): V3[] {
  const v = src.v.map((p) => [...p] as V3);
  for (const [rel, w] of list) {
    if (!w) continue;
    for (const [i, d] of readTarget(path.join(src.dir, "targets", rel))) {
      v[i][0] += w * d[0];
      v[i][1] += w * d[1];
      v[i][2] += w * d[2];
    }
  }
  return v.map((p) => [p[0] * 0.1, p[1] * 0.1, p[2] * 0.1] as V3);
}

const third = 1 / 3;
/** The default adult (age 25, average muscle and weight, races one third each), plus height. */
export function adult(sex: "female" | "male", height = 0): TargetList {
  const l: TargetList = [
    [`macrodetails/universal-${sex}-young-averagemuscle-averageweight.target`, 1],
    ...(["african", "asian", "caucasian"].map(
      (r) => [`macrodetails/${r}-${sex}-young.target`, third] as [string, number],
    )),
  ];
  if (height > 0)
    l.push([`macrodetails/height/${sex}-young-averagemuscle-averageweight-maxheight.target`, height]);
  if (height < 0)
    l.push([`macrodetails/height/${sex}-young-averagemuscle-averageweight-minheight.target`, -height]);
  return l;
}
/** An expression unit, blended over the three race folders. */
export function expression(unit: string, w = 1): TargetList {
  return ["african", "asian", "caucasian"].map(
    (r) => [`expression/units/${r}/${unit}.target`, w * third] as [string, number],
  );
}

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scl = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const mean = (ps: V3[]): V3 => scl(ps.reduce((s, p) => add(s, p), [0, 0, 0] as V3), 1 / ps.length);

/** Joint position on a shape (mean of its vertex list). */
export const jointAt = (src: Source, shape: V3[], name: string): V3 =>
  mean(src.joints[name].map((i) => shape[i]));
export const boneHead = (src: Source, shape: V3[], bone: string) =>
  jointAt(src, shape, src.bones[bone].head);
export const boneTail = (src: Source, shape: V3[], bone: string) =>
  jointAt(src, shape, src.bones[bone].tail);

export interface Dense {
  /** Centres of the closed openings (mouth, eyes) as combinations, for landmarks. */
  caps: { name: string; combo: Combo }[];
  combos: Combo[];
  triangles: number[];
  /** Strongest source bone per dense vertex. */
  bone: string[];
}

export function evalCombos(combos: Combo[], shape: V3[], lift = 0): Float64Array {
  const out = new Float64Array(combos.length * 3);
  combos.forEach((c, i) => {
    let x = 0;
    let y = 0;
    let z = 0;
    for (const [s, w] of c) {
      x += shape[s][0] * w;
      y += shape[s][1] * w;
      z += shape[s][2] * w;
    }
    out[i * 3] = x;
    out[i * 3 + 1] = y + lift;
    out[i * 3 + 2] = z;
  });
  return out;
}

/** Lowest body point of a shape (the soles), to put the feet at y = 0. */
export function soleLift(src: Source, shape: V3[]): number {
  let lo = Infinity;
  for (const f of src.faces) if (f.g === "body") for (const i of f.v) lo = Math.min(lo, shape[i][1]);
  return -lo;
}

/**
 * The dense closed body: the body group without the inner mouth bag and the two eye pockets,
 * quads split along the shorter diagonal, each lid opening closed by a fan to the front pole of
 * the eyeball helper, the lip seam closed by a fan to its centre.
 */
export function denseBody(src: Source, shape: V3[], eyeShare = 1): Dense & { report: string[] } {
  const report: string[] = [];
  const body = src.faces.filter((f) => f.g === "body");
  const cen = (f: { v: number[] }) => mean(f.v.map((i) => shape[i]));
  const normal = (f: { v: number[] }) => {
    const a = shape[f.v[0]];
    let n: V3 = [0, 0, 0];
    for (let k = 1; k + 1 < f.v.length; k++)
      n = add(n, cross(sub(shape[f.v[k]], a), sub(shape[f.v[k + 1]], a)));
    return norm(n);
  };
  const edgeFaces = new Map<string, number[]>();
  body.forEach((f, fi) =>
    f.v.forEach((a, k) => {
      const b = f.v[(k + 1) % f.v.length];
      const key = Math.min(a, b) + ":" + Math.max(a, b);
      (edgeFaces.get(key) ?? edgeFaces.set(key, []).get(key)!).push(fi);
    }),
  );
  const N = body.map(normal);
  const crown = body.reduce((a, f, i) => (cen(f)[1] > cen(body[a])[1] ? i : a), 0);
  const keep = new Set([crown]);
  const stack = [crown];
  const FOLD = Math.cos((115 * Math.PI) / 180);
  while (stack.length) {
    const fi = stack.pop()!;
    const f = body[fi];
    f.v.forEach((a, k) => {
      const b = f.v[(k + 1) % f.v.length];
      for (const g of edgeFaces.get(Math.min(a, b) + ":" + Math.max(a, b))!)
        if (!keep.has(g) && dot(N[fi], N[g]) > FOLD) {
          keep.add(g);
          stack.push(g);
        }
    });
  }
  const grpV = (g: string) => [...new Set(src.faces.filter((f) => f.g === g).flatMap((f) => f.v))];
  const eyeGroups = ["helper-l-eye", "helper-r-eye"];
  const balls = eyeGroups.map((g) => {
    const ids = grpV(g);
    const ps = ids.map((i) => shape[i]);
    const lo = [0, 1, 2].map((k) => Math.min(...ps.map((p) => p[k])));
    const hi = [0, 1, 2].map((k) => Math.max(...ps.map((p) => p[k])));
    const front = ids.reduce((a, i) => (shape[i][2] > shape[a][2] ? i : a), ids[0]);
    return { c: scl(add(lo as V3, hi as V3), 0.5), r: (hi[0] - lo[0]) / 2, front };
  });
  const inPocket = (f: { v: number[] }) => {
    const p = cen(f);
    return balls.some(
      ({ c, r }) =>
        p[2] < c[2] + 0.004 && Math.hypot(p[0] - c[0], p[1] - c[1]) < r * EYE_REACH && Math.abs(p[2] - c[2]) < r * 2.5,
    );
  };
  // the inner mouth: faces near the teeth and tongue helpers whose normal points into the cavity
  const mouthIds = ["helper-tongue", "helper-upper-teeth", "helper-lower-teeth"].flatMap(grpV);
  const mps = mouthIds.map((i) => shape[i]);
  const mlo = [0, 1, 2].map((k) => Math.min(...mps.map((p) => p[k])) - 0.012);
  const mhi = [0, 1, 2].map((k) => Math.max(...mps.map((p) => p[k])) + (k === 1 ? 0.002 : 0.012));
  const mc = scl(add(mlo as V3, mhi as V3), 0.5);
  const inBag = (f: { v: number[] }, fi: number) => {
    const p = cen(f);
    if (![0, 1, 2].every((k) => p[k] >= mlo[k] && p[k] <= mhi[k])) return false;
    return dot(N[fi], sub(p, mc)) < 0;
  };
  const bag = new Set(body.map((f, i) => i).filter((i) => inBag(body[i], i)));
  // keep the part connected to the crown without crossing the bag
  const outer = new Set([crown]);
  const st2 = [crown];
  while (st2.length) {
    const fi = st2.pop()!;
    const f = body[fi];
    f.v.forEach((a, k) => {
      const b = f.v[(k + 1) % f.v.length];
      for (const g of edgeFaces.get(Math.min(a, b) + ":" + Math.max(a, b))!)
        if (!outer.has(g) && !bag.has(g)) {
          outer.add(g);
          st2.push(g);
        }
    });
  }
  report.push(`inner mouth: ${bag.size} faces point into the cavity; ${body.length - outer.size} faces dropped with them`);
  const kept = body.filter((f, i) => keep.has(i) && outer.has(i) && !inPocket(f));
  report.push(`body ${body.length} quads; outer surface ${keep.size}; without eye pockets ${kept.length}`);
  // compact ids
  const used = [...new Set(kept.flatMap((f) => f.v))].sort((a, b) => a - b);
  const id = new Map(used.map((s, i) => [s, i]));
  const combos: Combo[] = used.map((s) => [[s, 1]]);
  const T: number[] = [];
  for (const f of kept) {
    const q = f.v.map((s) => id.get(s)!);
    if (q.length === 3) T.push(q[0], q[1], q[2]);
    else {
      const d02 = len(sub(shape[f.v[0]], shape[f.v[2]]));
      const d13 = len(sub(shape[f.v[1]], shape[f.v[3]]));
      // near ties are broken by a mirror-safe key, so mirrored quads split the mirrored way
      const key = (s: number) => [Math.round(Math.abs(shape[s][0]) * 1e5), Math.round(shape[s][1] * 1e5), Math.round(shape[s][2] * 1e5)];
      const top = (a: number, b: number) => { const x = key(a), y = key(b); for (let k = 0; k < 3; k++) if (x[k] !== y[k]) return x[k] > y[k] ? a : b; return a; };
      const tie = Math.abs(d02 - d13) < 1e-6 * Math.max(d02, d13);
      const use02 = tie ? (() => { const best = [f.v[0], f.v[1], f.v[2], f.v[3]].reduce((a, b) => top(a, b)); return best === f.v[0] || best === f.v[2]; })() : d02 < d13;
      if (use02) T.push(q[0], q[1], q[2], q[0], q[2], q[3]);
      else T.push(q[0], q[1], q[3], q[1], q[2], q[3]);
    }
  }
  // open loops
  const he = new Set<string>();
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) he.add(T[t + k] + "," + T[t + ((k + 1) % 3)]);
  const next = new Map<number, number>();
  for (const key of he) {
    const [a, b] = key.split(",").map(Number);
    if (!he.has(b + "," + a)) next.set(b, a);
  }
  const caps: Dense["caps"] = [];
  const seen = new Set<number>();
  for (const s of [...next.keys()].sort((a, b) => a - b)) {
    if (seen.has(s)) continue;
    const loop: number[] = [];
    let v = s;
    while (!seen.has(v)) {
      seen.add(v);
      loop.push(v);
      v = next.get(v)!;
    }
    const c = mean(loop.map((i) => shape[used[i]]));
    const ball = balls.find((b) => Math.hypot(c[0] - b.c[0], c[1] - b.c[1]) < b.r * 1.3);
    const name = ball ? (c[0] > 0 ? "left_eye" : "right_eye") : "mouth";
    caps.push({ name, combo: loop.map((i) => [used[i], 1 / loop.length] as [number, number]) });
    // zip the two sides together from corner to corner (no new point): a closed lid or mouth
    const xOf = (i: number) => shape[used[loop[i]]][0];
    const edges = new Set<string>();
    for (let t = 0; t < T.length; t += 3)
      for (let k = 0; k < 3; k++) {
        const a = T[t + k];
        const b = T[t + ((k + 1) % 3)];
        edges.add(a < b ? a + "," + b : b + "," + a);
      }
    const hasEdge = (a: number, b: number) => edges.has(a < b ? a + "," + b : b + "," + a);
    // a corner whose two loop neighbours are not already joined (no notch there)
    const okCorner = (k: number) => !hasEdge(loop[(k + loop.length - 1) % loop.length], loop[(k + 1) % loop.length]);
    const byX = [...loop.keys()].sort((a, b) => xOf(a) - xOf(b));
    const i0 = byX.find(okCorner)!;
    const i1 = [...byX].reverse().find(okCorner)!;
    const A: number[] = [];
    for (let k = i0; ; k = (k + 1) % loop.length) {
      A.push(loop[k]);
      if (k === i1) break;
    }
    const B: number[] = [];
    for (let k = i1; ; k = (k + 1) % loop.length) {
      B.push(loop[k]);
      if (k === i0) break;
    }
    const Br = B.reverse(); // from the first corner to the second along the other side
    const m = A.length - 1;
    const last = Br.length - 1;
    const d = (a: number, b: number) => len(sub(shape[used[a]], shape[used[b]]));
    // an opening across the mirror plane (the mouth) is zipped from both corners to the middle, so
    // the two halves mirror each other; the halves meet on the edge between the two middle points
    const ia0 = A.findIndex((v) => Math.abs(shape[used[v]][0]) < 1e-6);
    const jb0 = Br.findIndex((v) => Math.abs(shape[used[v]][0]) < 1e-6);
    if (ia0 > 0 && jb0 > 0 && ia0 < m && jb0 < last) {
      const half = (P: number[], Q: number[], flip: boolean) => {
        // P, Q start at the same corner; fan out to their last points
        const put = (a: number, b: number, c: number) => (flip ? T.push(a, c, b) : T.push(a, b, c));
        put(P[0], P[1], Q[1]);
        let i = 1;
        let j = 1;
        while (i < P.length - 1 || j < Q.length - 1) {
          const canP = i < P.length - 1 && !hasEdge(P[i + 1], Q[j]);
          const canQ = j < Q.length - 1 && !hasEdge(Q[j + 1], P[i]);
          const takeP = canP && canQ ? d(P[i + 1], Q[j]) <= d(Q[j + 1], P[i]) : canP || (!canQ && i < P.length - 1);
          if (takeP) (put(P[i], P[i + 1], Q[j]), i++);
          else (put(Q[j + 1], Q[j], P[i]), j++);
        }
      };
      // the left half keeps the winding of the original zip (A then Br); the right half runs
      // from the other corner, so its winding is reversed
      half(A.slice(0, ia0 + 1), Br.slice(0, jb0 + 1), false);
      half(A.slice(ia0).reverse(), Br.slice(jb0).reverse(), true);
      report.push(`${name} opening of ${loop.length} closed by zipping its two sides from both corners to the middle`);
      continue;
    }

    T.push(Br[1], A[0], A[1]);
    let ia = 1;
    let jb = 1;
    while (!(ia === m - 1 && jb === last - 1)) {
      const canA = ia + 1 < m;
      const canB = jb + 1 < last;
      const eA = canA && !hasEdge(A[ia + 1], Br[jb]);
      const eB = canB && !hasEdge(Br[jb + 1], A[ia]);
      const pickA = eA && eB ? d(A[ia + 1], Br[jb]) <= d(Br[jb + 1], A[ia]) : eA || (!eB && canA);
      if (pickA) {
        T.push(A[ia], A[ia + 1], Br[jb]);
        ia++;
      } else {
        T.push(Br[jb + 1], Br[jb], A[ia]);
        jb++;
      }
    }
    T.push(A[m - 1], A[m], Br[last - 1]);    report.push(`${name} opening of ${loop.length} closed by zipping its two sides`);
  }
  // strongest bone per source vertex
  const best = new Map<number, [string, number]>();
  for (const [b, l] of Object.entries(src.weights))
    for (const [i, w] of l) if (!best.has(i) || best.get(i)![1] < w) best.set(i, [b, w]);
  const bone = combos.map((c) => {
    const s = c.reduce((a, x) => (x[1] > a[1] ? x : a), c[0])[0];
    return best.get(s)?.[0] ?? "head";
  });
  // eye cap centres are helper vertices: their bone is the head
  return { combos, triangles: T, bone, caps, report };
}

/** Source skin weights at a combination: the four strongest bones, normalised. */
export function weightsAt(src: Source, boneIndex: Map<string, number>, c: Combo): [number[], number[]] {
  const acc = new Map<number, number>();
  const per = perVertexWeights(src);
  for (const [s, w] of c)
    for (const [b, x] of per.get(s) ?? []) acc.set(boneIndex.get(b)!, (acc.get(boneIndex.get(b)!) ?? 0) + x * w);
  const top = [...acc.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 4);
  const sum = top.reduce((s, x) => s + x[1], 0) || 1;
  while (top.length < 4) top.push([0, 0]);
  return [top.map((x) => x[0]), top.map((x) => +(x[1] / sum).toFixed(4))];
}
let perCache: Map<number, [string, number][]> | null = null;
function perVertexWeights(src: Source) {
  if (perCache) return perCache;
  perCache = new Map();
  for (const [b, l] of Object.entries(src.weights))
    for (const [i, w] of l) (perCache.get(i) ?? perCache.set(i, []).get(i)!).push([b, w]);
  return perCache;
}
