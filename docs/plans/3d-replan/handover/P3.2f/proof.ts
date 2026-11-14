// Public proof for P3.2f (not product code): the generated craft of boxes rebuilt from its own
// render through the trace calls (points, camera from mirrored pairs, lift with hidden twins and
// chains, show, show3d), then skins from single lifted points (corners_from), joined with welds,
// and shown in the 8 standard views.
//   node docs/plans/3d-replan/handover/P3.2f/proof.ts <out dir>
import fs from "node:fs";
import path from "node:path";
import { meshCentre, type CamParams } from "../../../../../src/core3d/ref/camera.ts";
import { camBasis, groupRender } from "../../../../../src/core3d/ref/campairs.ts";
import { projectB, type Px } from "../../../../../src/core3d/ref/symmetry.ts";
import { encodePng } from "../../../../../src/core3d/backends/picture.ts";
import { run } from "../../../../../src/core3d/ref/trace.ts";
import { buildSkin, type SkinSpec } from "../../../../../src/core3d/soft/skin.ts";
import { joinBodies } from "../../../../../src/core3d/soft/join.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { craft } from "../../../../../test/3d/ref/craft.ts";

type V3 = [number, number, number];
const out = path.resolve(process.argv[2] ?? "evidence/P3.2f");
fs.mkdirSync(out, { recursive: true });
const W = 1200;
const H = 700;
const TRUTH: CamParams = { az: 50, el: 30, roll: 3, distance: 11, fov: 40, sx: 0, sy: 0 };
const C = craft();
const B = camBasis(TRUTH, meshCentre(C.mesh).centre, W, H);
let seed = 11;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
const mark = (X: V3): Px => {
  const p = projectB(B, X)!;
  return [Math.round((p[0] + rnd()) * 10) / 10, Math.round((p[1] + rnd()) * 10) / 10];
};

// the picture: one grey per part
const { ids } = groupRender(C.mesh, C.part, TRUTH, meshCentre(C.mesh).centre, W, H, 1);
const data = new Uint8Array(W * H * 3);
for (let i = 0; i < W * H; i++) {
  const v = ids[i] < 0 ? 40 : 110 + ((ids[i] * 37) % 120);
  data.set([v, v, v + 10], i * 3);
}
const pic = path.join(out, "craft-picture.png");
fs.writeFileSync(pic, await encodePng({ width: W, height: H, channels: 3, data }));

// marks: every box corner on the left (+x) and its twin; hidden twins are still marked here (the
// generated picture shows where they are), so the proof checks the tools, not the hiding
const boxes: [string, V3, V3][] = [
  ["hull", [-0.6, -0.3, -3], [0.6, 0.25, 2]],
  ["nose", [-0.35, -0.25, 2], [0.35, 0.1, 3.4]],
  ["canopy", [-0.3, 0.25, 0.4], [0.3, 0.6, 1.6]],
  ["pod", [1.3, -0.35, -2.4], [1.9, 0.15, 0.6]],
  ["wing", [0.6, -0.12, -2], [1.3, 0.02, -0.4]],
  ["tail", [-0.45, 0.25, -3], [0.45, 0.75, -2]],
];
const points: Record<string, Px> = {};
const pairs: { name: string; left: string; right: string }[] = [];
const cornerNames: Record<string, string[]> = {};
for (const [b, lo, hi] of boxes) {
  cornerNames[b] = [];
  for (const z of [lo[2], hi[2]])
    for (const y of [lo[1], hi[1]])
      for (const x of b === "pod" || b === "wing" ? [lo[0], hi[0]] : [hi[0]]) {
        const n = `${b}.${z === hi[2] ? "front" : "rear"}.${y === hi[1] ? "top" : "low"}${b === "pod" || b === "wing" ? (x === hi[0] ? ".out" : ".in") : ""}`;
        points[`${n}.L`] = mark([x, y, z]);
        points[`${n}.R`] = mark([-x, y, z]);
        pairs.push({ name: n, left: `${n}.L`, right: `${n}.R` });
        cornerNames[b].push(n);
      }
}
points["nose.tip"] = mark([0, 0.1, 3.4]);
points["canopy.ridge"] = mark([0, 0.6, 1.6]);
points["tail.ridge"] = mark([0, 0.75, -3]);
const state = path.join(out, "proof-state.json");
for (const f of fs.readdirSync(out)) if (/^proof-state/.test(f)) fs.rmSync(path.join(out, f), { recursive: true, force: true });
let calls = 0;
const call = async (c: Record<string, unknown>) => {
  calls++;
  const r = await run(state, c);
  if (r.ok === false) throw new Error(JSON.stringify(r));
  return r;
};
await call({ op: "open", picture: pic, view: "perspective" });
await call({ op: "points", points });
const cam = await call({
  op: "camera",
  mirror: pairs,
  centre: ["nose.tip", "canopy.ridge", "tail.ridge"],
  along: [
    { from: "hull.rear.top", to: "hull.front.top", axis: "z" },
    { from: "pod.rear.top.out", to: "pod.front.top.out", axis: "z" },
    { from: "pod.front.low.out", to: "pod.front.top.out", axis: "y" },
  ],
  length: { from: "hull.rear.top", to: "hull.front.top", m: 5 },
  origin: "nose.tip",
  shift: false,
});
// chains through the lifted corners: box edges for the marks picture and the lifted model
const ring = (b: string, z: string, x = "") =>
  [`${b}.${z}.top${x}`, `${b}.${z}.low${x}`];
