// P7.10 bake (development time): the sex differences written into the two base documents. Same topology (hash kept), new positions; UVs, carried weights, regions,
// landmarks and the base's own morphs are carried unchanged.
// Usage: node bake.ts <folder with the P7.2c base-female.json and base-male.json> <out folder>
import fs from "node:fs";
import path from "node:path";
import { fixedFromJSON, fixedToJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
import { applyFixed, cloneFixed, landmarkAt, toRegionMesh } from "../../../../../src/core3d/soft/fixed/index.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { sexShapeStatements, withHumanMorphs } from "../../../../../src/core3d/human/morphs.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/types.ts";


const [src, out] = process.argv.slice(2).filter((a) => a !== "--no-flatten");
for (const sex of ["female", "male"] as const) {
  const file = path.join(src, `base-${sex}.json`);
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  const f0 = fixedFromJSON(doc.frozen as JsonObject);
  const shaped = applyFixed(f0, sexShapeStatements(f0, sex));
  console.log(`${sex}: ${shaped.report.slice(1, -1).join(" / ")}`);
  const f = shaped.fixed;
  // flatten; where a morph then fails, keep the corners round that place and flatten again
  // the belt line at the side of the hip (wear: a thigh face sits between trunk faces there and the
  // strap joins its two runs only across 4 cm) keeps its corners
  const nv = landmarkAt(f, "navel");
  const keep: { at: [number, number, number]; radius: number }[] = [1, -1].map((s) => ({ at: [s * 0.135, nv[1] - 0.07, nv[2] - 0.13] as [number, number, number], radius: 0.06 }));
  // the hands keep their corners: the rig's grips, thumb path and finger contacts are fitted to them
  for (const side of ["left", "right"]) {
    const w = landmarkAt(f, `${side}_wrist`), k = landmarkAt(f, `${side}_knuckle_middle`);
    keep.push({ at: [(w[0] + 2 * k[0]) / 3, (w[1] + 2 * k[1]) / 3, (w[2] + 2 * k[2]) / 3], radius: 0.16 });
    // and the arms (the holds and the first-person clips are solved against their shape)
    const e = landmarkAt(f, `${side}_elbow`), s = landmarkAt(f, `${side}_shoulder`);
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      keep.push({ at: [s[0] + (w[0] - s[0]) * t, s[1] + (w[1] - s[1]) * t, s[2] + (w[2] - s[2]) * t], radius: 0.06 });
    }
    void e;
    // the eye (the shouldered holds aim along the sight line from it)
    const ey = landmarkAt(f, `${side}_eye`);
    keep.push({ at: [ey[0], ey[1], ey[2]], radius: 0.012 });
  }
  let r = { positions: Float64Array.from(f.positions), lines: ["not flattened (the planes are paint zones only)"] };
  for (let round = 0; round < 12; round++) {
    const g = cloneFixed(f);
    g.positions.set(r.positions);
    try {
      withHumanMorphs(g);
      break;
    } catch (e) {
      const m = /at [\[(](-?[\d.]+), (-?[\d.]+), (-?[\d.]+)[\])]/.exec(String(e));
      if (!m) throw e;
      const rad = +m[2] > 1.3 ? 0.015 : 0.06;
      keep.push({ at: [+m[1], +m[2], +m[3]], radius: rad }, { at: [-m[1], +m[2], +m[3]], radius: rad });
      throw new Error(`${sex}: a morph needs room at ${m[0]}`);
    }
  }
  console.log(`${sex}: ${r.lines.join(" ")}`);
  f.positions.set(r.positions);
  const rep = checkMesh(toRegionMesh(f));
  console.log(`${sex}: ${rep.message}; hash ${f.hash}`);
  if (!rep.ok) throw new Error(`${sex} not valid after the bake`);
  doc.frozen = fixedToJSON(f);
  fs.writeFileSync(path.join(out, `base-${sex}.json`), JSON.stringify(doc));
}
