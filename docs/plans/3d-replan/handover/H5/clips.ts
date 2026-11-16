// H5 proof, item 5: the clips as keyframes (idle breathing, raise to aim and lower, reload, walk
// and crouch-walk cycles, head turn), one painted glb with every clip and the correctives driven,
// read back and compared with the toolset at several times; first-person arms with the weapon
// carrying the arm clips; an 8-frame strip per clip.
// node clips.ts <sex> <evidence dir> [tag]
import fs from "node:fs";
import path from "node:path";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { leavesOf } from "../../../../../src/core3d/human/rig.ts";
import { paintSkin } from "../../../../../src/core3d/human/skin.ts";
import { toRegionMesh, morphTargets } from "../../../../../src/core3d/soft/fixed/index.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";
import { readGlb, writeGlb } from "../../../../../src/core3d/backends/gltf.ts";
import {
  buildClip,
  crossings,
  forward,
  glbRig,
  poseGlb,
  sampleClip,
  skinWithCorrectives,
  solvePose,
} from "../../../../../src/core3d/rig/index.ts";
import type { Clip, Pose, PoseSpec } from "../../../../../src/core3d/rig/index.ts";
import { cutOffsets, cutPart, cutWeights } from "../../../../../src/core3d/rig/cut.ts";
import { solveHold } from "../../../../../src/core3d/rig/hold.ts";
import { gaitClip } from "../../../../../src/core3d/rig/gait.ts";
import { solveBody } from "../../../../../src/core3d/rig/stance.ts";
import { add, qConj, qMul, qRot, rApply, sub } from "../../../../../src/core3d/rig/math.ts";
import type { Quat, V3 } from "../../../../../src/core3d/rig/math.ts";
import { after, tile } from "../H3/common.ts";
import { sheet, viewAt } from "../P7.1/render.ts";
import type { Tile } from "../P7.1/render.ts";
import { rifleStandIn } from "../H4/standins.ts";

const [sex, ev, tag = "r1"] = process.argv.slice(2) as [Sex, string, string?];
fs.mkdirSync(ev, { recursive: true });
const log: string[] = [];
const say = (s: string) => (console.log(s), log.push(s));
const a = after(sex);
const f = a.f;
const sk = a.skeleton;
const mesh = { positions: f.positions, triangles: f.triangles };
const h = { mesh, sk, w: a.weights, correctives: a.correctives };
const eye = landmarkAt(f, "right_eye") as V3;
const bi = (n: string) => sk.byName.get(n)!;

const specOf = (p: Pose, name: string): PoseSpec => {
  const bones: Record<string, { x: number; y: number; z: number }> = {};
  p.angles.forEach((x, i) => {
    if (x.x || x.y || x.z) bones[sk.bones[i].name] = { ...x };
  });
  // every clavicle stated (so the girdle leaves the solved pose as it is)
  for (const S of ["L", "R"]) bones[`shoulder.${S}`] ??= { x: 0, y: 0, z: 0 };
  return { name, bones, root: [...p.root] as V3 };
};
const t0 = performance.now();

// ---- holds for the weapon clips
const rifle = rifleStandIn();
const shouldered = solveHold(h, { name: "shouldered", object: rifle, stance: "shouldered", eye, trigger: "on" });
const low = solveHold(h, { name: "low_ready", object: rifle, stance: "low_ready", eye, trigger: "along" });
say(`${sex} holds: shouldered ${shouldered.report.crossings} crossings, low ready ${low.report.crossings} (${Math.round(performance.now() - t0)} ms)`);
// the weapon rides in the firing hand: its place in the hand's frame at the shouldered hold
const handR = bi("hand.R");
const inHand = (hold: typeof shouldered) => {
  const W = forward(sk, hold.pose).world[handR];
  const iq = qConj(W.q);
  return { q: qMul(iq, hold.report.place.q) as Quat, t: qRot(iq, sub(hold.report.place.t, W.t)) };
};
const grip = inHand(shouldered);
const weaponAt = (p: Pose): Float64Array => {
  const W = forward(sk, p).world[handR];
  const q = qMul(W.q, grip.q) as Quat;
  const t = add(W.t, qRot(W.q, grip.t));
  const out = new Float64Array(rifle.positions.length);
  for (let v = 0; v < rifle.positions.length / 3; v++) {
    const x = add(qRot(q, [rifle.positions[3 * v], rifle.positions[3 * v + 1], rifle.positions[3 * v + 2]]), t);
    out.set(x, 3 * v);
  }
  return out;
};

