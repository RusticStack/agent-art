// N1 check (not product code): statements that do not use the N1 additions build, texture and
// export byte for byte as the code before N1. <old> is the earlier `src` (git archive of the base
// branch) with a node_modules link beside it.
//   node docs/plans/3d-replan/handover/N1/old-same.ts <old src dir>
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { texturedAsset } from "../../../../../test/3d/export/glbshapes.ts";

const oldSrc = path.resolve(process.argv[2]!);
const root = new URL("../../../../../", import.meta.url);
const load = async (base: string) => ({
  ...(await import(`${base}/core3d/soft/craft.ts`)),
  ...(await import(`${base}/core3d/kernel/mesh/index.ts`)),
  ...(await import(`${base}/core3d/doc/index.ts`)),
  ...(await import(`${base}/core3d/ref/refset.ts`)),
  ...(await import(`${base}/core3d/backends/gltf.ts`)),
});
const NEW = await load(new URL("src", root).href);
const OLD = await load(pathToFileURL(oldSrc).href);
const h = (b: ArrayLike<number> | ArrayBufferView) =>
  createHash("sha256")
    .update(Buffer.from((b as any).buffer ?? Uint8Array.from(b as ArrayLike<number>)))
    .digest("hex")
    .slice(0, 16);

const bodies = [
  { name: "pole", kind: "tube", spec: { path: [[0, 0, 0], [0, 1.2, 0], [0.2, 2, 0]], radius: 0.06, facets: 12 } },
  { name: "fin", kind: "plate", spec: { outline: [[0, 1, 0], [0.6, 1, 0], [0.6, 1, 0.3], [0, 1, 0.5]], thickness: 0.03 } },
];
const results: string[] = [];
let same = 0,
  total = 0;
const row = (what: string, a: string, b: string) => {
  total++;
  if (a === b) same++;
  results.push(`${a === b ? "same" : "DIFF"}  ${what}: old ${a}, new ${b}`);
};
const craftHash = async (L: any) => {
  const kernel = await L.MeshKernel.load();
  const refs = L.refsOf(L.createDoc({ name: "t" }).doc);
  try {
    const r = L.buildCraft("t", { bodies, compare: "none", walls: false }, { refs, kernel });
    const m = r.mesh ?? r.bodies?.[0]?.mesh ?? r;
    return `${h(m.positions)}/${h(m.triangles)}`;
  } catch (e) {
    return `error ${(e as Error).message.slice(0, 80)}`;
  }
};
row("craft (tube + plate, no N1 field)", await craftHash(OLD), await craftHash(NEW));
for (const opts of [
  { name: "kit", texelFloor: 1 },
  { name: "kit", texelFloor: 1, embed: true },
]) {
  const a = OLD.writeGlb(texturedAsset(), opts).glb;
  const b = NEW.writeGlb(texturedAsset(), opts).glb;
  row(`writeGlb ${JSON.stringify(opts)}`, h(a), h(b));
}
console.log(results.join("\n"));
console.log(`${same} of ${total} the same`);
