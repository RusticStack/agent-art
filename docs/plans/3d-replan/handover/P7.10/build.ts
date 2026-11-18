// P7.10: the P7.2c build with the head above the neck ring remeshed from a smooth reference
// surface (handover P7.10); run as P7.2c's build, with P72C_EAR_DIRS=10 as P7.2c's final build.
// P7.2c: the P7.2 build with stated ear corners, foot corners and a sliver pass; run as P7.1's build.
// P7.1c: the P7.1 build with stated patches (face, torso front and back) and toe rings; run as P7.1's build.
// P7.1 build (development time): the two base bodies from the open human-maker base (hm08, CC0).
// Usage: node build.ts <source data folder> <out folder for the base documents> [work folder]
// Writes base-female.json and base-male.json (asset documents with the frozen mesh) and, in the
// work folder, build.json (dense ids per corner, labels, deviation inputs) for the proof script.
import fs from "node:fs";
import path from "node:path";
import * as S from "../P7.1/source.ts";
import type { V3, Combo } from "../P7.1/source.ts";
import { cutLoop } from "../../../../../src/core3d/soft/fixed/dense-loop.ts";
import { facetDense, pointsToMesh, smallestAngle } from "../../../../../src/core3d/soft/fixed/facet-dense.ts";
import { freezeMesh, applyFixed, freezeIntoDoc, fixedToJSON } from "../../../../../src/core3d/soft/fixed/index.ts";
import type { FixedMesh } from "../../../../../src/core3d/soft/fixed/index.ts";
import { closestOnSurface } from "../../../../../src/core3d/soft/fixed/mesh.ts";
import { makeMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { createDoc } from "../../../../../src/core3d/doc/edit.ts";
import { LEAF_REGIONS, groupRegions, leafOfBone, FINGERS } from "../../../../../src/core3d/human/regions.ts";
import { HEIGHTS, FACE, TORSO_FRONT, TORSO_BACK, FACE_BOXES, FACE_LINES, RINGS, RING_CHAINS, RING_ONLY, FACETING, sizeOf, HEAD_FEATURES } from "../../../../../src/core3d/human/statement.ts";
import type { Pt, Patch, PatchPt } from "../../../../../src/core3d/human/statement.ts";
import { triangulatePolygon } from "../../../../../src/core3d/soft/cdt.ts";
import type { P2 } from "../../../../../src/core3d/soft/cdt.ts";
import { headSource } from "./head.ts";
import { remeshHead, sizingField } from "./head-remesh.ts";
import { applySubdivision } from "../../../../../src/core3d/soft/remesh/subdivide.ts";

const [dataDir, outDir, workDir = outDir] = process.argv.slice(2);
if (!dataDir || !outDir) throw new Error("usage: node build.ts <data> <out> [work]");
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(workDir, { recursive: true });
const log: string[] = [];
const out = (s: string) => (console.log(s), log.push(s));
const t0 = performance.now();

const src = S.readSource(dataDir);
// ---------- shapes ----------
const heightOf = (shape: V3[]) => {
  let lo = Infinity;
  let hi = -Infinity;
  for (const f of src.faces) if (f.g === "body") for (const i of f.v) ((lo = Math.min(lo, shape[i][1])), (hi = Math.max(hi, shape[i][1])));
  return hi - lo;
};
const lifted = (shape: V3[]) => {
  const l = S.soleLift(src, shape);
  return shape.map((p) => [p[0], p[1] + l, p[2]] as V3);
};
const solveHeight = (sex: "female" | "male", h: number) => {
  const h0 = heightOf(S.shapeOf(src, S.adult(sex, 0)));
  const h1 = heightOf(S.shapeOf(src, S.adult(sex, 1)));
  const h2 = heightOf(S.shapeOf(src, S.adult(sex, -1)));
  const w = h >= h0 ? (h - h0) / (h1 - h0) : -(h0 - h) / (h0 - h2);
  return { w, h0 };
};
const sexes = ["female", "male"] as const;
const heightW: Record<string, number> = {};
const shape: Record<string, V3[]> = {};
for (const sex of sexes) {
  const { w, h0 } = solveHeight(sex, HEIGHTS[sex]);
  heightW[sex] = w;
  shape[sex] = lifted(S.shapeOf(src, S.adult(sex, w)));
  out(`${sex}: default height ${h0.toFixed(3)} m; height target weight ${w.toFixed(4)} (slider ${(0.5 + w / 2).toFixed(4)}) -> ${heightOf(shape[sex]).toFixed(3)} m`);
}
const frame = lifted(S.shapeOf(src, S.adult("female", 0))); // statement frame

// ---------- dense body ----------
const { checkMesh } = await import("../../../../../src/core3d/kernel/mesh/validity.ts");
if (process.env.P71_EYE) S.setEyeReach(+process.env.P71_EYE);
const dense = S.denseBody(src, frame);
for (const r of dense.report) out(r);
let combos: Combo[] = dense.combos;
let P = S.evalCombos(combos, frame);
let T = Uint32Array.from(dense.triangles);
let bone = dense.bone;
const at = (i: number): V3 => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
const vnormals = () => {
  const N = new Float64Array(P.length);
  for (let t = 0; t < T.length; t += 3) {
    const a = at(T[t]);
    const n = S.cross(S.sub(at(T[t + 1]), a), S.sub(at(T[t + 2]), a));
    for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) N[T[t + k] * 3 + c] += n[c];
  }
  for (let i = 0; i < N.length; i += 3) {
    const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
    N[i] /= l;
    N[i + 1] /= l;
    N[i + 2] /= l;
  }
  return N;
};

// joints on the frame
const J = (b: string) => S.boneHead(src, frame, b);
const JT = (b: string) => S.boneTail(src, frame, b);
const handBack = (side: "L" | "R"): V3 => {
  const wrist = J(`wrist.${side}`);
  const mcp = [2, 5].map((f) => J(`finger${f}-1.${side}`));
  const axis = S.norm(S.sub(J(`finger3-1.${side}`), wrist));
  let back = S.norm(S.cross(axis, S.sub(mcp[0], mcp[1])));
  if ((side === "L" && back[0] < 0) || (side === "R" && back[0] > 0)) back = S.scl(back, -1);
  return back;
};

// ---------- labels ----------
const labelOf = (i: number, N: Float64Array): string => {
  const p = at(i);
  const b = bone[i];
  const side = b.endsWith(".R") ? "R" : "L";
  const palmSide = /wrist|metacarpal/.test(b) ? S.dot([N[i * 3], N[i * 3 + 1], N[i * 3 + 2]], handBack(side)) < 0 : false;
  const leaf = leafOfBone(b, N[i * 3 + 2] > 0, palmSide);
  if (leaf) return leaf;
  if (N[i * 3 + 1] < -0.35 && p[1] < 1.42) return "jaw";
  const ax = Math.abs(p[0]);
  for (const box of FACE_BOXES) {
    const x = box.side ? ax : p[0];
    if (x >= box.min[0] && x <= box.max[0] && p[1] >= box.min[1] && p[1] <= box.max[1] && p[2] >= box.min[2] && p[2] <= box.max[2])
      return box.side ? `${p[0] >= 0 ? "left" : "right"}_${box.leaf}` : box.leaf;
  }
  if (p[1] < 1.4 && p[2] < 0.07) return "neck";
  return "scalp";
};
let label: string[] = [];
const relabel = () => {
  const N = vnormals();
  label = combos.map((_, i) => labelOf(i, N));
};
relabel();
const label0 = label.slice(); // the dense source labels, for the deviation per region
const leafSet = new Set(LEAF_REGIONS);
for (const l of new Set(label)) if (!leafSet.has(l)) throw new Error(`label ${l} is not a leaf region`);

// ---------- rings ----------
const ringCorners: number[] = [];
const ringInfo = new Map<string, number[]>();
const ringChains: number[][] = [];
const mirrorV = (v: V3): V3 => [-v[0], v[1], v[2]];
for (const r of RINGS) {
  for (const side of ["L", "R"] as const) {
    if (side === "R" && !r.bone.endsWith(".L")) continue;
    const bn = side === "L" ? r.bone : r.bone.replace(/\.L$/, ".R");
    const head = J(bn);
    const tail = JT(bn);
    const mid = !r.bone.endsWith(".L"); // a ring across the mirror plane: kept exactly symmetric
    const axis = mid ? S.norm([0, tail[1] - head[1], tail[2] - head[2]]) : S.norm(S.sub(tail, head));
    const within = new Set(r.within.map((w) => (side === "L" ? w : w.replace(/^left_/, "right_"))));
    let cut;
    let point: V3 = head;
    let tUsed = r.t;
    for (const [dt, strict] of [0, 0.05, -0.05, 0.1, -0.1, 0.15, 0.2, 0.25, 0.3].flatMap((d) => [[d, true], [d, false]] as [number, boolean][])) {
      tUsed = r.t + dt;
      point = S.add(head, S.scl(S.sub(tail, head), tUsed));
      if (mid) point = [0, point[1], point[2]];
      try {
        cut = cutLoop(P, T, { point, normal: axis, radius: r.radius, keep: strict ? (v) => within.has(label[v]) : undefined });
        if (!strict) out(`ring ${r.name} (${side}): loop leaves its regions at t ${tUsed.toFixed(2)}`);
        break;
      } catch {
        cut = undefined;
      }
    }
    if (!cut) throw new Error(`ring ${r.name} (${side}): no closed loop near t ${r.t}`);
    const n0 = combos.length;
    for (const a of cut.added) {
      const c = new Map<number, number>();
      for (const [s, w] of combos[a.a]) c.set(s, (c.get(s) ?? 0) + w * (1 - a.s));
      for (const [s, w] of combos[a.b]) c.set(s, (c.get(s) ?? 0) + w * a.s);
      combos.push([...c.entries()]);
      bone.push(a.s < 0.5 ? bone[a.a] : bone[a.b]);
      label.push(a.s < 0.5 ? label[a.a] : label[a.b]);
    }
    void n0;
    P = cut.positions;
    T = cut.triangles;
    // reference direction for corner angles
    let ref: V3 = r.ref === "front" ? [0, 0, 1] : r.ref === "up" ? [0, 1, 0] : handBack(side);
    ref = S.norm(S.sub(ref, S.scl(axis, S.dot(ref, axis))));
    const W = S.cross(axis, ref);
    // corners at equal steps of perimeter, the first one where the direction from the loop's centre
    // is `offset` degrees round from the reference; the right side runs the other way round
    const L = cut.loop;
    const ctr = S.mean(L.map(at));
    const ang = L.map((v) => {
      const q = S.sub(at(v), ctr);
      return Math.atan2(S.dot(q, W), S.dot(q, ref));
    });
    const sgn = side === "R" ? -1 : 1;
    let first = 0;
    {
      let bd = Infinity;
      const target = sgn * ((r.offset * Math.PI) / 180);
      ang.forEach((a, i) => {
        let d = Math.abs(a - target) % (2 * Math.PI);
        d = Math.min(d, 2 * Math.PI - d);
        if (d < bd) ((bd = d), (first = i));
      });
    }
    // walking direction: the one in which the angle grows (left) or shrinks (right)
    const nl = L.length;
    let dAng = ang[(first + 1) % nl] - ang[first];
    if (dAng > Math.PI) dAng -= 2 * Math.PI;
    if (dAng < -Math.PI) dAng += 2 * Math.PI;
    const step = dAng * sgn > 0 ? 1 : -1;
    const walk = Array.from({ length: nl }, (_, k) => L[(((first + step * k) % nl) + nl) % nl]);
    const cum = [0];
    for (let k = 1; k <= nl; k++) cum.push(cum[k - 1] + S.len(S.sub(at(walk[k % nl]), at(walk[k - 1]))));
    const per = cum[nl];
    const chosen: number[] = [];
    for (let k = 0; k < r.n; k++) {
      const want = (per * k) / r.n;
      let best = -1;
      let bd = Infinity;
      for (let i = 0; i < nl; i++) if (Math.abs(cum[i] - want) < bd && !chosen.includes(walk[i])) ((bd = Math.abs(cum[i] - want)), (best = walk[i]));
      chosen.push(best);
    }
    if (mid)
      for (let k = 0; k < chosen.length; k++) {
        if (P[chosen[k] * 3] >= -1e-7) continue;
        // the mirror of the matching corner on the other side, snapped to the loop
        const partner = chosen.filter((x) => P[x * 3] > 1e-7).reduce((a, b) => {
          const q = at(chosen[k]);
          const da = S.len(S.sub([-P[a * 3], P[a * 3 + 1], P[a * 3 + 2]], q));
          const db = S.len(S.sub([-P[b * 3], P[b * 3 + 1], P[b * 3 + 2]], q));
          return db < da ? b : a;
        });
        const target: V3 = [-P[partner * 3], P[partner * 3 + 1], P[partner * 3 + 2]];
        chosen[k] = L.reduce((a, b) => (S.len(S.sub(at(b), target)) < S.len(S.sub(at(a), target)) ? b : a));
      }
    ringCorners.push(...chosen);
    ringInfo.set(side === "L" ? r.name : r.name.replace(/^left_/, "right_"), chosen);
    ringChains.push([...cut.loop, cut.loop[0]]);
    if (side === "L") out(`ring ${r.name}: t ${tUsed.toFixed(2)}, loop of ${cut.loop.length} dense points, ${r.n} corners`);
  }
}
void mirrorV;
// finger tips: the farthest point along the last segment
// finger tips 1 to 5, then toe tips 6 to 10 (the farthest point of the toe along its last bone)
const tipOf = (f: number, side: "L" | "R") => {
  const toe = f > 5 ? f - 5 : 0;
  const b = toe ? `toe${toe}-${toe === 1 ? 2 : 3}.${side}` : `finger${f}-3.${side}`;
  const head = J(b);
  const axis = S.norm(S.sub(JT(b), head));
  const leaf = toe ? `${side === "L" ? "left" : "right"}_toe_${toe}` : `${side === "L" ? "left" : "right"}_${FINGERS[f - 1]}_3`;
  let best = -1;
  let bd = -Infinity;
  for (let i = 0; i < combos.length; i++) if (label[i] === leaf) {
    const d = S.dot(S.sub(at(i), head), axis);
    if (d > bd) ((bd = d), (best = i));
  }
  return best;
};
let tips: number[] = [];
for (const side of ["L", "R"] as const) for (let f = 1; f <= 10; f++) tips.push(tipOf(f, side));