// ---- reload: the support hand leaves the fore-end, goes to the magazine well, and returns
// the magazine well: just ahead of the firing hand along the aim, under the receiver
const handRW = forward(sk, shouldered.pose).world[bi("hand.R")].t;
const look = shouldered.report.camera.look;
const magWorld = add(handRW, [look[0] * 0.09 + 0.02, look[1] * 0.09 - 0.1, look[2] * 0.09]);
void rApply;
const left = /(^|_)(shoulder|upper_arm|forearm|forearm_twist|hand|thumb_\d|index_\d|middle_\d|ring_\d|little_\d)\.L$/;
const keep = specOf(shouldered.pose, "keep");
const freeLeft: PoseSpec = { ...keep, bones: Object.fromEntries(Object.entries(keep.bones!).filter(([n]) => !left.test(n) || n === "shoulder.L")) };
const atMag = solvePose(sk, { ...freeLeft, name: "at magazine", reach: [{ bone: "hand.L", target: magWorld, pole: [0.6, -1, -0.2] }] });
const handLW = forward(sk, shouldered.pose).world[bi("hand.L")].t;
const leaves = solvePose(sk, { ...freeLeft, name: "leaves", reach: [{ bone: "hand.L", target: add(handLW, [0.04, -0.12, -0.05]), pole: [0.6, -1, -0.2] }] });
say(`${sex} reload: hand at the magazine point ${(atMag.miss[0]?.metres ?? 0) * 1000} mm short`);

// ---- standing, breathing and the head turn
const stand = solveBody(h, {
  name: "stand",
  bones: {
    "upper_arm.L": { x: 4, y: 0, z: -30 },
    "upper_arm.R": { x: 4, y: 0, z: 30 },
    "forearm.L": { x: 12, y: 0, z: 0 },
    "forearm.R": { x: 12, y: 0, z: 0 },
  },
  feet: { L: {}, R: {} },
});
const sb = specOf(stand.pose, "stand");
const withBones = (s: PoseSpec, name: string, extra: Record<string, { x: number; y: number; z: number }>): PoseSpec => {
  const b = { ...s.bones! };
  for (const [n, v] of Object.entries(extra)) b[n] = { x: (b[n]?.x ?? 0) + v.x, y: (b[n]?.y ?? 0) + v.y, z: (b[n]?.z ?? 0) + v.z };
  return { ...s, name, bones: b };
};
const inhale = withBones(sb, "inhale", {
  "chest": { x: -1.5, y: 0, z: 0 },
  "upper_chest": { x: -2.5, y: 0, z: 0 },
  "shoulder.L": { x: 2, y: 0, z: 0 },
  "shoulder.R": { x: 2, y: 0, z: 0 },
  "neck": { x: 1.5, y: 0, z: 0 },
  "head": { x: 1, y: 0, z: 0 },
});
const clips: Clip[] = [];
const notes: Record<string, string> = {};
const mk = (name: string, keys: { t: number; pose: PoseSpec }[], ease: "smooth" | "linear" = "smooth") => {
  const r = buildClip(sk, { name, keys, ease, fps: 30 });
  clips.push(r.clip);
  notes[name] = r.reply;
  say(r.reply);
};
mk("idle_breathing", [
  { t: 0, pose: sb },
  { t: 1.6, pose: inhale },
  { t: 4, pose: { ...sb, name: "exhale" } },
]);
mk("raise_to_aim_and_lower", [
  { t: 0, pose: specOf(low.pose, "low ready") },
  { t: 0.45, pose: specOf(shouldered.pose, "aim") },
  { t: 1.6, pose: specOf(shouldered.pose, "aim held") },
  { t: 2.1, pose: specOf(low.pose, "low ready again") },
]);
mk("reload", [
  { t: 0, pose: specOf(shouldered.pose, "aim") },
  { t: 0.3, pose: specOf(leaves.pose, "support leaves") },
  { t: 0.75, pose: specOf(atMag.pose, "at the magazine") },
  { t: 1.35, pose: specOf(atMag.pose, "magazine seated") },
  { t: 1.7, pose: specOf(leaves.pose, "support back") },
  { t: 2.0, pose: specOf(shouldered.pose, "aim again") },
]);
mk("head_turn", [
  { t: 0, pose: sb },
  { t: 0.6, pose: withBones(sb, "look left", { neck: { x: 0, y: 25, z: 0 }, head: { x: -5, y: 35, z: 6 } }) },
  { t: 1.6, pose: withBones(sb, "look right", { neck: { x: 0, y: -25, z: 0 }, head: { x: -5, y: -35, z: -6 } }) },
  { t: 2.2, pose: { ...sb, name: "ahead" } },
]);
const walk = gaitClip(h, { name: "walk", step: 0.62, period: 1.1, height: 0.86, bob: 0.018, trunk: { x: 3, twist: 5 } });
say(walk.reply);
clips.push(walk.clip);
const crouch = gaitClip(h, {
  name: "crouch_walk",
  step: 0.42,
  period: 1.3,
  height: 0.68,
  bob: 0.012,
  clearance: 0.06,
  trunk: { x: 24, twist: 4 },
  arms: { swing: 8, elbow: 55, out: 10 },
  bones: { neck: { x: -12, y: 0, z: 0 }, head: { x: -10, y: 0, z: 0 } },
});
say(crouch.reply);
clips.push(crouch.clip);
say(`${sex} clips solved in ${Math.round(performance.now() - t0)} ms`);

