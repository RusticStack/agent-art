// P7.10 face route (development time): two portraits per sex for the private side-by-side: paint
// off and zone colours, the face filling the tile. Usage: node portrait.ts <out dir>
import { headOf } from "./frame.ts";
import { decals, zoneColour, SKIN } from "./sheet.ts";
import { renderTex } from "../render.ts";
import { sheet, viewAt } from "../../P7.1/render.ts";
type V3 = [number, number, number];
const dir = process.argv[2];
for (const [sex, az, el] of [["female", -28, 10], ["male", 0, 4]] as const) {
  const { m, fr } = headOf(sex);
  const d = decals(m);
  const P = Float64Array.from([...m.P, ...d.P]), T = [...m.T, ...d.T], zones = [...m.zone, ...d.zone];
  const col = zoneColour(sex);
  const c: V3 = [0, fr.eye[1] - 0.03 * fr.scale, fr.eye[2] - 0.06 * fr.scale];
  const v = viewAt(az, el);
  const tiles = [
    renderTex(m.P, m.T, null, null, v, 700, 900, c, 3300, { lighting: "key" }),
    renderTex(P, T, null, null, v, 700, 900, c, 3300, { lighting: "soft", light: 1.05, faceColour: (t) => col[zones[t]] ?? SKIN[sex] }),
  ];
  await sheet(`${dir}/r2-portrait-${sex}.png`, [tiles], [[`${sex} paint off`, `${sex} zone colours, stand-in decals`]], `P7.10 face route ${sex}`);
}
