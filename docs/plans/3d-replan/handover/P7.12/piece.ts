// P7.12 piece sheet (development time): pieces built in order on a base, close views round a
// point, painted when PAINT=1. node piece.ts <out.png> <sex> <cx,cy,cz> <pxPerM> <piece>...
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildSoft } from "../../../../../src/core3d/human/wear/soft.ts";
import { PIECES } from "../../../../../src/core3d/human/wear/pieces.ts";
import { GEAR, KIT } from "../../../../../src/core3d/human/wear/kit.ts";
import { buildGear } from "../../../../../src/core3d/human/wear/gear.ts";
import { paintPiece } from "../../../../../src/core3d/human/wear/paint.ts";
import type { WearPiece } from "../../../../../src/core3d/human/wear/soft.ts";
import { renderItems, sheet, toned, viewAt } from "../P7.7/render.ts";

const [out, sex, c, ppm, ...names] = process.argv.slice(2);
const centre = c.split(",").map(Number) as [number, number, number];
const body = wearBody(sex as "female" | "male");
const lib = { ...PIECES, ...KIT, ...GEAR } as Record<string, any>;
const built: WearPiece[] = [];
for (const n of names) {
  const s = lib[n];
  const p =
    s.kind === "soft"
      ? buildSoft(body, s, [...built])
      : buildGear(body, s, [...built]);
  console.log(p.reply.split("\n").slice(0, 3).join("\n"));
  built.push(p);
}
const colours: [number, number, number][] = [
  [0.35, 0.3, 0.25],
  [0.45, 0.5, 0.4],
  [0.3, 0.35, 0.45],
  [0.5, 0.4, 0.3],
];
const items = [
  { P: body.positions, T: body.triangles, colour: toned([0.85, 0.65, 0.5]) },
  ...built.map((p, i) => {
    if (process.env.PAINT) {
      const m = paintPiece(p, {
        material: i === 0 ? "leather" : "canvas",
        colour: "#6a5a48",
        size: 256,
      });
      return {
        P: p.positions,
        T: p.triangles,
        uv: m.input.layout.uv,
        tex: { size: m.input.maps.size, rgba: m.input.maps.baseColor },
      };
    }
    return {
      P: p.positions,
      T: p.triangles,
      colour: toned(colours[i % colours.length]),
    };
  }),
];
const row = (az: number[], el: number) =>
  az.map((a) =>
    renderItems(items, viewAt(a, el), 320, 320, centre, Number(ppm)),
  );
await sheet(
  out,
  [
    row([0, 45, 90, 135], 8),
    row([180, 225, 270, 315], 8),
    row([0, 90, 180, 270], -25),
  ],
  [
    ["front", "45", "side", "135"],
    ["back", "225", "270", "315"],
    ["low front", "low side", "low back", "low 270"],
  ],
  `${names.join(" + ")} on ${sex}`,
);