// ---- one painted glb with every clip and the correctives driven
const rm = toRegionMesh(f);
const uv = f.carried.uv!;
const S = 1024;
const maps = paintSkin(f, { size: S, uv } as never);
const layout = { size: S, density: 0, margin: 0, uv: Float32Array.from(uv), chartOf: new Uint32Array(f.triangles.length / 3), charts: [], regionNames: rm.regions.map((r) => r.name), stats: { charts: 1, coverage: 0, densityRange: [1e9, 1e9], worstStretch: 1, worstChart: 0, joined: 0 } };
const flat = { size: S, baseColor: maps.baseColor, metallicRoughness: maps.orm, emissive: new Uint8ClampedArray(S * S * 4), applied: ["skin"], lost: [], materials: [], bare: [], materialOfRegion: new Int32Array(rm.regions.length).fill(-1), touched: {}, decals: [], height: null, normal: null, effects: [], notes: [], ms: maps.ms };
const morphs = [...morphTargets(f), ...a.correctives.map((c) => ({ name: c.name, offsets: c.offsets }))];
const file = path.join(ev, `body-${sex}-clips-${tag}.glb`);
const res = writeGlb(
  { mesh: rm, layout, maps: flat, morphs } as never,
  { name: `body_${sex}`, texelFloor: 0, rig: glbRig(sk, a.weights, { clips, morphs: { names: morphs.map((m) => m.name), correctives: a.correctives } }), file } as never,
);
const back = readGlb(fs.readFileSync(file));
say(`${sex} glb ${path.basename(file)}: ${res.facts.bytes} bytes, ${back.problems.length} problems, ${back.rig?.clips.length} clips, ${back.rig?.targets?.length ?? 0} morph targets, clip morph weights ${back.rig?.clips.every((c) => c.morphWeights) ? "on every clip" : "missing on some"}`);
const key = (A: ArrayLike<number>, v: number) => `${Math.round(A[3 * v] * 1e5)},${Math.round(A[3 * v + 1] * 1e5)},${Math.round(A[3 * v + 2] * 1e5)}`;
const at = new Map<string, number>();
for (let v = 0; v < f.positions.length / 3; v++) at.set(key(f.positions, v), v);
const compare = (c: Clip, t: number) => {
  const mine = skinWithCorrectives(mesh, sk, a.weights, sampleClip(sk, c, t), a.correctives).positions;
  const loaded = poseGlb(back, c.name, t);
  let worst = 0;
  for (let v = 0; v < loaded.positions.length / 3; v++) {
    const u = at.get(key(back.rig!.positions, v));
    if (u === undefined) continue;
    for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(loaded.positions[3 * v + k] - mine[3 * u + k]) * 1000);
  }
  return { mine, loaded, worst };
};
for (const c of clips) {
  const T = c.times[c.times.length - 1];
  const ws = [0.13, 0.37, 0.61, 0.89].map((s) => compare(c, s * T).worst);
  say(`${sex} read back "${c.name}": file posed from the file alone vs the toolset at 13/37/61/89 % of the clip: ${ws.map((w) => w.toFixed(2)).join(", ")} mm`);
}

