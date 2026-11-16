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
import { posed } from "../../../../../src/core3d/soft/fixed/index.ts";
import { PEOPLE, withHumanMorphs } from "../../../../../src/core3d/human/morphs.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";
import { solvePose, forward, skinPositions } from "../../../../../src/core3d/rig/pose.ts";
import { hairRig } from "../../../../../src/core3d/human/hair/bind.ts";
import { coverHair, standInCap } from "../../../../../src/core3d/human/hair/cover.ts";
import { paintScalp } from "../../../../../src/core3d/human/hair/paint.ts";

const [out, tag = "r1", mode = "styles", only] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const lib = await loadMesh();
const bodies = { female: loadBase("female"), male: loadBase("male") };
const maps = {
  female: paintSkin(bodies.female, { size: 1024, uv: bodies.female.carried.uv! }, { tone: 0.4 }),
  male: paintSkin(bodies.male, { size: 1024, uv: bodies.male.carried.uv! }, { tone: 0.55 }),
};
const tex = {
  female: { size: maps.female.size, rgba: maps.female.baseColor },
  male: { size: maps.male.size, rgba: maps.male.baseColor },
};
const paintedItem = (sex: "female" | "male", h: Hair): Item => {
  const st = h.statement;
  if (!st.paint) return bodyItem(sex);
  const m = paintScalp(bodies[sex], maps[sex], h.frame, st.paint, st.colour);
  return { ...bodyItem(sex), tex: { size: m.size, rgba: m.baseColor } };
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
          render([paintedItem(sex, h), hairItem(h)], viewAt(a, e), 300, 330, c, 300 / 0.36),
        ),
      );
      labels.push(VIEWS.map(([v]) => `${sex} ${name} ${v} ${v === "front" ? `${h.facts.triangles} tris` : ""}`));
    }
    await save(`style-${name}`, rows, labels, `hair style ${name}: front, 3/4, profile, back, top; female (tone 0.4), male (tone 0.55)`);
  }
}
if (mode === "people") {
  // the same style on two morphed people per base
  const names = only ? only.split(",") : ["swept_back", "low_tail"];
  for (const name of names) {
    const rows: Tile[][] = [];
    const labels: string[][] = [];
    for (const sex of ["female", "male"] as const) {
      const m = withHumanMorphs(bodies[sex]).fixed;
      for (const [who, w] of Object.entries(PEOPLE[sex]).slice(0, 2)) {
        const P = posed(m, w as Record<string, number>) as Float64Array;
        const h = await buildHair(HAIR_STYLES[name], m, { lib, positions: P });
        log.push(`${name} ${sex} ${who}: ${h.reply.split("\n")[0]}`);
        let top = -9;
        for (let i = 1; i < P.length; i += 3) top = Math.max(top, P[i]);
        const c: V3 = [0, top - 0.11, 0.02];
        rows.push(
          VIEWS.slice(0, 4).map(([, a, e]) =>
            render([bodyItem(sex, P), hairItem(h)], viewAt(a, e), 300, 330, c, 300 / 0.36),
          ),
        );
        labels.push(VIEWS.slice(0, 4).map(([v]) => `${sex} ${who} ${name} ${v}`));
      }
    }
    await save(`people-${name}`, rows, labels, `hair ${name} on morphed people (one call each, fitted to their own heads)`);
  }
}

if (mode === "pose") {
  // head turned and tilted, the hair skinned with the body
  const names = only ? only.split(",") : ["low_tail"];
  const poses: [string, Record<string, { x?: number; y?: number; z?: number }>][] = [
    ["turned", { neck: { y: 25 }, head: { y: 35 } }],
    ["tilted", { neck: { z: 15 }, head: { z: 20 } }],
    ["looking down", { neck: { x: 25 }, head: { x: 20 } }],
  ];
  for (const name of names) {
    const rows: Tile[][] = [];
    const labels: string[][] = [];
    for (const sex of ["female", "male"] as const) {
      const f = bodies[sex];
      const h = await buildHair(HAIR_STYLES[name], f, { lib });
      const rig = baseRig(f, { correctives: false });
      const hr = hairRig([h], rig.skeleton, { triangles: f.triangles, weights: rig.weights });
      const row: Tile[] = [];
      const lab: string[] = [];
      for (const [pn, bones] of poses) {
        const pose = solvePose(hr.skeleton, { name: pn, bones });
        const fw = forward(hr.skeleton, pose.pose);
        const B = skinPositions({ positions: f.positions, triangles: f.triangles } as never, hr.skeleton, rig.weights, fw).positions;
        const H = skinPositions({ positions: h.positions, triangles: h.triangles } as never, hr.skeleton, hr.weights, fw).positions;
        const interS = lib.boolean(lib.solid(H, h.triangles, new Uint32Array(h.triangles.length / 3)), lib.solid(B, f.triangles, new Uint32Array(f.triangles.length / 3)), "intersection");
        const inter = lib.volume(interS);
        const ID = lib.data(interS);
        let lo = [9, 9, 9], hi = [-9, -9, -9];
        for (let i = 0; i < ID.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], ID.positions[i]); hi[i % 3] = Math.max(hi[i % 3], ID.positions[i]); }
        for (const comp of lib.decompose(interS)) { const cd = lib.data(comp); const m = [0, 0, 0]; for (let i = 0; i < cd.positions.length; i++) m[i % 3] += cd.positions[i] / (cd.positions.length / 3); if (lib.volume(comp) > 2e-7) log.push(`  part ${(lib.volume(comp) * 1e6).toFixed(2)} cm3 at ${m.map((x) => x.toFixed(3))}`); }
        log.push(`  inside box ${lo.map((x) => x.toFixed(3))} .. ${hi.map((x) => x.toFixed(3))}`);
        log.push(`${name} ${sex} ${pn}: hair inside the body ${(inter * 1e6).toFixed(2)} cm3; ${hr.lines[0]}`);
        const c = headC(f);
        for (const [vn, a] of [["front", 0], ["3/4 back", 145]] as [string, number][]) {
          row.push(render([bodyItem(sex, B), { P: H, T: h.triangles, faceColour: h.colour }], viewAt(a, 5), 300, 330, [c[0], c[1] - 0.05, c[2]], 300 / 0.5));
          lab.push(`${sex} ${pn} ${vn} (inside ${(inter * 1e6).toFixed(1)} cm3)`);
        }
      }
      rows.push(row);
      labels.push(lab);
    }
    await save(`pose-${name}`, rows, labels, `hair ${name} skinned with the body: head turned, tilted, looking down`);
  }
}