// ---------- structure: rings as n-gons, fixed strips between rings, tip fans ----------
// Built on the dense mesh before faceting, so faceting never touches a limb or finger band:
// 1. every ring's dense loop is collapsed along itself onto its n corners (the chords become edges);
// 2. the dense faces between two rings of a chain are replaced by 2n triangles with one diagonal rule;
// 3. the dense faces past a finger's last ring are replaced by a fan to the tip.
let SNAP: { F: number[]; combos: Combo[]; label: string[]; neck: number[] } = { F: [], combos: [], label: [], neck: [] };
const strip: number[][] = []; // edges to keep through faceting
const eyeCorners: number[] = []; // corners of the stated patches
const freeEdges = new Set<number[]>(); // P7.2c: patch edges that are not stated (the sliver pass may flip them)
const patchIds = new Map<string, number>(); // "<patch>:<L:|R:><point>" -> vertex
{
  const checkShapesOf = [P, ...sexes.map((s) => S.evalCombos(combos, shape[s]))];
  const remapV = new Int32Array(combos.length).map((_, i) => i);
  for (const r of ringChains.keys()) {
    const loop = ringChains[r].slice(0, -1);
    const name = [...ringInfo.keys()][r];
    const chosen = new Set(ringInfo.get(name)!);
    const n = loop.length;
    const idx = loop.map((v) => chosen.has(v));
    for (let i = 0; i < n; i++) {
      if (idx[i]) continue;
      // onto the nearer corner along the loop (by length, so mirrored loops collapse the mirrored way)
      let f = 1;
      let lf = S.len(S.sub(at(loop[(i + 1) % n]), at(loop[i])));
      while (!idx[(i + f) % n]) (f++, (lf += S.len(S.sub(at(loop[(i + f) % n]), at(loop[(i + f - 1) % n])))));
      let b = 1;
      let lb = S.len(S.sub(at(loop[(i - 1 + n) % n]), at(loop[i])));
      while (!idx[(i - b + n) % n]) (b++, (lb += S.len(S.sub(at(loop[(i - b + n) % n]), at(loop[(i - b + 1 + n) % n])))));
      remapV[loop[i]] = lf < lb ? loop[(i + f) % n] : loop[(i - b + n) % n];
    }
  }
  const mapped: number[] = [];
  for (let t = 0; t < T.length; t += 3) {
    const a = remapV[T[t]], b = remapV[T[t + 1]], c = remapV[T[t + 2]];
    if (a !== b && b !== c && a !== c) mapped.push(a, b, c);
  }
  let F = mapped;
  if (process.env.P71_DIAG) {
    const names = [...ringInfo.keys()];
    names.forEach((nm, r) => {
      const rm = new Int32Array(combos.length).map((_, i) => i);
      for (let i = 0; i < combos.length; i++) if (ringChains[r].includes(i)) rm[i] = remapV[i];
      const G: number[] = [];
      for (let t = 0; t < T.length; t += 3) { const a = rm[T[t]], b = rm[T[t + 1]], c = rm[T[t + 2]]; if (a !== b && b !== c && a !== c) G.push(a, b, c); }
      const msg = checkMesh(makeMesh({ positions: P, triangles: Uint32Array.from(G) })).message;
      if (!msg.startsWith("valid")) out(`  ring ${nm}: ${msg} (loop ${ringChains[r].length - 1})`);
    });
  }
  out(`structure, rings collapsed: ${checkMesh(makeMesh({ positions: P, triangles: Uint32Array.from(F) })).message}`);
  const ek2 = (a: number, b: number) => (a < b ? a * 1e6 + b : b * 1e6 + a);
  const edgeFaces = () => {
    const m = new Map<number, number[]>();
    for (let t = 0; t < F.length; t += 3) for (let k = 0; k < 3; k++) {
      const key = ek2(F[t + k], F[t + ((k + 1) % 3)]);
      (m.get(key) ?? m.set(key, []).get(key)!).push(t);
    }
    return m;
  };
  const allRings = [...ringInfo.entries()];
  const chordKeys = new Set<number>();
  for (const [, R] of allRings) R.forEach((x, i) => chordKeys.add(ek2(x, R[(i + 1) % R.length])));
  {
    const fe = edgeFaces();
    const bad = allRings.filter(([, R]) => R.some((x, i) => fe.get(ek2(x, R[(i + 1) % R.length]))?.length !== 2)).map(([nm]) => nm);
    if (bad.length) out(`structure: rings without clean chords after the collapse: ${bad.join(", ")}`);
  }
  const cornerOf = new Map<number, string>();
  for (const [nm, R] of allRings) for (const x of R) cornerOf.set(x, nm);
  /** Faces reachable from chord (a, b) on the side not containing face `other`, never crossing a ring chord. */
  const region = (a: number, b: number, side: number) => {
    const fe = edgeFaces();
    const start = fe.get(ek2(a, b))![side];
    const seen = new Set([start]);
    const st = [start];
    while (st.length) {
      const t = st.pop()!;
      for (let k = 0; k < 3; k++) {
        const key = ek2(F[t + k], F[t + ((k + 1) % 3)]);
        if (chordKeys.has(key)) continue;
        for (const u of fe.get(key)!) if (!seen.has(u)) (seen.add(u), st.push(u));
      }
    }
    const rings = new Set<string>();
    for (const t of seen) for (let k = 0; k < 3; k++) { const nm = cornerOf.get(F[t + k]); if (nm) rings.add(nm); }
    return { faces: seen, start, rings };
  };
  const dirHas = (t: number, a: number, b: number) => [0, 1, 2].some((k) => F[t + k] === a && F[t + ((k + 1) % 3)] === b);
  const replace = (faces: Set<number>, tris: number[][]) => {
    const next: number[] = [];
    for (let t = 0; t < F.length; t += 3) if (!faces.has(t)) next.push(F[t], F[t + 1], F[t + 2]);
    for (const x of tris) next.push(...x);
    F = next;
  };
  const sidesOf = (nm: string) => [nm, nm.replace(/^left_/, "right_")];
  let bands = 0;
  const skipped: string[] = [];
  const leftDiag = new Map<string, boolean>();
  for (const ch of RING_CHAINS)
    for (const sideIdx of [0, 1]) {
      const names = ch.rings.map((nm) => sidesOf(nm)[sideIdx]);
      for (let k = 0; k + 1 < names.length; k++) {
        const A = ringInfo.get(names[k])!;
        const B = ringInfo.get(names[k + 1])!;
        let band = null;
        for (const s of [0, 1]) {
          const r = region(A[0], A[1], s);
          if (r.rings.has(names[k + 1])) { band = r; break; }
        }
        if (!band || band.rings.size !== 2) { skipped.push(`${names[k]} to ${names[k + 1]}${band ? ` (touches ${[...band.rings].join(", ")})` : ""}`); continue; }
        const flip = !dirHas(band.start, A[0], A[1]);
        const n = A.length;
        const tris: number[][] = [];
        for (let i = 0; i < n; i++) {
          // one diagonal rule on both sides; the right side's corners run the other way round, so the
          // mirrored diagonal is the other one of the quad
          const a0 = A[i], a1 = A[(i + 1) % n], b0 = B[i], b1 = B[(i + 1) % n];
          // the quad is split on the diagonal that gives the larger smallest angle (a mirror-safe rule)
          const qa = [[a0, a1, b1], [a0, b1, b0]];
          const qb = [[a0, a1, b0], [a1, b1, b0]];
          const worst = (q: number[][]) => Math.min(...q.map((x) => Math.min(...checkShapesOf.map((X) => smallestAngle(X, x[0], x[1], x[2])))));
          // the right side reuses the left side's choice (its corner k mirrors the left corner k)
          const dk = `${ch.rings[k]}:${i}`;
          const useA = sideIdx === 0 ? worst(qa) >= worst(qb) : leftDiag.get(dk)!;
          if (sideIdx === 0) leftDiag.set(dk, useA);
          const q = useA ? qa : qb;
          for (const x of q) tris.push(flip ? [x[0], x[2], x[1]] : x);
          strip.push([a0, b0], useA ? [a0, b1] : [a1, b0]);
        }
        replace(band.faces, tris);
        bands++;
        const worstA = Math.min(...tris.map((x) => smallestAngle(P, x[0], x[1], x[2])));
        if (worstA < 15) skipped.push(`${names[k]} to ${names[k + 1]} smallest ${worstA.toFixed(1)}`);
      }
      if (ch.tip) {
        const N = ringInfo.get(names.at(-1)!)!;
        const tip = tips[(sideIdx === 0 ? 0 : 10) + ch.tip - 1];
        let cap = null;
        for (const s of [0, 1]) {
          const r = region(N[0], N[1], s);
          if (r.rings.size === 1 && [...r.faces].some((t) => F[t] === tip || F[t + 1] === tip || F[t + 2] === tip)) { cap = r; break; }
        }
        if (!cap) { skipped.push(`${names.at(-1)} tip`); continue; }
        const flip = !dirHas(cap.start, N[0], N[1]);
        const n = N.length;
        replace(cap.faces, N.map((a, i) => (flip ? [N[(i + 1) % n], a, tip] : [a, N[(i + 1) % n], tip])));
        for (const a of N) strip.push([a, tip]);
        const worstT = Math.min(...N.map((a, i) => smallestAngle(P, a, N[(i + 1) % n], tip)));
        if (worstT < 15) skipped.push(`${names.at(-1)} tip smallest ${worstT.toFixed(1)}`);
        bands++;
      }
    }
  out(`structure: ${bands} bands and tip fans as fixed strips${skipped.length ? `; left to faceting: ${skipped.join("; ")}` : ""}`);

  // P7.10: the dense mesh before the patches (the face is still the source surface here), with
  // the neck ring as a loop of chords; the head is remeshed from it
  SNAP = { F: F.slice(), combos: combos.slice(), label: label.slice(), neck: ringInfo.get("neck")!.slice() };
  // ---- stated patches (the face): the dense surface inside an outline replaced by stated planes ----
  // Points are resolved on the frame as combinations (new dense vertices, except the outline
  // corners, which are dense vertices on the outline loop). The outline loop is the dense shortest
  // path through the outline corners (the right half the mirror of the left); the faces inside are
  // dropped, the loop is collapsed onto its corners (like a ring), and the planes are the
  // constrained Delaunay triangulation of the left half seen from the patch centre, mirrored.
  const statedPatch = (name: string, spec: Patch) => {
    P = S.evalCombos(combos, frame);
    const Tf = Uint32Array.from(F);
    const comboAt = (t: number, w: number[]): Combo => {
      const c = new Map<number, number>();
      for (let k = 0; k < 3; k++) for (const [s, x] of combos[Tf[t + k]]) c.set(s, (c.get(s) ?? 0) + x * w[k]);
      return [...c.entries()].filter(([, x]) => Math.abs(x) > 1e-9);
    };
    const mix = (a: Combo, b: Combo, t: number): Combo => {
      const c = new Map<number, number>();
      for (const [s, x] of a) c.set(s, (c.get(s) ?? 0) + x * (1 - t));
      for (const [s, x] of b) c.set(s, (c.get(s) ?? 0) + x * t);
      return [...c.entries()].filter(([, x]) => Math.abs(x) > 1e-9);
    };
    const frontHit = (x: number, y: number, sz = 1) => {
      let best = -1;
      let bz = -Infinity;
      let bw = [0, 0, 0];
      for (let t = 0; t < Tf.length; t += 3) {
        const a = at(Tf[t]), b = at(Tf[t + 1]), c = at(Tf[t + 2]);
        const d = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (Math.abs(d) < 1e-14) continue;
        const w1 = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / d;
        const w2 = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / d;
        const w0 = 1 - w1 - w2;
        if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
        const z = sz * (w0 * a[2] + w1 * b[2] + w2 * c[2]);
        if (z > bz) ((bz = z), (best = t), (bw = [w0, w1, w2]));
      }
      if (best < 0) throw new Error(`${name}: no surface in front at (${x}, ${y})`);
      return { t: best, w: bw };
    };
    const nearHit = (p: V3) => {
      const c = closestOnSurface(P, Tf, p);
      return { t: c.face * 3, w: [...c.bary] };
    };
    // name -> combo, per side; and the triangle vertex the point sits nearest (for label and bone)
    const resolved = new Map<string, { combo: Combo; near: number }>();
    const key = (n: string, sx: number) => (spec.points[n] && isMid(n) ? n : `${sx > 0 ? "L" : "R"}:${n}`);
    const split = new Set(spec.split ?? []);
    const isMid = (n: string): boolean => {
      if (split.has(n)) return false; // P7.2: a split midline point is a mirror pair
      const p = spec.points[n];
      if ("front" in p) return p.front[0] === 0;
      if ("back" in p) return p.back[0] === 0;
      if ("near" in p) return p.near[0] === 0;
      const ends = p.between.slice(0, 2).map((e) => (typeof e === "string" ? isMid(e) : "front" in e ? e.front[0] === 0 : "back" in e ? e.back[0] === 0 : "near" in e ? e.near[0] === 0 : false));
      return ends.every(Boolean);
    };
    const pointOf = (p: PatchPt | string, sx: number): { combo: Combo; near: number } => {
      if (typeof p === "string") return resolvePt(p, sx);
      if ("between" in p) {
        const A = pointOf(p.between[0], sx);
        const B = pointOf(p.between[1], sx);
        return { combo: mix(A.combo, B.combo, p.between[2]), near: p.between[2] < 0.5 ? A.near : B.near };
      }
      const h = "front" in p ? frontHit(sx * p.front[0], p.front[1]) : "back" in p ? frontHit(sx * p.back[0], p.back[1], -1) : nearHit([sx * p.near[0], p.near[1], p.near[2]]);
      const k = h.w.indexOf(Math.max(...h.w));
      return { combo: comboAt(h.t, h.w), near: Tf[h.t + k] };
    };
    function resolvePt(n: string, sx: number): { combo: Combo; near: number } {
      const k = key(n, sx);
      if (!resolved.has(k)) {
        if (!spec.points[n]) throw new Error(`${name}: no point ${n}`);
        let p = spec.points[n];
        if (split.has(n)) {
          const w = spec.splitHalf ?? 0.005;
          if ("front" in p) p = { front: [w, p.front[1]] };
          else if ("back" in p) p = { back: [w, p.back[1]] };
          else if ("near" in p) p = { near: [w, p.near[1], p.near[2]] };
          else throw new Error(`${name}: split point ${n} must be front, back or near`);
        }
        resolved.set(k, pointOf(p, sx));
      }
      return resolved.get(k)!;
    }
    // adjacency and a position mirror of the dense vertices
    const nb = new Map<number, Set<number>>();
    for (let t = 0; t < F.length; t += 3) for (let k = 0; k < 3; k++) {
      const a = F[t + k], b = F[t + ((k + 1) % 3)];
      (nb.get(a) ?? nb.set(a, new Set()).get(a)!).add(b);
      (nb.get(b) ?? nb.set(b, new Set()).get(b)!).add(a);
    }
    const posKey = (x: number, y: number, z: number) => `${Math.round(x * 1e6)},${Math.round(y * 1e6)},${Math.round(z * 1e6)}`;
    const byPos = new Map<string, number>();
    for (const v of nb.keys()) byPos.set(posKey(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]), v);
    const mir = (v: number) => {
      const m = byPos.get(posKey(-P[v * 3], P[v * 3 + 1], P[v * 3 + 2]));
      if (m === undefined) throw new Error(`${name}: dense vertex ${v} has no mirror`);
      return m;
    };
    const dpath = (a: number, b: number): number[] => {
      const D = new Map<number, number>([[a, 0]]);
      const prev = new Map<number, number>();
      const open = new Set([a]);
      while (open.size) {
        let v = -1;
        let dv = Infinity;
        for (const x of open) if (D.get(x)! < dv) ((dv = D.get(x)!), (v = x));
        open.delete(v);
        if (v === b) break;
        for (const w of nb.get(v)!) {
          if (w !== b && P[w * 3] <= 1e-7) continue; // the left half only: the mirror never meets it
          const nd = dv + S.len(S.sub(at(v), at(w)));
          if (nd < (D.get(w) ?? Infinity)) (D.set(w, nd), prev.set(w, v), open.add(w));
        }
      }
      const out: number[] = [];
      for (let v: number | undefined = b; v !== undefined; v = prev.get(v)) out.push(v);
      return out.reverse();
    };
    // outline corners as dense vertices (snapped), left half and its mirror
    const snapped = new Map<string, number>();
    const snap = (n: string, sx: number): number => {
      if (sx < 0) return isMid(n) ? snap(n, 1) : mir(snap(n, 1));
      if (snapped.has(n)) return snapped.get(n)!;
      const q = S.evalCombos([resolvePt(n, 1).combo], frame);
      let best = -1;
      let bd = Infinity;
      for (const v of nb.keys()) {
        if (isMid(n) && Math.abs(P[v * 3]) > 1e-7) continue;
        const d = Math.hypot(P[v * 3] - q[0], P[v * 3 + 1] - q[1], P[v * 3 + 2] - q[2]);
        if (d < bd) ((bd = d), (best = v));
      }
      snapped.set(n, best);
      return best;
    };
    const leftC = spec.outline.map((n) => snap(n, 1));
    const half: number[] = [];
    for (let i = 0; i + 1 < leftC.length; i++) half.push(...dpath(leftC[i], leftC[i + 1]).slice(i ? 1 : 0));
    const right = half.map(mir).reverse(); // from the bottom midline back to the top one
    const loop = [...half, ...right.slice(1, -1)];
    if (new Set(loop).size !== loop.length) { const dup = loop.find((v, i) => loop.indexOf(v) !== i)!; throw new Error(`${name}: outline loop touches itself at ${at(dup).map((x) => x.toFixed(4))}; corners ${leftC.map((c, i) => spec.outline[i] + "@" + at(c).map((x) => x.toFixed(3))).join(" ")}`); }
    const corners = new Set([...leftC, ...leftC.map(mir)]);
    // faces inside: flood from the face under the first midline point below the top, not crossing the loop
    const loopE = new Set<number>();
    for (let i = 0; i < loop.length; i++) loopE.add(ek2(loop[i], loop[(i + 1) % loop.length]));
    const fe = edgeFaces();
    const mp = spec.points[spec.midline[Math.floor(spec.midline.length / 2)]];
    const seedT = "front" in mp ? frontHit(0, mp.front[1]).t : "back" in mp ? frontHit(0, mp.back[1], -1).t : 0;
    const inF = new Set<number>([seedT]);
    const st = [seedT];
    while (st.length) {
      const t = st.pop()!;
      for (let k = 0; k < 3; k++) {
        const kk = ek2(F[t + k], F[t + ((k + 1) % 3)]);
        if (loopE.has(kk)) continue;
        for (const u of fe.get(kk)!) if (!inF.has(u)) (inF.add(u), st.push(u));
      }
    }
    if (inF.size > F.length / 3 / 4) throw new Error(`${name}: the outline does not close (${inF.size} faces inside)`);
    // collapse the loop onto its corners (nearer corner by length along the loop)
    const nl = loop.length;
    const cum = [0];
    for (let k = 1; k <= nl; k++) cum.push(cum[k - 1] + S.len(S.sub(at(loop[k % nl]), at(loop[k - 1]))));
    const isC = loop.map((v) => corners.has(v));
    const rm = new Map<number, number>();
    for (let i = 0; i < nl; i++) {
      if (isC[i]) continue;
      let f = 1;
      while (!isC[(i + f) % nl]) f++;
      let b = 1;
      while (!isC[(i - b + nl) % nl]) b++;
      const lf = (i + f <= nl ? cum[i + f] : cum[nl] + cum[(i + f) % nl]) - cum[i];
      const lb = cum[i] - (i - b >= 0 ? cum[i - b] : cum[i - b + nl] - cum[nl]);
      rm.set(loop[i], lf <= lb ? loop[(i + f) % nl] : loop[(i - b + nl) % nl]);
    }
    // mirrored loop points must collapse the mirrored way
    for (const v of half) if (rm.has(v)) rm.set(mir(v), mir(rm.get(v)!));
    const G: number[] = [];
    for (let t = 0; t < F.length; t += 3) {
      if (inF.has(t)) continue;
      const a = rm.get(F[t]) ?? F[t], b = rm.get(F[t + 1]) ?? F[t + 1], c = rm.get(F[t + 2]) ?? F[t + 2];
      if (a !== b && b !== c && a !== c) G.push(a, b, c);
    }
    // the points: outline corners are dense ids, the rest new vertices
    const idOf = new Map<string, number>();
    for (const sx of [1, -1])
      spec.outline.forEach((n) => idOf.set(key(n, sx), snap(n, sx)));
    const all = [...spec.outline, ...spec.midline, ...Object.keys(spec.points).filter((n) => !spec.outline.includes(n) && !spec.midline.includes(n))];
    for (const n of all)
      for (const sx of isMid(n) ? [1] : [1, -1]) {
        const k = key(n, sx);
        if (idOf.has(k)) continue;
        const r = resolvePt(n, sx);
        idOf.set(k, combos.length);
        combos.push(r.combo);
        bone.push(bone[r.near]);
        label.push(label[r.near]);
      }
    P = S.evalCombos(combos, frame);
    // left half, seen from the centre: azimuth and elevation
    const [cx, cy, cz] = spec.centre;
    const fz = spec.facing === "back" ? -1 : 1; // forward axis (0, 0, fz); right axis (fz, 0, 0)
    const leftNames = all;
    const ids = leftNames.map((n) => idOf.get(key(n, 1))!);
    const uv: P2[] = ids.map((v) => {
      const p = at(v);
      const h = Math.hypot(p[0] - cx, p[2] - cz);
      const az = Math.atan2(fz * (p[0] - cx), fz * (p[2] - cz));
      // a cylinder (arc length round the vertical axis, true height) for tall patches, else a sphere
      return spec.projection === "cylinder" ? [az * h, p[1] - cy] : [az, Math.atan2(p[1] - cy, h)];
    });
    const idx = (n: string) => leftNames.indexOf(n);
    const poly = [...spec.outline.slice().reverse().map(idx), ...spec.midline.map(idx)];
    // counter-clockwise
    let area = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = uv[poly[i]], b = uv[poly[(i + 1) % poly.length]];
      area += a[0] * b[1] - b[0] * a[1];
    }
    if (area < 0) poly.reverse();
    const res = triangulatePolygon(uv, ids.map((v) => at(v)), [poly], { goal: 0, budget: 0, segments: spec.edges.map(([a, b]) => [idx(a), idx(b)] as [number, number]) });
    if (res && process.env.P72C_PATCHDIAG) {
      const shp = sexes.map((s) => S.evalCombos(combos, shape[s]));
      for (const [a, b, c] of res.tris) {
        const v3 = [a, b, c].map((i) => ids[i]);
        const m = Math.min(...[P, ...shp].map((X) => smallestAngle(X, v3[0], v3[1], v3[2])));
        if (m < 15) out(`  ${name} thin ${[a, b, c].map((i) => leftNames[i]).join("/")} ${m.toFixed(1)}`);
      }
    }
    if (!res) {
      const segs: [number, number][] = [...spec.edges.map(([a, b]) => [idx(a), idx(b)] as [number, number]), ...poly.map((a, i) => [a, poly[(i + 1) % poly.length]] as [number, number])];
      const o = (a: P2, b: P2, c: P2) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
      const bad: string[] = [];
      for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
        const [a, b] = segs[i], [c, d] = segs[j];
        if (new Set([a, b, c, d]).size < 4) continue;
        if (o(uv[a], uv[b], uv[c]) * o(uv[a], uv[b], uv[d]) < 0 && o(uv[c], uv[d], uv[a]) * o(uv[c], uv[d], uv[b]) < 0) bad.push(`${leftNames[a]}-${leftNames[b]} x ${leftNames[c]}-${leftNames[d]}`);
      }
      out(`${name}: crossing ${bad.join("; ") || "none found"}`);
    }
    if (!res || res.tris.some((t) => t.some((i) => i >= uv.length))) throw new Error(`${name}: the patch did not triangulate (${res ? "points added" : "crossing edges"})`);
    const tris: number[][] = [];
    for (const [a, b, c] of res.tris) {
      const L3 = [a, b, c].map((i) => leftNames[i]);
      tris.push(L3.map((n) => idOf.get(key(n, 1))!));
      if (L3.every((n) => isMid(n))) continue;
      const R3 = L3.map((n) => idOf.get(key(n, -1))!);
      tris.push([R3[0], R3[2], R3[1]]);
    }
    // P7.2: the row of mirror-symmetric planes across the midline at the split points
    if (split.size) {
      const dirE = new Set<string>();
      for (const x of tris) for (let k = 0; k < 3; k++) dirE.add(`${x[k]},${x[(k + 1) % 3]}`);
      const chain = [spec.outline[0], ...spec.midline, spec.outline.at(-1)!];
      const L = (n: string) => idOf.get(key(n, 1))!;
      const R = (n: string) => idOf.get(key(n, -1))!;
      const row: number[][] = [];
      for (let i = 0; i + 1 < chain.length; i++) {
        const a = chain[i], b = chain[i + 1];
        const sa = split.has(a), sb = split.has(b);
        if (sa && sb) row.push([L(a), L(b), R(b)], [L(a), R(b), R(a)]);
        else if (sa) row.push([L(a), L(b), R(a)]);
        else if (sb) row.push([L(a), L(b), R(b)]);
      }
      let n = 0;
      for (const x of row) {
        // orient against the neighbouring patch faces: a shared edge runs the other way
        const same = [0, 1, 2].some((k) => dirE.has(`${x[k]},${x[(k + 1) % 3]}`));
        const y = same ? [x[0], x[2], x[1]] : x;
        tris.push(y);
        for (let k = 0; k < 3; k++) dirE.add(`${y[k]},${y[(k + 1) % 3]}`);
        n++;
      }
      out(`patch ${name}: ${n} mirror-symmetric planes across the midline at ${[...split].join(", ")}`);
    }
    for (const x of tris) G.push(...x);
    F = G;
    // P7.2c: the stated edges (spec edges, outline, midline) stay; the rest of the triangulation may be flipped later
    const stated = new Set<string>();
    const sk = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
    for (const sx of [1, -1]) {
      for (const [a, b] of spec.edges) stated.add(sk(idOf.get(key(a, sx))!, idOf.get(key(b, sx))!));
      const chainN = [...spec.outline, ...spec.midline.slice().reverse()];
      for (let i = 0; i < chainN.length; i++) stated.add(sk(idOf.get(key(chainN[i], sx))!, idOf.get(key(chainN[(i + 1) % chainN.length], sx))!));
    }
    for (const x of tris)
      for (let k = 0; k < 3; k++) {
        const e = [x[k], x[(k + 1) % 3]];
        strip.push(e);
        if (!stated.has(sk(e[0], e[1]))) freeEdges.add(e);
      }
    const pc = new Set(tris.flat());
    eyeCorners.push(...pc);
    for (const [k, v] of idOf) patchIds.set(`${name}:${k}`, v);
    let small = 180;
    for (const x of tris) small = Math.min(small, smallestAngle(P, x[0], x[1], x[2]));
    out(`patch ${name}: ${inF.size} dense faces replaced by ${tris.length} planes over ${pc.size} corners (outline ${nl} -> ${corners.size}); smallest angle ${small.toFixed(1)} (frame)`);
  };
  statedPatch("face", FACE);
  statedPatch("torso_front", TORSO_FRONT);
  statedPatch("torso_back", TORSO_BACK);
  // compact
  const used = new Int32Array(combos.length).fill(-1);
  const keep: number[] = [];
  for (const v of F) if (used[v] < 0) ((used[v] = keep.length), keep.push(v));
  combos = keep.map((i) => combos[i]);
  bone = keep.map((i) => bone[i]);
  label = keep.map((i) => label[i]);
  P = S.evalCombos(combos, frame);
  T = Uint32Array.from(F.map((v) => used[v]));
  const m = (v: number) => {
    if (used[v] < 0) {
      const where = [...[...allRings].filter(([, R]) => R.includes(v)).map(([n]) => `ring ${n}`), ...[...patchIds].filter(([, x]) => x === v).map(([k]) => `patch ${k}`), tips.includes(v) ? "tip" : "", eyeCorners.includes(v) ? "eye corner" : ""].filter(Boolean);
      throw new Error(`structure dropped kept vertex ${v} (${where.join(", ") || "a strip end"})`);
    }
    return used[v];
  };
  for (const [nm, R] of allRings) ringInfo.set(nm, R.map(m));
  ringCorners.length = 0;
  ringChains.length = 0;
  for (const [, R] of ringInfo) (ringCorners.push(...R), ringChains.push([...R, R[0]]));
  tips = tips.map(m);
  eyeCorners.splice(0, eyeCorners.length, ...eyeCorners.map(m));
  for (const [k, v] of patchIds) patchIds.set(k, m(v));
  for (const e of strip) ((e[0] = m(e[0])), (e[1] = m(e[1])));
  for (const [nm, X] of [["frame", P], ...sexes.map((s) => [s, S.evalCombos(combos, shape[s])])] as [string, Float64Array][]) {
    let small = 180, under = 0;
    const sv = new Set(strip.flat());
    for (let t = 0; t < T.length; t += 3) {
      if (!(sv.has(T[t]) && sv.has(T[t + 1]) && sv.has(T[t + 2]))) continue;
      const a = smallestAngle(X, T[t], T[t + 1], T[t + 2]);
      small = Math.min(small, a);
      if (a < 15) under++;
    }
    out(`structured ${nm}: ${checkMesh(makeMesh({ positions: X, triangles: T })).message}; strips smallest angle ${small.toFixed(1)}, ${under} under 15 degrees`);
  }
}

