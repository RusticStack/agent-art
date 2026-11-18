// P7.12 outfit sheet (from the P7.8 one) (development time): dress(body, outfit), six sides at rest, close views of
// head and torso, then every test pose front and back with crossings in red.
// node outfit.ts <out-prefix> <sex> <outfit> [morph=value ...]   env NOFIX=1 skips fixFit
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { dress } from "../../../../../src/core3d/human/wear/dress.ts";
import {
  COLOURS,
  OUTFITS,
  PAINTS,
} from "../../../../../src/core3d/human/wear/outfits.ts";
import { dressedGlb } from "../../../../../src/core3d/human/wear/paint.ts";
import {
  poseBody,
  posePiece,
  solveFitPose,
} from "../../../../../src/core3d/human/wear/fit.ts";
import { restPose } from "../../../../../src/core3d/rig/pose.ts";
import { renderItems, sheet, viewAt } from "../P7.7/render.ts";
import type { Item } from "../P7.7/render.ts";

const [prefix, sex = "female", name = "ranger", ...rest] =
  process.argv.slice(2);
const morphs = Object.fromEntries(
  rest.map((s) => s.split("=")).map(([k, v]) => [k, Number(v)]),
);
const body = wearBody(sex as "female" | "male", { morphs });
const d = dress(body, OUTFITS[name], {
  fix: !process.env.NOFIX,
  log: (l) => console.log(l),
});
console.log(d.reply);
// painted and exported: the sets written to the glb are what the pictures show
const paints = {
  ...PAINTS[name],
  ...(process.env.SET ? COLOURS[name][process.env.SET] : {}),
};
const g = dressedGlb(d, paints, { file: `${prefix}.glb` });
console.log(g.reply.split("\n").slice(0, 3).join("\n"));
console.log(g.reply.split("\n").slice(-1)[0]);
console.log(g.painted.join("\n"));
const texOf = (k: number) => {
  const inp = g.inputs[k];
  const S = inp.maps.size;
  return { uv: inp.layout.uv, tex: { size: S, rgba: inp.maps.baseColor } };
};
const bodyTex = texOf(0);
const itemsFor = (
  P: (i: number) => ArrayLike<number>,
  bodyP: ArrayLike<number>,
  marks?: Set<number>[],
): Item[] => [
  { P: bodyP, T: g.inputs[0].mesh.triangles, ...bodyTex },
  ...d.pieces.map((p, i) => ({
    P: P(i),
    T: p.triangles,
    ...texOf(i + 1),
    marked: marks?.[i],
  })),
];
const rest0 = itemsFor((i) => d.pieces[i].positions, body.positions);
const six = [0, 60, 120, 180, 240, 300].map((az) =>
  renderItems(rest0, viewAt(az, 5), 300, 560, [0, 0.88, 0], 300),
);
const close = [
  renderItems(rest0, viewAt(20, 8), 300, 560, [0, 1.52, 0.02], 1300),
  renderItems(rest0, viewAt(200, 8), 300, 560, [0, 1.52, 0], 1300),
  renderItems(rest0, viewAt(25, 5), 300, 560, [0, 1.2, 0.03], 750),
  renderItems(rest0, viewAt(205, 5), 300, 560, [0, 1.2, 0], 750),
  renderItems(rest0, viewAt(35, 5), 300, 560, [0.05, 0.9, 0.03], 750),
  renderItems(rest0, viewAt(70, 5), 300, 560, [0.1, 0.15, 0.05], 900),
];
await sheet(
  `${prefix}-rest.png`,
  [six, close],
  [
    ["front", "60", "120", "back", "240", "300"],
    ["head", "head back", "torso", "torso back", "belt", "boot"],
  ],
  `${name} on ${sex}${rest.length ? ` (${rest.join(", ")})` : ""}: dress, rest`,
);
const poses = [
  { name: "rest", pose: restPose(body.skeleton) },
  ...d.poses.map((p) => ({ name: p.name, pose: solveFitPose(body, p.pose) })),
];
const rows = [];
for (const az of [20, 200]) {
  rows.push(
    poses.map(({ pose }, k) => {
      const marks = d.fit.map((f) => f.poses[k]?.marked ?? new Set<number>());
      const items = itemsFor(
        (i) => posePiece(body, d.pieces[i], pose),
        poseBody(body, pose),
        marks,
      );
      return renderItems(items, viewAt(az, 6), 240, 480, [0, 0.8, 0], 230);
    }),
  );
}
await sheet(
  `${prefix}-poses.png`,
  rows,
  [
    poses.map(
      (p, k) =>
        `${p.name} ${k ? `${d.totals[k].body}/${d.totals[k].layers}` : ""}`,
    ),
    poses.map((p) => `${p.name} back`),
  ],
  `${name} on ${sex}: poses, crossings (body/layers) in red`,
);
