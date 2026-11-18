// P7.11 proof (development time): helmets on three hair styles. Per style: the hair alone, then
// each helmet over the hair pressed under it (the hair tool's coverHair through hairUnder).
// node hair.ts <out.png> <sex> <style,style,style> <helmet,helmet,...>
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildArmour, FACE } from "../../../../../src/core3d/human/wear/armour/plate.ts";
import { ARMOUR } from "../../../../../src/core3d/human/wear/armour/library.ts";
import { hairUnder, pressedHair } from "../../../../../src/core3d/human/wear/armour/helmet.ts";
import { buildHair } from "../../../../../src/core3d/human/hair/build.ts";
import { HAIR_STYLES } from "../../../../../src/core3d/human/hair/styles.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import { renderItems, sheet, viewAt } from "./render.ts";
import type { Item, V3, Tile } from "./render.ts";

const [out, sex = "female", styles = "crop,side_part,low_tail", helmets = "helmet_open+goggles_lens+goggles_frame,helmet_full+visor_full+chin_guard,helmet_cap"] = process.argv.slice(2);
const body = wearBody(sex as "female", { correctives: false });
const lib = await loadMesh();
const skin: V3 = [0.86, 0.68, 0.56];
const KCOL: Record<number, V3> = {
  [FACE.top]: [0.5, 0.53, 0.5],
  [FACE.inner]: [0.3, 0.3, 0.3],
  [FACE.rim]: [0.4, 0.42, 0.4],
  [FACE.panel]: [0.62, 0.62, 0.58],
  [FACE.panelRim]: [0.45, 0.45, 0.43],
  [FACE.fastener]: [0.25, 0.25, 0.27],
  [FACE.pad]: [0.3, 0.28, 0.24],
  [FACE.glass]: [0.12, 0.14, 0.17],
  [FACE.emissive]: [1, 0.35, 0.2],
};
const rows: Tile[][] = [];
const labels: string[][] = [];
for (const st of styles.split(",")) {
  const hair = await buildHair(HAIR_STYLES[st], body.base, { positions: body.positions, lib });
  const hairCol = (h: typeof hair) => (f: number) => {
    const c = h.colour;
    return c ? ([c[3 * f], c[3 * f + 1], c[3 * f + 2]] as V3) : ([0.3, 0.2, 0.12] as V3);
  };
  const row: Tile[] = [];
  const lab: string[] = [];
  const base: Item[] = [{ P: body.positions, T: body.triangles, colour: () => skin }];
  const bare = [...base, { P: hair.positions, T: hair.triangles, colour: hairCol(hair) }];
  row.push(renderItems(bare, viewAt(30, 8), 260, 300, [0, 1.6, 0.01], 950));
  lab.push(`${st} alone`);
  for (const hset of helmets.split(",")) {
    const names = hset.split("+");
    const room = pressedHair(hair);
    const pieces = names.map((n, i) => buildArmour(body, ARMOUR[n], [], i === 0 ? [room] : []));
    const covered = await hairUnder(hair, pieces[0]);
    console.log(st, names[0], covered.reply);
    const items: Item[] = [
      ...base,
      { P: covered.positions, T: covered.triangles, colour: hairCol(covered) },
      ...pieces.map((p) => ({
        P: p.positions,
        T: p.triangles,
        colour: (f: number) => KCOL[p.faceKind[f]],
        gloss: () => 0.3,
        glass: (f: number) => p.faceKind[f] === FACE.glass,
      })),
    ];
    for (const az of [30, 160]) {
      row.push(renderItems(items, viewAt(az, 8), 260, 300, [0, 1.6, 0.01], 950));
      lab.push(`${st}: ${names[0]} ${az}`);
    }
  }
  rows.push(row);
  labels.push(lab);
}
await sheet(out, rows, labels, `helmets over three hair styles on ${sex} (hair pressed under the shell)`);
