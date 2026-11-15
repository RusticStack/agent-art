// P3.3l generated proof (not product code): P3.3k's generated craft restated with the P3.3l forms
// (a hull channel, a hood bulge on the pod, the pod's mouth a slot under a lip) and judged with the
// picture-camera sheet against its own truth render, through a perspective camera and a flat front
// view, P3.3k's build as the earlier one. Writes <out>/craft.json, <out>/numbers.txt and the sheets
// <out>/persp-*.png, <out>/front-*.png.
// Run: node docs/plans/3d-replan/handover/P3.3l/gen.ts <out> <P3.3k craft.json>
import fs from "node:fs";
import path from "node:path";
import { buildCraft } from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { faceAngles } from "../../../../../src/core3d/kernel/mesh/face-angles.ts";
import { materialCounts } from "../../../../../src/core3d/soft/rails-paint.ts";
import { encodePng } from "../../../../../src/core3d/backends/picture.ts";
import {
  pictureSheet,
  renderModel,
  type SheetCamera,
  type SheetRegion,
} from "../../../../../src/core3d/compare/picture-sheet.ts";
import type { Basis } from "../../../../../src/core3d/ref/campairs.ts";
import {
  planformReferences,
  truthBody,
} from "../../../../../test/3d/soft/planformcraft.ts";

type V3 = [number, number, number];
const out = process.argv[2] ?? "evidence/P3.3l/gen";
const beforeFile = process.argv[3];
if (!beforeFile) throw new Error("usage: gen.ts <out> <P3.3k craft.json>");
fs.mkdirSync(out, { recursive: true });
const truth = truthBody({ box: true, sculpt: true });
const { refs } = planformReferences(path.join(out, "refs"), truth);
const before = JSON.parse(fs.readFileSync(beforeFile, "utf8"));

// the restatement: the same document with three forms added
const craft = structuredClone(before);
const body = (n: string) =>
  craft.bodies.find((b: { name: string }) => b.name === n).spec;
body("hull").forms = [
  {
    kind: "channel",
    name: "deck",
    between: ["crown", "shoulder"],
    from: -3.0,
    to: -0.9,
    fade: 0.4,
    width: 0.12,
    depth: 0.04,
  },
];
body("pod").forms = [
  {
    kind: "bulge",
    name: "hood",
    between: ["hood_in", "hood_out"],
    // its fades end on the stations at z -2.2 and 0.3, behind the mouth's floor (z 0.59)
    from: -1.8,
    to: -0.1,
    fade: 0.4,
    rise: 0.06,
    across: "flat",
  },
];
body("pod").ends.front = {
  kind: "flat",
  rake: 25,
  sweep: 15,
  inset: { top: 0.2, bottom: 0.06, inner: 0.06, outer: 0.06 },
  lip: { proud: 0.05 },
  recess: 0.35,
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
const fa = faceAngles(m.positions, m.triangles);
const fb = faceAngles(e.mesh.positions, e.mesh.triangles);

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
    earlier: { mesh: e.mesh, label: "P3.3k", materials: e.craft.materials },
    out,
    name,
    label: `P3.3l generated craft, ${name}`,
  });
  lines.push(`sheet ${name}:`, ...s.lines.map((l) => `  ${l}`), "");
  return s;
};
await sheet("persp", { basis: B }, [
  { name: "hull", body: "hull" },
  { name: "pod", body: "pod" },
  { name: "canopy", body: "canopy" },
  { name: "mouth", box: boxAround([3, -0.15, 1.25], 110) },
  { name: "deck channel", box: boxAround([0.7, 0.45, -2], 130) },
  { name: "hood", box: boxAround([3, 0.25, -0.7], 140) },
]);
await sheet("front", { view: "front", mpp: 0.01, origin: [W / 2, H / 2] }, [
  { name: "hull", body: "hull" },
  { name: "pod", body: "pod", side: "+x" },
  { name: "canopy", body: "canopy" },
]);

const counts = (mm: typeof m) =>
  [...materialCounts(mm).entries()].map(([a, n]) => `${a} ${n}`).join(", ");
const head = [
  `P3.3l: build ${secs.toFixed(1)} s; triangles ${m.triangles.length / 3} (P3.3k ${e.mesh.triangles.length / 3}); ${chk.ok ? "valid" : "NOT valid: " + chk.message}, ${chk.pieces} piece(s); least flat face ${fa.least.toFixed(2)} deg at [${fa.at.map((v) => v.toFixed(2)).join(", ")}] (P3.3k ${fb.least.toFixed(2)}); flat faces under 10 deg ${fa.under10} (P3.3k ${fb.under10})`,
  `materials (triangles): ${counts(m)}`,
  `P3.3k materials (triangles): ${counts(e.mesh)}`,
  "",
];
const forms = r.report.filter((l) =>
  /form (deck|hood):|front lip|materials complete|^craft /.test(l.trim()),
);
fs.writeFileSync(
  path.join(out, "numbers.txt"),
  [...head, ...forms, "", ...lines, ...r.report].join("\n"),
);
console.log([...head, ...forms, "", ...lines].join("\n"));
