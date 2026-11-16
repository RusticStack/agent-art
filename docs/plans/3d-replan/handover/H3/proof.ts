// H3 proof (development time). Usage: node proof.ts <evidence dir> <tag> [bends|hands|grips|hold|glb|all]
// Renders without private content only (generated stand-ins and the base bodies).
import fs from "node:fs";
import path from "node:path";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { BENDS } from "../../../../../src/core3d/human/rig.ts";
import { forward, solvePose } from "../../../../../src/core3d/rig/index.ts";
import type { PoseSpec } from "../../../../../src/core3d/rig/index.ts";
import { skinWithCorrectives } from "../../../../../src/core3d/rig/corrective.ts";
import { bendMeasure } from "../../../../../src/core3d/rig/measure.ts";
import { add, cross, dot, len, norm, qRot, scl, sub } from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import { sheet } from "../P7.1/render.ts";
import type { Tile } from "../P7.1/render.ts";
import { after, crossMarks, h2Defaults, poseBefore, tile } from "./common.ts";

const [ev, tag, what = "all"] = process.argv.slice(2);
fs.mkdirSync(ev, { recursive: true });
const log: string[] = [];
const say = (s: string) => (console.log(s), log.push(s));
const want = (s: string) => what === "all" || what === s;
const SEXES: Sex[] = ["female", "male"];

