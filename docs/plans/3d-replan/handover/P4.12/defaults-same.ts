// P4.12 check (not product code): sheets without the new options are byte for byte the sheets of
// the code before this package. <old> is a copy of the earlier `src` (git archive of the base
// branch) placed inside the worktree so it finds the same node_modules.
//   node docs/plans/3d-replan/handover/P4.12/defaults-same.ts <old src dir>
import { pathToFileURL } from "node:url";
import path from "node:path";

const oldSrc = path.resolve(process.argv[2]!);
const root = new URL("../../../../../", import.meta.url);
const load = async (base: string) => ({
  ...(await import(`${base}/core3d/look/sheet.ts`)),
  ...(await import(`${base}/core3d/look/material-tile.ts`)),
  ...(await import(`${base}/core3d/look/swatch.ts`)),
});
const NEW = await load(new URL("src", root).href);
const OLD = await load(pathToFileURL(oldSrc).href);

const piece = (L: any) =>
  L.join([
    L.bevelBox("plate", [0, 0, 0], [0.14, 0.07, 0.016], 0.004),
    L.ball("shell", [0.115, 0.005, 0], 0.03, 48),
  ]);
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
    "look flat_studio",
    (L, s) => s.sheet(piece(L), { tile: 700, look: "flat_studio" }),
  ],
  [
    "look hard_key",
    (L, s) =>
      s.sheet(piece(L), {
        tile: 700,
        look: "hard_key",
        assign: [{ region: "shell", material: "gloss_paint" }],
      }),
  ],
  ["material tile", (L, s) => L.materialTile(s)],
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
