// P7.1 build (development time): the two base bodies from the open human-maker base (hm08, CC0).
// Usage: node build.ts <source data folder> <out folder for the base documents> [work folder]
// Writes base-female.json and base-male.json (asset documents with the frozen mesh) and, in the
// work folder, build.json (dense ids per corner, labels, deviation inputs) for the proof script.
import fs from "node:fs";
import path from "node:path";
import * as S from "./source.ts";
import type { V3, Combo } from "./source.ts";
import { cutLoop } from "../../../../../src/core3d/soft/fixed/dense-loop.ts";
import { facetDense, pointsToMesh } from "../../../../../src/core3d/soft/fixed/facet-dense.ts";
import { freezeMesh, applyFixed, freezeIntoDoc, fixedToJSON } from "../../../../../src/core3d/soft/fixed/index.ts";
import type { FixedMesh } from "../../../../../src/core3d/soft/fixed/index.ts";
import { closestOnSurface } from "../../../../../src/core3d/soft/fixed/mesh.ts";
import { makeMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { createDoc } from "../../../../../src/core3d/doc/edit.ts";
import { LEAF_REGIONS, groupRegions, leafOfBone, FINGERS } from "../../../../../src/core3d/human/regions.ts";
import { HEIGHTS, FACE_BOXES, FACE_LINES, FACE_FACETS, RINGS, FACETING, sizeOf } from "../../../../../src/core3d/human/statement.ts";
import type { Pt } from "../../../../../src/core3d/human/statement.ts";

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
const leafSet = new Set(LEAF_REGIONS);
for (const l of new Set(label)) if (!leafSet.has(l)) throw new Error(`label ${l} is not a leaf region`);

// ---------- rings ----------
const ringCorners: number[] = [];
const ringChains: number[][] = [];
const mirrorV = (v: V3): V3 => [-v[0], v[1], v[2]];
for (const r of RINGS) {
  for (const side of ["L", "R"] as const) {
    if (side === "R" && !r.bone.endsWith(".L")) continue;
    const bn = side === "L" ? r.bone : r.bone.replace(/\.L$/, ".R");
    const head = J(bn);
    const tail = JT(bn);
    const axis = S.norm(S.sub(tail, head));
    const within = new Set(r.within.map((w) => (side === "L" ? w : w.replace(/^left_/, "right_"))));
    let cut;
    let point: V3 = head;
    let tUsed = r.t;
    for (const [dt, strict] of [0, 0.05, -0.05, 0.1, -0.1, 0.15, 0.2, 0.25, 0.3].flatMap((d) => [[d, true], [d, false]] as [number, boolean][])) {
      tUsed = r.t + dt;
      point = S.add(head, S.scl(S.sub(tail, head), tUsed));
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
    const ang = cut.loop.map((v) => {
      const q = S.sub(at(v), point);
      return Math.atan2(S.dot(q, W), S.dot(q, ref));
    });
    const chosen: number[] = [];
    for (let k = 0; k < r.n; k++) {
      let target = ((r.offset + (k * 360) / r.n) * Math.PI) / 180;
      if (side === "R") target = -target; // mirrored handedness
      let best = -1;
      let bd = Infinity;
      cut.loop.forEach((v, i) => {
        let d = Math.abs(ang[i] - target);
        d = Math.min(d, 2 * Math.PI - (d % (2 * Math.PI)));
        if (d < bd && !chosen.includes(v)) ((bd = d), (best = v));
      });
      chosen.push(best);
    }
    ringCorners.push(...chosen);
    ringChains.push([...cut.loop, cut.loop[0]]);
    if (side === "L") out(`ring ${r.name}: t ${tUsed.toFixed(2)}, loop of ${cut.loop.length} dense points, ${r.n} corners`);
  }
}
void mirrorV;
// finger tips: the farthest point along the last segment
const tipOf = (f: number, side: "L" | "R") => {
  const b = `finger${f}-3.${side}`;
  const head = J(b);
  const axis = S.norm(S.sub(JT(b), head));
  const leaf = `${side === "L" ? "left" : "right"}_${FINGERS[f - 1]}_3`;
  let best = -1;
  let bd = -Infinity;
  for (let i = 0; i < combos.length; i++) if (label[i] === leaf) {
    const d = S.dot(S.sub(at(i), head), axis);
    if (d > bd) ((bd = d), (best = i));
  }
  return best;
};
const tips: number[] = [];
for (const side of ["L", "R"] as const) for (let f = 1; f <= 5; f++) tips.push(tipOf(f, side));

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

// ---------- face lines and stated facets ----------
const headIds: number[] = [];
for (let i = 0; i < combos.length; i++) if (P[i * 3 + 1] > 1.36 && !/arm|hand|palm|shoulder/.test(label[i])) headIds.push(i);
const resolve = (pt: Pt, mirrorX: boolean): number => {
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
for (const f of FACE_FACETS)
  for (const m of [false, true]) {
    const ids = f.map((p) => resolve(p, m));
    lines.push([...ids, ids[0]]);
    const [a, b, c] = ids.map(at);
    const nn = S.norm(S.cross(S.sub(b, a), S.sub(c, a)));
    const inside = (q: V3) => {
      const sgn = (u: V3, v: V3) => S.dot(S.cross(S.sub(v, u), S.sub(q, u)), nn) >= 0;
      return sgn(a, b) && sgn(b, c) && sgn(c, a);
    };
    for (const i of headIds) if (Math.abs(S.dot(S.sub(at(i), a), nn)) < 0.012 && inside(at(i))) noSeed[i] = 1;
  }
for (let i = 0; i < combos.length; i++) if (/_(thumb_3|(index|middle|ring|little)_[23])$/.test(label[i])) noSeed[i] = 1;

// ---------- facet ----------
const size = Float64Array.from(label.map(sizeOf));
const checkShapes = sexes.map((s) => S.evalCombos(combos, shape[s]));
{
  for (const [name, X] of [["frame", P], ["female", checkShapes[0]], ["male", checkShapes[1]]] as [string, Float64Array][])
    out(`dense ${name}: ${checkMesh(makeMesh({ positions: X, triangles: T })).message}`);
}
out(`dense for faceting: ${combos.length} vertices, ${T.length / 3} triangles; ${ringCorners.length} ring corners, ${lines.length} lines`);
const fr = facetDense({
  positions: P,
  triangles: T,
  check: checkShapes,
  size,
  noSeed,
  forced: [...ringCorners, ...tips],
  lines,
  creaseChains: ringChains,
  creaseDegrees: FACETING.creaseDegrees,
  uneven: FACETING.uneven,
  seed: FACETING.seed,
  mirror,
  minAngle: FACETING.minAngle,
});
const st = fr.stats;
out(`faceted: ${st.corners} corners, ${st.triangles} triangles; seeds ${st.seeds}, leftover ${st.leftover}, flips ${st.flips}, slivers fixed ${st.slivers}; smallest angle ${st.smallestAngle} deg, ${st.under12} under 12; valid frame/female/male ${st.valid.join("/")} (${st.validity.join(" | ")}); repairs ${st.repairs}; ${st.ms} ms`);

// ---------- freeze both ----------
const corners = [...fr.corners];
const cornerCombos = corners.map((c) => combos[c]);
const cornerLabel = corners.map((c) => label[c]);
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
  const pos = round(S.evalCombos(cornerCombos, shape[sex]));
  const { fixed, report } = freezeMesh(makeMesh({ positions: pos, triangles: fr.triangles }), {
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
  lm.push(["navel", argmax(mids, (p) => (zAt(p[1] + 0.02) + zAt(p[1] - 0.02)) / 2 - p[2])]);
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
    lm.push([`${s}_tip_${f}`, tips[(side === "L" ? 0 : 5) + k]]);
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
    const other: FixedMesh = { ...f, positions: round(S.evalCombos(cornerCombos, ex)) };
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
  const D = S.evalCombos(combos, shape[sex]);
  const dev = pointsToMesh(D.subarray(0, dense.combos.length * 3), bodies[sex].positions, bodies[sex].triangles, 0.05);
  const per = new Map<string, number[]>();
  for (let i = 0; i < dev.length; i++) {
    const g = label[i].replace(/^(left|right)_/, "").replace(/_\d$/, "");
    (per.get(g) ?? per.set(g, []).get(g)!).push(dev[i]);
  }
  const all = [...dev];
  out(`${sex} deviation mm: all mean ${((all.reduce((a, b) => a + b, 0) / all.length) * 1000).toFixed(2)} worst ${(Math.max(...all) * 1000).toFixed(1)}; ` +
    [...per].map(([g, d]) => `${g} ${((d.reduce((a, b) => a + b, 0) / d.length) * 1000).toFixed(1)}/${(Math.max(...d) * 1000).toFixed(1)}`).join(", "));
}

fs.writeFileSync(path.join(workDir, "build.json"), JSON.stringify({ corners, cornerLabel, label, combos, triangles: [...T], lm, lmCombo, heightW, denseCount: dense.combos.length }));
fs.writeFileSync(path.join(workDir, "build.log"), log.join("\n") + "\n");
out(`done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
void fixedToJSON;
