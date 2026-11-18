// P7.10 face route (development time): carried morphs and people on the template head, with the
// eyeballs and lids: morphs.png (jaw open, smile, blink, brow up, look) and people.png (four seeds per
// sex), zone colours and paint off. Usage: node morphsheet.ts <morphs png> <people png>
import { carriedOf } from "./carry.ts";
import { EYE_COLOURS } from "./eyes.ts";
import { SKIN } from "./sheet.ts";
import { renderTex } from "../render.ts";
import { sheet, viewAt } from "../../P7.1/render.ts";
import type { Tile } from "../../P7.1/render.ts";
import {
  mixed,
  morphCheck,
} from "../../../../../../src/core3d/human/head-carry.ts";
import {
  eyeball,
  poseLids,
  type EyePose,
} from "../../../../../../src/core3d/human/head-eye.ts";
import { generatePerson } from "../../../../../../src/core3d/human/morphs.ts";
type V3 = [number, number, number];
const [morphOut, peopleOut] = process.argv.slice(2);

function scene(
  sex: "female" | "male",
  h: ReturnType<typeof carriedOf>,
  w: Record<string, number>,
  pose: EyePose,
) {
  const { m, fr, c } = h;
  const mx = mixed(m, c, w);
  const P = poseLids(mx.P, m.names, mx.eyes, pose);
  const bl = eyeball(mx.eyes.L, fr.scale, pose.yaw ?? 0, pose.pitch ?? 0);
  const br = eyeball(mx.eyes.R, fr.scale, pose.yaw ?? 0, pose.pitch ?? 0);
  const n = P.length / 3;
  return {
    P: Float64Array.from([...P, ...bl.P, ...br.P]),
    T: [
      ...m.T,
      ...bl.T.map((i) => i + n),
      ...br.T.map((i) => i + n + bl.P.length / 3),
    ],
    zones: [...m.zone, ...bl.zone, ...br.zone],
    check: morphCheck(m, mx.P, ""),
  };
}

const states: [string, Record<string, number>, EyePose][] = [
  ["rest", {}, {}],
  ["jaw open 0.3", { jaw_open: 0.3 }, {}],
  ["jaw open 1", { jaw_open: 1 }, {}],
  ["smile", { smile: 1 }, {}],
  ["blink half", {}, { blink: 0.5 }],
  ["blink", {}, { blink: 1 }],
  ["brow up", { brow_up: 1 }, {}],
  ["look left, up", {}, { yaw: 0.4, pitch: 0.2 }],
];
const rows: Tile[][] = [],
  labels: string[][] = [];
const people: Tile[][] = [],
  plabels: string[][] = [];
for (const sex of ["female", "male"] as const) {
  const h = carriedOf(sex);
  const fr = h.fr;
  const col = EYE_COLOURS(sex);
  const ctr: V3 = [
    0,
    fr.eye[1] - 0.035 * fr.scale,
    fr.eye[2] - 0.05 * fr.scale,
  ];
  for (const mode of ["paint", "key"] as const) {
    const row: Tile[] = [],
      lab: string[] = [];
    for (const [name, w, pose] of states) {
      const s = scene(sex, h, w, pose);
      row.push(
        renderTex(
          s.P,
          s.T,
          null,
          null,
          viewAt(25, 4),
          380,
          420,
          ctr,
          3000,
          mode === "paint"
            ? {
                lighting: "soft",
                light: 1.05,
                faceColour: (t) => col[s.zones[t]] ?? SKIN[sex],
              }
            : { lighting: "key" },
        ),
      );
      lab.push(
        `${sex} ${name}: gap ${s.check.mouthGap} mm, flipped ${s.check.flipped}`,
      );
    }
    rows.push(row);
    labels.push(lab);
  }
  const prow: Tile[] = [],
    plab: string[] = [];
  for (let seed = 1; seed <= 4; seed++) {
    const w = generatePerson(sex, seed).weights;
    const s = scene(sex, h, w, {});
    for (const a of [0, 35])
      prow.push(
        renderTex(s.P, s.T, null, null, viewAt(a, 4), 330, 400, ctr, 2300, {
          lighting: "soft",
          light: 1.05,
          faceColour: (t) => col[s.zones[t]] ?? SKIN[sex],
        }),
      );
    plab.push(
      `${sex} seed ${seed} front: turn ${s.check.planeTurn}`,
      `${sex} seed ${seed} 3/4`,
    );
  }
  people.push(prow);
  plabels.push(plab);
}
await sheet(
  morphOut,
  rows,
  labels,
  "P7.10 template head: carried morphs and the eye rig (zone colours, paint off)",
);
await sheet(
  peopleOut,
  people,
  plabels,
  "P7.10 template head: four people per sex (carried morphs; body and head shape statements of each seed)",
);
console.log(morphOut, peopleOut);
