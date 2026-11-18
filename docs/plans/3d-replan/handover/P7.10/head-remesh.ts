// P7.10 (development time, called by build.ts): B. sizing field on S; C. the head above the neck
// ring remeshed from S: left half (cut at x = 0), the midline sliding on x = 0, the neck ring,
// the ear root loop and the face's feature chains kept; convex flips; mirrored; the ear kept from
// the faceted base (replaced by the template in step 4).
// A new vertex is either a faceted vertex (`f`), a mix of faceted vertices (`mix`, cut points), or
// a point of S (`s`: subdivided vertices and weights); build.ts turns these into combos plus a
// smoothing offset per shape.
import type { HeadSource } from "./head.ts";
import { HEAD_SIZING } from "../../../../../src/core3d/human/statement.ts";
import { SurfaceGrid } from "../../../../../src/core3d/soft/remesh/closest.ts";
import { blendMask } from "../../../../../src/core3d/soft/remesh/smooth.ts";
import { convexFlips, edgeKey, remeshIsotropic, type V3 } from "../../../../../src/core3d/soft/remesh/isotropic.ts";

export type VSpec = { f: number } | { mix: [number, number][] } | { s: [number, number][] };

export interface FacetedMesh {
  tris: Uint32Array;
  /** Frame positions per faceted vertex. */
  X: Float64Array;
  label: string[];
  /** Faceted vertex ids of the neck ring corners, in ring order. */
  neck: number[];
  /** Feature chains (faceted vertex ids), left side and midline. */
  features: number[][];
  /** Mirror of a faceted vertex (-1 none). */
  mirror: (f: number) => number;
}

export interface HeadMesh {
  /** Faceted triangles kept (below the neck ring); a split chord triangle uses `-1 - k` for spec k. */
  bodyTris: number[][];
  /** New head vertices. */
  specs: VSpec[];
  labels: string[];
  /** Head triangles: faceted ids, or `-1 - k` for spec k. */
  tris: number[][];
  lines: string[];
}

const zoneOf = (l: string) => l.replace(/^(left|right)_/, "").replace(/_\d$/, "");
const swapSide = (l: string) =>
  l.startsWith("left_") ? "right_" + l.slice(5) : l.startsWith("right_") ? "left_" + l.slice(6) : l;

/** Target edge length per S vertex (frame), the smaller of both sexes' S. */
export function sizingField(hs: HeadSource, Ss: Float64Array[]): Float64Array {
  const n = hs.sub.count;
  const T = hs.sub.triangles;
  const L = new Float64Array(n).fill(Infinity);
  for (const S of Ss) {
    const N = new Float64Array(n * 3);
    for (let t = 0; t < T.length; t += 3) {
      const [a, b, c] = [T[t], T[t + 1], T[t + 2]];
      const u = [0, 1, 2].map((k) => S[b * 3 + k] - S[a * 3 + k]);
      const w = [0, 1, 2].map((k) => S[c * 3 + k] - S[a * 3 + k]);
      const nn = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      for (const v of [a, b, c]) for (let k = 0; k < 3; k++) N[v * 3 + k] += nn[k];
    }
    // curvature: largest normal curvature toward a ring neighbour, 2 h / d^2
    const k = new Float64Array(n);
    for (let v = 0; v < n; v++) {
      const l = Math.hypot(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]) || 1;
      let m = 0;
      for (const u of hs.rings[v]) {
        const d = [0, 1, 2].map((j) => S[u * 3 + j] - S[v * 3 + j]);
        const dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
        if (dd < 1e-14) continue;
        const h = Math.abs(d[0] * N[v * 3] + d[1] * N[v * 3 + 1] + d[2] * N[v * 3 + 2]) / l;
        m = Math.max(m, (2 * h) / dd);
      }
      k[v] = m;
    }
    const ks = blendMask(k, hs.rings, 8);
    for (let v = 0; v < n; v++) {
      const r = HEAD_SIZING[zoneOf(hs.subLabel[v])] ?? [0.01, 0.012];
      L[v] = Math.min(L[v], Math.min(r[1], Math.max(r[0], 0.33 / Math.max(ks[v], 1e-6))));
    }
  }
  // at most 20 % change per facet: L(v) <= L(u) + 0.2 |uv|, but not under 0.8 of the zone's least
  // (a small zone does not shrink its neighbours' zones); the ear (a template) sets no size
  const S0 = Ss[0];
  const ear = (v: number) => zoneOf(hs.subLabel[v]) === "ear";
  const floor = new Float64Array(n);
  for (let v = 0; v < n; v++) floor[v] = 0.8 * (HEAD_SIZING[zoneOf(hs.subLabel[v])] ?? [0.01])[0];
  for (let pass = 0; pass < 300; pass++) {
    let ch = 0;
    for (let v = 0; v < n; v++) {
      if (ear(v)) continue;
      for (const u of hs.rings[v]) {
        if (ear(u)) continue;
        const d = Math.hypot(S0[u * 3] - S0[v * 3], S0[u * 3 + 1] - S0[v * 3 + 1], S0[u * 3 + 2] - S0[v * 3 + 2]);
        const lim = Math.max(floor[v], L[u] + 0.2 * d);
        if (L[v] > lim + 1e-9) ((L[v] = lim), ch++);
      }
    }
    if (!ch) break;
  }
  return L;
}