// ---- first-person arms with the weapon, carrying the arm clips
const armLeaves = new Set([...leavesOf("left_arm"), ...leavesOf("right_arm")].filter((n) => !n.endsWith("_shoulder")));
const leafOf = new Set<number>();
for (const r of f.regions) if (armLeaves.has(r.name)) for (const v of r.vertices) leafOf.add(v);
const keepV = (v: number) => {
  if (!leafOf.has(v)) return false;
  const side = f.positions[3 * v] > 0 ? "L" : "R";
  const b = sk.bones[bi(`upper_arm.${side}`)];
  const d = sub(b.tail, b.head);
  const mid = add(b.head, [d[0] * 0.45, d[1] * 0.45, d[2] * 0.45]);
  const p = sub([f.positions[3 * v], f.positions[3 * v + 1], f.positions[3 * v + 2]], mid);
  return p[0] * d[0] + p[1] * d[1] + p[2] * d[2] > 0;
};
const part = cutPart(mesh, keepV);
const pw = cutWeights(part, a.weights, sk.bones.length);
// the weapon at rest in the hand's rest frame, all on hand.R
const restHand = sk.bones[handR].rest;
const wq = qMul(restHand.q, grip.q) as Quat;
const wt = add(restHand.t, qRot(restHand.q, grip.t));
const nA = part.positions.length / 3;
const nW = rifle.positions.length / 3;
const P2 = new Float64Array(3 * (nA + nW));
P2.set(part.positions);
for (let v = 0; v < nW; v++) P2.set(add(qRot(wq, [rifle.positions[3 * v], rifle.positions[3 * v + 1], rifle.positions[3 * v + 2]]), wt), 3 * (nA + v));
const T2 = new Uint32Array(part.triangles.length + rifle.triangles.length);
T2.set(part.triangles);
for (let i = 0; i < rifle.triangles.length; i++) T2[part.triangles.length + i] = rifle.triangles[i] + nA;
const J = new Int32Array(4 * (nA + nW)).fill(-1);
const W2 = new Float32Array(4 * (nA + nW));
J.set(pw.joints);
W2.set(pw.shares);
for (let v = nA; v < nA + nW; v++) ((J[4 * v] = handR), (W2[4 * v] = 1));
const fpW = { ...pw, joints: J, shares: W2 };
const fpMorphs = a.correctives.map((c) => {
  const o = new Float64Array(3 * (nA + nW));
  o.set(cutOffsets(part, c.offsets));
  return { name: c.name, offsets: o };
});
const nT = T2.length / 3;
const fpMesh = { positions: P2, triangles: T2, region: Uint32Array.from({ length: nT }, (_, t) => (t < part.triangles.length / 3 ? 0 : 1)), regions: [{ name: "arms:all", op: "arms" }, { name: "weapon:all", op: "weapon" }], hardEdges: new Uint32Array(0) };
const { unwrap } = await import("../../../../../src/core3d/surface/unwrap.ts");
const { bake } = await import("../../../../../src/core3d/surface/bake.ts");
const { compose } = await import("../../../../../src/core3d/surface/layers.ts");
const fl = unwrap(fpMesh as never, { size: 512 });
const fm = compose(fpMesh as never, fl, bake(fpMesh as never, fl, { occlusion: false }), [], {}, {}, { assign: [{ id: "skin", material: { colour: "#c8a088", roughness: 0.7, metallic: 0 } }] });
const armClips = clips.filter((c) => ["raise_to_aim_and_lower", "reload", "idle_breathing"].includes(c.name));
const fpFile = path.join(ev, `fp-arms-${sex}-clips-${tag}.glb`);
const fpRes = writeGlb(
  { mesh: fpMesh as never, layout: fl, maps: fm, morphs: fpMorphs },
  { name: `fp_arms_${sex}`, rig: glbRig(sk, fpW as never, { clips: armClips, morphs: { names: fpMorphs.map((m) => m.name), correctives: a.correctives } }), file: fpFile },
);
const fpBack = readGlb(fs.readFileSync(fpFile));
say(`${sex} fp arms glb ${path.basename(fpFile)}: ${nA} arm + ${nW} weapon vertices, ${fpRes.facts.bytes} bytes, ${fpBack.problems.length} problems, clips ${fpBack.rig?.clips.map((c) => c.name).join(", ")}`);
// the fp file's weapon against the toolset's weapon at the aim
const fpAim = poseGlb(fpBack, "raise_to_aim_and_lower", 1.0);
const tw = weaponAt(sampleClip(sk, armClips[1], 1.0));
let ww = 0;
// the file's vertices matched to ours by their rest place (a file splits vertices at UV seams)
const atW = new Map<string, number>();
for (let v = 0; v < nW; v++) atW.set(key(P2, nA + v), v);
for (let v = 0; v < fpAim.positions.length / 3; v++) {
  const u = atW.get(key(fpBack.rig!.positions, v));
  if (u === undefined) continue;
  for (let k = 0; k < 3; k++) ww = Math.max(ww, Math.abs(fpAim.positions[3 * v + k] - tw[3 * u + k]) * 1000);
}
say(`${sex} fp arms read back at the aim: weapon vs the toolset's weapon ${ww.toFixed(2)} mm`);

