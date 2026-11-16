// P7.8 family sheet (development time): soft pieces built in order on one body, four sides and
// close views of the stated details. Colours per piece; bands and details a step darker.
// node family.ts <out.png> <sex> <piece> [<piece> ...]  (closeups: env CLOSE="x,y,z,az;...")
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildSoft } from "../../../../../src/core3d/human/wear/soft.ts";
import type { WearPiece } from "../../../../../src/core3d/human/wear/soft.ts";
import { PIECES } from "../../../../../src/core3d/human/wear/pieces.ts";
import { KIT, GEAR } from "../../../../../src/core3d/human/wear/kit.ts";
import { buildGear } from "../../../../../src/core3d/human/wear/gear.ts";
import { renderItems, sheet, toned, viewAt } from "../P7.7/render.ts";
import type { V3, Item } from "../P7.7/render.ts";

export const COLS: V3[] = [
  [0.62, 0.6, 0.52],
  [0.3, 0.33, 0.28],
  [0.36, 0.42, 0.3],
  [0.42, 0.32, 0.24],
  [0.25, 0.26, 0.3],
];
export const SKIN = toned([0.84, 0.68, 0.58], 0.06);

export function pieceItem(p: WearPiece, P: ArrayLike<number>, i: number): Item {
  const c = toned(COLS[i % COLS.length], 0.025);
  return {
    P,
    T: p.triangles,
    colour: (f: number) => {
      const r = p.role[f];
      const k = r === 2 ? 0.55 : r === 3 ? 0.9 : r === 4 ? 0.85 : 1;
      const x = c(f);
      return [x[0] * k, x[1] * k, x[2] * k] as V3;
    },
  };
}

if (import.meta.main ?? process.argv[1]?.endsWith("family.ts")) {
  const [out, sex = "female", ...names] = process.argv.slice(2);
  const t0 = performance.now();
  const body = wearBody(sex as "female" | "male");
  const pieces: WearPiece[] = [];
  for (const n of names) {
    const spec = PIECES[n] ?? KIT[n];
    const p = spec ? buildSoft(body, spec, pieces) : buildGear(body, GEAR[n], pieces);
    console.log(p.reply);
    pieces.push(p);
  }
  const items: Item[] = [
    { P: body.positions, T: body.triangles, colour: SKIN },
    ...pieces.map((p, i) => pieceItem(p, p.positions, i)),
  ];
  const full = [0, 35, 90, 180].map((az) =>
    renderItems(items, viewAt(az, 5), 360, 600, [0, 0.88, 0], 320),
  );
  const close = (process.env.CLOSE ?? "0,1.42,0.05,20;0.25,1.1,0,60;0,0.98,0.05,20;0,0.98,0,200")
    .split(";")
    .map((s) => s.split(",").map(Number))
    .map(([x, y, z, az]) =>
      renderItems(items, viewAt(az, 10), 360, 600, [x, y, z], 1100),
    );
  await sheet(
    out,
    [full, close],
    [["front", "three-quarter", "side", "back"], ["close 1", "close 2", "close 3", "close 4"]],
    `${names.join(" + ")} on ${sex}`,
  );
  console.log(`done ${Math.round(performance.now() - t0)} ms`);
}
