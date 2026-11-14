// Compare from the command line:
//   node src/core3d/compare/cli.ts <tracing state.json> <mesh.json> ['{"map":{...},"tolerance":0.002,...}'] [--out <folder>]
// The mesh is the kernel's JSON form (meshToJSON). With --out, one picture per view is written.
// With "outlines": true (or "bodies": { "<op>": ["<outline>", ...] }) in the options: the outline
// numbers per view instead (outlines.ts), one sheet per view and body with --out.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { meshFromJSON, type MeshJSON } from "../kernel/mesh/types.ts";
import { compare, type CompareOptions } from "./compare.ts";
import { comparePictures } from "./picture.ts";
import { loadReferenceDoc } from "./compare.ts";
import { compareOutlines } from "./outlines.ts";
import { referencesOf } from "../ref/placed.ts";

/** Runs one compare and returns the reply text (pictures last). */
export async function main(argv: string[]): Promise<string> {
  const outAt = argv.indexOf("--out");
  const out = outAt >= 0 ? argv[outAt + 1] : null;
  const rest = argv.filter(
    (_, i) => outAt < 0 || (i !== outAt && i !== outAt + 1),
  );
  const [stateFile, meshFile, json] = rest;
  if (!stateFile || !meshFile)
    return "usage: cli.ts <tracing state.json> <mesh.json> ['{options}'] [--out <folder>]";
  const mesh = meshFromJSON(
    JSON.parse(readFileSync(meshFile, "utf8")) as MeshJSON,
  );
  const extra = json ? (JSON.parse(json) as Partial<CompareOptions>) : {};
  const opts: CompareOptions = { ...extra, state: resolve(stateFile) };
  const ox = extra as { outlines?: boolean; bodies?: Record<string, string[]> };
  if (ox.outlines || ox.bodies) {
    const { doc } = loadReferenceDoc(opts.state);
    const o = await compareOutlines(mesh, referencesOf(doc), {
      bodies: ox.bodies,
      silhouette: opts.silhouette,
      tolerance: opts.tolerance,
      origin_px: opts.place,
      ...(out ? { out: resolve(out) } : {}),
    });
    return [
      ...o.lines,
      ...(o.sheets.length ? [`Sheets: ${o.sheets.join(", ")}`] : []),
    ].join("\n");
  }
  const r = compare(mesh, opts);
  const lines = [...r.lines];
  if (out) {
    const files = await comparePictures(mesh, r, {
      state: opts.state,
      out: resolve(out),
      cameras: opts.cameras,
      silhouette: opts.silhouette,
    });
    lines.push(
      files.length
        ? `Pictures (picture | model at its scale, traced outlines on both; a third tile, the model over the picture, when place gives the origin): ${files.join(", ")}`
        : "No picture: no view was compared.",
    );
  }
  return lines.join("\n");
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  console.log(await main(process.argv.slice(2)));
