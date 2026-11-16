// P4.14 check (not product code): stacks of the layer kinds that existed before this package
// (fill, paint, stamp, mask, decal, edges, wear, pattern) give the same maps, hashed, as the
// earlier code. <old src> is a git archive of the base branch's src with node_modules beside it.
//   node docs/plans/3d-replan/handover/P4.14/old-same.ts <old src dir>
import { createHash } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { block, round } from "../../../../../test/3d/surface/solids.ts";

const oldSrc = path.resolve(process.argv[2]!);
const root = new URL("../../../../../", import.meta.url);
const load = async (base: string) => ({
  ...(await import(`${base}/core3d/surface/bake.ts`)),
  ...(await import(`${base}/core3d/surface/layers.ts`)),
  ...(await import(`${base}/core3d/surface/unwrap.ts`)),
});
const NEW = await load(new URL("src", root).href);
const OLD = await load(pathToFileURL(oldSrc).href);

const STACKS: [string, () => Promise<{ mesh: unknown }>, object[]][] = [
  [
    "rod: fill, edges, wear, pattern, paint",
    round,
    [
      {
        id: "base",
        kind: "fill",
        colour: "#8a8f96",
        roughness: 0.4,
        metallic: 1,
      },
      { id: "e", kind: "edges", edges: { light: 0.3, dark: 0.3, width_mm: 1 } },
      {
        id: "w",
        kind: "wear",
        wear: { scuffs: { amount: 0.4 }, dust: { amount: 0.3 } },
      },
      {
        id: "p",
        kind: "pattern",
        colour: "#40463c",
        pattern: { type: "stripes" },
        mask: { height: { axis: "z", from: 0.02, to: 0.05 } },
      },
      {
        id: "dab",
        kind: "paint",
        colour: "#b02020",
        at: { point: [0, 0.015, 0.03] },
        radius: 0.006,
      },
    ],
  ],
  [
    "block: fill, mask, stamp, decal",
    block,
    [
      { id: "base", kind: "fill", colour: "#30343a", roughness: 0.6 },
      { id: "top", kind: "mask", by: [{ curvature: { from: 0.2, to: 1 } }] },
      {
        id: "s",
        kind: "stamp",
        face: "blk:base.left",
        shape: "ring",
        size: 0.01,
        colour: "#e0e0e0",
      },
      {
        id: "d",
        kind: "decal",
        colour: "#101010",
        decal: { text: "LOT 42", face: "blk:base.left", height_mm: 5 },
      },
    ],
  ],
];

const hash = (f: Record<string, unknown>) => {
  const h = createHash("sha256");
  for (const k of [
    "baseColor",
    "metallicRoughness",
    "emissive",
    "normal",
    "height",
  ]) {
    const v = f[k] as ArrayBufferView | null | undefined;
    if (v) h.update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
  }
  return h.digest("hex").slice(0, 16);
};

let same = 0;
for (const [name, shape, layers] of STACKS) {
  const { mesh } = await shape();
  const out: string[] = [];
  for (const L of [OLD, NEW]) {
    const l = L.unwrap(mesh, { size: 512 });
    const b = L.bake(mesh, l, { occlusion: { rays: 4 } });
    const f = L.compose(mesh, l, b, layers, {});
    out.push(`${hash(f)} (${f.effects.length} lines, lost ${f.lost.length})`);
  }
  const ok = out[0] === out[1];
  if (ok) same++;
  console.log(
    `${ok ? "same" : "DIFFERENT"}: ${name}: old ${out[0]}, new ${out[1]}`,
  );
}
console.log(`${same} of ${STACKS.length} stacks hash the same`);
