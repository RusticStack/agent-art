// H2 check (not product code): documents without a rig come out byte for byte as before this
// package. Three old sheets (the textured test asset in three views, flat, textured and close)
// and three old .glb files (merged, a node per body, with empties) are made by the code before
// H2 and by the code now, and their SHA-256 hashes compared. <old src> is the base branch's
// `src` (git archive of the merge base) unpacked inside the worktree, so node_modules resolve.
//   node docs/plans/3d-replan/handover/H2/defaults-same.ts <old src dir>
import crypto from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { texturedAsset } from "../../../../../test/3d/export/glbshapes.ts";

const oldSrc = path.resolve(process.argv[2]!);
const root = new URL("../../../../../", import.meta.url);
const load = async (base: string) => ({
  ...(await import(`${base}/core3d/look/sheet.ts`)),
  ...(await import(`${base}/core3d/backends/gltf.ts`)),
});
const NEW = await load(new URL("src", root).href);
const OLD = await load(pathToFileURL(oldSrc).href);
const asset = texturedAsset(256);
const hash = (b: Uint8Array) =>
  crypto.createHash("sha256").update(b).digest("hex").slice(0, 16);

const glbs: [string, object][] = [
  ["glb merged", { name: "asset" }],
  ["glb bodies", { name: "asset", nodes: "bodies" }],
  [
    "glb empties",
    {
      name: "asset",
      empties: [{ name: "muzzle", at: [0.04, 0.003, 0], axis: [1, 0, 0] }],
    },
  ],
];
let same = 0,
  total = 0;
for (const [what, opts] of glbs) {
  const a = hash(OLD.writeGlb(asset, opts).glb),
    b = hash(NEW.writeGlb(asset, opts).glb);
  total++;
  if (a === b) same++;
  console.log(
    `${what}: before ${a}, now ${b}${a === b ? " (same)" : " (DIFFERENT)"}`,
  );
}
const sheets: [string, object][] = [
  [
    "sheet flat",
    { views: ["front", "top", "front_left"], columns: 3, tile: 700 },
  ],
  [
    "sheet edges off",
    { views: ["back", "left"], columns: 2, tile: 700, edges: false },
  ],
  [
    "sheet close",
    {
      views: ["front_left"],
      columns: 1,
      tile: 800,
      close: {
        box: [
          [-0.04, 0, -0.025],
          [0, 0.02, 0.025],
        ],
      },
    },
  ],
];
const look = {
  positions: Float32Array.from(asset.mesh.positions),
  indices: Uint32Array.from(asset.mesh.triangles),
};
const so = new OLD.Studio(),
  sn = new NEW.Studio();
try {
  for (const [what, opts] of sheets) {
    const a = hash((await so.sheet(look, opts)).png),
      b = hash((await sn.sheet(look, opts)).png);
    total++;
    if (a === b) same++;
    console.log(
      `${what}: before ${a}, now ${b}${a === b ? " (same)" : " (DIFFERENT)"}`,
    );
  }
} finally {
  await so.close();
  await sn.close();
}
console.log(`${same} of ${total} outputs byte for byte the same as before H2`);
