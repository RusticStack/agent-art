// P2.26: build a statement list from a JSON file and render close-ups (clay and flat colours).
//   node docs/plans/3d-replan/handover/P2.26/try.ts <statements.json> <out dir> [name]
// The JSON: { steps: [{ id, kind, inputs?, params }], colours?: [{ region, colour }],
//   views?: [..], box?: [[x, y, z], [x, y, z]], tile?: number }
import fs from "node:fs";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import { rebuildHard } from "../../../../../src/core3d/hard/evaluator.ts";
import { refLines } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

type S = { id: string; kind: string; inputs?: string[]; params: unknown };
const STAGE: Record<string, string> = { profile: "form", union: "features" };

export async function run(
  studio: Studio,
  cad: Awaited<ReturnType<typeof loadCad>>,
  out: string,
  name: string,
  steps: S[],
  o: {
    colours?: { region: string; colour: string }[];
    views?: string[];
    box?: [number[], number[]];
    tile?: number;
    close?: boolean;
  } = {},
): Promise<{ seconds: number; faces: number; lines: string[] }> {
  fs.mkdirSync(out, { recursive: true });
  const d0 = createDoc({ name, solids: [{ name: "w", kind: "exact" }] }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (STAGE[s.kind] ?? "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
  const t = performance.now();
  const r = await rebuildHard(cad, doc, {}, undefined, {});
  const seconds = (performance.now() - t) / 1000;
  const lines: string[] = [];
  lines.push(
    `## ${name}: ${seconds.toFixed(2)} s, ${steps.length} statement(s)`,
  );
  for (const l of r.lines.filter((l, i) => i === 0 || /refused|error/i.test(l)))
    lines.push(l);
  for (const s of steps) {
    const q = r.report.results.get(s.id) as Part | undefined;
    if (q) for (const l of refLines(q)) lines.push(`  ${s.id}: ${l}`);
  }
  const p = r.report.results.get(steps[steps.length - 1]!.id) as Part;
  if (!p) {
    console.log(lines.join("\n"));
    throw new Error(`${name}: no result`);
  }
  const m = p.measure();
  const faces = p.faces({}).items.length;
  lines.push(
    `  closed ${m.closed}, solids ${m.solids}, faces ${faces}, volume ${(m.volume * 1e6).toFixed(3)} cm3`,
  );
  console.log(lines.join("\n"));
  const f = `${out}/${name}.json`;
  const pm = partMesh(cad, p);
  fs.writeFileSync(f, JSON.stringify(meshToJSON(pm)));
  // the sheet's region match takes "name:" and "name." but not the pieces "name#k" of a face
  // name: each colour is given its pieces by name
  const regs = pm.regions.map((x) => x.name);
  const colours = o.colours
    ?.map((c) => ({
      colour: c.colour,
      region: [
        c.region,
        ...regs.filter((r) => r.startsWith(`${c.region}#`)),
      ].filter((r) =>
        regs.some(
          (x) => x === r || x.startsWith(`${r}:`) || x.startsWith(`${r}.`),
        ),
      ),
    }))
    .filter((c) => c.region.length);
  const mesh = await studio.readMesh(f);
  const views = o.views ?? ["left", "front_left", "front", "back_right"];
  const tile = o.tile ?? 700;
  const close = o.box ? { close: { box: o.box, pad: 0.004 } } : {};
  const sheets: [string, object][] = [
    ["close", { views, ...close }],
    ...(colours
      ? ([["close-colour", { views, ...close, flat: colours }]] as [
          string,
          object,
        ][])
      : []),
  ];
  for (const [k, so] of sheets) {
    const s = await studio.sheet(mesh, { tile, ...so });
    fs.writeFileSync(`${out}/${name}-${k}.png`, s.png);
  }
  return { seconds, faces, lines };
}

if (process.argv[1]?.endsWith("try.ts")) {
  const [file, out = "evidence/P2.26/try", name = "try"] =
    process.argv.slice(2);
  const j = JSON.parse(fs.readFileSync(file!, "utf8"));
  const cad = await loadCad();
  const studio = new Studio();
  await run(studio, cad, out, name, j.steps, j);
  await studio.close();
  process.exit(0);
}