// ---------- hand anchors: the palm and the back of the hand get no seeds, only these stated points ----------
// knuckle row on the back and the palm, a back centre and a palm centre, thenar and hypothenar pads,
// and the webs between the fingers; everything else in the hand collapses onto them and the rings.
const handAnchors: number[] = [];
{
  const HAND_RE = /_(palm|hand_back|(thumb|index|middle|ring|little)_1)$/;
  for (const side of ["L", "R"] as const) {
    const sn = side === "L" ? "left" : "right";
    const ids: number[] = [];
    for (let i = 0; i < combos.length; i++) if (label[i].startsWith(sn) && HAND_RE.test(label[i])) ids.push(i);
    const back = handBack(side);
    const hd = (b: string) => J(`${b}.${side}`);
    const tl = (b: string) => JT(`${b}.${side}`);
    const thumbSide = S.norm(S.sub(hd("finger2-1"), hd("finger5-1")));
    /** The hand vertex nearest the ray from p along d (on the d side). */
    const toward = (p: V3, d: V3) => {
      let best = -1;
      let bd = Infinity;
      for (const i of ids) {
        const q = S.sub(at(i), p);
        const s = S.dot(q, d);
        if (s <= 0) continue;
        const perp = S.len(S.sub(q, S.scl(d, s)));
        if (perp < bd) ((bd = perp), (best = i));
      }
      return best;
    };
    const nearest = (p: V3) => {
      let best = -1;
      let bd = Infinity;
      for (const i of ids) { const d = S.len(S.sub(at(i), p)); if (d < bd) ((bd = d), (best = i)); }
      return best;
    };
    const palm = S.scl(back, -1);
    const wrist = hd("wrist");
    for (let f = 2; f <= 5; f++) {
      handAnchors.push(toward(hd(`finger${f}-1`), back), toward(hd(`finger${f}-1`), palm));
    }
    const mid = S.scl(S.add(wrist, hd("finger3-1")), 0.5);
    handAnchors.push(toward(mid, back), toward(mid, palm));
    handAnchors.push(toward(S.add(wrist, S.scl(S.sub(hd("finger1-2"), wrist), 0.55)), S.norm(S.add(palm, S.scl(thumbSide, 0.6)))));
    handAnchors.push(toward(S.add(wrist, S.scl(S.sub(hd("finger5-1"), wrist), 0.45)), S.norm(S.add(palm, S.scl(thumbSide, -0.6)))));
    for (let f = 2; f <= 4; f++) {
      const h = S.scl(S.add(hd(`finger${f}-1`), hd(`finger${f + 1}-1`)), 0.5);
      const t = S.scl(S.add(tl(`finger${f}-1`), tl(`finger${f + 1}-1`)), 0.5);
      handAnchors.push(nearest(S.add(h, S.scl(S.sub(t, h), 0.4))));
    }
    handAnchors.push(nearest(S.scl(S.add(hd("finger1-2"), hd("finger2-1")), 0.5)));
  }
  // ears: the top of the rim and the point farthest out keep the flap standing
  for (const sn of ["left", "right"]) {
    const ids: number[] = [];
    for (let i = 0; i < combos.length; i++) if (label[i] === `${sn}_ear`) ids.push(i);
    const ext = (f: (p: V3) => number) => ids.reduce((a, b) => (f(at(b)) > f(at(a)) ? b : a));
    const c = S.mean(ids.map(at));
    const out1 = (p: V3) => Math.abs(p[0]);
    handAnchors.push(ext((p) => p[1]), ext(out1));
    // and the bowl: the point nearest the head behind the centre of the ear
    handAnchors.push(ext((p) => -out1(p) - 2 * Math.abs(p[2] - c[2]) - 2 * Math.abs(p[1] - c[1])));
  }
  out(`hand anchors: ${handAnchors.length} (${handAnchors.filter((a) => a < 0).length} missing)`);
}

