// P7.10 face route (development time): our left eye at the traced eye's pixel size, in the open,
// half, closed and four gaze states (zone colours). With a private crop and trace (polygons in the
// crop's pixels, a JSON file), also writes the trace over the crop and the side-by-side, both only
// to the private folder given. Usage: node eyetrace.ts <out png> [<crop png> <trace json> <private out png>]
import sharp from "sharp";
import { eyeScene, EYE_COLOURS } from "./eyes.ts";
import { SKIN } from "./sheet.ts";
import { renderTex } from "../render.ts";
import { sheet } from "../../P7.1/render.ts";
import type { Tile } from "../../P7.1/render.ts";
type V3 = [number, number, number];

const [out, crop, traceFile, privOut] = process.argv.slice(2);
// the trace's opening is about 430 px wide; ours is 25 mm: 430 / 0.025 px per metre
const PX = 430 / 0.025;
const states: [string, { blink?: number; yaw?: number; pitch?: number }][] = [
  ["open", {}],
  ["half closed", { blink: 0.5 }],
  ["closed", { blink: 1 }],
  ["look left", { yaw: 0.4 }],
  ["look right", { yaw: -0.4 }],
  ["look up", { pitch: 0.3 }],
  ["look down", { pitch: -0.3 }],
];
const rows: Tile[][] = [],
  labels: string[][] = [];
for (const sex of ["female", "male"] as const) {
  const row: Tile[] = [],
    lab: string[] = [];
  for (const [name, pose] of states) {
    const s = eyeScene(sex, pose);
    const c = s.m.eyes.L;
    const col = EYE_COLOURS(sex);
    row.push(
      renderTex(
        s.P,
        s.T,
        null,
        null,
        { dir: [0.35, 0.05, 0.94], up: [0, 1, 0] },
        640,
        427,
        [c[0], c[1] + 0.001, c[2] + 0.01],
        PX,
        {
          lighting: "soft",
          light: 1.05,
          faceColour: (t) => col[s.zones[t]] ?? SKIN[sex],
        },
      ),
    );
    lab.push(`${sex} ${name}`);
  }
  rows.push(row);
  labels.push(lab);
}
await sheet(
  out,
  rows,
  labels,
  "P7.10 eye states at the traced eye's pixel size (opening about 430 px), view 20 degrees to the side",
);
console.log(out);

if (crop && traceFile && privOut) {
  const fs = await import("node:fs");
  const tr = JSON.parse(fs.readFileSync(traceFile, "utf8")) as Record<
    string,
    [number, number][]
  >;
  const meta = await sharp(crop).metadata();
  const colours: Record<string, string> = {
    opening: "#00ff66",
    iris: "#ff3355",
    sclera_in: "#33aaff",
    sclera_out: "#ffcc00",
    lid_line: "#ff00ff",
  };
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${meta.width}" height="${meta.height}">` +
    Object.entries(tr)
      .map(
        ([k, pts]) =>
          `<polygon points="${pts.map((p) => p.join(",")).join(" ")}" fill="none" stroke="${colours[k] ?? "#fff"}" stroke-width="4"/>`,
      )
      .join("") +
    `</svg>`;
  const over = await sharp(crop)
    .composite([{ input: Buffer.from(svg) }])
    .png()
    .toBuffer();
  const tileOf = async (b: Buffer, h: number) =>
    sharp(b).resize({ height: h }).png().toBuffer();
  const ours = await tileOf(fs.readFileSync(out), 640);
  const om = await sharp(ours).metadata();
  const left = await tileOf(over, 640);
  const lm = await sharp(left).metadata();
  await sharp({
    create: {
      width: lm.width! + om.width!,
      height: 640,
      channels: 3,
      background: "#ffffff",
    },
  })
    .composite([
      { input: left, left: 0, top: 0 },
      { input: ours, left: lm.width!, top: 0 },
    ])
    .png()
    .toFile(privOut);
  console.log(privOut);
}
