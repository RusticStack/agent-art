// P7.12b proof sheets (development time): dress(body, outfit), six views at rest, close views of
// head, hands and boots, then every test pose front and back with the crossings (body / layers)
// written large over each picture; hands close in the grip poses; the crossing table as JSON.
// node proof.ts <out-prefix> <sex> <outfit> [morph=value ...]   env SET=<colour set>
import { writeFileSync } from "node:fs";
import sharp from "sharp";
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
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";
import { renderItems, viewAt } from "../P7.7/render.ts";
import type { Item, Tile } from "../P7.7/render.ts";

const [prefix, sex = "female", name = "ranger", ...rest] =
  process.argv.slice(2);
const morphs = Object.fromEntries(
  rest.map((s) => s.split("=")).map(([k, v]) => [k, Number(v)]),
);
const person = wearBody(sex as "female" | "male", { morphs });
const d = dress(person, OUTFITS[name], {});
const body = d.body; // with the body keys the fix made
console.log(d.reply);
writeFileSync(
  `${prefix}.json`,
  JSON.stringify(
    {
      totals: d.totals,
      pieces: d.fit.map((f) => ({
        piece: f.piece,
        poses: f.poses.map((p) => ({
          pose: p.pose,
          body: p.crossBody,
          layers: Object.values(p.crossLower).reduce((s, n) => s + n, 0),
        })),
      })),
    },
    null,
    1,
  ),
);
const paints = {
  ...PAINTS[name],
  ...(process.env.SET ? COLOURS[name][process.env.SET] : {}),
};
const g = dressedGlb(d, paints, {});
const texOf = (k: number) => {
  const inp = g.inputs[k];
  return {
    uv: inp.layout.uv,
    tex: { size: inp.maps.size, rgba: inp.maps.baseColor },
  };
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

/** A sheet with big labels (24 px) under each tile. */
async function bigSheet(
  file: string,
  rows: Tile[][],
  labels: string[][],
  title: string,
): Promise<void> {
  const tw = rows[0][0].w,
    th = rows[0][0].h;
  const cols = Math.max(...rows.map((r) => r.length));
  const W = cols * tw,
    H = rows.length * (th + 32) + 30;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><text x="6" y="22" font-family="Arial" font-size="20">${esc(title)}</text>`;
  const comps: sharp.OverlayOptions[] = [];
  rows.forEach((row, ri) =>
    row.forEach((t, ci) => {
      const top = 30 + ri * (th + 32);
      comps.push({
        input: Buffer.from(t.img),
        left: ci * tw,
        top,
        raw: { width: t.w, height: t.h, channels: 3 },
      });
      svg += `<text x="${ci * tw + 4}" y="${top + th + 25}" font-family="Arial" font-size="22" font-weight="bold">${esc(labels[ri]?.[ci] ?? "")}</text>`;
    }),
  );
  svg += "</svg>";
  comps.push({ input: Buffer.from(svg), left: 0, top: 0 });
  await sharp({
    create: {
      width: W,
      height: H,
      channels: 3,
      background: { r: 255, g: 255, b: 255 },
    },
  })
    .composite(comps)
    .png()
    .toFile(file);
}

const rest0 = itemsFor((i) => d.pieces[i].positions, body.positions);
const six = [0, 60, 120, 180, 240, 300].map((az) =>
  renderItems(rest0, viewAt(az, 5), 300, 560, [0, 0.88, 0], 300),
);
const lm = (n: string) =>
  landmarkAt(person.base, n, body.positions) as [number, number, number];
const mid = (a: number[], b: number[]) =>
  a.map((x, k) => (x + b[k]) / 2) as [number, number, number];
const hand = (az: number) =>
  renderItems(rest0, viewAt(az, 10), 300, 560, lm("left_knuckle_middle"), 1400);
const close = [
  renderItems(rest0, viewAt(20, 8), 300, 560, [0, 1.52, 0.02], 1300),
  renderItems(rest0, viewAt(200, 8), 300, 560, [0, 1.52, 0], 1300),
  renderItems(rest0, viewAt(25, 5), 300, 560, [0, 1.0, 0.03], 750),
  hand(60),
  renderItems(
    rest0,
    viewAt(35, 5),
    300,
    560,
    mid(lm("left_ankle"), lm("left_toe_2_tip")),
    1100,
  ),
  renderItems(
    rest0,
    viewAt(160, 5),
    300,
    560,
    mid(lm("left_ankle"), lm("left_heel")),
    1100,
  ),
];
await bigSheet(
  `${prefix}-rest.png`,
  [six, close],
  [
    ["front", "60", "120", "back", "240", "300"],
    ["head", "head back", "belt", "hand", "boot", "boot back"],
  ],
  `${name} on ${sex}${rest.length ? ` (${rest.join(", ")})` : ""}: rest`,
);
const poses = [
  { name: "rest", pose: restPose(body.skeleton) },
  ...d.poses.map((p) => ({ name: p.name, pose: solveFitPose(body, p.pose) })),
];
const posedItems = (k: number) => {
  const { pose } = poses[k];
  const marks = d.fit.map((f) => f.poses[k]?.marked ?? new Set<number>());
  return itemsFor(
    (i) => posePiece(body, d.pieces[i], pose),
    poseBody(body, pose),
    marks,
  );
};
const rows = [20, 200].map((az) =>
  poses.map((_, k) =>
    renderItems(posedItems(k), viewAt(az, 6), 240, 480, [0, 0.8, 0], 230),
  ),
);
await bigSheet(
  `${prefix}-poses.png`,
  rows,
  [
    poses.map((p, k) => `${p.name} ${d.totals[k].body}/${d.totals[k].layers}`),
    poses.map((p) => `${p.name} back`),
  ],
  `${name} on ${sex}: crossings body/layers per pose (red: crossing faces)`,
);
// hands close in the grip poses: the posed hand centres from the posed body's hand landmarks
const gripRows: Tile[][] = [];
const gripLabels: string[][] = [];
for (const pn of ["hold", "rifle hold"]) {
  const k = poses.findIndex((p) => p.name === pn);
  const items = posedItems(k);
  const bp = poseBody(body, poses[k].pose);
  const row: Tile[] = [];
  for (const side of ["left", "right"]) {
    const c = landmarkAt(person.base, `${side}_knuckle_middle`, bp) as [
      number,
      number,
      number,
    ];
    for (const az of [30, 210])
      row.push(renderItems(items, viewAt(az, 15), 300, 300, c, 2200));
  }
  gripRows.push(row);
  const f = d.fit.filter((x) => /^glove/.test(x.piece));
  gripLabels.push([
    `${pn}: gloves ${f.map((x) => x.poses[k].crossBody).join(" + ")}`,
    "",
    "",
    "",
  ]);
}
if (d.fit.some((x) => /^glove/.test(x.piece)))
  await bigSheet(
    `${prefix}-grip.png`,
    gripRows,
    gripLabels,
    `${name} on ${sex}: hands in the grip poses (left, right; front and back)`,
  );