if (mode === "cover") {
  // trimmed and pressed under a stand-in cap
  const names = only ? only.split(",") : ["swept_back", "low_tail"];
  const rows: Tile[][] = [];
  const labels: string[][] = [];
  for (const name of names) {
    const f = bodies.male;
    const h = await buildHair(HAIR_STYLES[name], f, { lib });
    const cap = standInCap(h, lib, { over: 0.008, brim: 0.03 });
    const pressed = await coverHair(h, { solid: cap }, { lib });
    const trimmed = await coverHair(h, { solid: cap }, { lib, mode: "trim" });
    log.push(`${name}: ${pressed.reply}`, `${name}: ${trimmed.reply}`);
    const capItem: Item = { P: cap.positions, T: cap.triangles, colour: [0.35, 0.42, 0.55], wire: true };
    const c = headC(f);
    const row: Tile[] = [];
    const lab: string[] = [];
    for (const [vn, a] of [["profile", 90], ["back", 160]] as [string, number][]) {
      row.push(render([bodyItem("male"), hairItem(h)], viewAt(a, 5), 300, 330, c, 300 / 0.36));
      lab.push(`${name} ${vn}: no covering`);
      row.push(render([bodyItem("male"), hairItem(pressed), capItem], viewAt(a, 5), 300, 330, c, 300 / 0.36));
      lab.push(`${name} ${vn}: pressed + cut, cap wire`);
      row.push(render([bodyItem("male"), hairItem(trimmed)], viewAt(a, 5), 300, 330, c, 300 / 0.36));
      lab.push(`${name} ${vn}: cut only, cap hidden`);
    }
    rows.push(row);
    labels.push(lab);
  }
  await save(`cover`, rows, labels, `hair under a stand-in cap (8 mm over the crown, brim 30 mm above the eyes)`);
}

if (mode === "combo") {
  // a hair and a beard together on one body: node proof.ts <out> <tag> combo hair,beard[,sex]
  const [hn, bn, sx = "male"] = (only ?? "swept_receding,goatee").split(",");
  const sex = sx as "female" | "male";
  const hair = await buildHair(HAIR_STYLES[hn], bodies[sex], { lib });
  const beard = await buildHair(BEARDS[bn], bodies[sex], { lib });
  log.push(hair.reply.split("\n")[0], beard.reply.split("\n")[0]);
  const c = headC(bodies[sex]);
  const v: [string, number, number][] = [["front", 0, 0], ["3/4", 30, 4], ["profile", 90, 0]];
  await save(
    `combo-${hn}-${bn}-${sex}`,
    [v.map(([, a, e]) => render([paintedItem(sex, hair), hairItem(hair), hairItem(beard)], viewAt(a, e), 400, 440, c, 400 / 0.3))],
    [v.map(([n]) => `${sex} ${hn} + ${bn} ${n}`)],
    `${hn} with ${bn} on the ${sex} base`,
  );
}

if (mode === "wire") {
  const names = only ? only.split(",") : ["swept_back", "low_tail"];
  const rows: Tile[][] = [];
  const labels: string[][] = [];
  for (const name of names) {
    const h = await buildHair(HAIR_STYLES[name], bodies.female, { lib });
    const c = headC(bodies.female);
    rows.push(VIEWS.map(([, a, e]) => render([bodyItem("female"), hairItem(h, true)], viewAt(a, e), 300, 330, c, 300 / 0.36)));
    labels.push(VIEWS.map(([v]) => `${name} ${v} ${h.facts.triangles} tris`));
  }
  await save(`wire`, rows, labels, `hair wire: facets and the cuts the union and the reduction leave`);
}

fs.writeFileSync(path.join(out, `proof-${tag}-${mode}.log`), log.join("\n") + "\n");
console.log(log.join("\n"));
