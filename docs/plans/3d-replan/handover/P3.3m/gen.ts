// P3.3m generated proof (not product code): P3.3l's generated craft restated with the P3.3m shaping
// (rounded pod and hull shoulders whose width changes along the body, rounded mouth rims and lips,
// the wing-pod blend replaced by a fillet that runs out at the stretch's ends, and a run-out where
// the pod goes on forward of the wing) and judged with the picture-camera sheet against its own
// truth render, through a perspective camera and a flat front view, P3.3l's build as the earlier
// one; an 8-view colour sheet; face counts and least angles beside P3.3l's.
// Writes <out>/craft.json, <out>/numbers.txt, <out>/persp-*.png, <out>/front-*.png, <out>/model-8views.png.
// Run: node docs/plans/3d-replan/handover/P3.3m/gen.ts <out> <P3.3l craft.json>
// Metres; Y up, nose +Z, the craft's left +X.
import fs from "node:fs";
import path from "node:path";
import { buildCraft } from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { faceAngles } from "../../../../../src/core3d/kernel/mesh/face-angles.ts";
import { bodySubmesh } from "../../../../../src/core3d/kernel/mesh/submesh.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import {
  materialCounts,
  materialLook,
} from "../../../../../src/core3d/soft/rails-paint.ts";
import { encodePng } from "../../../../../src/core3d/backends/picture.ts";
import {
  pictureSheet,
  renderModel,
  type SheetCamera,
  type SheetRegion,
} from "../../../../../src/core3d/compare/picture-sheet.ts";
import type { Basis } from "../../../../../src/core3d/ref/campairs.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import {
  planformReferences,
  truthBody,
} from "../../../../../test/3d/soft/planformcraft.ts";

type V3 = [number, number, number];
const out = process.argv[2] ?? "evidence/P3.3m/gen";
const beforeFile = process.argv[3];
if (!beforeFile) throw new Error("usage: gen.ts <out> <P3.3l craft.json>");
fs.mkdirSync(out, { recursive: true });
const truth = truthBody({ box: true, sculpt: true });
const { refs } = planformReferences(path.join(out, "refs"), truth);
const before = JSON.parse(fs.readFileSync(beforeFile, "utf8"));

// the restatement: P3.3l's document with the P3.3m statements added
const craft = structuredClone(before);
const body = (n: string) =>
  craft.bodies.find((b: { name: string }) => b.name === n).spec;
const hull = body("hull");
// the hull's shoulder: 0.22 m round at the rear, 0.16 m over the middle, nearly crisp at the nose
hull.rails.push({
  name: "shoulder",
  round: [
    { z: -4.5, width: 0.22, facets: 3 },
    { z: 1.4, width: 0.16 },
    { z: 4.5, width: 0.04 },
  ],
});
const pod = body("pod");
pod.rails = [
  ...(pod.rails ?? []),
  // the outer shoulder: crisp at the mouth, melting toward the rear
  {
    name: "out_shoulder",
    round: [
      { z: 1.2, width: 0.03, facets: 3 },
      { z: -0.6, width: 0.16 },
      { z: -2.8, width: 0.26 },
    ],
  },
  { name: "in_shoulder", round: { width: 0.1, facets: 2 } },
  { name: "out_low", round: { width: 0.14, facets: 2 } },
  { name: "bilge_out", round: { width: 0.1, facets: 2 } },
];
// the join to the wing: a fillet in place of the blend, run out at its ends; the pod runs on
// forward of the wing, so the wing's edge is carried along the pod's side and rounded off
const { blend: _blend, ...share } = pod.shares;
pod.shares = {
  ...share,
  fillet: { width: 0.15, facets: 3, runout: 0.3 },
  runout: { length: 0.5, facets: 3 },
};
pod.ends.front = {
  ...pod.ends.front,
  round: { width: 0.08, facets: 2, mouth: 0.04 },
};
pod.ends.rear = {
  ...pod.ends.rear,
  round: { width: 0.08, facets: 2, mouth: 0.03 },
};
fs.writeFileSync(path.join(out, "craft.json"), JSON.stringify(craft, null, 1));

const k = await MeshKernel.load();
const build = (c: unknown) =>
  buildCraft("craft", c as never, { refs, kernel: k });
const t0 = Date.now();
const r = build(craft);
const secs = (Date.now() - t0) / 1000;
const e = build(before);
const m = r.mesh;
const chk = checkMesh(m);
console.log(
  r.report
    .filter((l) =>
      /^craft |NOT valid|warning|LEFT OUT|self-inter/.test(l.trim()),
    )
    .slice(0, 12)
    .join("\n"),
);

