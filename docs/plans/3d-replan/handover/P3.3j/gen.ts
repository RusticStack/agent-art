// P3.3j generated proof (not product code): the P3.3i generated box-pod craft as rails bodies. The
// hull and wing one rails body (top centre line and keel from the side view, the spine as two rails
// rising out of the centre line, the root crease, the plan edge from the plan, its underside chine,
// a bilge line under the hull, all meeting at the nose tip); the pods box rings sharing the edge and
// chine rails along the wing's tip, with an intake mouth in front; the belly crease, the flank
// hollow and both character lines drawn. Heights off the plan are read from the generated truth
// (typed numbers here). Writes <out>/rails/{numbers.txt, model-8views.png, close.png, persp.png},
// <out>/truth/..., <out>/table.txt.
// Run: node docs/plans/3d-replan/handover/P3.3j/gen.ts <out>
import fs from "node:fs";
import path from "node:path";
import { buildCraft } from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { faceAngles } from "../../../../../src/core3d/kernel/mesh/face-angles.ts";
import { formMeasure } from "../../../../../src/core3d/compare/form.ts";
import { outlineNumbers } from "../../../../../src/core3d/compare/outlines.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { drawnPolylines } from "../../../../../src/core3d/soft/drawn.ts";
import { topOf } from "../../../../../src/core3d/soft/canopy.ts";
import {
  SCULPT,
  TRUE,
  planformReferences,
  truthBody,
} from "../../../../../test/3d/soft/planformcraft.ts";

type V2 = [number, number];
const out = process.argv[2] ?? "evidence/P3.3j/gen";
fs.mkdirSync(out, { recursive: true });
const truth = truthBody({ box: true, sculpt: true });
const { refs } = planformReferences(path.join(out, "refs"), truth);

/** Lowest crossing of a vertical line with a mesh. */
function bottomOf(m: RegionMesh, x: number, z: number): number | null {
  const neg = {
    ...m,
    positions: m.positions.map((v, i) => (i % 3 === 1 ? -v : v)),
  };
  const y = topOf(neg, x, z);
  return y === null ? null : -y;
}
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
/** Rail points on the truth's top or bottom skin over plan points [x, z] (plus a lift). */
const onSkin = (plan: V2[], skin: "top" | "bottom", lift = 0): Vec3[] =>
  plan.map(([x, z]) => {
    // (read 5 cm inside the cut ends)
    const zi = Math.min(5.95, Math.max(-4.45, z));
    const y =
      (skin === "top" ? topOf(truth, x, zi) : bottomOf(truth, x, zi)) ?? 0;
    return [x, r4(y + lift), z] as Vec3;
  });
/** Rail points at the middle of the skin's thickness a little inside the plan edge. */
const onEdge = (plan: V2[], inset: number): Vec3[] =>
  plan.map(([x, z]) => {
    const xi = Math.max(0, x - inset);
    const zi = Math.min(5.95, Math.max(-4.45, z));
    const t = topOf(truth, xi, zi);
    const b = bottomOf(truth, xi, zi);
    return [x, r4(t !== null && b !== null ? (t + b) / 2 : 0), z] as Vec3;
  });

const TIP: Vec3 = [0, 0, 6];
// the plan edge of hull and wing (the pods are their own bodies)
const EDGE: V2[] = [
  [0.35, 4.5],
  [0.6, 2.5],
  [0.95, 1.4],
  [0.85, 0.9],
  [1.7, 0.1],
  [2.5, -0.6],
  [2.55, -1.4],
  [2.6, -2.2],
  [1.0, -3.3],
  [0.8, -4.5],
];
const STATIONS = [
  -4.5, -3.3, -2.8, -2.2, -1.2, -0.6, 0, 0.9, 1.4, 2.5, 3.5, 4.5, 6,
];
// the spine: its flat top and its flank a constant offset of the centre line (planar strips),
// from z -3 to 3.5, rising out of the centre line from z 4.5 and -3.3
const SPINE_Z = STATIONS.filter((z) => z >= -3 && z <= 3.5);
const offset = (on: string, zs: number[], dx: number, dy: number) =>
  zs.map((z) => ({ on, z, dx, dy }));