// ---- strips: 8 frames per clip
const weaponClips = new Set(["raise_to_aim_and_lower", "reload"]);
const rows: Tile[][] = [];
const labels: string[][] = [];
for (const c of clips) {
  const T = c.times[c.times.length - 1];
  const row: Tile[] = [];
  const lab: string[] = [];
  const gait = c.name.includes("walk");
  for (let k = 0; k < 8; k++) {
    const t = (k / (gait ? 8 : 7)) * T;
    const p = sampleClip(sk, c, t);
    let P = skinWithCorrectives(mesh, sk, a.weights, p, a.correctives).positions as Float64Array;
    let Tr: Uint32Array = f.triangles;
    const cr = crossings(P, f.triangles).count;
    const n0 = P.length / 3;
    if (weaponClips.has(c.name)) {
      const wp = weaponAt(p);
      const Q = new Float64Array(P.length + wp.length);
      Q.set(P);
      Q.set(wp, P.length);
      const U = new Uint32Array(Tr.length + rifle.triangles.length);
      U.set(Tr);
      for (let i = 0; i < rifle.triangles.length; i++) U[Tr.length + i] = rifle.triangles[i] + n0;
      P = Q;
      Tr = U;
    }
    // the ground: a plate under the body
    const g = stand.ground - 0.001;
    const cx = p.root[0], cz = p.root[2] + sk.bones[sk.order[0]].head[2];
    const Q = new Float64Array(P.length + 12);
    Q.set(P);
    Q.set([cx - 0.6, g, cz - 0.6, cx + 0.6, g, cz - 0.6, cx + 0.6, g, cz + 0.6, cx - 0.6, g, cz + 0.6], P.length);
    const nn = P.length / 3;
    const U = new Uint32Array(Tr.length + 6);
    U.set(Tr);
    U.set([nn, nn + 2, nn + 1, nn, nn + 3, nn + 2], Tr.length);
    const v = viewAt(gait ? 90 : 40, 8);
    const centre: V3 = [p.root[0], stand.ground + 0.9, cz];
    const plate = U.length / 3 - 2;
    const wFrom = f.triangles.length / 3;
    row.push(tile(Q, U, v.dir, v.up, centre, 120, 260, undefined, (t2) => (t2 >= plate ? [0.55, 0.57, 0.6] : t2 >= wFrom ? [0.25, 0.27, 0.3] : [0.84, 0.68, 0.58])));
    lab.push(`${c.name} ${t.toFixed(2)} s, ${cr} cr.`);
  }
  rows.push(row);
  labels.push(lab);
}
await sheet(path.join(ev, `clips-${sex}-${tag}.png`), rows, labels, `H5 clips, ${sex}: 8 frames each (side for the gaits, three-quarter for the rest); crossings per frame`);
fs.writeFileSync(path.join(ev, `clips-${sex}-${tag}.txt`), log.join("\n") + "\n");
say(`${sex} done in ${Math.round(performance.now() - t0)} ms`);
