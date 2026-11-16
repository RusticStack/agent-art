// P7.2 proof (development time): the painted bases. Usage: node skin-proof.ts <evidence folder> [tag] [only]
// only: "faces" | "bodies" | "all" (default all).
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { sheet, viewAt } from "../P7.1/render.ts";
import type { V3, Tile, View } from "../P7.1/render.ts";
import { renderTex } from "./paint.ts";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { bodyUVs } from "../../../../../src/core3d/human/uv.ts";
import { paintSkin } from "../../../../../src/core3d/human/skin.ts";
import type { SkinSpec } from "../../../../../src/core3d/human/skin.ts";
import {
  landmarkAt,
  posed,
} from "../../../../../src/core3d/soft/fixed/index.ts";
import type { FixedMesh } from "../../../../../src/core3d/soft/fixed/index.ts";

const [ev, tag = "p1", only = "all"] = process.argv.slice(2);
fs.mkdirSync(ev, { recursive: true });
const bodies = { female: loadBase("female"), male: loadBase("male") };
const layout = bodyUVs(bodies.female);
const uvOf = (f: FixedMesh) => f.carried.uv ?? layout.uv;
const log: string[] = [];
const paint = (sex: "female" | "male", spec: SkinSpec, P?: Float64Array) => {
  const f = bodies[sex];
  const m = paintSkin(f, layout, spec, P);
  log.push(`${sex} ${JSON.stringify(spec)}: ${m.ms} ms; ${m.lines.join(" ")}`);
  return { size: m.size, rgba: m.baseColor };
};
const L = (f: FixedMesh, n: string) => landmarkAt(f, n) as V3;
const save = async (
  name: string,
  rows: Tile[][],
  labels: string[][],
  title: string,
) => {
  const file = path.join(ev, `${name}-${tag}.png`);
  await sheet(file, rows, labels, title);
  console.log(file);
};
const TONES = [0.1, 0.45, 0.85];
const faceC = (f: FixedMesh): V3 => {
  const n = L(f, "nose_tip");
  return [0, n[1] + 0.005, n[2] - 0.06];
};

if (only === "all" || only === "bodies") {
  const VIEWS: [string, number, number][] = [
    ["front", 0, 0],
    ["back", 180, 0],
    ["left", 90, 0],
    ["right", -90, 0],
    ["3/4 front", 35, 10],
    ["3/4 back", 145, 10],
  ];
  const rows: Tile[][] = [];
  const labels: string[][] = [];
  for (const sex of ["female", "male"] as const) {
    const f = bodies[sex];
    const tex = paint(sex, { tone: sex === "female" ? 0.45 : 0.6 });
    rows.push(
      VIEWS.map(([, a, e]) =>
        renderTex(
          f.positions,
          f.triangles,
          uvOf(f),
          tex,
          viewAt(a, e),
          380,
          640,
          [0, 0.92, 0],
          330,
        ),
      ),
    );
    labels.push(VIEWS.map(([v]) => `${sex} ${v}`));
  }
  await save(
    "bodies-painted",
    rows,
    labels,
    "painted bases (female tone 0.45, male tone 0.6), underwear layer on",
  );
  // texture atlas of the female
  const t = paint("female", { tone: 0.45 });
  await sharp(Buffer.from(t.rgba), {
    raw: { width: t.size, height: t.size, channels: 4 },
  })
    .resize(1024, 1024)
    .png()
    .toFile(path.join(ev, `atlas-${tag}.png`));
  console.log(path.join(ev, `atlas-${tag}.png`));
}

if (only === "all" || only === "faces") {
  for (const sex of ["female", "male"] as const) {
    const f = bodies[sex];
    const rows: Tile[][] = [];
    const labels: string[][] = [];
    for (const tone of TONES) {
      const tex = paint(sex, { tone });
      rows.push(
        [
          ["front", 0, 0],
          ["3/4", 35, 8],
          ["profile", 90, 0],
        ].map(([, a, e]) =>
          renderTex(
            f.positions,
            f.triangles,
            uvOf(f),
            tex,
            viewAt(a as number, e as number),
            420,
            420,
            faceC(f),
            420 / 0.24,
          ),
        ),
      );
      labels.push(
        ["front", "3/4", "profile"].map((v) => `${sex} tone ${tone} ${v}`),
      );
    }
    await save(
      `faces-${sex}`,
      rows,
      labels,
      `${sex} face, three skin tones from one value`,
    );
  }
  // eyes open and closed, brows, close
  const rows: Tile[][] = [];
  const labels: string[][] = [];
  for (const sex of ["female", "male"] as const) {
    const f = bodies[sex];
    const e = L(f, "left_eye");
    const c: V3 = [0, e[1] + 0.004, e[2]];
    const open = paint(sex, { tone: 0.45 });
    const shut = paint(sex, { tone: 0.45, eyes: "closed" });
    rows.push(
      [open, shut].map((tx) =>
        renderTex(
          f.positions,
          f.triangles,
          uvOf(f),
          tx,
          viewAt(0, 0),
          560,
          260,
          c,
          560 / 0.11,
        ),
      ),
    );
    labels.push([`${sex} eyes open`, `${sex} eyes closed (blink texture)`]);
  }
  await save("eyes", rows, labels, "painted eyes and brows, open and closed");
}
fs.writeFileSync(path.join(ev, `skin-${tag}.log`), log.join("\n") + "\n");
console.log(log.join("\n"));
void posed;
void ({} as View);
