// Proof script for P3.2i (not product code): the generated craft of the ref tests rebuilt with the
// new tools (plates with tapered edges, a pointed nose with a keel, crown and flank lines, welded
// joins), faceted, and shown in 8 views and through the camera the trace tool solves from the
// craft's own rendered picture.
//   node docs/plans/3d-replan/handover/P3.2i/proof.ts <out dir>
// The bodies are stated from the craft's box sizes (the truth); the camera is solved from marks
// projected through the truth camera (the trace tool's frame: origin at the nose mark).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const out = path.resolve(process.argv[2] ?? "evidence/P3.2i");
fs.mkdirSync(out, { recursive: true });
const home = fs.mkdtempSync(path.join(os.tmpdir(), "aa-p32i-proof-"));
process.env.AGENT_ART_HOME = home;

const root = "../../../../../";
const { MeshKernel } = await import(`${root}src/core3d/kernel/mesh/index.ts`);
const { meshToJSON } = await import(`${root}src/core3d/kernel/mesh/types.ts`);
const { Studio } = await import(`${root}src/core3d/look/sheet.ts`);
const { fromRegionMesh } = await import(`${root}src/core3d/look/mesh.ts`);
const { buildSkin } = await import(`${root}src/core3d/soft/skin.ts`);
const { facetBody, joinBodies } = await import(
  `${root}src/core3d/soft/join.ts`
);
const { meshCentre } = await import(`${root}src/core3d/ref/camera.ts`);
const { camBasis, groupRender } = await import(
  `${root}src/core3d/ref/campairs.ts`
);
const { projectB } = await import(`${root}src/core3d/ref/symmetry.ts`);
const { encodePng } = await import(`${root}src/core3d/backends/picture.ts`);
const { run } = await import(`${root}src/core3d/ref/trace.ts`);
const { craft } = await import(`${root}test/3d/ref/craft.ts`);

type V3 = [number, number, number];
const log = (s: string) => console.log(s);
const W = 1200;
const H = 700;
const TRUTH = { az: 50, el: 30, roll: 3, distance: 11, fov: 40, sx: 0, sy: 0 };
const C = craft();
const centre = meshCentre(C.mesh).centre;
const B = camBasis(TRUTH, centre, W, H);

// ---- the craft's picture: one grey per face, rendered 4 times larger and averaged down
const S = 4;
const T = C.mesh.indices;
const Pm = C.mesh.positions;
const nt = T.length / 3;
const grey: number[] = [];
for (let t = 0; t < nt; t++) {
  const p = (k: number) => [0, 1, 2].map((i) => Pm[T[t * 3 + k] * 3 + i]);
  const a = p(0);
  const b = p(1);
  const c = p(2);
  const u = [0, 1, 2].map((i) => b[i] - a[i]);
  const v = [0, 1, 2].map((i) => c[i] - a[i]);
  const n = [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  grey[t] =
    70 +
    150 * Math.abs((n[0] * 0.35 + n[1] * 0.8 + n[2] * 0.48) / l) +
    7 * C.part[t];
}
const face = Int32Array.from({ length: nt }, (_, i) => i);
const { ids, w } = groupRender(C.mesh, face, TRUTH, centre, W, H, S);
const data = new Uint8Array(W * H * 3);
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    let s = 0;
    for (let dy = 0; dy < S; dy++)
      for (let dx = 0; dx < S; dx++) {
        const id = ids[(y * S + dy) * w + x * S + dx];
        s += id < 0 ? 30 : Math.min(250, grey[id]);
      }
    data.fill(s / (S * S), (y * W + x) * 3, (y * W + x) * 3 + 3);
  }
const picture = path.join(out, "craft-picture.png");
fs.writeFileSync(
  picture,
  await encodePng({ width: W, height: H, channels: 3, data }),
);

// ---- the camera from mirrored marks, by the trace tool
const state = path.join(home, "s.json");
await run(state, { op: "open", picture, view: "perspective" });
const PAIRS: [string, V3][] = [
  ["hull_top_front", [0.6, 0.25, 2]],
  ["hull_top_rear", [0.6, 0.25, -3]],
  ["canopy_top_front", [0.3, 0.6, 1.6]],
  ["canopy_top_rear", [0.3, 0.6, 0.4]],
  ["pod_top_front", [1.9, 0.15, 0.6]],
  ["pod_bottom_front", [1.9, -0.35, 0.6]],
  ["nose_top_front", [0.35, 0.1, 3.4]],
  ["tail_top_rear", [0.45, 0.75, -3]],
  ["tail_top_front", [0.45, 0.75, -2]],
  ["pod_top_rear", [1.9, 0.15, -2.4]],
];
const marks: Record<string, [number, number]> = {};
for (const [n, X] of PAIRS) {
  marks[`${n}_l`] = projectB(B, X)!;
  marks[`${n}_r`] = projectB(B, [-X[0], X[1], X[2]])!;
}
marks.nose_mid = projectB(B, [0, 0.1, 3.4])!;
marks.canopy_mid = projectB(B, [0, 0.6, 1.6])!;
marks.tail_mid = projectB(B, [0, 0.75, -3])!;
await run(state, { op: "points", points: marks });
const cam = await run(state, {
  op: "camera",
  mirror: PAIRS.map(([n]) => ({ name: n, left: `${n}_l`, right: `${n}_r` })),
  centre: ["nose_mid", "canopy_mid", "tail_mid"],
  along: [
    { from: "hull_top_rear", to: "hull_top_front", axis: "z" },
    { from: "pod_bottom_front", to: "pod_top_front", axis: "y" },
  ],
  length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
  origin: "nose_mid",
  shift: false,
});
if (!cam.ok) throw new Error(JSON.stringify(cam));
const st = JSON.parse(fs.readFileSync(state, "utf8")) as { doc: string };
const look = (
  JSON.parse(fs.readFileSync(st.doc, "utf8")) as {
    references: { pictures: { camera?: Record<string, unknown> }[] };
  }
).references.pictures[0].camera!;
log(`camera solved; picture aspect ${String(look.aspect)}`);