const hull = {
  rails: [
    {
      name: "top_centre",
      views: { x: 0, side: "left_hull", edge: "top", to: 5.9, step: 0.015 },
      points: [TIP],
    },
    {
      name: "spine_edge",
      points: offset("top_centre", SPINE_Z, 0.035, 0),
      with: [
        { rail: "top_centre", from: 4.5, to: 6 },
        { rail: "top_centre", from: -4.5, to: -3.3 },
      ],
    },
    {
      name: "spine_foot",
      points: offset("top_centre", SPINE_Z, 0.13, -0.12),
      with: [
        { rail: "top_centre", from: 4.5, to: 6 },
        { rail: "top_centre", from: -4.5, to: -3.3 },
      ],
    },
    {
      name: "root",
      points: [
        ...onSkin(
          [
            [0.22, 4.5],
            [0.3, 3.5],
            [0.55, 2.5],
            [0.78, 1.4],
            [0.75, 0.9],
            [1.55, 0],
            [2.0, -0.6],
            [2.4, -1.2],
            [2.35, -2.2],
            [0.85, -3.3],
            [0.6, -4.5],
          ],
          "top",
        ),
        TIP,
      ],
    },
    { name: "edge", points: [...onEdge(EDGE, 0.03), TIP] },
    {
      name: "chine",
      // the leading edge's underside: a constant offset of the edge (a planar chamfer strip)
      points: [
        ...offset(
          "edge",
          STATIONS.filter((z) => z < 6),
          -0.04,
          -0.1,
        ),
        TIP,
      ],
    },
    {
      name: "bilge",
      points: [
        ...onSkin(
          [
            [0.25, 4.5],
            [0.45, 2.5],
            [0.7, 1.4],
            [0.75, 0],
            [0.8, -2.2],
            [0.75, -3.3],
            [0.6, -4.5],
          ],
          "bottom",
        ),
        TIP,
      ],
    },
    {
      name: "keel",
      views: { x: 0, side: "left_hull", edge: "bottom", to: 5.9, step: 0.015 },
      points: [TIP],
    },
  ],
  stations: STATIONS,
  ends: { front: "point" },
  drawn: [
    {
      name: "belly",
      line: TRUE.creases[1].pts,
      surface: "bottom",
      kind: "raised",
      by: 0.03,
    },
    {
      name: "hollow flank",
      line: [...SCULPT.hollow.outline, SCULPT.hollow.outline[0]],
      kind: "sunk",
      by: 0.04,
    },
    ...SCULPT.lines.map((l) => ({
      name: `character ${l.name}`,
      line: l.line,
      kind: "raised",
      by: l.height,
    })),
  ],
  outlines: ["top_all", "left_hull"],
};
// the pod: a box ring, inner side x 2.5 (2.6 behind the wing), its belly rising toward the rear
const xin = (z: number) =>
  2.5 + 0.1 * Math.min(1, Math.max(0, (-0.6 - z) / 1.6));
const PZ = [-2.8, -2.2, -1.5, -0.6, 0.3, 1.2];
const rail = (name: string, f: (z: number) => [number, number]) => ({
  name,
  points: PZ.map((z) => [...f(z), z] as Vec3),
});
const bot = TRUE.pod.bot;
const pod = {
  mirror: false,
  rails: [
    rail("inner", (z) => [xin(z), -0.12]),
    rail("in_top", (z) => [xin(z), 0.13]),
    rail("top_in", (z) => [xin(z) + 0.07, 0.2]),
    rail("top_out", () => [3.43, 0.2]),
    rail("out_top", () => [3.5, 0.13]),
    rail("out_bot", (z) => [3.5, bot(z) + 0.1]),
    rail("bot_out", (z) => [3.4, bot(z)]),
    rail("bot_in", (z) => [xin(z) + 0.1, bot(z)]),
    rail("in_bot", (z) => [xin(z), bot(z) + 0.1]),
    rail("inner_low", (z) => [xin(z) - 0.04, -0.22]),
  ].map((r) =>
    r.name === "inner_low"
      ? { name: r.name, points: offset("inner", PZ, -0.04, -0.1) }
      : r,
  ),
  stations: PZ,
  shares: { rail: "edge", of: "hull", from: -2.2, to: -0.6 },
  ends: {
    front: { kind: "flat", inset: 0.06, recess: 0.08 },
    rear: "flat",
  },
  outlines: ["top_pod", "left_pod"],
};
const craft = {
  bodies: [
    { name: "hull", kind: "rails", spec: hull },
    { name: "pod", kind: "rails", spec: pod },
  ],
};
fs.writeFileSync(path.join(out, "craft.json"), JSON.stringify(craft, null, 1));
if (process.argv[3] === "json") process.exit(0);

