// P1.4 proof: the test body with one part per relation, before (left, at -X) and after a parent
// patch (right, at +X; longer, wider, slant tilted). Writes <out>/proof.json (look mesh with face
// colours: body grey, each placement its own colour) and prints the placement lines; render with
//   node src/core3d/look/cli.ts <out>/proof.json <out>/proof.png --colors
// Run: node docs/plans/3d-replan/handover/P1.4/proof.ts evidence/P1.4
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { boxTriangles } from "../../../../../src/core3d/place/index.ts";
import type { Placed } from "../../../../../src/core3d/place/index.ts";
import { BASE, build, PLACES } from "../../../../../test/3d/place/body.ts";
import type { BodySize } from "../../../../../test/3d/place/body.ts";

const out = process.argv[2] ?? "evidence/P1.4";
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();

const COLORS: Record<string, [number, number, number]> = {
  pad: [0.9, 0.3, 0.2],
  lug: [0.2, 0.6, 0.95],
  tooth: [0.95, 0.8, 0.15],
  plate: [0.3, 0.85, 0.35],
  bar: [0.85, 0.3, 0.85],
  stud: [0.1, 0.9, 0.9],
};
const pos: number[] = [];
const idx: number[] = [];
const col: number[] = [];
const tri = (a: number[], b: number[], c: number[], rgb: number[]) => {
  const n = pos.length / 3;
  pos.push(...a, ...b, ...c);
  idx.push(n, n + 1, n + 2);
  col.push(...rgb);
};

async function add(s: BodySize, dx: number, label: string) {
  const r = await build(cad, s, PLACES);
  const m = r.geo.mesh;
  for (let t = 0; t < m.triangles.length / 3; t++) {
    const p = [0, 1, 2].map((k) => {
      const v = m.triangles[t * 3 + k]!;
      return [
        m.positions[v * 3]! + dx,
        m.positions[v * 3 + 1]!,
        m.positions[v * 3 + 2]!,
      ];
    });
    const shade = m.regions[m.region[t]!]!.name.startsWith("pocket:")
      ? 0.5
      : 0.72;
    tri(p[0]!, p[1]!, p[2]!, [shade, shade, shade]);
  }
  const placed: Placed[] = [...r.parts.values()];
  for (const p of placed) {
    const rgb = COLORS[p.name.split(".")[0]!] ?? [1, 1, 1];
    for (const [a, b, c] of boxTriangles(p))
      tri(
        [a[0] + dx, a[1], a[2]],
        [b[0] + dx, b[1], b[2]],
        [c[0] + dx, c[1], c[2]],
        rgb,
      );
  }
  console.log(`--- ${label} (drawn shifted ${dx} m along X)`);
  for (const t of r.texts) console.log(t);
}

await add(BASE, -0.08, "before");
await add(
  { ...BASE, length: 0.42, width: 0.09, slantLow: 0.012, slantBack: 0.1 },
  0.1,
  "after patch: length 0.42, width 0.09, slant tilted",
);
const file = path.join(out, "proof.json");
fs.writeFileSync(
  file,
  JSON.stringify({ positions: pos, indices: idx, faceColors: col }),
);
console.log(`wrote ${file}: ${idx.length / 3} triangles`);