// the cameras: a perspective view from the front left above, and the flat front view
const W = 1200;
const H = 800;
const B = ((): Basis => {
  const P: V3 = [10, 6.5, 13];
  const T: V3 = [0.8, -0.2, 0];
  const n = (v: V3): V3 => {
    const l = Math.hypot(...v);
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const f = n([T[0] - P[0], T[1] - P[1], T[2] - P[2]]);
  const rr = n([-f[2], 0, f[0]]);
  const u: V3 = [
    rr[1] * f[2] - rr[2] * f[1],
    rr[2] * f[0] - rr[0] * f[2],
    rr[0] * f[1] - rr[1] * f[0],
  ];
  return {
    P,
    r: rr,
    u,
    f,
    F: H / 2 / Math.tan((28 * Math.PI) / 360),
    cx: W / 2,
    cy: H / 2,
  };
})();
const px = (p: V3): [number, number] => {
  const v = [p[0] - B.P[0], p[1] - B.P[1], p[2] - B.P[2]];
  const z = v[0] * B.f[0] + v[1] * B.f[1] + v[2] * B.f[2];
  return [
    B.cx + (B.F * (v[0] * B.r[0] + v[1] * B.r[1] + v[2] * B.r[2])) / z,
    B.cy - (B.F * (v[0] * B.u[0] + v[1] * B.u[1] + v[2] * B.u[2])) / z,
  ];
};
const boxAround = (p: V3, half: number): [number, number, number, number] => {
  const [x, y] = px(p);
  return [Math.round(x - half), Math.round(y - half), 2 * half, 2 * half];
};
const lines: string[] = [];
const sheet = async (
  name: string,
  camera: SheetCamera,
  regions: SheetRegion[],
) => {
  const pic = renderModel(truth, { camera, width: W, height: H });
  const file = path.join(out, `${name}-truth.png`);
  await encodePng(pic.raster, file);
  const s = await pictureSheet(m, {
    picture: file,
    camera,
    materials: r.craft.materials,
    outline: pic.mask,
    regions,
    earlier: { mesh: e.mesh, label: "P3.3l", materials: e.craft.materials },
    out,
    name,
    label: `P3.3m generated craft, ${name}`,
  });
  lines.push(`sheet ${name}:`, ...s.lines.map((l) => `  ${l}`), "");
  return s;
};
await sheet("persp", { basis: B }, [
  { name: "hull", body: "hull" },
  { name: "pod", body: "pod" },
  { name: "mouth", box: boxAround([3, -0.15, 1.25], 110) },
  { name: "wing-pod join", box: boxAround([2.5, 0, -0.5], 150) },
  { name: "pod shoulder rear", box: boxAround([3.4, 0.15, -2.4], 130) },
  { name: "hull shoulder", box: boxAround([0.8, 0.3, 1.5], 140) },
]);
await sheet("front", { view: "front", mpp: 0.01, origin: [W / 2, H / 2] }, [
  { name: "hull", body: "hull" },
  { name: "pod", body: "pod", side: "+x" },
  { name: "canopy", body: "canopy" },
]);

// 8 views in colour
const studio = new Studio();
const rm = fromRegionMesh(m, "clay");
const ml = materialLook(m, r.craft.materials);
rm.faceColors = ml.faceColors;
rm.regionMaterials = ml.regionMaterials;
const f8 = path.join(out, "model-8views.png");
fs.writeFileSync(
  f8,
  (
    await studio.sheet(rm, {
      edges: "feature",
      light: { key: "upper_front_left", ratio: 4 },
      colors: true,
    } as never)
  ).png,
);
await (studio as { close?: () => Promise<void> }).close?.();

// numbers: whole and per body, beside P3.3l's
const stat = (mm: RegionMesh) => {
  const fa = faceAngles(mm.positions, mm.triangles);
  return `${mm.triangles.length / 3} triangles, ${fa.faces} flat faces, least ${fa.least.toFixed(2)} deg at [${fa.at.map((v) => v.toFixed(2)).join(", ")}], ${fa.under10} under 10 deg`;
};
const per = (mm: RegionMesh, b: string) => {
  try {
    return stat(bodySubmesh(mm, b));
  } catch {
    return "none";
  }
};
const counts = (mm: RegionMesh) =>
  [...materialCounts(mm).entries()].map(([a, n]) => `${a} ${n}`).join(", ");
const head = [
  `P3.3m: build ${secs.toFixed(1)} s; ${chk.ok ? "valid" : "NOT valid: " + chk.message}, ${chk.pieces} piece(s)`,
  `whole: P3.3m ${stat(m)}; P3.3l ${stat(e.mesh)}`,
  ...["hull", "pod", "canopy"].map(
    (b) => `${b}: P3.3m ${per(m, b)}; P3.3l ${per(e.mesh, b)}`,
  ),
  `materials (triangles): ${counts(m)}`,
  `P3.3l materials (triangles): ${counts(e.mesh)}`,
  `8 views in colour: ${f8}`,
  "",
];
const shaping = r.report.filter((l) =>
  /round|fillet|run-out|rim rounded|lip rounded|warning|^craft /.test(l.trim()),
);
fs.writeFileSync(
  path.join(out, "numbers.txt"),
  [...head, ...shaping, "", ...lines, ...r.report].join("\n"),
);
console.log([...head, ...shaping, "", ...lines].join("\n"));