export function remeshHead(
  hs: HeadSource,
  Sframe: Float64Array,
  size: Float64Array,
  fm: FacetedMesh,
  rounds = 10,
): HeadMesh {
  const lines: string[] = [];
  const T = fm.tris;
  const nf = T.length / 3;
  const X = fm.X;
  const ek = edgeKey;
  // 1. head faces: flood from the crown without crossing the neck ring
  const chords = new Set<string>();
  fm.neck.forEach((x, i) => chords.add(ek(x, fm.neck[(i + 1) % fm.neck.length])));
  const ef = new Map<string, number[]>();
  for (let t = 0; t < nf; t++)
    for (let k = 0; k < 3; k++) {
      const key = ek(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)]);
      (ef.get(key) ?? ef.set(key, []).get(key)!).push(t);
    }
  let crown = 0;
  for (let i = 0; i < T.length; i++) if (X[T[i] * 3 + 1] > X[T[crown] * 3 + 1]) crown = i;
  const head = new Set<number>([Math.floor(crown / 3)]);
  const st = [Math.floor(crown / 3)];
  while (st.length) {
    const t = st.pop()!;
    for (let k = 0; k < 3; k++) {
      const key = ek(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)]);
      if (chords.has(key)) continue;
      for (const u of ef.get(key)!) if (!head.has(u)) (head.add(u), st.push(u));
    }
  }
  lines.push(`head: ${head.size} of ${nf} faceted triangles above the neck ring`);
  // 2. the left half by a cut at x = 0; a half vertex is a faceted vertex or a cut point
  type HV = { f?: number; cut?: [number, number, number] };
  const hv: HV[] = [];
  const hvOf = new Map<string, number>();
  const vOfF = (f: number) => {
    const k = `f${f}`;
    if (!hvOf.has(k)) (hvOf.set(k, hv.length), hv.push({ f }));
    return hvOf.get(k)!;
  };
  const eps = 1e-4; // the source midline is within 0.1 mm of x = 0
  const sideOf = (f: number) => (X[f * 3] > eps ? 1 : X[f * 3] < -eps ? -1 : 0);
  const cuts: { a: number; b: number; h: number }[] = [];
  const cutOf = (a: number, b: number) => {
    const [p, q] = a < b ? [a, b] : [b, a];
    const k = `c${p},${q}`;
    if (!hvOf.has(k)) {
      const t = X[p * 3] / (X[p * 3] - X[q * 3]);
      hvOf.set(k, hv.length);
      cuts.push({ a: p, b: q, h: hv.length });
      hv.push({ cut: [p, q, t] });
    }
    return hvOf.get(k)!;
  };
  const halfT: number[][] = [];
  for (const t of head) {
    const v = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
    const s = v.map(sideOf);
    if (s.every((x) => x >= 0)) {
      if (s.some((x) => x > 0)) halfT.push(v.map(vOfF));
      continue;
    }
    if (s.every((x) => x <= 0)) continue;
    const poly: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = v[k],
        b = v[(k + 1) % 3];
      if (s[k] >= 0) poly.push(vOfF(a));
      if ((s[k] > 0 && s[(k + 1) % 3] < 0) || (s[k] < 0 && s[(k + 1) % 3] > 0)) poly.push(cutOf(a, b));
    }
    for (let k = 1; k + 1 < poly.length; k++) halfT.push([poly[0], poly[k], poly[k + 1]]);
  }
  const pos = (h: number): V3 => {
    const s = hv[h];
    if (s.f !== undefined) return [Math.abs(X[s.f * 3]) < eps ? 0 : X[s.f * 3], X[s.f * 3 + 1], X[s.f * 3 + 2]];
    const [a, b, t] = s.cut!;
    return [0, 1, 2].map((k) => X[a * 3 + k] * (1 - t) + X[b * 3 + k] * t) as V3;
  };
  // 3. the ear: faces with three ear corners are set aside; the hole's border is the root loop
  const isEar = (h: number) => hv[h].f !== undefined && zoneOf(fm.label[hv[h].f!]) === "ear";
  const earT = halfT.filter((t) => t.every(isEar));
  const keepT = halfT.filter((t) => !t.every(isEar));
  const cnt = new Map<string, [number, number, number]>();
  for (const t of keepT)
    for (let k = 0; k < 3; k++) {
      const a = t[k],
        b = t[(k + 1) % 3];
      const key = ek(a, b);
      const c = cnt.get(key);
      if (c) c[2]++;
      else cnt.set(key, [a, b, 1]);
    }
  const bedges = [...cnt.values()].filter((c) => c[2] === 1);
  const neckSet = new Set(fm.neck);
  const isNeck = (h: number) =>
    (hv[h].f !== undefined && neckSet.has(hv[h].f!)) ||
    (hv[h].cut !== undefined && neckSet.has(hv[h].cut![0]) && neckSet.has(hv[h].cut![1]));
  const fixed = new Set<number>();
  const locked = new Set<string>();
  let earEdges = 0;
  for (const [a, b] of bedges) {
    const neck = isNeck(a) && isNeck(b);
    const ear = isEar(a) || isEar(b);
    // every border off the midline is kept: the neck ring and the ear's root loop
    const mid = Math.abs(pos(a)[0]) < 1e-6 && Math.abs(pos(b)[0]) < 1e-6;
    if (neck || !mid) (locked.add(ek(a, b)), fixed.add(a), fixed.add(b));
    if (ear) earEdges++;
  }
  for (const ch of fm.features) {
    const hs2 = ch.map((f) => hvOf.get(`f${f}`));
    for (const h of hs2) if (h !== undefined) fixed.add(h);
    for (let i = 0; i + 1 < hs2.length; i++)
      if (hs2[i] !== undefined && hs2[i + 1] !== undefined) locked.add(ek(hs2[i]!, hs2[i + 1]!));
  }
  lines.push(
    `head left half: ${keepT.length} triangles, ${earT.length} ear triangles set aside (root loop ${earEdges} edges); ${fixed.size} fixed corners, ${locked.size} locked edges`,
  );
  // 4. S (left half, no ears) to project on and to read the size from
  const ST = hs.sub.triangles;
  const grid = new SurfaceGrid(
    Sframe,
    ST,
    (t) => [0, 1, 2].every((k) => Sframe[ST[t * 3 + k] * 3] >= -1e-7 && zoneOf(hs.subLabel[ST[t * 3 + k]]) !== "ear"),
    0.006,
  );
  const sizeAt = (p: V3) => {
    const c = grid.closest(p);
    let l = 0;
    for (let j = 0; j < 3; j++) l += c.bary[j] * size[ST[c.face * 3 + j]];
    return l;
  };
  const project = (p: V3, _v: number, boundary: boolean): V3 => {
    if (boundary) {
      const c = grid.closest([0, p[1], p[2]]);
      return [0, c.at[1], c.at[2]];
    }
    return grid.closest(p).at as V3;
  };
  const P0: number[] = [];
  for (let h = 0; h < hv.length; h++) {
    const p = pos(h);
    P0.push(...(fixed.has(h) ? p : project(p, h, Math.abs(p[0]) < 1e-6)));
  }
  const r = remeshIsotropic({ positions: P0, triangles: keepT.flat(), size: sizeAt, project, fixed, locked, rounds, accept: (p) => p[0] > 0.25 * sizeAt(p) });
  lines.push(...r.lines);
  {
    const m = new Map<string, number>();
    for (let t = 0; t < r.triangles.length; t += 3)
      for (let k = 0; k < 3; k++) {
        const key = ek(r.triangles[t + k], r.triangles[t + ((k + 1) % 3)]);
        m.set(key, (m.get(key) ?? 0) + 1);
      }
    const off: string[] = [];
    for (const [key, c] of m) {
      if (c === 2) continue;
      const [a, b] = key.split(",").map(Number);
      const xa = r.positions[a * 3], xb = r.positions[b * 3];
      if (c !== 1 || Math.abs(xa) > 1e-6 || Math.abs(xb) > 1e-6)
        if (!(locked.has(ek(r.from[a], r.from[b])))) off.push(`${c}x (${[0, 1, 2].map((i) => r.positions[a * 3 + i].toFixed(3))})-(${[0, 1, 2].map((i) => r.positions[b * 3 + i].toFixed(3))})`);
    }
    lines.push(`remesh borders off the midline and not kept: ${off.length} ${off.slice(0, 8).join(" ")}`);
  }
  const nv = r.positions.length / 3;
  const back = new Map<number, number>();
  r.from.forEach((o, v) => o >= 0 && back.set(o, v));
  // labels: a faceted vertex keeps its own, a new one takes the zone of S under it
  const vlabel: string[] = [];
  for (let v = 0; v < nv; v++) {
    const o = r.from[v];
    if (o >= 0 && hv[o].f !== undefined) vlabel.push(fm.label[hv[o].f!]);
    else {
      const c = grid.closest([r.positions[v * 3], r.positions[v * 3 + 1], r.positions[v * 3 + 2]]);
      const j = c.bary.indexOf(Math.max(...c.bary));
      vlabel.push(hs.subLabel[ST[c.face * 3 + j]]);
    }
  }
  const lockedNew = new Set<string>();
  for (const k of locked) {
    const [a, b] = k.split(",").map(Number);
    if (back.has(a) && back.has(b)) lockedNew.add(ek(back.get(a)!, back.get(b)!));
  }
  const CONVEX = /^(scalp|forehead|cheek|chin)$/;
  const cf = convexFlips(
    r.positions,
    r.triangles,
    (a, b) => !lockedNew.has(ek(a, b)) && CONVEX.test(zoneOf(vlabel[a])) && CONVEX.test(zoneOf(vlabel[b])),
    1,
    25,
  );
  lines.push(`convex flips: ${cf.flips}`);
  // 5. specs, mirrored
  const sOf = (p: V3): [number, number][] => {
    const c = grid.closest(p);
    return [0, 1, 2].map((j) => [ST[c.face * 3 + j], c.bary[j]] as [number, number]);
  };
  const specOfHv = (o: number): VSpec => {
    const s = hv[o];
    if (s.f !== undefined) return { f: s.f };
    const [a, b, t] = s.cut!;
    return { mix: [[a, 1 - t], [b, t]] };
  };
  const mirrorSpec = (s: VSpec): VSpec => {
    if ("f" in s) return { f: fm.mirror(s.f) };
    if ("mix" in s) return { mix: s.mix.map(([f, w]) => [fm.mirror(f), w] as [number, number]) };
    return { s: s.s.map(([v, w]) => [hs.subMirror[v], w] as [number, number]) };
  };
  const onMid = (v: number) => Math.abs(r.positions[v * 3]) < 1e-6;
  const specs: VSpec[] = [];
  const labels: string[] = [];
  const keyOf = new Map<string, number>(); // one spec per faceted vertex
  const add = (s: VSpec, l: string) => {
    if ("f" in s) {
      if (s.f < 0) throw new Error("a kept head vertex has no mirror");
      const k = `f${s.f}`;
      if (keyOf.has(k)) return keyOf.get(k)!;
      keyOf.set(k, specs.length);
    }
    if ("s" in s && s.s.some(([u]) => u < 0)) throw new Error("a point of S has no mirror");
    specs.push(s);
    labels.push(l);
    return specs.length - 1;
  };
  const Lid = new Int32Array(nv),
    Rid = new Int32Array(nv);
  for (let v = 0; v < nv; v++) {
    const o = r.from[v];
    let s: VSpec =
      o >= 0 && fixed.has(o) ? specOfHv(o) : { s: sOf([r.positions[v * 3], r.positions[v * 3 + 1], r.positions[v * 3 + 2]]) };
    if (onMid(v) && !("f" in s)) {
      // exactly on the midline in every shape: the mean of the point and its mirror
      const m = mirrorSpec(s);
      if ("mix" in s && "mix" in m) s = { mix: [...s.mix, ...m.mix].map(([f, w]) => [f, w / 2] as [number, number]) };
      else if ("s" in s && "s" in m) s = { s: [...s.s, ...m.s].map(([u, w]) => [u, w / 2] as [number, number]) };
    }
    Lid[v] = add(s, vlabel[v]);
    Rid[v] = onMid(v) ? Lid[v] : add(mirrorSpec(s), swapSide(vlabel[v]));
  }
  const tris: number[][] = [];
  for (let t = 0; t < cf.triangles.length; t += 3) {
    const [a, b, c] = [cf.triangles[t], cf.triangles[t + 1], cf.triangles[t + 2]];
    tris.push([Lid[a], Lid[b], Lid[c]]);
    tris.push([Rid[a], Rid[c], Rid[b]]);
  }
  // the ear, as on the faceted base, both sides
  const hvId = (h: number) => {
    const v = back.get(h);
    if (v !== undefined) return [Lid[v], Rid[v]];
    const s = specOfHv(h);
    return [add(s, fm.label[hv[h].f!]), add(mirrorSpec(s), swapSide(fm.label[hv[h].f!]))];
  };
  for (const t of earT) {
    const ids = t.map(hvId);
    tris.push([ids[0][0], ids[1][0], ids[2][0]]);
    tris.push([ids[0][1], ids[2][1], ids[1][1]]);
  }
  // 6. the body: faceted triangles outside the head; a chord cut by the midline split at its cut point
  const cutOnChord = new Map<string, number>();
  for (const c of cuts) if (chords.has(ek(c.a, c.b)) && back.has(c.h)) cutOnChord.set(ek(c.a, c.b), Lid[back.get(c.h)!]);
  const bodyTris: number[][] = [];
  let split = 0;
  for (let t = 0; t < nf; t++) {
    if (head.has(t)) continue;
    const v = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
    let done = false;
    for (let k = 0; k < 3 && !done; k++) {
      const m = cutOnChord.get(ek(v[k], v[(k + 1) % 3]));
      if (m === undefined) continue;
      const a = v[k],
        b = v[(k + 1) % 3],
        c = v[(k + 2) % 3];
      bodyTris.push([a, -1 - m, c], [-1 - m, b, c]);
      split++;
      done = true;
    }
    if (!done) bodyTris.push(v);
  }
  const out = (i: number) => {
    const s = specs[i];
    return "f" in s ? s.f : -1 - i;
  };
  lines.push(
    `head: ${tris.length} triangles over ${specs.length} vertices (${specs.filter((s) => "s" in s).length} on S); ${split} body triangles split at the midline`,
  );
  return { bodyTris, specs, labels, tris: tris.map((t) => t.map(out)), lines };
}