// ---- the bodies, in the trace tool's frame (origin at the nose mark: y - 0.1, z - 3.4)
const f = (x: number, y: number, z: number): V3 => [x, y - 0.1, z - 3.4];
const tip = f(0, -0.075, 3.6);
const hull = buildSkin("hull", {
  // chine and keel meet at the nose tip: a point end with its tip there; the crown makes the
  // centre ridge (a traced spine would be kept as traced instead)
  through: ["chine"],
  lines: {
    spine: [f(0, 0.25, -3), f(0, 0.25, 2), f(0, 0.1, 3.0), tip],
    chine: [f(0.6, 0.25, -3), f(0.6, 0.25, 2), f(0.35, 0.1, 3.0), tip],
    keel: [f(0, -0.3, -3), f(0, -0.3, 2), f(0, -0.25, 3.0), tip],
  },
  under: { keel: "keel" },
  crown: 0.08,
  flank: [{ at: 0.45, out: 0.05 }],
  sections: [],
} as never);
const canopy = buildSkin("canopy", {
  // ridge and waist meet at both ends: pointed glazing
  through: ["ridge", "waist"],
  lines: {
    ridge: [f(0, 0.27, 0.1), f(0, 0.6, 0.6), f(0, 0.6, 1.4), f(0, 0.27, 1.9)],
    waist: [
      f(0, 0.27, 0.1),
      f(0.3, 0.27, 0.6),
      f(0.3, 0.27, 1.4),
      f(0, 0.27, 1.9),
    ],
  },
  under: "flat",
  sections: [],
} as never);
const wing = buildSkin("wing", {
  plate: {
    outline: [
      f(0.3, -0.05, -2),
      f(1.45, -0.05, -1.8),
      f(1.45, -0.05, -0.55),
      f(0.3, -0.05, -0.4),
    ],
    thickness: { root: 0.14, tip: 0.07 },
    edge: { taper: 0.12 },
  },
  sections: [],
} as never);
const fin = buildSkin("tail", {
  plate: {
    outline: [f(0, 0.2, -3), f(0, 0.75, -3), f(0, 0.75, -2.5), f(0, 0.2, -1.6)],
    thickness: { root: 0.22, tip: 0.08, along: [0, 1, 0] },
    edge: { taper: 0.1 },
  },
  sections: [],
} as never);
const podPts: Record<string, V3> = {};
for (const [n, x, y, z] of [
  ["fi_t", 1.3, 0.15, 0.6],
  ["fo_t", 1.9, 0.15, 0.6],
  ["fo_b", 1.9, -0.35, 0.6],
  ["fi_b", 1.3, -0.35, 0.6],
  ["ri_t", 1.3, 0.15, -2.4],
  ["ro_t", 1.9, 0.15, -2.4],
  ["ro_b", 1.9, -0.35, -2.4],
  ["ri_b", 1.3, -0.35, -2.4],
] as [string, number, number, number][])
  podPts[n] = f(x, y, z);
const pod = buildSkin("pod", {
  corners_from: Object.keys(podPts),
  points: podPts,
  mirror: false,
  ends: { end: { kind: "point", length: 0.5 } },
  sections: [],
} as never);
for (const [n, b] of Object.entries({ hull, canopy, wing, tail: fin, pod }))
  log(
    `${n}: ${b.mesh.triangles.length / 3} triangles; ${b.report.slice(0, 4).join(" | ")}`,
  );

const k = await MeshKernel.load();
const joined = joinBodies(k, "craft", [
  { name: "hull", body: hull },
  { name: "canopy", body: canopy, into: "hull", weld: 0.05 },
  { name: "tail", body: fin, into: "hull", weld: 0.05 },
  { name: "wing", body: wing, mirror: true },
  { name: "pod", body: pod, mirror: true },
]);
log(`joined: ${joined.report.join(" | ")}`);
const faceted = facetBody(k, joined, {
  size: Number(process.env.SIZE ?? 0.4),
  symmetry: true,
});
log(`faceted: ${faceted.report.join(" | ")}`);
const m = faceted.mesh;
log(
  `model: ${m.triangles.length / 3} triangles, ${m.check?.ok ? "valid" : `not valid: ${m.check?.message}`}`,
);
fs.writeFileSync(path.join(out, "model.json"), JSON.stringify(meshToJSON(m)));

const studio = new Studio();
const mesh = fromRegionMesh(m, "clay");
const base = { edges: "both", light: { key: "upper_front_left", ratio: 4 } };
const write = async (name: string, opts: Record<string, unknown>) => {
  const s = await studio.sheet(mesh, { ...base, ...opts } as never);
  const file = path.join(out, `${name}.png`);
  fs.writeFileSync(file, s.png);
  log(`${file}${s.overlay ? `: overlay gap ${s.overlay.gapPx} px` : ""}`);
};
const view = { camera: look, name: "picture camera" };
await write("proof-views", {});
await write("proof-through-camera", { views: [view], tile: 1000 });
await write("proof-over", {
  views: [view],
  tile: 1000,
  reference: { file: picture, view },
});
await write("proof-close-pod", {
  views: ["front_left", "left", "top", "front"],
  close: { region: "pod", pad: 0.3 },
});
await studio.close();
fs.rmSync(home, { recursive: true, force: true });
