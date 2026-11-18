// P7.10 (development time): writes src/core3d/human/data/head-smooth-<sex>.json, the smooth
// reference surface S of each base's head at one subdivision level, moved by the same sex shapes
// as the base (the base's move before -> after the bake, read at the closest point of the base
// before it). Usage: node publish-s.ts <build work folder> <bases before the bake> <bases after>
import fs from "node:fs";
import path from "node:path";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
import { subdivideLinear } from "../../../../../src/core3d/soft/remesh/subdivide.ts";
import { SurfaceGrid } from "../../../../../src/core3d/soft/remesh/closest.ts";

const [work, before, after] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(path.join(work, "head-smooth.json"), "utf8"));
const n = (d.dense_female as number[]).length / 3;
const sub1 = subdivideLinear(d.T as number[], n, 1);
const zoneOf = (l: string) => l.replace(/^(left|right)_/, "").replace(/_\d$/, "");
const zones = ["scalp", "forehead", "brow", "eye", "nose", "cheek", "lips", "chin", "jaw", "ear", "neck"];
for (const sex of ["female", "male"] as const) {
  const S2 = d[`S_${sex}`] as number[];
  const nv = sub1.count;
  const P = new Float64Array(nv * 3);
  for (let i = 0; i < nv * 3; i++) P[i] = S2[i];
  const load = (dir: string) =>
    fixedFromJSON(JSON.parse(fs.readFileSync(path.join(dir, `base-${sex}.json`), "utf8")).frozen);
  const b0 = load(before),
    b1 = load(after);
  if (b0.positions.length !== b1.positions.length) throw new Error("before and after differ in topology");
  const grid = new SurfaceGrid(b0.positions, b0.triangles, undefined, 0.01);
  let moved = 0,
    most = 0;
  for (let v = 0; v < nv; v++) {
    if (zoneOf(d.subLabel[v]) === "ear") continue;
    const c = grid.closest([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]);
    let m = 0;
    for (let k = 0; k < 3; k++) {
      let x = 0;
      for (let j = 0; j < 3; j++) {
        const u = b0.triangles[c.face * 3 + j];
        x += c.bary[j] * (b1.positions[u * 3 + k] - b0.positions[u * 3 + k]);
      }
      P[v * 3 + k] += x;
      m += x * x;
    }
    if (m > 1e-12) moved++;
    most = Math.max(most, Math.sqrt(m));
  }
  const tri = sub1.triangles;
  const u16 = nv < 65536;
  const tb = u16 ? Buffer.from(Uint16Array.from(tri).buffer) : Buffer.from(Uint32Array.from(tri).buffer);
  const zone = Uint8Array.from(
    Array.from({ length: nv }, (_, v) => {
      const z = zoneOf(d.subLabel[v]);
      const k = zones.indexOf(z);
      return k < 0 ? zones.indexOf("neck") : k;
    }),
  );
  const outFile = path.join("src/core3d/human/data", `head-smooth-${sex}.json`);
  fs.writeFileSync(
    outFile,
    JSON.stringify({
      format: "agent-art.head-surface",
      version: 1,
      sex,
      note: "smooth reference surface S above the neck ring (P7.10), one linear subdivision of the source head, Taubin-smoothed by zone; ears unsmoothed",
      index: u16 ? "uint16" : "uint32",
      positions: Buffer.from(Float32Array.from(P).buffer).toString("base64"),
      triangles: tb.toString("base64"),
      zones,
      zone: Buffer.from(zone).toString("base64"),
    }),
  );
  console.log(`${sex}: ${nv} vertices, ${tri.length / 3} triangles; ${moved} moved by the sex shapes (at most ${(most * 1000).toFixed(1)} mm); ${(fs.statSync(outFile).size / 1024).toFixed(0)} KB`);
}