/** Two views of a bent joint: along the hinge (the profile) and into the crook. */
function jointViews(sk: ReturnType<typeof after>["skeleton"], pose: ReturnType<typeof solvePose>["pose"], joint: string) {
  const posed = forward(sk, pose);
  const i = sk.byName.get(joint)!;
  const b = sk.bones[i];
  const J = posed.world[i].t as V3;
  const hinge = qRot(posed.world[i].q, [1, 0, 0]);
  const pDir = qRot(posed.world[b.parent].q, [0, 1, 0]);
  const cDir = qRot(posed.world[i].q, [0, 1, 0]);
  let inner = sub(cDir, pDir);
  if (len(inner) < 1e-3) inner = qRot(posed.world[i].q, [0, 0, 1]);
  inner = norm(inner);
  const upOf = (d: V3): V3 => (Math.abs(d[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]);
  const profile = norm(hinge);
  const crook = norm(add(scl(inner, 1), scl(profile, 0.6)));
  return { J, views: [profile, crook].map((d) => ({ dir: d, up: upOf(d) })) };
}

if (want("bends")) {
  const groups: Record<string, string[]> = {
    arms: ["elbow 90", "elbow 140", "shoulder up", "shoulder forward", "shoulder across", "wrist 70", "wrist twist 90"],
    legs: ["knee 120", "hip 90", "neck 40"],
    fingers: ["thumb curl", "index curl", "middle curl", "ring curl", "little curl"],
  };
  for (const sex of SEXES) {
    const bef = h2Defaults(sex);
    const aft = after(sex);
    const mesh = { positions: aft.f.positions, triangles: aft.f.triangles };
    for (const [g, names] of Object.entries(groups)) {
      const rows: Tile[][] = [];
      const labels: string[][] = [];
      for (const n of names) {
        const b = BENDS.find((x) => x.name === n)!;
        const pb = poseBefore(bef, b.pose);
        const mb = bendMeasure(mesh, pb.positions);
        const ra = solvePose(aft.skeleton, b.pose);
        const sa = skinWithCorrectives(mesh, aft.skeleton, aft.weights, ra.pose, aft.correctives);
        const ma = bendMeasure(mesh, sa.positions);
        const finger = g === "fingers" || n.startsWith("wrist");
        const scale = finger ? (g === "fingers" ? 4200 : 2200) : n.startsWith("knee") || n.startsWith("hip") ? 900 : 1300;
        const jv = jointViews(aft.skeleton, ra.pose, b.joint);
        const jb = jointViews(bef.sk, pb.pose, b.joint);
        const row: Tile[] = [];
        const lab: string[] = [];
        const cb = crossMarks(pb.positions, mesh.triangles);
        const ca = crossMarks(sa.positions, mesh.triangles);
        jb.views.forEach((v, k) => {
          row.push(tile(pb.positions, mesh.triangles, v.dir, v.up, jb.J, scale, 300, cb.marks));
          lab.push(`${sex} ${n} BEFORE ${k ? "crook" : "profile"}: ${cb.count} x`);
        });
        jv.views.forEach((v, k) => {
          row.push(tile(sa.positions, mesh.triangles, v.dir, v.up, jv.J, scale, 300, ca.marks));
          lab.push(`AFTER ${k ? "crook" : "profile"}: ${ca.count} x`);
        });
        rows.push(row);
        labels.push(lab);
        say(`${sex} ${n}: before (H2 defaults, dual quaternion + volume correction) ${mb.crossings.count} crossings, volume ${(mb.volumeChange * 100).toFixed(2)} %; after (base rig, linear blend + correctives) ${ma.crossings.count} crossings, volume ${(ma.volumeChange * 100).toFixed(2)} %`);
      }
      await sheet(path.join(ev, `bends-${g}-${sex}-${tag}.png`), rows, labels, `${sex} ${g}: before (H2 defaults as in P7.1 pose-r3) | after (base rig: carried weights + finger rule, linear blend + correctives). Red = crossing triangles. x = crossings.`);
    }
  }
}
/** Three views of the left hand: back, palm, side (thumb side), centred on the palm. */
function handViews(sk: ReturnType<typeof after>["skeleton"], pose: ReturnType<typeof solvePose>["pose"], side = "L") {
  const posed = forward(sk, pose);
  const hi = sk.byName.get(`hand.${side}`)!;
  const w = posed.world[hi];
  const centre = add(w.t, qRot(w.q, [0, sk.bones[hi].length * 0.9, 0]));
  const palm = qRot(w.q, [0, 0, 1]);
  const along = qRot(w.q, [0, 1, 0]);
  const thumbSide = qRot(w.q, [side === "L" ? -1 : 1, 0, 0]);
  return {
    centre,
    views: [
      { name: "back", dir: scl(palm, -1), up: along },
      { name: "palm", dir: palm, up: along },
      { name: "side", dir: norm(add(thumbSide, scl(palm, 0.2))), up: along },
    ],
  };
}

if (want("hands") || want("grips")) {
  const { handPose, closeFingers, cylinderMesh, pistolGripMesh, joinMeshes, openForGrip } = await import("../../../../../src/core3d/rig/grip.ts");
  for (const sex of SEXES) {
    const aft = after(sex);
    const mesh = { positions: aft.f.positions, triangles: aft.f.triangles };
    const h = { mesh, sk: aft.skeleton, w: aft.weights, correctives: aft.correctives };
    const rows: Tile[][] = [];
    const labels: string[][] = [];
    const scale = 2600;
    if (want("hands"))
      for (const n of ["relaxed", "flat", "fist", "point", "pinch"] as const) {
        const t0 = performance.now();
        const r = handPose(h, n, "L");
        const s = skinWithCorrectives(mesh, aft.skeleton, aft.weights, r.pose, aft.correctives);
        const c = crossMarks(s.positions, mesh.triangles);
        say(`${sex} hand ${n} (${Math.round(performance.now() - t0)} ms): ${r.reply.replace(/\n/g, " | ")}; whole body ${c.count} crossings`);
        const hv = handViews(aft.skeleton, r.pose);
        rows.push(hv.views.map((v) => tile(s.positions, mesh.triangles, v.dir, v.up, hv.centre, scale, 300, c.marks)));
        labels.push(hv.views.map((v) => `${sex} ${n} ${v.name}: ${c.count} x`));
      }
    if (want("grips")) {
      // the objects sit in the rest hand: the palm point and the across line of the grip socket
      const rest = solvePose(aft.skeleton, { name: "rest" });
      const hi = aft.skeleton.byName.get("hand.L")!;
      const sock = aft.skeleton.sockets.find((x) => x.name === "grip.L")!;
      const W = rest.posed.world[hi];
      const palmN = qRot(W.q, [0, 0, 1]);
      const across = norm(qRot(W.q, sock.axis!));
      const palmPt = add(W.t, qRot(W.q, sub(sock.local, [0, 0, 0.025])));
      const r = 0.017;
      const cyl = { kind: "cylinder" as const, name: "cylinder r 17 mm", centre: add(palmPt, scl(palmN, r + 0.004)), axis: across, radius: r, length: 0.14 };
      const along = qRot(W.q, [0, 1, 0]);
      const gripC = add(palmPt, scl(palmN, 0.028));
      const pg = pistolGripMesh(gripC, norm(add(across, scl(along, -0.25))), palmN, { width: 0.03, depth: 0.05, height: 0.12 });
      const pgo = { kind: "mesh" as const, name: "pistol grip", positions: pg.positions, triangles: pg.triangles };
      for (const [label, o, om] of [
        ["cylinder r 17 mm", cyl, cylinderMesh(cyl.centre, cyl.axis, cyl.radius, cyl.length, 20)],
        ["pistol grip", pgo, pg],
      ] as const) {
        const t0 = performance.now();
        const seated = openForGrip(h, rest.pose, "L", o, palmN);
        const flat = seated.pose;
        const o2 = seated.object;
        const om2 = o2.kind === "cylinder" ? cylinderMesh(o2.centre, o2.axis, o2.radius, o2.length, 20) : { positions: o2.positions as Float64Array, triangles: o2.triangles as Uint32Array };
        void om;
        say(`${sex} ${label}: seated ${(seated.moved * 1000).toFixed(0)} mm off the palm`);
        const f1 = closeFingers(h, flat, "L", { fingers: ["index", "middle", "ring", "little"], object: o2 });
        const f2 = closeFingers(h, f1.pose, "L", { fingers: ["thumb"], object: o2 });
        const s = skinWithCorrectives(mesh, aft.skeleton, aft.weights, f2.pose, aft.correctives);
        const c = crossMarks(s.positions, mesh.triangles);
        say(`${sex} grip ${label} (${Math.round(performance.now() - t0)} ms): ${f1.reply.replace(/\n/g, " | ")} || ${f2.reply.replace(/\n/g, " | ")}; whole body ${c.count} crossings`);
        const both = joinMeshes([{ positions: s.positions, triangles: mesh.triangles }, om2]);
        const nT = mesh.triangles.length / 3;
        const hv = handViews(aft.skeleton, f2.pose);
        rows.push(
          hv.views.map((v) =>
            tile(both.positions, both.triangles, v.dir, v.up, hv.centre, scale, 300, c.marks, (t) => (t >= nT ? [0.45, 0.55, 0.7] : [0.84, 0.68, 0.58])),
          ),
        );
        labels.push(hv.views.map((v) => `${sex} grip ${label} ${v.name}: ${c.count} x`));
      }
    }
    await sheet(path.join(ev, `${what === "grips" ? "grips" : "hands"}-${sex}-${tag}.png`), rows, labels, `${sex} left hand: named poses and grips (back, palm, thumb side). Linear blend + correctives. Red = crossing triangles; blue = the held object.`);
  }
}
/** A solved pose as a statement (every turned bone's angles). */
function specOf(sk: ReturnType<typeof after>["skeleton"], p: ReturnType<typeof solvePose>["pose"], name: string): PoseSpec {
  const bones: Record<string, { x: number; y: number; z: number }> = {};
  p.angles.forEach((a, i) => {
    if (a.x || a.y || a.z) bones[sk.bones[i].name] = { ...a };
  });
  return { name, bones };
}

if (want("glb")) {
  const { writeGlb, readGlb, compareGlbFacts } = await import("../../../../../src/core3d/backends/gltf.ts");
  const { unwrap } = await import("../../../../../src/core3d/surface/unwrap.ts");
  const { bake } = await import("../../../../../src/core3d/surface/bake.ts");
  const { compose } = await import("../../../../../src/core3d/surface/layers.ts");
  const { toRegionMesh, morphTargets } = await import("../../../../../src/core3d/soft/fixed/index.ts");
  const { buildClip, glbRig, poseGlb, sampleClip } = await import("../../../../../src/core3d/rig/index.ts");
  const { closeFingers } = await import("../../../../../src/core3d/rig/grip.ts");
  const { cutPart, cutWeights, cutOffsets } = await import("../../../../../src/core3d/rig/cut.ts");
  const { leavesOf } = await import("../../../../../src/core3d/human/rig.ts");
  const { landmarkAt } = await import("../../../../../src/core3d/soft/fixed/mesh.ts");
  const rows: Tile[][] = [];
  const labels: string[][] = [];
  for (const sex of SEXES) {
    const t0 = performance.now();
    const aft = after(sex);
    const f = aft.f;
    const sk = aft.skeleton;
    const mesh = { positions: f.positions, triangles: f.triangles };
    const h = { mesh, sk, w: aft.weights, correctives: aft.correctives };
    // the clip: rest, raise the right hand to aim in front of the right eye, then close the hand
    const eye = landmarkAt(f, "right_eye") as V3;
    const aimSpec: PoseSpec = {
      name: "aim",
      reach: [{ bone: "hand.R", target: [eye[0] - 0.05, eye[1] - 0.14, eye[2] + 0.26], pole: [-1, -0.6, -0.2] }],
      look: { at: [eye[0], eye[1] - 0.05, 3] },
    };
    const aim = solvePose(sk, aimSpec);
    const grip = closeFingers(h, aim.pose, "R", { fingers: ["index", "middle", "ring", "little", "thumb"] });
    const { clip, reply: clipReply } = buildClip(sk, {
      name: "raise_to_aim_grip",
      keys: [
        { t: 0, pose: "rest" },
        { t: 0.6, pose: specOf(sk, aim.pose, "aim") },
        { t: 1.0, pose: specOf(sk, grip.pose, "aim_grip") },
      ],
      ease: "smooth",
      fps: 30,
    });
    say(`${sex} ${clipReply}; ${aim.reply.replace(/\n/g, "; ")}`);
    const face = morphTargets(f);
    const morphs = [...face, ...aft.correctives.map((c) => ({ name: c.name, offsets: c.offsets }))];
    const names = morphs.map((m) => m.name);
    const rm = toRegionMesh(f);
    const layout = unwrap(rm, { size: 512 });
    const maps = compose(rm, layout, bake(rm, layout, { occlusion: false }), [], {}, {}, { assign: [{ id: "skin", material: { colour: "#c8a088", roughness: 0.7, metallic: 0 } }] });
    const file = path.join(ev, `base-${sex}-rig-${tag}.glb`);
    const res = writeGlb(
      { mesh: rm, layout, maps, morphs },
      { name: `base_${sex}`, rig: glbRig(sk, aft.weights, { clips: [clip], morphs: { names, correctives: aft.correctives } }), file },
    );
    say(`${sex} glb: ${res.reply.split("\n").slice(0, 4).join(" | ")}`);
    const back = readGlb(fs.readFileSync(file));
    say(`${sex} read back: ${back.problems.length} problems${back.problems.length ? ` (${back.problems.slice(0, 3).join("; ")})` : ""}; facts differ: ${JSON.stringify(compareGlbFacts(res.facts, back.facts))}; ${back.rig?.targets?.length ?? 0} morph targets, clip morph weights ${back.rig?.clips[0]?.morphWeights ? "present" : "absent"}`);
    // compare the loaded file posed from the file alone with the toolset, matched by rest place
    const key = (a: ArrayLike<number>, v: number) => `${Math.round(a[3 * v] * 1e5)},${Math.round(a[3 * v + 1] * 1e5)},${Math.round(a[3 * v + 2] * 1e5)}`;
    const at = new Map<string, number>();
    for (let v = 0; v < f.positions.length / 3; v++) at.set(key(f.positions, v), v);
    const row: Tile[] = [];
    const lab: string[] = [];
    for (const t of [0.6, 0.8, 1.0]) {
      const mine = skinWithCorrectives(mesh, sk, aft.weights, sampleClip(sk, clip, t), aft.correctives).positions;
      const loaded = poseGlb(back, "raise_to_aim_grip", t);
      let worst = 0,
        matched = 0;
      for (let v = 0; v < loaded.positions.length / 3; v++) {
        const u = at.get(key(back.rig!.positions, v));
        if (u === undefined) continue;
        matched++;
        for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(loaded.positions[3 * v + c] - mine[3 * u + c]) * 1000);
      }
      say(`${sex} t ${t}: file posed from the file alone vs the toolset: ${matched} vertices matched, largest difference ${worst.toFixed(3)} mm`);
      if (t === 1.0) {
        const posed = forward(sk, sampleClip(sk, clip, t));
        const c = posed.world[sk.byName.get("hand.R")!].t as V3;
        const ctr = add(c, [0.08, 0, -0.1]);
        row.push(tile(mine, mesh.triangles, [0.8, 0.2, 0.6], [0, 1, 0], ctr, 900));
        lab.push(`${sex} toolset t 1.0 (aim + grip)`);
        row.push(tile(loaded.positions, loaded.triangles, [0.8, 0.2, 0.6], [0, 1, 0], ctr, 900));
        lab.push(`${sex} loaded .glb t 1.0: worst ${worst.toFixed(3)} mm`);
      }
    }
    // first-person arms: from the middle of the upper arms down, closed at the cut
    const armLeaves = new Set([...leavesOf("left_arm"), ...leavesOf("right_arm")].filter((n) => !n.endsWith("_shoulder")));
    const leafOf = new Map<number, string>();
    for (const r of f.regions) if (!r.name.includes("arm") || true) for (const v of r.vertices) if (armLeaves.has(r.name)) leafOf.set(v, r.name);
    const keep = (v: number) => {
      if (!leafOf.has(v)) return false;
      const side = f.positions[3 * v] > 0 ? "L" : "R";
      const b = sk.bones[sk.byName.get(`upper_arm.${side}`)!];
      const dir = norm(sub(b.tail, b.head));
      const mid = add(b.head, scl(sub(b.tail, b.head), 0.45));
      const p: V3 = [f.positions[3 * v], f.positions[3 * v + 1], f.positions[3 * v + 2]];
      return dot(sub(p, mid), dir) > 0;
    };
    const part = cutPart(mesh, keep);
    const pw = cutWeights(part, aft.weights, sk.bones.length);
    const pm = aft.correctives.map((c) => ({ name: c.name, offsets: cutOffsets(part, c.offsets) }));
    const prm = { positions: part.positions, triangles: part.triangles, region: new Uint32Array(part.triangles.length / 3), regions: [{ name: "arms:all", op: "arms" }], hardEdges: new Uint32Array(0) };
    const playout = unwrap(prm as never, { size: 512 });
    const pmaps = compose(prm as never, playout, bake(prm as never, playout, { occlusion: false }), [], {}, {}, { assign: [{ id: "skin", material: { colour: "#c8a088", roughness: 0.7, metallic: 0 } }] });
    const pfile = path.join(ev, `fp-arms-${sex}-${tag}.glb`);
    const pres = writeGlb(
      { mesh: prm as never, layout: playout, maps: pmaps, morphs: pm },
      { name: `fp_arms_${sex}`, rig: glbRig(sk, pw, { clips: [clip], morphs: { names: pm.map((m) => m.name), correctives: aft.correctives } }), file: pfile },
    );
    const pback = readGlb(fs.readFileSync(pfile));
    say(`${sex} fp arms: ${part.positions.length / 3} vertices, ${part.triangles.length / 3} triangles, caps on loops of ${part.loops.join(", ")} vertices; file ${pres.facts.bytes} bytes, ${pback.facts.openEdges} open edges, ${pback.problems.length} problems; same skeleton: ${pback.rig?.bones.length} joints`);
    const pl = poseGlb(pback, "raise_to_aim_grip", 1.0);
    const posedA = forward(sk, sampleClip(sk, clip, 1.0));
    const hc = posedA.world[sk.byName.get("hand.R")!].t as V3;
    // the first-person view: from the right eye along the aim
    const head = posedA.world[sk.byName.get("head")!];
    const fwd = qRot(head.q, [0, 0, 1]);
    row.push(tile(pl.positions, pl.triangles, scl(fwd, -1), [0, 1, 0], hc, 900));
    lab.push(`${sex} fp arms .glb t 1.0 from behind the eye`);
    rows.push(row);
    labels.push(lab);
    say(`${sex} export section: ${Math.round(performance.now() - t0)} ms`);
  }
  await sheet(path.join(ev, `readback-${tag}.png`), rows, labels, "Export: toolset pose vs the .glb read back and posed from the file alone (skeleton, weights, face morphs, correctives driven by the clip); first-person arms cut");
}
void dot;
void cross;
void ({} as PoseSpec);
fs.writeFileSync(path.join(ev, `proof-${tag}.txt`), log.join("\n") + "\n");