const chains: Record<string, string[]> = {};
for (const [b] of boxes) {
  const io = b === "pod" || b === "wing";
  const xs = io ? [".out", ".in"] : [""];
  for (const x of xs) {
    const f = ring(b, "front", x);
    const r = ring(b, "rear", x);
    chains[`${b}${x}.side`] = [f[0], f[1], r[1], r[0], f[0]];
  }
}
const lift = await call({ op: "lift", chains, show: true, show3d: true });
console.log(`camera: ${JSON.stringify(cam.angles_deg)}, rms ${JSON.stringify(cam.residual_px)}; ${lift.twins}`);
fs.copyFileSync(String(lift.marks_picture), path.join(out, "proof-marks.png"));
const lifted = JSON.parse(fs.readFileSync(path.join(out, "proof-state-lifted.json"), "utf8")) as {
  points: Record<string, V3>;
};
// bodies from single lifted points
const k = await MeshKernel.load();
const body = (b: string, mirror: boolean) =>
  buildSkin(b, {
    corners_from: cornerNames[b],
    points: lifted.points,
    mirror,
    sections: [],
  } as unknown as SkinSpec);
const parts = [
  { name: "hull", body: body("hull", true) },
  // the boxes only touch face to face: with lifted (noisy) corners each is welded to its neighbour
  { name: "nose", body: body("nose", true), into: "hull", weld: 0.05 },
  { name: "canopy", body: body("canopy", true), into: "hull", weld: 0.05 },
  { name: "tail", body: body("tail", true), into: "hull", weld: 0.05 },
  { name: "wing", body: body("wing", false), mirror: true, into: "hull", weld: 0.05 },
  { name: "pod", body: body("pod", false), mirror: true, into: "wing", weld: 0.05 },
];
const joined = joinBodies(k, "craft", parts);
console.log(joined.report.join("\n"));
// the truth in the solver's frame (origin at the nose tip's y and z)
let worst = 0;
for (const [b, lo, hi] of boxes)
  for (const n of cornerNames[b]) {
    const [, zn, yn, xn] = n.split(".");
    const t: V3 = [
      xn === "in" ? lo[0] : hi[0],
      (yn === "top" ? hi[1] : lo[1]) - 0.1,
      (zn === "front" ? hi[2] : lo[2]) - 3.4,
    ];
    const p = lifted.points[n];
    worst = Math.max(worst, Math.hypot(p[0] - t[0], p[1] - t[1], p[2] - t[2]));
  }
console.log(`${Object.keys(points).length} marks, ${pairs.length} pairs, ${calls} trace calls; worst lifted corner ${worst.toFixed(3)} m off the truth (length 6.4 m)`);
const studio = new Studio();
const s = await studio.sheet(fromRegionMesh(joined.mesh, "clay"), { edges: "both", light: { key: "upper_front_left", ratio: 4 } });
fs.writeFileSync(path.join(out, "proof-views.png"), s.png);
await studio.close();
console.log(`wrote ${path.join(out, "proof-marks.png")} and ${path.join(out, "proof-views.png")}`);
