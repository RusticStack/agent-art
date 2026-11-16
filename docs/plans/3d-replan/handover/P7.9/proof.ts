// P7.9 proof (development time): hair and beards on the painted bases.
// Usage: node proof.ts <out folder> <tag> <mode> [names] [extra]
//   styles  name,name   five views on both bases (paint applied)
//   portrait hair[,beard][,sex]  close three-quarter portraits, head about 700 px
//   wire    name,name   wire view on the female base
import fs from "node:fs";
import path from "node:path";
import { render, sheet, viewAt } from "../P7.6/render.ts";
import type { Item, Tile, V3 } from "../P7.6/render.ts";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { paintSkin, type SkinMaps } from "../../../../../src/core3d/human/skin.ts";
import { buildHair } from "../../../../../src/core3d/human/hair/build.ts";
import type { Hair } from "../../../../../src/core3d/human/hair/build.ts";
import { HAIR_STYLES, BEARDS } from "../../../../../src/core3d/human/hair/styles.ts";
import { paintScalp, paintBeard } from "../../../../../src/core3d/human/hair/paint.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import type { FixedMesh } from "../../../../../src/core3d/soft/fixed/mesh.ts";

const [out, tag = "r1", mode = "styles", only, extra] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const lib = await loadMesh();
type Sex = "female" | "male";
const bodies: Record<Sex, FixedMesh> = { female: loadBase("female"), male: loadBase("male") };
const maps: Record<Sex, SkinMaps> = {
  female: paintSkin(bodies.female, { size: 1024, uv: bodies.female.carried.uv! }, { tone: 0.4 }),
  male: paintSkin(bodies.male, { size: 1024, uv: bodies.male.carried.uv! }, { tone: 0.55 }),
};
const log: string[] = [];
const ALL = { ...HAIR_STYLES, ...BEARDS };

/** The body painted under the given hairs (scalp paint, beard paint). */
export function paintedBody(sex: Sex, hairs: Hair[], P?: Float64Array): Item {
  let m: SkinMaps = maps[sex];
  for (const h of hairs) {
    const st = h.statement;
    if (!st.paint) continue;
    if (h.kind === "beard") m = paintBeard(bodies[sex], m, h, st.paint);
    else m = paintScalp(bodies[sex], m, h.frame, st.paint, st.colour);
  }
  return {
    P: P ?? bodies[sex].positions,
    T: bodies[sex].triangles,
    uv: bodies[sex].carried.uv!,
    tex: { size: m.size, rgba: m.baseColor },
  };
}
const hairItem = (h: Hair, wire = false, P?: ArrayLike<number>): Item => ({
  P: P ?? h.positions,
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
const build = async (name: string, sex: Sex) => {
  const st = ALL[name];
  if (!st) throw new Error(`no style ${name}`);
  const h = await buildHair(st, bodies[sex], { lib });
  log.push(`${name} ${sex}: ${h.reply.replace(/\n/g, " | ")}`);
  return h;
};

if (mode === "styles") {
  const names = only ? only.split(",") : Object.keys(ALL);
  for (const name of names) {
    const rows: Tile[][] = [];
    const labels: string[][] = [];
    for (const sex of ["female", "male"] as const) {
      const h = await build(name, sex);
      const c = headC(bodies[sex]);
      const body = paintedBody(sex, [h]);
      rows.push(VIEWS.map(([, a, e]) => render([body, hairItem(h)], viewAt(a, e), 300, 330, c, 300 / 0.36)));
      labels.push(VIEWS.map(([v]) => `${sex} ${name} ${v} ${v === "front" ? `${h.facts.triangles} tris` : ""}`));
    }
    await save(`style-${name}`, rows, labels, `hair ${name}: front, 3/4, profile, back, top; female (tone 0.4), male (tone 0.55)`);
  }
}

if (mode === "portrait") {
  // close three-quarter portraits: head about 700 px tall
  const list = (only ?? "swept_back,full_beard,male").split(",");
  const sex = (list.find((x) => x === "female" || x === "male") ?? "male") as Sex;
  const names = list.filter((x) => x !== "female" && x !== "male");
  const hairs: Hair[] = [];
  for (const n of names) hairs.push(await build(n, sex));
  const c = headC(bodies[sex]);
  const body = paintedBody(sex, hairs);
  const px = 700 / 0.25;
  const views: [string, number, number][] = [
    ["3/4 left", 35, 6],
    ["3/4 right", -35, 6],
    ["3/4 back", 145, 6],
  ];
  await save(
    `portrait-${names.join("+")}-${sex}`,
    [views.map(([, a, e]) => render([body, ...hairs.map((h) => hairItem(h))], viewAt(a, e), 760, 860, [c[0], c[1] - 0.02, c[2]], px))],
    [views.map(([v]) => `${sex} ${names.join(" + ")} ${v}`)],
    `${names.join(" + ")} on the ${sex} base, close three-quarter (head about 700 px)`,
  );
}

if (mode === "wire") {
  const names = only ? only.split(",") : ["swept_back", "shoulder_loose"];
  const sex = (extra ?? "female") as Sex;
  const rows: Tile[][] = [];
  const labels: string[][] = [];
  for (const name of names) {
    const h = await build(name, sex);
    const c = headC(bodies[sex]);
    rows.push(VIEWS.map(([, a, e]) => render([paintedBody(sex, [h]), hairItem(h, true)], viewAt(a, e), 300, 330, c, 300 / 0.36)));
    labels.push(VIEWS.map(([v]) => `${name} ${v} ${h.facts.triangles} tris`));
  }
  await save(`wire`, rows, labels, `hair wire: the planes along the flow`);
}

fs.writeFileSync(path.join(out, `proof-${tag}-${mode}.log`), log.join("\n") + "\n");
console.log(log.join("\n"));
