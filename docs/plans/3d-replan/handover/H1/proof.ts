// H1 proof: fixed-topology mode on generated shapes only.
//   1. head-morphs.png      a head-like frozen mesh (ovoid with stated nose, brow and jaw regions):
//                            base and five morphs (jaw open, brow up, cheeks wide, one-sided smile
//                            and its mirror), front and three-quarter.
//   2. head-handles.png     the same after proportion handles (head 10 % longer, temples 12 % wider),
//                            with the same morphs applied again.
//   3. limb-length.png      a capsule limb before and after a 15 % length handle; ring roundness printed.
// Run from the worktree: node docs/plans/3d-replan/handover/H1/proof.ts <out dir>
import fs from "node:fs";
import path from "node:path";
import { lookSheet } from "../../../../../src/core3d/look/sheet.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../../../src/core3d/kernel/mesh/types.ts";
import {
  applyFixed,
  freezeMesh,
  landmarkAt,
  posed,
  toRegionMesh,
  type FixedMesh,
  type FixedStatement,
} from "../../../../../src/core3d/soft/fixed/index.ts";
import { headMesh, limbMesh } from "../../../../../test/3d/fixed/shapes.ts";

const out = process.argv[2] ?? "evidence/H1";
fs.mkdirSync(out, { recursive: true });
const log: string[] = [];
const say = (s: string) => {
  log.push(s);
  console.log(s);
};

/** Several meshes on a grid in the X-Y plane (columns, gap in metres), as one mesh, with a label point above each. Reading order: left to right as seen from the front, top row first. */
function row(
  items: { name: string; mesh: RegionMesh }[],
  gap: number,
  cols = items.length,
): { mesh: RegionMesh; labels: { name: string; at: Vec3 }[] } {
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  const names: string[] = [];
  const labels: { name: string; at: Vec3 }[] = [];
  items.forEach((it, i) => {
    const off = ((i % cols) - (cols - 1) / 2) * gap;
    const lift = -Math.floor(i / cols) * gap * 1.25;
    const base = pos.length / 3;
    let top = -Infinity;
    for (let v = 0; v < it.mesh.positions.length / 3; v++) {
      pos.push(
        it.mesh.positions[v * 3] + off,
        it.mesh.positions[v * 3 + 1] + lift,
        it.mesh.positions[v * 3 + 2],
      );
      top = Math.max(top, it.mesh.positions[v * 3 + 1] + lift);
    }
    for (const x of it.mesh.triangles) tri.push(x + base);
    for (const r of it.mesh.region) reg.push(names.length + r);
    names.push(
      ...it.mesh.regions.map((r) => `${it.name}.${r.name.replace(":", "_")}`),
    );
    labels.push({ name: it.name, at: [off, top + 0.015, 0] });
  });
  return {
    mesh: {
      positions: Float64Array.from(pos),
      triangles: Uint32Array.from(tri),
      region: Uint32Array.from(reg),
      regions: names.map((name) => ({ name, op: name })),
      hardEdges: new Uint32Array(0),
    },
    labels,
  };
}

async function sheet(
  file: string,
  items: { name: string; mesh: RegionMesh }[],
  gap: number,
  views: string[],
  cols?: number,
) {
  const r = row(items, gap, cols);
  say(
    `${file}: marks ${r.labels.map((l, i) => `${i + 1} = ${l.name}`).join(", ")}`,
  );
  const s = await lookSheet(
    {
      positions: Float32Array.from(r.mesh.positions),
      indices: r.mesh.triangles,
      region: r.mesh.region,
      regionNames: r.mesh.regions.map((x) => x.name),
      hardEdges: r.mesh.hardEdges,
    },
    {
      views,
      columns: 1,
      tile: 1400,
      edges: false,
      marks: { landmarks: r.labels },
    },
  );
  const p = path.join(out, file);
  fs.writeFileSync(p, s.png);
  say(`sheet ${p}: ${s.width} x ${s.height} px`);
}

