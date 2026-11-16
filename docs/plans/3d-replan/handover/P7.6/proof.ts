// P7.6 proof (development time): hair styles on the painted bases.
// Usage: node proof.ts <out folder> <tag> styles [name,name,...]
import fs from "node:fs";
import path from "node:path";
import { render, sheet, viewAt } from "./render.ts";
import type { Item, Tile, V3 } from "./render.ts";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { paintSkin } from "../../../../../src/core3d/human/skin.ts";
import { buildHair } from "../../../../../src/core3d/human/hair/build.ts";
import type { Hair } from "../../../../../src/core3d/human/hair/build.ts";
import { HAIR_STYLES, BEARDS } from "../../../../../src/core3d/human/hair/styles.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import type { FixedMesh } from "../../../../../src/core3d/soft/fixed/mesh.ts";

const [out, tag = "r1", mode = "styles", only] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const lib = await loadMesh();
const bodies = { female: loadBase("female"), male: loadBase("male") };
const tex = {
  female: (() => {
    const m = paintSkin(bodies.female, { size: 1024, uv: bodies.female.carried.uv! }, { tone: 0.4 });
    return { size: m.size, rgba: m.baseColor };
  })(),
  male: (() => {
    const m = paintSkin(bodies.male, { size: 1024, uv: bodies.male.carried.uv! }, { tone: 0.55 });
    return { size: m.size, rgba: m.baseColor };
  })(),
};
const log: string[] = [];
const bodyItem = (sex: "female" | "male", P?: Float64Array): Item => ({
  P: P ?? bodies[sex].positions,
  T: bodies[sex].triangles,
  uv: bodies[sex].carried.uv!,
  tex: tex[sex],
});
const hairItem = (h: Hair, wire = false): Item => ({
  P: h.positions,
  T: h.triangles,
  faceColour: h.colour,
  wire,
});
const headC = (f: FixedMesh): V3 => {
  const P = f.positions;
  let top = -9;
  for (let i = 1; i < P.length; i += 3) top = Math.max(top, P[i]);
  return [0, top - 0.11, 0.02];
};
const VIEWS: [string, number, number][] = [
  ["front", 0, 0],
  ["3/4", 35, 8],
  ["profile", 90, 0],
  ["back", 180, 0],
  ["top", 0, 90],
];
const save = async (name: string, rows: Tile[][], labels: string[][], title: string) => {
  const file = path.join(out, `${name}-${tag}.png`);
  await sheet(file, rows, labels, title);
  console.log(file);
};

if (mode === "styles") {
  const all = { ...HAIR_STYLES, ...BEARDS };
  const names = only ? only.split(",") : Object.keys(all);
  for (const name of names) {
    const st = all[name];
    const rows: Tile[][] = [];
    const labels: string[][] = [];
    for (const sex of ["female", "male"] as const) {
      const h = await buildHair(st, bodies[sex], { lib });
      log.push(`${name} ${sex}: ${h.reply.replace(/\n/g, " | ")}`);
      const c = headC(bodies[sex]);
      rows.push(
        VIEWS.map(([, a, e]) =>
          render([bodyItem(sex), hairItem(h)], viewAt(a, e), 300, 330, c, 300 / 0.36),
        ),
      );
      labels.push(VIEWS.map(([v]) => `${sex} ${name} ${v} ${v === "front" ? `${h.facts.triangles} tris` : ""}`));
    }
    await save(`style-${name}`, rows, labels, `hair style ${name}: front, 3/4, profile, back, top; female (tone 0.4), male (tone 0.55)`);
  }
}
fs.writeFileSync(path.join(out, `proof-${tag}-${mode}.log`), log.join("\n") + "\n");
console.log(log.join("\n"));