// ---------- mirror pairs on the dense body ----------
const mirror = (() => {
  const n = combos.length;
  const M = new Int32Array(n).fill(-1);
  const cell = 0.003;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (let i = 0; i < n; i++) (grid.get(key(P[i * 3], P[i * 3 + 1], P[i * 3 + 2])) ?? grid.set(key(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]), []).get(key(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]))!).push(i);
  let worst = 0;
  let missing = 0;
  for (let i = 0; i < n; i++) {
    const q: V3 = [-P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    let best = -1;
    let bd = 2e-4;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++)
      for (const j of grid.get(`${Math.floor(q[0] / cell) + dx},${Math.floor(q[1] / cell) + dy},${Math.floor(q[2] / cell) + dz}`) ?? []) {
        const d = S.len(S.sub(q, at(j)));
        if (d < bd) ((bd = d), (best = j));
      }
    if (best < 0) missing++;
    else worst = Math.max(worst, bd);
    M[i] = best;
  }
  out(`dense mirror: ${n - missing} of ${n} paired, worst ${(worst * 1000).toFixed(3)} mm`);
  return M;
})();

{
  const bad: string[] = [];
  for (const [nm, R] of ringInfo) if (nm.startsWith("left_")) {
    const Rr = ringInfo.get(nm.replace(/^left_/, "right_"))!;
    const set = new Set(Rr);
    const miss = R.filter((c) => !set.has(mirror[c])).length;
    if (miss) bad.push(`${nm} (${miss})`);
  }
  const fset = new Set([...handAnchors, ...eyeCorners, ...tips]);
  const lone = [...fset].filter((c) => !fset.has(mirror[c])).length;
  const tri = new Set<string>();
  const kt = (a: number, b: number, c: number) => [a, b, c].sort((x, y) => x - y).join(",");
  for (let t = 0; t < T.length; t += 3) tri.add(kt(T[t], T[t + 1], T[t + 2]));
  const asym: string[] = [];
  for (let t = 0; t < T.length; t += 3) if (!tri.has(kt(mirror[T[t]], mirror[T[t + 1]], mirror[T[t + 2]]))) asym.push(at(T[t]).map((x) => x.toFixed(3)).join(",") + " " + label[T[t]]);
  const hist = new Map<string, number>();
  for (const a of asym) { const l = a.split(" ")[1]; hist.set(l, (hist.get(l) ?? 0) + 1); }
  out(`mirror check: ${asym.length} dense faces without a mirrored face${asym.length ? ` (${[...hist].map(([l, n]) => `${l} ${n}`).join(", ")})` : ""}`);
  out(`mirror check: rings without mirrored corners: ${bad.join(", ") || "none"}; stated points without a mirrored partner: ${lone}`);
}

