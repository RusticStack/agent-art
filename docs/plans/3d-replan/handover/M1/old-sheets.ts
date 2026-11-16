// M1 check (not product code): three old sheets (clay, material tile, textured) made by the code
// before M1 and by this branch; prints the SHA-256 of each and writes them for viewing.
//   node old-sheets.ts <old src dir> <out dir>
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { round } from "../../../../../test/3d/surface/solids.ts";

const oldSrc = resolve(process.argv[2]!);
const out = resolve(process.argv[3]!);
mkdirSync(out, { recursive: true });
const root = new URL("../../../../../", import.meta.url);
const load = async (base: string) => ({
  ...(await import(`${base}/core3d/look/sheet.ts`)),
  ...(await import(`${base}/core3d/look/material-tile.ts`)),
  ...(await import(`${base}/core3d/look/swatch.ts`)),
  ...(await import(`${base}/core3d/surface/bake.ts`)),
  ...(await import(`${base}/core3d/surface/layers.ts`)),
  ...(await import(`${base}/core3d/surface/look.ts`)),
  ...(await import(`${base}/core3d/surface/unwrap.ts`)),
});
const NEW = await load(new URL("src", root).href);
const OLD = await load(pathToFileURL(oldSrc).href);
const { mesh: rodMesh } = await round();
const piece = (L: any) =>
  L.join([
    L.bevelBox("plate", [0, 0, 0], [0.14, 0.07, 0.016], 0.004),
    L.ball("shell", [0.115, 0.005, 0], 0.03, 48),
  ]);
const textured = (L: any) => {
  const layout = L.unwrap(rodMesh, { density: 1500 });
  const maps = L.bake(rodMesh, layout, { occlusion: false });
  const f = L.compose(
    rodMesh,
    layout,
    maps,
    [],
    {},
    { colour: "#808080" },
    {
      assign: [
        { material: { colour: "#c8c8c8", roughness: 0.15, metallic: 1 } },
      ],
    },
  );
  return L.texturedMesh(rodMesh, layout, f);
};
const cases: [string, (L: any, s: any) => Promise<any>][] = [
  ["clay", (L, s) => s.sheet(piece(L), { tile: 700 })],
  ["material_tile", (L, s) => L.materialTile(s)],
  [
    "textured",
    (L, s) =>
      s.sheet(textured(L), {
        mode: "textured",
        tile: 700,
        views: ["30,20", "front"],
      }),
  ],
];
const sN = new NEW.Studio();
const sO = new OLD.Studio();
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
for (const [name, f] of cases) {
  const a = Buffer.from((await f(OLD, sO)).png);
  const b = Buffer.from((await f(NEW, sN)).png);
  writeFileSync(join(out, `${name}_before.png`), a);
  writeFileSync(join(out, `${name}_m1.png`), b);
  console.log(
    `${name}: before ${sha(a)}  M1 ${sha(b)}  ${a.equals(b) ? "same" : "DIFFERENT"}`,
  );
}
await sN.close();
await sO.close();
process.exit(0);