const regions = [
  { name: "pod", span: [2.5, 3.5], length: [-2.8, 1.2] },
  { name: "hull_top", span: [0, 0.8], length: [1, 6], height: [0, 1] },
  { name: "wing_root", span: [0.8, 2.5], length: [-3.3, 1] },
  { name: "tail", span: [0, 0.9], length: [-4.5, -1.5], height: [0, 1] },
];
const close = [
  {
    name: "nose",
    camera: { target: [0, 0.2, 4.2], az: 40, el: 25, distance: 6, fov: 30 },
  },
  {
    name: "wing_root",
    camera: { target: [1.3, 0, -1], az: 30, el: 35, distance: 5, fov: 30 },
  },
  {
    name: "notch",
    camera: { target: [2.3, 0, -0.4], az: 20, el: 35, distance: 4, fov: 30 },
  },
  {
    name: "pod_below",
    camera: { target: [3, -0.4, -0.8], az: 60, el: -35, distance: 7, fov: 35 },
  },
];
const k = await MeshKernel.load();
const studio = new Studio();
const look = (views: unknown, seams: Vec3[][], extra?: object) =>
  ({
    edges: "feature",
    light: { key: "upper_front_left", ratio: 4 },
    ...(views ? { views } : {}),
    ...(seams.length ? { seams } : {}),
    ...(extra ?? {}),
  }) as never;
const sheets = async (dir: string, mesh: RegionMesh, seams: Vec3[][]) => {
  fs.mkdirSync(dir, { recursive: true });
  const rm = fromRegionMesh(mesh, "clay");
  const put = async (name: string, v: unknown, extra?: object) =>
    fs.writeFileSync(
      path.join(dir, name),
      (await studio.sheet(rm, look(v, seams, extra))).png,
    );
  await put("model-8views.png", null);
  await put("close.png", close, { columns: 4 });
  await put("persp.png", [{ name: "persp", az: 24, el: 18 }]);
};
if (!fs.existsSync(path.join(out, "truth", "persp.png")))
  await sheets(path.join(out, "truth"), truth, []);
const t0 = Date.now();
const r = buildCraft("craft", craft as never, { refs, kernel: k });
const secs = (Date.now() - t0) / 1000;
const m = r.mesh;
const chk = checkMesh(m);
const fa = faceAngles(m.positions, m.triangles);
const nums = outlineNumbers(
  m,
  refs,
  ["left_all", "front_all", "top_all", "back_all"].map((o) => ({
    outline: o,
  })),
  { tolerance: 0.05 },
).lines;
const form = formMeasure(m, refs, regions as never);
const drawn = (r as { drawn?: Parameters<typeof drawnPolylines>[0] }).drawn;
const seams = drawn ? drawnPolylines(drawn, m, 0.004) : [];
const lines = [
  `rails: build ${secs.toFixed(1)} s; triangles ${m.triangles.length / 3}; ${chk.ok ? "valid" : "NOT valid: " + chk.message}, ${chk.pieces} piece(s); least flat face ${fa.least.toFixed(2)} deg at [${fa.at.map((v) => v.toFixed(2)).join(", ")}]; flat faces under 10 deg ${fa.under10}; drawn lines ${drawn?.length ?? 0}`,
  ...nums,
  ...form.lines.filter(
    (l) => /^\S+ \(x /.test(l) || /roughness \(model\)/.test(l),
  ),
  "",
  ...r.report,
];
await sheets(path.join(out, "rails"), m, seams);
fs.writeFileSync(path.join(out, "rails", "numbers.txt"), lines.join("\n"));
await studio.close();
const short = lines.slice(0, lines.indexOf(""));
fs.writeFileSync(path.join(out, "table.txt"), short.join("\n"));
console.log(lines.join("\n"));