// ---------- face lines and stated facets ----------
const headIds: number[] = [];
for (let i = 0; i < combos.length; i++) if (P[i * 3 + 1] > 1.36 && !/arm|hand|palm|shoulder/.test(label[i])) headIds.push(i);
const resolve = (pt: Pt | { patch: string }, mirrorX: boolean): number => {
  if ("patch" in pt) {
    const v = patchIds.get(`face:${mirrorX ? "R" : "L"}:${pt.patch}`);
    if (v === undefined) throw new Error(`no face patch point ${pt.patch}`);
    return v;
  }
  const s = mirrorX ? -1 : 1;
  for (const r of [0.003, 0.006, 0.01]) {
    let b = -1;
    for (const i of headIds) {
      const p = at(i);
      const ok = "front" in pt ? Math.hypot(p[0] - s * pt.front[0], p[1] - pt.front[1]) < r : Math.hypot(p[1] - pt.side[0], p[2] - pt.side[1]) < r && p[0] * s > 0;
      if (!ok) continue;
      const better = "front" in pt ? b < 0 || p[2] > P[b * 3 + 2] : b < 0 || p[0] * s > P[b * 3] * s;
      if (better) b = i;
    }
    if (b >= 0) return b;
  }
  throw new Error(`no surface at ${JSON.stringify(pt)}`);
};
const lines: number[][] = [];
for (const l of FACE_LINES) {
  lines.push(l.map((p) => resolve(p, false)));
  if (l.some((p) => ("front" in p ? p.front[0] !== 0 : true))) lines.push(l.map((p) => resolve(p, true)));
}
const noSeed = new Uint8Array(combos.length);
for (let i = 0; i < combos.length; i++) if (RING_ONLY.test(label[i])) noSeed[i] = 1;
const torsoPts: number[] = []; // the torso is stated by its two patches
// ear corners: the ear leaf is small and thin, and dart throwing can leave it with a handful of
// corners that fold it into a wedge; so its corners are forced, spread at EAR_STEP over the left
// ear (mirrored), which keeps the rim, bowl and lobe as a few planes
// P7.2c: the ear as a few stated planes. Its corners are the rim's outline seen from the side (the
// ear point farthest out in EAR_DIRS directions round its centre), the bowl (the point nearest the
// head inside the rim), the antihelix (the point farthest out inside the rim) and the tragus (the
// front attachment); the ear gets no seeds, so these are its only corners.
const EAR_DIRS = Number(process.env.P72C_EAR_DIRS ?? 7);
const earPts: number[] = [];
{
  const cand = label.map((l, i) => (l === "left_ear" ? i : -1)).filter((i) => i >= 0);
  const c = S.mean(cand.map(at));
  const pick = (f: (p: V3) => number) => cand.reduce((a, b) => (f(at(b)) > f(at(a)) ? b : a));
  const add = (i: number) => { if (earPts.every((j) => S.len(S.sub(at(i), at(j))) >= 0.006)) earPts.push(i); };
  // the rim: directions in the side plane (y up, z forward), starting straight up, going back
  for (let k = 0; k < EAR_DIRS; k++) {
    const a = (k / EAR_DIRS) * 2 * Math.PI;
    const dy = Math.cos(a), dz = -Math.sin(a);
    // the outer edge of the flap: farthest along the direction, a little favouring the points out from the head
    add(pick((p) => (p[1] - c[1]) * dy + (p[2] - c[2]) * dz + 0.15 * p[0]));
  }
  // the fold inside the rim: in each direction's sector, between 45 and 75 % of the reach, the point farthest out
  const reach = Math.max(...cand.map((i) => Math.hypot(at(i)[1] - c[1], at(i)[2] - c[2])));
  const polar = (p: V3) => ({ r: Math.hypot(p[1] - c[1], p[2] - c[2]) / reach, a: Math.atan2(-(p[2] - c[2]), p[1] - c[1]) });
  for (let k = 0; k < EAR_DIRS; k++) {
    const a = (k / EAR_DIRS) * 2 * Math.PI;
    const inSector = (p: V3) => {
      const q = polar(p);
      const d = Math.abs(((q.a - a + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      return d < Math.PI / EAR_DIRS && q.r > 0.45 && q.r < 0.75;
    };
    if (cand.some((i) => inSector(at(i)))) add(pick((p) => (inSector(p) ? p[0] : -Infinity)));
  }
  // within 40 % of the reach: the bowl (nearest the head)
  add(pick((p) => (polar(p).r < 0.4 ? -p[0] : -Infinity)));
  // the root: ear points next to the head, spread at 10 mm
  {
    const isEar = new Uint8Array(combos.length);
    for (const i of cand) isEar[i] = 1;
    const root = new Set<number>();
    for (let t = 0; t < T.length; t += 3)
      for (let k = 0; k < 3; k++) {
        const a = T[t + k], b = T[t + ((k + 1) % 3)];
        if (isEar[a] && !isEar[b] && /scalp|cheek|jaw|neck/.test(label[b])) root.add(a);
      }
    const rootPts: number[] = [];
    for (const i of root) if ([...rootPts, ...earPts].every((j) => S.len(S.sub(at(i), at(j))) >= 0.01)) rootPts.push(i);
    earPts.push(...rootPts);
  }
  // the foot's stated planes: heel (back, two bottom corners), the ball's two bottom corners, the outer
  // edge and the arch (inner, raised) under the foot, both ankle bones, the instep and the top of the foot
  {
    const fc = label.map((l, i) => (l === "left_foot" ? i : -1)).filter((i) => i >= 0);
    const fpick = (f: (p: V3) => number) => fc.reduce((a, b) => (f(at(b)) > f(at(a)) ? b : a));
    const zs = fc.map((i) => at(i)[2]);
    const z0 = Math.min(...zs), z1 = Math.max(...zs);
    const xs = fc.map((i) => at(i)[0]);
    const xc = (Math.min(...xs) + Math.max(...xs)) / 2;
    const zAt = (t: number) => z0 + (z1 - z0) * t;
    const near = (t: number, w = 0.12) => (p: V3) => Math.abs(p[2] - zAt(t)) < (z1 - z0) * w;
    const footPts = [
      fpick((p) => -p[2] - 2 * p[1]), // heel back, low
      fpick((p) => (near(0.12)(p) ? -p[1] * 4 + (p[0] - xc) : -Infinity)), // heel bottom, outer
      fpick((p) => (near(0.12)(p) ? -p[1] * 4 - (p[0] - xc) : -Infinity)), // heel bottom, inner
      fpick((p) => (near(0.8)(p) ? -p[1] * 3 + (p[0] - xc) : -Infinity)), // ball bottom, outer
      fpick((p) => (near(0.8)(p) ? -p[1] * 3 - (p[0] - xc) : -Infinity)), // ball bottom, inner
      fpick((p) => (near(0.5)(p) ? (p[0] - xc) - p[1] : -Infinity)), // outer edge, middle
      fpick((p) => (near(0.45)(p) && p[1] < 0.035 ? -(p[0] - xc) + p[1] * 0.5 : -Infinity)), // the arch, inner
      fpick((p) => (near(0.45)(p) ? p[1] : -Infinity)), // instep (top, middle)
      fpick((p) => (near(0.7)(p) ? p[1] : -Infinity)), // top of the foot toward the toes
      fpick((p) => (near(0.18, 0.08)(p) && p[1] > 0.05 ? p[0] - xc : -Infinity)), // outer ankle bone
      fpick((p) => (near(0.22, 0.08)(p) && p[1] > 0.06 ? -(p[0] - xc) : -Infinity)), // inner ankle bone
    ];
    let n = 0;
    for (const i of footPts) if (earPts.every((j) => S.len(S.sub(at(i), at(j))) >= 0.012)) (earPts.push(i), n++);
    out(`foot: ${n} stated corners per foot (heel, ball, outer edge, arch, instep, ankle bones)`);
  }
  for (const i of [...earPts]) if (mirror[i] >= 0) earPts.push(mirror[i]);
  for (let i = 0; i < combos.length; i++) if (/_ear$/.test(label[i])) noSeed[i] = 1;
  out(`ear: ${earPts.length / 2} stated corners per ear (rim ${EAR_DIRS} directions, bowl, antihelix), no seeds`);
}
// ---------- facet ----------
const size = Float64Array.from(label.map(sizeOf));
const checkShapes = sexes.map((s) => S.evalCombos(combos, shape[s]));
{
  for (const [name, X] of [["frame", P], ["female", checkShapes[0]], ["male", checkShapes[1]]] as [string, Float64Array][])
    out(`dense ${name}: ${checkMesh(makeMesh({ positions: X, triangles: T })).message}`);
}
out(`dense for faceting: ${combos.length} vertices, ${T.length / 3} triangles; ${ringCorners.length} ring corners, ${lines.length} lines`);
const facetWith = (seed: number) => facetDense({
  positions: P,
  triangles: T,
  check: checkShapes,
  size,
  noSeed,
  forced: [...ringCorners, ...tips, ...handAnchors.filter((a) => a >= 0), ...eyeCorners, ...torsoPts, ...earPts],
  lines,
  creaseChains: [...ringChains, ...strip],
  creaseDegrees: FACETING.creaseDegrees,
  uneven: FACETING.uneven,
  seed,
  mirror,
  minAngle: FACETING.minAngle,
});
// the stated seed first; another seed when a corner is left without its mirrored partner
const unpaired = (r: ReturnType<typeof facetDense>) => {
  const s = new Set(r.corners);
  return [...r.corners].filter((c) => !s.has(mirror[c])).length;
};
const score = (r: ReturnType<typeof facetDense>) => (r.stats.valid.every(Boolean) ? 0 : 1000) + unpaired(r);
const SEED0 = process.env.P72_SEED ? +process.env.P72_SEED : FACETING.seed;
let fr = facetWith(SEED0);
let usedSeed = SEED0;
for (let k = 1; k <= (process.env.P71_TRIES ? +process.env.P71_TRIES : 8) && score(fr) > 0; k++) {
  const alt = facetWith(SEED0 + k);
  out(`seed ${usedSeed}: ${unpaired(fr)} corners without a mirrored partner, valid ${fr.stats.valid.join("/")}; seed ${SEED0 + k}: ${unpaired(alt)}, valid ${alt.stats.valid.join("/")}`);
  if (score(alt) < score(fr)) ((fr = alt), (usedSeed = SEED0 + k));
}
out(`faceting seed used: ${usedSeed}`);
const st = fr.stats;
out(`faceted: ${st.corners} corners, ${st.triangles} triangles; seeds ${st.seeds}, leftover ${st.leftover}, flips ${st.flips}, slivers fixed ${st.slivers}; smallest angle ${st.smallestAngle} deg, ${st.under12} under 12; valid frame/female/male ${st.valid.join("/")} (${st.validity.join(" | ")}); repairs ${st.repairs}; ${st.ms} ms`);

// ---------- midline: no seam ridge ----------
// An edge along the mirror plane splits two mirrored faces whose normals differ in x, which shows
// as a ridge and a tone step down the face and torso. Each such edge is flipped onto the pair of
// mirrored corners, so the plane is crossed by mirror-symmetric faces (normal x = 0, one tone).
{
  const T2 = [...fr.triangles];
  const C = fr.corners;
  const outOf = new Map<number, number>();
  C.forEach((c, i) => outOf.set(c, i));
  const onPlane = (i: number) => mirror[C[i]] === C[i] || Math.abs(P[C[i] * 3]) < 1e-7;
  const mirOut = (i: number) => outOf.get(mirror[C[i]]) ?? -1;
  const keep = new Set<number>();
  const ekk = (a: number, b: number) => (a < b ? a * 1e6 + b : b * 1e6 + a);
  for (const ch of [...ringChains, ...strip]) for (let k = 0; k + 1 < ch.length; k++) if (outOf.has(ch[k]) && outOf.has(ch[k + 1])) keep.add(ekk(outOf.get(ch[k])!, outOf.get(ch[k + 1])!));
  const shapesOut = [P, ...checkShapes].map((X) => {
    const Y = new Float64Array(C.length * 3);
    C.forEach((c, i) => { Y[i * 3] = X[c * 3]; Y[i * 3 + 1] = X[c * 3 + 1]; Y[i * 3 + 2] = X[c * 3 + 2]; });
    return Y;
  });
  const nrm = (Y: Float64Array, a: number, b: number, c: number): V3 => {
    const A: V3 = [Y[a * 3], Y[a * 3 + 1], Y[a * 3 + 2]];
    return S.cross(S.sub([Y[b * 3], Y[b * 3 + 1], Y[b * 3 + 2]], A), S.sub([Y[c * 3], Y[c * 3 + 1], Y[c * 3 + 2]], A));
  };
  let flipped = 0;
  let refused = 0;
  const edgeF = new Map<number, number[]>();
  for (let t = 0; t < T2.length; t += 3) for (let k = 0; k < 3; k++) { const key = ekk(T2[t + k], T2[t + ((k + 1) % 3)]); (edgeF.get(key) ?? edgeF.set(key, []).get(key)!).push(t); }
  for (const [key, fs] of edgeF) {
    if (fs.length !== 2 || keep.has(key)) continue;
    const p0 = Math.floor(key / 1e6), q0 = key % 1e6;
    if (!onPlane(p0) || !onPlane(q0)) continue;
    // f1 holds p -> q
    let [f1, f2] = fs;
    const dir = (t: number, a: number, b: number) => [0, 1, 2].some((k) => T2[t + k] === a && T2[t + ((k + 1) % 3)] === b);
    let p = p0, q = q0;
    if (!dir(f1, p, q)) [p, q] = [q, p];
    if (!dir(f1, p, q)) continue;
    if (!dir(f2, q, p)) [f1, f2] = [f2, f1];
    const r = [0, 1, 2].map((k) => T2[f1 + k]).find((x) => x !== p && x !== q)!;
    const s = [0, 1, 2].map((k) => T2[f2 + k]).find((x) => x !== p && x !== q)!;
    if (onPlane(r) || mirOut(r) !== s || edgeF.has(ekk(r, s))) continue;
    const ok = shapesOut.every((Y) => {
      const n0 = S.add(S.norm(nrm(Y, p, q, r)), S.norm(nrm(Y, q, p, s)));
      if (!(S.dot(S.norm(nrm(Y, r, s, q)), n0) > 0.2 && S.dot(S.norm(nrm(Y, s, r, p)), n0) > 0.2)) return false;
      // P7.2: flip where the new edge across the plane is a softer crease than the midline edge
      // (the angle between the two new faces is smaller than between the two old ones, and a groove
      // is counted twice, so a wedge cut into a convex surface is refused)
      const pt = (i: number): V3 => [Y[i * 3], Y[i * 3 + 1], Y[i * 3 + 2]];
      const ang = (a: V3, b: V3) => Math.acos(Math.max(-1, Math.min(1, S.dot(S.norm(a), S.norm(b)))));
      const before = ang(nrm(Y, p, q, r), nrm(Y, q, p, s));
      const m1 = nrm(Y, r, s, q), m2 = nrm(Y, s, r, p);
      // concave when p lies in front of the plane of (r, s, q) (on a convex surface it is behind)
      const concave = S.dot(S.sub(pt(p), pt(q)), S.norm(m1)) > 0;
      const after = ang(m1, m2) * (concave ? 2 : 1);
      if (process.env.P72_DIAG) out(`  midline edge at y ${pt(p)[1].toFixed(3)}..${pt(q)[1].toFixed(3)} ${label[C[p]]}: before ${((before * 180) / Math.PI).toFixed(1)} after ${((after * 180) / Math.PI).toFixed(1)}${concave ? " (groove)" : ""}`);
      return after < before;
    });
    if (!ok) { refused++; continue; }
    T2.splice(f1, 3, r, s, q);
    T2.splice(f2, 3, s, r, p);
    edgeF.delete(key);
    edgeF.set(ekk(r, s), [f1, f2]);
    // the other edges keep their faces, but the faces' slots changed owners
    for (const [a, b, t] of [[q, r, f1], [r, p, f2], [p, s, f2], [s, q, f1]] as [number, number, number][]) {
      const l = edgeF.get(ekk(a, b))!;
      const old = t === f1 ? f2 : f1;
      const i = l.indexOf(old);
      if (i >= 0 && !l.includes(t)) l[i] = t;
    }
    flipped++;
  }
  fr.triangles = Uint32Array.from(T2);
  out(`midline: ${flipped} edges on the mirror plane flipped onto mirrored corner pairs, ${refused} refused (would fold)`);
}
// ---------- thin faces: flip an edge when it raises the smallest angle and keeps the planes ----------
// Only where the two faces are close to one plane (they meet at under FACETING.flipDegrees in every
// shape) and never on a ring, strip, eye or midline edge; mirrored edges are flipped together.
{
  const T2 = [...fr.triangles];
  const C = fr.corners;
  const outOf = new Map<number, number>();
  C.forEach((c, i) => outOf.set(c, i));
  const ekk = (a: number, b: number) => (a < b ? a * 1e6 + b : b * 1e6 + a);
  const keep = new Set<number>();
  for (const ch of [...ringChains, ...strip]) for (let k = 0; k + 1 < ch.length; k++) if (outOf.has(ch[k]) && outOf.has(ch[k + 1])) keep.add(ekk(outOf.get(ch[k])!, outOf.get(ch[k + 1])!));
  const mo = (i: number) => outOf.get(mirror[C[i]]) ?? -1;
  const shapesOut = [P, ...checkShapes].map((X) => {
    const Y = new Float64Array(C.length * 3);
    C.forEach((c, i) => { Y[i * 3] = X[c * 3]; Y[i * 3 + 1] = X[c * 3 + 1]; Y[i * 3 + 2] = X[c * 3 + 2]; });
    return Y;
  });
  const pt = (Y: Float64Array, i: number): V3 => [Y[i * 3], Y[i * 3 + 1], Y[i * 3 + 2]];
  const unitN = (Y: Float64Array, a: number, b: number, c: number) => S.norm(S.cross(S.sub(pt(Y, b), pt(Y, a)), S.sub(pt(Y, c), pt(Y, a))));
  const minAng = (a: number, b: number, c: number) => Math.min(...shapesOut.map((Y) => smallestAngle(Y, a, b, c)));
  const cosMax = Math.cos((FACETING.flipDegrees * Math.PI) / 180);
  let flips = 0;
  for (let pass = 0; pass < 4; pass++) {
    const edgeF = new Map<number, number[]>();
    for (let t = 0; t < T2.length; t += 3) for (let k = 0; k < 3; k++) { const key = ekk(T2[t + k], T2[t + ((k + 1) % 3)]); (edgeF.get(key) ?? edgeF.set(key, []).get(key)!).push(t); }
    const done = new Set<number>();
    let changed = 0;
    const plan = (key: number) => {
      const fs = edgeF.get(key);
      if (!fs || fs.length !== 2 || keep.has(key)) return null;
      const p0 = Math.floor(key / 1e6), q0 = key % 1e6;
      let [f1, f2] = fs;
      const dir = (t: number, a: number, b: number) => [0, 1, 2].some((k) => T2[t + k] === a && T2[t + ((k + 1) % 3)] === b);
      let p = p0, q = q0;
      if (!dir(f1, p, q)) [p, q] = [q, p];
      if (!dir(f1, p, q) || !dir(f2, q, p)) [f1, f2] = [f2, f1];
      if (!dir(f1, p, q) || !dir(f2, q, p)) return null;
      const r = [0, 1, 2].map((k) => T2[f1 + k]).find((x) => x !== p && x !== q)!;
      const s = [0, 1, 2].map((k) => T2[f2 + k]).find((x) => x !== p && x !== q)!;
      if (edgeF.has(ekk(r, s))) return null;
      const before = Math.min(minAng(p, q, r), minAng(q, p, s));
      const after = Math.min(minAng(r, s, q), minAng(s, r, p));
      if (after <= before + 1) return null;
      const ok = shapesOut.every((Y) => {
        const n1 = unitN(Y, p, q, r), n2 = unitN(Y, q, p, s);
        if (S.dot(n1, n2) < cosMax) return false;
        const m1 = unitN(Y, r, s, q), m2 = unitN(Y, s, r, p);
        return S.dot(m1, n1) > cosMax && S.dot(m2, n2) > cosMax && S.dot(m1, m2) > cosMax;
      });
      return ok ? { f1, f2, p, q, r, s } : null;
    };
    for (const key of [...edgeF.keys()]) {
      if (done.has(key)) continue;
      const p0 = Math.floor(key / 1e6), q0 = key % 1e6;
      const mk = mo(p0) >= 0 && mo(q0) >= 0 ? ekk(mo(p0), mo(q0)) : -1;
      if (mk < 0) continue;
      done.add(key);
      done.add(mk);
      const a = plan(key);
      const b = mk === key ? a : plan(mk);
      if (!a || !b) continue;
      if (mk !== key && (new Set([a.f1, a.f2, b.f1, b.f2]).size < 4)) continue;
      for (const x of mk === key ? [a] : [a, b]) {
        T2.splice(x.f1, 3, x.r, x.s, x.q);
        T2.splice(x.f2, 3, x.s, x.r, x.p);
      }
      changed++;
      break; // edge lists are stale after a flip; rebuild them
    }
    flips += changed;
    if (!changed) break;
    pass = changed ? -1 : pass; // keep going while flips happen
    if (flips > 2000) break;
  }
  fr.triangles = Uint32Array.from(T2);
  out(`thin faces: ${flips} edge flips (mirrored in pairs)`);
}
// ---------- P7.2c: slivers (a triangle under SLIVER degrees in any shape) ----------
// A cap (one angle near 180) loses its long edge by a flip, a needle (one short edge) by collapsing
// that edge onto one end. Both are done to the mirrored pair together, never on a ring, strip or
// patch edge, and only when every face round it keeps its side (no fold in any shape) and the
// smallest angle there goes up. Collapsed corners are dropped.
{
  const SLIVER = Number(process.env.P72C_SLIVER ?? 15);
  const T2 = [...fr.triangles];
  const C = fr.corners;
  const outOf = new Map<number, number>();
  C.forEach((c, i) => outOf.set(c, i));
  const ekk = (a: number, b: number) => (a < b ? a * 1e6 + b : b * 1e6 + a);
  const keep = new Set<number>();
  const keepV = new Set<number>();
  for (const ch of [...ringChains, ...strip.filter((e) => !freeEdges.has(e))]) for (let k = 0; k + 1 < ch.length; k++) if (outOf.has(ch[k]) && outOf.has(ch[k + 1])) {
    keep.add(ekk(outOf.get(ch[k])!, outOf.get(ch[k + 1])!));
    keepV.add(outOf.get(ch[k])!);
    keepV.add(outOf.get(ch[k + 1])!);
  }
  for (const t of tips) if (outOf.has(t)) keepV.add(outOf.get(t)!);
  for (const e of strip) for (const v of e) if (outOf.has(v)) keepV.add(outOf.get(v)!);
  const mo = (i: number) => outOf.get(mirror[C[i]]) ?? -1;
  const onPlane = (i: number) => mo(i) === i || Math.abs(P[C[i] * 3]) < 1e-7;
  const shapesOut = [P, ...checkShapes].map((X) => {
    const Y = new Float64Array(C.length * 3);
    C.forEach((c, i) => { Y[i * 3] = X[c * 3]; Y[i * 3 + 1] = X[c * 3 + 1]; Y[i * 3 + 2] = X[c * 3 + 2]; });
    return Y;
  });
  const pt = (Y: Float64Array, i: number): V3 => [Y[i * 3], Y[i * 3 + 1], Y[i * 3 + 2]];
  const nrmU = (Y: Float64Array, a: number, b: number, c: number) => S.norm(S.cross(S.sub(pt(Y, b), pt(Y, a)), S.sub(pt(Y, c), pt(Y, a))));
  const minAng = (a: number, b: number, c: number) => Math.min(...shapesOut.map((Y) => smallestAngle(Y, a, b, c)));
  const alive = new Uint8Array(T2.length / 3).fill(1);
  const removed = new Uint8Array(C.length);
  const vf = new Map<number, Set<number>>(); // vertex -> faces (face index t/3)
  const rebuild = () => {
    vf.clear();
    for (let f = 0; f < T2.length / 3; f++) if (alive[f]) for (let k = 0; k < 3; k++) (vf.get(T2[f * 3 + k]) ?? vf.set(T2[f * 3 + k], new Set()).get(T2[f * 3 + k])!).add(f);
  };
  rebuild();
  const tri = (f: number) => [T2[f * 3], T2[f * 3 + 1], T2[f * 3 + 2]];
  const facesOfEdge = (a: number, b: number) => [...(vf.get(a) ?? [])].filter((f) => vf.get(b)?.has(f));
  const nbrs = (v: number) => {
    const s = new Set<number>();
    for (const f of vf.get(v) ?? []) for (const x of tri(f)) if (x !== v) s.add(x);
    return s;
  };
  // a collapse of v onto w: the faces round v with v replaced; null when not allowed
  const planCollapse = (v: number, w: number) => {
    if (keepV.has(v) || removed[v] || removed[w]) return null;
    if (onPlane(v) && !onPlane(w)) return null;
    const common = [...nbrs(v)].filter((x) => nbrs(w).has(x));
    if (common.length !== 2) return null; // link condition
    const gone = facesOfEdge(v, w);
    if (gone.length !== 2) return null;
    const change: [number, number[]][] = [];
    for (const f of vf.get(v)!) {
      if (gone.includes(f)) continue;
      const t0 = tri(f);
      const t1 = t0.map((x) => (x === v ? w : x));
      for (const Y of shapesOut) {
        const n0 = nrmU(Y, t0[0], t0[1], t0[2]), n1 = nrmU(Y, t1[0], t1[1], t1[2]);
        if (S.dot(n0, n1) < 0.5) return null;
      }
      change.push([f, t1]);
    }
    return { gone, change };
  };
  const localMin = (faces: number[], tris: number[][]) => Math.min(...tris.map((t) => minAng(t[0], t[1], t[2])), 180) + 0 * faces.length;
  let flips = 0, collapses = 0;
  for (let pass = 0; pass < 30; pass++) {
    let changed = 0;
    for (let f = 0; f < T2.length / 3; f++) {
      if (!alive[f]) continue;
      const [a, b, c] = tri(f);
      if (minAng(a, b, c) >= SLIVER) continue;
      const mf = (() => {
        const m = [a, b, c].map(mo);
        if (m.some((x) => x < 0)) return -1;
        const s = [...(vf.get(m[0]) ?? [])].find((g) => vf.get(m[1])?.has(g) && vf.get(m[2])?.has(g));
        return s ?? -1;
      })();
      if (mf < 0) continue;
      const self = mf === f;
      // the edges by length (frame)
      const L = (x: number, y: number) => S.len(S.sub(pt(shapesOut[0], x), pt(shapesOut[0], y)));
      const edges: [number, number][] = [[a, b], [b, c], [c, a]];
      edges.sort((e1, e2) => L(e2[0], e2[1]) - L(e1[0], e1[1]));
      // 1) flip the longest edge
      const tryFlip = (p: number, q: number) => {
        if (keep.has(ekk(p, q))) return null;
        const fs = facesOfEdge(p, q);
        if (fs.length !== 2) return null;
        const r = tri(fs[0]).find((x) => x !== p && x !== q)!;
        const s = tri(fs[1]).find((x) => x !== p && x !== q)!;
        if (nbrs(r).has(s)) return null;
        // orientation: face 0 holds p->q
        const t0 = tri(fs[0]);
        const dirPQ = [0, 1, 2].some((k) => t0[k] === p && t0[(k + 1) % 3] === q);
        const [pp, qq] = dirPQ ? [p, q] : [q, p];
        const n1 = [r, s, qq], n2 = [s, r, pp];
        const before = Math.min(minAng(...(tri(fs[0]) as [number, number, number])), minAng(...(tri(fs[1]) as [number, number, number])));
        const after = Math.min(minAng(n1[0], n1[1], n1[2]), minAng(n2[0], n2[1], n2[2]));
        if (after <= before + 1) return null;
        for (const Y of shapesOut) {
          const o1 = nrmU(Y, ...(tri(fs[0]) as [number, number, number])), o2 = nrmU(Y, ...(tri(fs[1]) as [number, number, number]));
          const m1 = nrmU(Y, n1[0], n1[1], n1[2]), m2 = nrmU(Y, n2[0], n2[1], n2[2]);
          const avg = S.norm(S.add(o1, o2));
          if (S.dot(m1, avg) < 0.5 || S.dot(m2, avg) < 0.5) return null;
        }
        return { fs, n1, n2 };
      };
      const doFlip = (x: { fs: number[]; n1: number[]; n2: number[] }) => {
        for (const [g, t] of [[x.fs[0], x.n1], [x.fs[1], x.n2]] as [number, number[]][]) for (let k = 0; k < 3; k++) T2[g * 3 + k] = t[k];
      };
      const [p, q] = edges[0];
      const A = tryFlip(p, q);
      const mp = mo(p), mq = mo(q);
      if (A) {
        const isSelfEdge = ekk(mp, mq) === ekk(p, q);
        const orig = A.fs.map(tri);
        doFlip(A);
        rebuild();
        if (!isSelfEdge) {
          const B = tryFlip(mp, mq);
          if (!B) {
            // undo
            A.fs.forEach((g, j) => { for (let k = 0; k < 3; k++) T2[g * 3 + k] = orig[j][k]; });
            rebuild();
          } else {
            doFlip(B);
            rebuild();
            flips++;
            changed++;
            continue;
          }
        } else {
          flips++;
          changed++;
          continue;
        }
      }
      // 2) collapse the shortest edge, either way round
      const [s0, s1] = edges[2];
      for (const [v, w] of [[s0, s1], [s1, s0]] as [number, number][]) {
        const mv = mo(v), mw = mo(w);
        if (mv < 0 || mw < 0) continue;
        const pa = planCollapse(v, w);
        if (!pa) continue;
        const before = localMin([], [...vf.get(v)!].map(tri));
        const after = localMin([], pa.change.map(([, t]) => t));
        if (after <= before + 1) continue;
        if (v === mv) {
          if (w !== mw) continue;
        }
        // apply both (the mirror only when it is another vertex)
        const apply = (x: NonNullable<ReturnType<typeof planCollapse>>, vv: number) => {
          for (const g of x.gone) alive[g] = 0;
          for (const [g, t] of x.change) for (let k = 0; k < 3; k++) T2[g * 3 + k] = t[k];
          removed[vv] = 1;
        };
        apply(pa, v);
        rebuild();
        if (mv !== v) {
          const pb = planCollapse(mv, mw);
          if (!pb) {
            // cannot mirror it: leave the slivers here (the triangles are already changed, so redo from scratch is costly); stop
            throw new Error(`sliver collapse at ${pt(P, C[v]).map((x) => x.toFixed(3))} has no mirrored twin`);
          }
          apply(pb, mv);
          rebuild();
        }
        collapses++;
        changed++;
        break;
      }
      void self;
    }
    if (!changed) break;
  }
  // compact
  const keepIdx: number[] = [];
  const remap = new Int32Array(C.length).fill(-1);
  for (let i = 0; i < C.length; i++) if (!removed[i]) ((remap[i] = keepIdx.length), keepIdx.push(i));
  const T3: number[] = [];
  for (let f = 0; f < T2.length / 3; f++) if (alive[f]) T3.push(...tri(f).map((x) => remap[x]));
  fr.corners = keepIdx.map((i) => C[i]);
  fr.triangles = Uint32Array.from(T3);
  out(`slivers: ${flips} flips and ${collapses} collapses (mirrored pairs) of triangles under ${SLIVER} degrees`);
}
const fTris = Uint32Array.from(fr.triangles);
{
  for (const [nm, S0] of [["frame", P], ["female", checkShapes[0]], ["male", checkShapes[1]]] as [string, Float64Array][]) {
    const X = new Float64Array(fr.corners.length * 3);
    fr.corners.forEach((c, i) => { X[i * 3] = S0[c * 3]; X[i * 3 + 1] = S0[c * 3 + 1]; X[i * 3 + 2] = S0[c * 3 + 2]; });
    let small = 180, under = 0;
    for (let t = 0; t < fTris.length; t += 3) { const a = smallestAngle(X, fTris[t], fTris[t + 1], fTris[t + 2]); small = Math.min(small, a); if (a < 15) under++; }
    const rep = checkMesh(makeMesh({ positions: X, triangles: fTris }), { listLimit: 50 });
    for (const ft of rep.faults ?? []) out(`  fault ${nm} ${ft.kind}: ${(ft.triangles as number[]).map((t) => [0, 1, 2].map((k) => label[fr.corners[fTris[t * 3 + k]]] + (strip.some((e) => e.includes(fr.corners[fTris[t * 3 + k]])) ? "*" : "")).join("/")).join(" x ")}`);
    if (nm !== "frame") {
      const h = new Map<string, number>();
      for (let t = 0; t < fTris.length; t += 3) if (smallestAngle(X, fTris[t], fTris[t + 1], fTris[t + 2]) < 15) { const l = label[fr.corners[fTris[t]]]; h.set(l, (h.get(l) ?? 0) + 1); }
      out(`  under 15 degrees by leaf (${nm}): ${[...h].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${l} ${n}`).join(", ")}`);
      const val = new Map<number, number>();
      for (const v of fTris) val.set(v, (val.get(v) ?? 0) + 1);
      const hv = new Map<string, number[]>();
      for (const [v, c] of val) if (c > 8) { const l = label[fr.corners[v]]; (hv.get(l) ?? hv.set(l, []).get(l)!).push(c); }
      out(`  vertices with more than 8 triangles: ${[...hv.values()].flat().length} (${[...hv].map(([l, c]) => `${l} ${c.join("/")}`).join(", ")})`);
    }
    out(`faceted ${nm}: ${rep.message}; smallest angle ${small.toFixed(1)}, ${under} under 15 degrees`);
  }
}

// ---------- P7.10: the head from a smooth reference surface ----------
const HS = headSource(SNAP, frame);
{
  const n = HS.ids.length;
  out(`head source: ${n} dense vertices, ${HS.T.length / 3} triangles; subdivided ${HS.sub.count} vertices, ${HS.sub.triangles.length / 3} triangles; ${[...HS.mirror].filter((m) => m < 0).length} without a mirror`);
  const dump: Record<string, unknown> = { T: [...HS.T], subT: [...HS.sub.triangles], label: HS.label, subLabel: HS.subLabel, mask: [...HS.mask].map((x) => +x.toFixed(3)) };
  for (const sex of sexes) {
    const D = HS.densePositions(shape[sex]);
    dump[`dense_${sex}`] = [...D].map((x) => +x.toFixed(5));
    dump[`S_${sex}`] = [...HS.smooth(D)].map((x) => +x.toFixed(5));
  }
  if (process.env.P710_STAGE === "S") fs.writeFileSync(path.join(workDir, "head-smooth.json"), JSON.stringify(dump));
  out(`head: wrote head-smooth.json`);
  if (process.env.P710_STAGE === "S") process.exit(0);
}

// ---------- P7.10: the head remeshed from S ----------
const fCorners = [...fr.corners];
const fIdx = new Map(fCorners.map((c, i) => [c, i]));
const fX = new Float64Array(fCorners.length * 3);
fCorners.forEach((c, i) => fX.set([P[c * 3], P[c * 3 + 1], P[c * 3 + 2]], i * 3));
const featureOf = (names: string[]) =>
  names
    .map((n) => {
      for (const k of [`face:${n}`, `face:L:${n}`]) {
        const c = patchIds.get(k);
        if (c !== undefined && fIdx.has(c)) return fIdx.get(c)!;
      }
      return -1;
    })
    .filter((f) => f >= 0);
const headShapeCache = new Map<V3[], Float64Array>();
/** S minus the subdivided source head, per subdivided vertex, for a source shape. */
const headOffset = (sh: V3[]) => {
  let o = headShapeCache.get(sh);
  if (!o) {
    const D = HS.densePositions(sh);
    const Sm = HS.smooth(D);
    const Sb = applySubdivision(HS.sub, D);
    o = Sm.map((x, i) => x - Sb[i]);
    headShapeCache.set(sh, o);
  }
  return o;
};
const SframeH = HS.smooth(HS.densePositions(frame));
const headSize = sizingField(HS, sexes.map((s) => HS.smooth(HS.densePositions(shape[s]))));
{
  const per = new Map<string, number[]>();
  HS.subLabel.forEach((l, v) => { const z = l.replace(/^(left|right)_/, "").replace(/_\d$/, ""); (per.get(z) ?? per.set(z, []).get(z)!).push(headSize[v] * 1000); });
  out(`head sizing mm (p10/median/p90): ${[...per].map(([z, a]) => { a.sort((x, y) => x - y); return `${z} ${a[Math.floor(a.length * 0.1)].toFixed(0)}/${a[Math.floor(a.length / 2)].toFixed(0)}/${a[Math.floor(a.length * 0.9)].toFixed(0)}`; }).join(", ")}`);
}
const HM = remeshHead(
  HS,
  SframeH,
  headSize,
  {
    tris: fTris,
    X: fX,
    label: fCorners.map((c) => label[c]),
    neck: ringInfo.get("neck")!.map((c) => fIdx.get(c)!),
    features: HEAD_FEATURES.map(featureOf),
    mirror: (f) => fIdx.get(mirror[fCorners[f]]) ?? -1,
  },
  Number(process.env.P710_ROUNDS ?? 10),
  process.env.P710_EAR === "faceted" ? undefined : HS.densePositions(frame),
);
for (const l of HM.lines) out(l);
// combos of the subdivided source head (exact linear mixes), for weights and the base position
const mixCombos = (parts: [Combo, number][]): Combo => {
  const m = new Map<number, number>();
  for (const [cb, w] of parts) for (const [v, x] of cb) m.set(v, (m.get(v) ?? 0) + w * x);
  return [...m].filter(([, x]) => Math.abs(x) > 1e-12);
};
const subCombo: Combo[] = [];
const subComboOf = (u: number): Combo => {
  if (subCombo[u]) return subCombo[u];
  const n = HS.sub.base;
  const r =
    u < n
      ? SNAP.combos[HS.ids[u]]
      : mixCombos([
          [subComboOf(HS.sub.parents[(u - n) * 2]), 0.5],
          [subComboOf(HS.sub.parents[(u - n) * 2 + 1]), 0.5],
        ]);
  subCombo[u] = r;
  return r;
};
// the final corners: faceted vertices still used, then the new head vertices
const usedF = new Set<number>();
for (const t of [...HM.bodyTris, ...HM.tris]) for (const v of t) if (v >= 0) usedF.add(v);
const corners: number[] = [];
const cornerCombos: Combo[] = [];
const cornerLabel: string[] = [];
const cornerSub: ([number, number][] | null)[] = [];
const finalOfF = new Map<number, number>();
for (const f of [...usedF].sort((a, b) => a - b)) {
  finalOfF.set(f, corners.length);
  corners.push(fCorners[f]);
  cornerCombos.push(combos[fCorners[f]]);
  cornerLabel.push(label[fCorners[f]]);
  cornerSub.push(null);
}
const finalOfSpec = new Map<number, number>();
HM.specs.forEach((s, k) => {
  if ("f" in s) return;
  finalOfSpec.set(k, corners.length);
  corners.push(-1);
  cornerLabel.push(HM.labels[k]);
  if ("mix" in s) {
    cornerCombos.push(mixCombos(s.mix.map(([f, w]) => [combos[fCorners[f]], w] as [Combo, number])));
    cornerSub.push(null);
  } else {
    cornerCombos.push(mixCombos(s.s.map(([u, w]) => [subComboOf(u), w] as [Combo, number])));
    cornerSub.push(s.s);
  }
});
const toFinal = (v: number) => (v >= 0 ? finalOfF.get(v)! : finalOfSpec.get(-1 - v)!);
const fTrisHead = Uint32Array.from([...HM.bodyTris, ...HM.tris].flatMap((t) => t.map(toFinal)));
/** Corner positions for a source shape: the combos, plus S's smoothing on the head. */
const evalCorners = (sh: V3[]) => {
  const X = S.evalCombos(cornerCombos, sh);
  const o = headOffset(sh);
  cornerSub.forEach((s, i) => {
    if (!s) return;
    for (const [u, w] of s) for (let k = 0; k < 3; k++) X[i * 3 + k] += w * o[u * 3 + k];
  });
  return X;
};
out(`head: ${corners.length} corners (${corners.filter((c) => c < 0).length} new), ${fTrisHead.length / 3} triangles`);
if (process.env.P710_STAGE === "R") {
  for (const sex of sexes)
    fs.writeFileSync(path.join(workDir, `remesh-${sex}.json`), JSON.stringify({ positions: [...evalCorners(shape[sex])], triangles: [...fTrisHead], label: cornerLabel }));
  out("wrote remesh-<sex>.json");
  process.exit(0);
}

// ---------- freeze both ----------
const boneNames = Object.keys(src.weights).sort();
const boneIndex = new Map(boneNames.map((b, i) => [b, i]));
const wIdx: number[] = [];
const wVal: number[] = [];
for (const c of cornerCombos) {
  const [ix, w] = S.weightsAt(src, boneIndex, c);
  wIdx.push(...ix);
  wVal.push(...w);
}
const round = (a: Float64Array) => a.map((x) => Math.round(x * 1e5) / 1e5);
const bodies: Record<string, FixedMesh> = {};
const groups = groupRegions();
const docs: Record<string, unknown> = {};
for (const sex of sexes) {
  const pos = round(evalCorners(shape[sex]));
  const { fixed, report } = freezeMesh(makeMesh({ positions: pos, triangles: fTrisHead }), {
    perVertex: { source_bone: { stride: 4, data: wIdx }, source_weight: { stride: 4, data: wVal } },
  });
  out(`${sex}: ${report[0]} ${report[1]}`);
  // regions
  const leafIds = new Map<string, number[]>();
  cornerLabel.forEach((l, i) => (leafIds.get(l) ?? leafIds.set(l, []).get(l)!).push(i));
  for (const leaf of LEAF_REGIONS) {
    const ids = leafIds.get(leaf) ?? [];
    if (!ids.length) out(`  region ${leaf} has no corner`);
    fixed.regions.push({ name: leaf, vertices: Uint32Array.from(ids), how: { from: "source weights and face boxes", leaf: true } });
  }
  for (const [g, leaves] of Object.entries(groups)) {
    const ids = leaves.flatMap((l) => leafIds.get(l) ?? []).sort((a, b) => a - b);
    fixed.regions.push({ name: g, vertices: Uint32Array.from(ids), how: { from: "leaves", leaves } });
  }
  bodies[sex] = fixed;
}
if (bodies.female.hash !== bodies.male.hash) throw new Error("hash differs");

// ---------- landmarks (dense ids on the frame, placed on each body) ----------
const N0 = vnormals();
const byLabel = (pred: (l: string) => boolean) => {
  const ids: number[] = [];
  for (let i = 0; i < combos.length; i++) if (pred(label[i])) ids.push(i);
  return ids;
};
const argmax = (ids: number[], f: (p: V3, i: number) => number) => ids.reduce((a, i) => (f(at(i), i) > f(at(a), a) ? i : a), ids[0]);
const ray = (o: V3, d: V3, ok: (l: string) => boolean): number => {
  let bestT = Infinity;
  let bestV = -1;
  for (let t = 0; t < T.length; t += 3) {
    if (![0, 1, 2].every((k) => ok(label[T[t + k]]))) continue;
    const a = at(T[t]);
    const e1 = S.sub(at(T[t + 1]), a);
    const e2 = S.sub(at(T[t + 2]), a);
    const p = S.cross(d, e2);
    const det = S.dot(e1, p);
    if (Math.abs(det) < 1e-14) continue;
    const s = S.sub(o, a);
    const u = S.dot(s, p) / det;
    const q = S.cross(s, e1);
    const v = S.dot(d, q) / det;
    const tt = S.dot(e2, q) / det;
    if (u < 0 || v < 0 || u + v > 1 || tt <= 0 || tt >= bestT) continue;
    bestT = tt;
    const hit = S.add(o, S.scl(d, tt));
    bestV = [0, 1, 2].map((k) => T[t + k]).reduce((x, y) => (S.len(S.sub(at(x), hit)) < S.len(S.sub(at(y), hit)) ? x : y));
  }
  if (bestV < 0) throw new Error(`ray from ${o} found no surface`);
  return bestV;
};
const lm: [string, number][] = [];
const lmCombo: [string, Combo][] = [];
const mid = (i: number) => Math.abs(P[i * 3]) < 0.004;
lm.push(["crown", argmax(byLabel(() => true), (p) => p[1])]);
lm.push(["chin", argmax(byLabel((l) => l === "chin").filter(mid), (p) => -p[1])]);
lm.push(["nose_tip", argmax(byLabel((l) => l === "nose").filter(mid), (p) => p[2])]);
for (const cap of dense.caps) lmCombo.push([cap.name, cap.combo]);
{
  const mids = byLabel((l) => l === "belly").filter(mid).filter((i) => N0[i * 3 + 2] > 0.5);
  const zAt = (y: number) => {
    const c = mids.filter((i) => Math.abs(P[i * 3 + 1] - y) < 0.01);
    return c.length ? Math.max(...c.map((i) => P[i * 3 + 2])) : -Infinity;
  };
  // the stated torso point when there is one (its midline corners are too sparse for the pit search)
  const stated = patchIds.get("torso_front:navel_m");
  lm.push(["navel", stated ?? argmax(mids, (p) => (zAt(p[1] + 0.02) + zAt(p[1] - 0.02)) / 2 - p[2])]);
}
lm.push(["neck_front", ray(S.add(J("neck02"), [1e-4, 0, 0]), [0, 0, 1], () => true)]);
for (const side of ["L", "R"] as const) {
  const s = side === "L" ? "left" : "right";
  const sx = side === "L" ? 1 : -1;
  const own = (l: string) => l.startsWith(s + "_");
  lm.push([`${s}_ear_top`, argmax(byLabel((l) => l === `${s}_ear`), (p) => p[1])]);
  lm.push([`${s}_nipple`, argmax(byLabel((l) => l === `${s}_breast`), (p) => p[2])]);
  lm.push([`${s}_shoulder`, ray(J(`upperarm01.${side}`), [0, 1, 0], (l) => own(l) && /shoulder|upper_arm/.test(l))]);
  lm.push([`${s}_elbow`, ray(J(`lowerarm01.${side}`), [0, 0, -1], (l) => own(l) && /arm/.test(l))]);
  lm.push([`${s}_wrist`, ray(J(`wrist.${side}`), handBack(side), (l) => own(l) && /forearm|hand|palm/.test(l))]);
  lm.push([`${s}_hip`, ray(J(`upperleg01.${side}`), [sx, 0, 0], (l) => own(l) && /hip|thigh|buttock/.test(l))]);
  lm.push([`${s}_knee`, ray(J(`lowerleg01.${side}`), [0, 0, 1], (l) => own(l) && /thigh|shin/.test(l))]);
  lm.push([`${s}_ankle`, ray(J(`foot.${side}`), [sx, 0, 0], (l) => own(l) && /shin|foot/.test(l))]);
  lm.push([`${s}_heel`, argmax(byLabel((l) => l === `${s}_foot`).filter((i) => P[i * 3 + 1] < 0.04), (p) => -p[2])]);
  FINGERS.forEach((f, k) => {
    const b = k === 0 ? `finger1-2.${side}` : `finger${k + 1}-1.${side}`;
    lm.push([`${s}_knuckle_${f}`, ray(J(b), handBack(side), (l) => own(l) && /hand|palm|thumb|index|middle|ring|little/.test(l))]);
    lm.push([`${s}_tip_${f}`, tips[(side === "L" ? 0 : 10) + k]]);
  });
  for (let k = 1; k <= 5; k++) lm.push([`${s}_toe_${k}_tip`, argmax(byLabel((l) => l === `${s}_toe_${k}`), (p) => p[2])]);
}
for (const sex of sexes) {
  const f = bodies[sex];
  const D = S.evalCombos(combos, shape[sex]);
  const all: [string, Combo][] = [...lm.map(([nm, v]) => [nm, combos[v]] as [string, Combo]), ...lmCombo];
  for (const [name, cb] of all) {
    const pp = S.evalCombos([cb], shape[sex]);
    const p: V3 = [pp[0], pp[1], pp[2]];
    const c = closestOnSurface(f.positions, f.triangles, p);
    f.landmarks.push({ name, face: c.face, bary: c.bary, how: { from: "source body", gap_mm: Number.isFinite(c.d) ? +(c.d * 1000).toFixed(2) : -1 } });
  }
}
out(`landmarks: ${lm.length + lmCombo.length}`);

// ---------- face morphs from the source's expression units ----------
const MORPHS: [string, S.TargetList][] = [
  ["jaw_open", S.expression("mouth-open")],
  ["brow_up", [...S.expression("eyebrows-left-up"), ...S.expression("eyebrows-right-up")]],
  ["smile", S.expression("mouth-corner-puller")],
];
for (const sex of sexes) {
  let f = bodies[sex];
  const lift = S.soleLift(src, S.shapeOf(src, S.adult(sex, heightW[sex])));
  for (const [name, list] of MORPHS) {
    const ex = S.shapeOf(src, [...S.adult(sex, heightW[sex]), ...list]).map((p) => [p[0], p[1] + lift, p[2]] as V3);
    const other: FixedMesh = { ...f, positions: round(evalCorners(ex)) };
    const r = applyFixed(f, [{ morph: "difference", name }], other);
    f = r.fixed;
    out(`${sex} morph ${r.report.at(-1)}`);
  }
  bodies[sex] = f;
  const bad: string[] = [];
  const scan = (x: unknown, p: string) => {
    if (typeof x === "number" && !Number.isFinite(x)) bad.push(p);
    else if (Array.isArray(x)) x.forEach((y, i) => bad.length < 5 && scan(y, `${p}[${i}]`));
    else if (x && typeof x === "object") for (const [k, y] of Object.entries(x)) scan(y, `${p}.${k}`);
    else if (x === undefined) bad.push(p);
  };
  scan(fixedToJSON(f), "frozen");
  if (bad.length) out(`not JSON: ${bad.join(", ")}`);
  const { doc } = createDoc({ name: `human_${sex}` });
  const d2 = freezeIntoDoc(doc, f).doc;
  fs.writeFileSync(path.join(outDir, `base-${sex}.json`), JSON.stringify(d2));
  docs[sex] = d2;
  out(`${sex}: wrote base-${sex}.json (${(fs.statSync(path.join(outDir, `base-${sex}.json`)).size / 1024).toFixed(0)} KB)`);
}
fs.writeFileSync(path.join(outDir, "bones.json"), JSON.stringify(boneNames));

// ---------- deviation per region (source dense surface vs faceted, both sexes) ----------
for (const sex of sexes) {
  const D = S.evalCombos(dense.combos.slice(0, label0.length), shape[sex]); // the source vertices only (cuts append to the array)
  const dev = pointsToMesh(D, bodies[sex].positions, bodies[sex].triangles, 0.05);
  const per = new Map<string, number[]>();
  for (let i = 0; i < dev.length; i++) {
    const g = label0[i].replace(/^(left|right)_/, "").replace(/_\d$/, "");
    (per.get(g) ?? per.set(g, []).get(g)!).push(dev[i]);
  }
  const all = [...dev];
  out(`${sex} deviation mm: all mean ${((all.reduce((a, b) => a + b, 0) / all.length) * 1000).toFixed(2)} worst ${(Math.max(...all) * 1000).toFixed(1)}; ` +
    [...per].map(([g, d]) => `${g} ${((d.reduce((a, b) => a + b, 0) / d.length) * 1000).toFixed(1)}/${(Math.max(...d) * 1000).toFixed(1)}`).join(", "));
}

fs.writeFileSync(path.join(workDir, "build.json"), JSON.stringify({ corners, cornerLabel, label, combos, triangles: [...T], lm, lmCombo, heightW, denseCount: dense.combos.length, patch: Object.fromEntries([...patchIds].map(([k, v]) => [k, corners.indexOf(v)])) }));
fs.writeFileSync(path.join(workDir, "build.log"), log.join("\n") + "\n");
out(`done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
void fixedToJSON;