// ---------- the head: freeze, state regions and landmarks
const head = headMesh({ cols: 72, rows: 44 });
const t0 = performance.now();
const frozen = freezeMesh(head.mesh);
say(frozen.report.join("\n"));
const names: FixedStatement[] = [
  { landmark: "chin", at: head.at.chin },
  { landmark: "crown", at: head.at.crown },
  { landmark: "nose_tip", at: head.at.nose_tip },
  { landmark: "brow_mid", at: head.at.brow_mid },
  { landmark: "left_cheek", at: head.at.left_cheek },
  { landmark: "left_temple", at: head.at.left_temple },
  { landmark: "left_mouth_corner", at: head.at.left_mouth_corner },
  { region: "nose", grow: { from: "nose_tip", distance: 0.028 } },
  {
    region: "brow",
    box: { min: [-0.06, 0.115, 0.04], max: [0.06, 0.14, 0.13] },
  },
  {
    region: "jaw",
    plane: { point: [0, head.at.lower_lip[1] + 0.0005, 0], normal: [0, -1, 0] },
    within: "head:face",
  },
];
const morphs: FixedStatement[] = [
  { morph: "begin", name: "jaw_open" },
  {
    sculpt: "move",
    where: { region: "jaw" },
    radius: 0.02,
    by: [0, -0.012, -0.004],
  },
  { morph: "end" },
  { morph: "begin", name: "brow_up" },
  {
    sculpt: "move",
    where: { region: "brow" },
    radius: 0.025,
    by: [0, 0.007, 0.001],
  },
  { morph: "end" },
  { morph: "begin", name: "cheeks_wide" },
  {
    handle: "width",
    from: "right_cheek",
    to: "left_cheek",
    metres: 0.0,
    radius: 0.04,
  },
  { morph: "end" },
  { morph: "begin", name: "smile_left" },
  {
    sculpt: "move",
    where: { landmark: "left_mouth_corner" },
    radius: 0.028,
    by: [0.005, 0.007, -0.003],
    symmetric: false,
  },
  { morph: "end" },
  { morph: "mirror", from: "smile_left" },
];
// cheeks wide: the cheek width + 1.6 cm (measured first)
const named = applyFixed(frozen.fixed, names);
say(named.report.join("\n"));
const cw = dist(
  landmarkAt(named.fixed, "left_cheek"),
  landmarkAt(named.fixed, "right_cheek"),
);
(morphs[7] as { metres: number }).metres = cw + 0.016;
const withMorphs = applyFixed(named.fixed, morphs);
say(withMorphs.report.join("\n"));
const f = withMorphs.fixed;
const MORPHS = [
  "jaw_open",
  "brow_up",
  "cheeks_wide",
  "smile_left",
  "smile_right",
];

function variants(g: FixedMesh) {
  return [
    { name: "base", mesh: toRegionMesh(g) },
    ...MORPHS.map((n) => {
      const m = toRegionMesh(g, posed(g, { [n]: 1 }));
      const c = checkMesh(m);
      say(`${n}: ${c.ok ? "closed and valid" : `NOT valid: ${c.message}`}`);
      return { name: n, mesh: m };
    }),
  ];
}
await sheet("head-morphs.png", variants(f), 0.3, ["front", "front_left"], 3);

// ---------- proportion handles on the base, then the same morphs again
const L0 = dist(landmarkAt(f, "chin"), landmarkAt(f, "crown"));
const W0 = dist(landmarkAt(f, "left_temple"), landmarkAt(f, "right_temple"));
const shaped = applyFixed(f, [
  { handle: "length", from: "chin", to: "crown", metres: L0 * 1.1 },
  {
    handle: "width",
    from: "right_temple",
    to: "left_temple",
    metres: W0 * 1.12,
    radius: 0.07,
  },
]);
say(shaped.report.join("\n"));
await sheet(
  "head-handles.png",
  variants(shaped.fixed),
  0.3,
  ["front", "front_left"],
  3,
);

// ---------- limb: 15 % longer by a length handle, rings kept round
const limb = limbMesh();
const lf = applyFixed(freezeMesh(limb.mesh).fixed, [
  { landmark: "shoulder", at: limb.top },
  { landmark: "wrist", at: limb.bottom },
]).fixed;
const LL = dist(landmarkAt(lf, "shoulder"), landmarkAt(lf, "wrist"));
const longer = applyFixed(lf, [
  { handle: "length", from: "shoulder", to: "wrist", metres: LL * 1.15 },
]);
say(longer.report.join("\n"));
let worst = 0;
for (const r of limb.ringRows) {
  const rad: number[] = [];
  for (let c = 0; c < 24; c++) {
    const v = 1 + r * 24 + c;
    rad.push(
      Math.hypot(
        longer.fixed.positions[v * 3],
        longer.fixed.positions[v * 3 + 2],
      ),
    );
  }
  worst = Math.max(worst, Math.max(...rad) - Math.min(...rad));
}
say(
  `limb rings: largest radius spread on one ring ${(worst * 1000).toFixed(6)} mm over ${limb.ringRows.length} rings`,
);
await sheet(
  "limb-length.png",
  [
    { name: "limb before", mesh: toRegionMesh(lf) },
    { name: "limb +15 %", mesh: toRegionMesh(longer.fixed) },
  ],
  0.2,
  ["front", "front_left"],
);
say(`total ${((performance.now() - t0) / 1000).toFixed(1)} s`);
fs.writeFileSync(path.join(out, "proof.log"), log.join("\n") + "\n");

function dist(a: Vec3, b: Vec3) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
