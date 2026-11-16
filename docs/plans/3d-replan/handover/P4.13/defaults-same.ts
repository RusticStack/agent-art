// P4.13 check (not product code): sheets without a stated surround, and the surround's sheets
// without a look exposure, are byte for byte the sheets of the code before this package. <old>
// is the earlier `src` (git archive of the base branch) with a node_modules link beside it.
//   node docs/plans/3d-replan/handover/P4.13/defaults-same.ts <old src dir>
import { pathToFileURL } from "node:url";
import path from "node:path";
import { round } from "../../../../../test/3d/surface/solids.ts";

const oldSrc = path.resolve(process.argv[2]!);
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
/** The grooved rod as a textured mesh of polished metal and a red band, through each side's own surface code. */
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
        { region: "rings", material: { colour: "#a02020", roughness: 0.5 } },
      ],
    },
  );
  return L.texturedMesh(rodMesh, layout, f);
};
const T = { mode: "textured", tile: 700, views: ["30,20", "front"] };
const cases: [string, (L: any, s: any) => Promise<any>][] = [
  ["clay", (L, s) => s.sheet(piece(L), { tile: 700 })],
  [
    "colors flat",
    (L, s) =>
      s.sheet(piece(L), {
        tile: 700,
        flat: [{ region: "shell", colour: "#c02020" }],
      }),
  ],
  [
    "materials, exposure, surround",
    (L, s) =>
      s.sheet(piece(L), {
        tile: 700,
        views: ["front", "front_left"],
        assign: [
          {
            region: "plate",
            material: { colour: "#171b1e", roughness: 0.4, metallic: 0.35 },
          },
          { region: "shell", material: "bare_metal" },
        ],
        exposure: 1.5,
        surround: "dark",
      }),
  ],
  [
    "look hard_key with exposure, no surround",
    (L, s) =>
      s.sheet(piece(L), {
        tile: 700,
        look: { preset: "hard_key", exposure: 1.6 },
        assign: [{ region: "shell", material: "gloss_paint" }],
      }),
  ],
  ["material tile", (L, s) => L.materialTile(s)],
  ["textured", (L, s) => s.sheet(textured(L), T)],
  [
    "textured, exposure 0.6, no surround",
    (L, s) => s.sheet(textured(L), { ...T, exposure: 0.6 }),
  ],
  [
    "textured, look exposure 1.6, no surround",
    (L, s) =>
      s.sheet(textured(L), {
        ...T,
        look: { preset: "hard_key", exposure: 1.6 },
      }),
  ],
  [
    "textured, surround bench, sheet exposure 0.6",
    (L, s) =>
      s.sheet(textured(L), { ...T, environment: "bench", exposure: 0.6 }),
  ],
  [
    "textured, surround bench, look without exposure",
    (L, s) =>
      s.sheet(textured(L), { ...T, environment: "bench", look: "hard_key" }),
  ],
];
const sN = new NEW.Studio();
const sO = new OLD.Studio();
let same = 0;
for (const [name, f] of cases) {
  const a = Buffer.from((await f(OLD, sO)).png);
  const b = Buffer.from((await f(NEW, sN)).png);
  const eq = a.equals(b);
  if (eq) same++;
  console.log(
    `${eq ? "same" : "DIFFERENT"}: ${name} (${a.length} / ${b.length} bytes)`,
  );
}
console.log(`${same} of ${cases.length} sheets byte for byte the same`);
await sN.close();
await sO.close();
