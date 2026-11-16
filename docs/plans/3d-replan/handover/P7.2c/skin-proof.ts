// P7.2c proof (development time, from P7.2's): the painted bases. Usage: node skin-proof.ts <evidence folder> [tag] [only]
// only: "faces" | "bodies" | "all" (default all).
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { sheet, viewAt } from "../P7.1/render.ts";
import type { V3, Tile, View } from "../P7.1/render.ts";
import { renderTex } from "./paint.ts";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { bodyUVs } from "../../../../../src/core3d/human/uv.ts";
import { paintSkin, skinGlb } from "../../../../../src/core3d/human/skin.ts";
import {
  PEOPLE,
  withHumanMorphs,
} from "../../../../../src/core3d/human/morphs.ts";
import type { SkinSpec } from "../../../../../src/core3d/human/skin.ts";
import {
  landmarkAt,
  posed,
} from "../../../../../src/core3d/soft/fixed/index.ts";
import type { FixedMesh } from "../../../../../src/core3d/soft/fixed/index.ts";

const [ev, tag = "p1", only = "all"] = process.argv.slice(2);
fs.mkdirSync(ev, { recursive: true });
const bodies = { female: loadBase("female"), male: loadBase("male") };
const layout = { size: 2048, uv: bodies.female.carried.uv ?? bodyUVs(bodies.female).uv };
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
    const SPECS: [string, SkinSpec][] = [
      ...TONES.map((tone) => [`tone ${tone} strong`, { tone }] as [string, SkinSpec]),
      ["tone 0.45 plain", { tone: 0.45, preset: "plain" }],
      ["tone 0.45 made-up", { tone: 0.45, preset: "made-up" }],
      ["tone 0.6 detailed eye", { tone: 0.6, eyeStyle: "detailed" }],
    ];
    for (const [name, sp] of SPECS) {
      const tex = paint(sex, sp);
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
        ["front", "3/4", "profile"].map((v) => `${sex} ${name} ${v}`),
      );
    }
    await save(
      `faces-${sex}`,
      rows,
      labels,
      `${sex} face: three tones (strong preset), the plain and made-up presets, the detailed eye`,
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
if (only === "all" || only === "extra") {
  // detail layers, one value each, on the male face
  const f = bodies.male;
  const specs: [string, SkinSpec][] = [
    ["none", { tone: 0.4 }],
    [
      "scar 1",
      { tone: 0.4, layers: [{ kind: "scar", at: "left_brow", amount: 1 }] },
    ],
    [
      "freckles 0.8",
      { tone: 0.25, layers: [{ kind: "freckles", amount: 0.8 }] },
    ],
    [
      "wrinkles 0.8",
      { tone: 0.4, layers: [{ kind: "wrinkles", amount: 0.8 }] },
    ],
    ["stubble 0.8", { tone: 0.4, layers: [{ kind: "stubble", amount: 0.8 }] }],
    ["dirt 0.7", { tone: 0.4, layers: [{ kind: "dirt", amount: 0.7 }] }],
  ];
  const row = specs.map(([, sp]) =>
    renderTex(
      f.positions,
      f.triangles,
      uvOf(f),
      paint("male", sp),
      viewAt(20, 5),
      360,
      400,
      faceC(f),
      360 / 0.22,
    ),
  );
  await save(
    "layers",
    [row.slice(0, 3), row.slice(3)],
    [
      specs.slice(0, 3).map(([n]) => `male, ${n}`),
      specs.slice(3).map(([n]) => `male, ${n}`),
    ],
    "detail layers, one value each",
  );
  // hands and feet
  const rows: Tile[][] = [];
  const labels: string[][] = [];
  for (const sex of ["female", "male"] as const) {
    const g = bodies[sex];
    const tex = paint(sex, { tone: 0.5 });
    const k = L(g, "left_knuckle_middle"),
      tp = L(g, "left_tip_middle");
    const h: V3 = [(k[0] + tp[0]) / 2, (k[1] + tp[1]) / 2, (k[2] + tp[2]) / 2];
    const ft = L(g, "left_toe_3_tip");
    const an = L(g, "left_ankle");
    const fc: V3 = [
      (ft[0] + an[0]) / 2,
      (ft[1] + an[1]) / 2 + 0.01,
      (ft[2] + an[2]) / 2,
    ];
    rows.push([
      renderTex(
        g.positions,
        g.triangles,
        uvOf(g),
        tex,
        viewAt(80, 35),
        360,
        360,
        h,
        360 / 0.14,
      ),
      renderTex(
        g.positions,
        g.triangles,
        uvOf(g),
        tex,
        viewAt(-80, -10),
        360,
        360,
        h,
        360 / 0.14,
      ),
      renderTex(
        g.positions,
        g.triangles,
        uvOf(g),
        tex,
        viewAt(30, 35),
        360,
        360,
        fc,
        360 / 0.24,
      ),
      renderTex(
        g.positions,
        g.triangles,
        uvOf(g),
        tex,
        viewAt(90, 0),
        360,
        360,
        fc,
        360 / 0.24,
      ),
    ]);
    labels.push([
      `${sex} left hand, back`,
      `${sex} left hand, palm`,
      `${sex} left foot 3/4`,
      `${sex} left foot side`,
    ]);
  }
  await save(
    "hands-feet",
    rows,
    labels,
    "hands (knuckles, nails) and feet (toenails), tone 0.5",
  );
  // the glb with its maps
  for (const sex of ["female", "male"] as const) {
    const m = paintSkin(bodies[sex], layout, {
      tone: sex === "female" ? 0.45 : 0.6,
    });
    const r = skinGlb(bodies[sex], m, { name: `base_${sex}` });
    fs.writeFileSync(path.join(ev, `base-${sex}-${tag}.glb`), r.glb);
    log.push(`glb ${sex}: ${r.glb.length} bytes; ${r.reply.split("\n")[0]}`);
  }
}
if (only === "all" || only === "morphs") {
  const rows: Tile[][] = [];
  const labels: string[][] = [];
  const morphed = {
    female: withHumanMorphs(bodies.female).fixed,
    male: withHumanMorphs(bodies.male).fixed,
  };
  for (const sex of ["female", "male"] as const) {
    const f = morphed[sex];
    const row: Tile[] = [];
    const lab: string[] = [];
    for (const [who, w] of [["base", {}], ...Object.entries(PEOPLE[sex])] as [
      string,
      Record<string, number>,
    ][]) {
      const P = posed(f, w) as Float64Array;
      const tex = paint(sex, {
        tone:
          who === "base"
            ? 0.45
            : who === "runner" || who === "lanky"
              ? 0.75
              : 0.25,
      });
      row.push(
        renderTex(
          P,
          f.triangles,
          uvOf(f),
          tex,
          viewAt(0, 0),
          300,
          620,
          [0, 0.92, 0],
          320,
        ),
      );
      row.push(
        renderTex(
          P,
          f.triangles,
          uvOf(f),
          tex,
          viewAt(90, 0),
          300,
          620,
          [0, 0.92, 0],
          320,
        ),
      );
      lab.push(`${sex} ${who} front`, `${sex} ${who} side`);
    }
    rows.push(row);
    labels.push(lab);
    log.push(
      `${sex} people: ${Object.entries(PEOPLE[sex])
        .map(([k, v]) => `${k} ${JSON.stringify(v)}`)
        .join("; ")}`,
    );
  }
  await save(
    "people",
    rows,
    labels,
    "two people per base from our morphs (and three tones)",
  );
  // expressions on the face
  const EX: [string, Record<string, number>, boolean][] = [
    ["neutral", {}, false],
    ["blink L", { blink_left: 1 }, false],
    ["blink both + closed texture", { blink_left: 1, blink_right: 1 }, true],
    ["brow up", { brow_up: 1 }, false],
    ["brow down", { brow_down: 1 }, false],
    ["smile + cheeks", { smile: 1, cheeks_raise: 1 }, false],
    ["frown", { frown: 1 }, false],
    ["jaw open", { jaw_open: 1 }, false],
    ["lips press", { lips_press: 1 }, false],
    ["squint L", { squint_left: 1 }, false],
    ["viseme oo", { viseme_oo: 1 }, false],
    ["viseme ee", { viseme_ee: 1 }, false],
  ];
  for (const sex of ["female", "male"] as const) {
    const f = morphed[sex];
    const open = paint(sex, { tone: 0.45 });
    const shut = paint(sex, { tone: 0.45, eyes: "closed" });
    const tiles = EX.map(([, w, closed]) => {
      const P = posed(f, w) as Float64Array;
      return renderTex(
        P,
        f.triangles,
        uvOf(f),
        closed ? shut : open,
        viewAt(15, 3),
        300,
        300,
        faceC(f),
        300 / 0.2,
      );
    });
    // the same at 2 m: a small head, as a game camera sees it
    const small = EX.map(([, w, closed]) => {
      const P = posed(f, w) as Float64Array;
      return renderTex(P, f.triangles, uvOf(f), closed ? shut : open, viewAt(15, 3), 150, 150, faceC(f), 150 / 0.32);
    });
    await save(
      `expressions-2m-${sex}`,
      [small.slice(0, 6), small.slice(6)],
      [EX.slice(0, 6).map(([nm]) => nm), EX.slice(6).map(([nm]) => nm)],
      `${sex} expressions, small (a head about 2 m away)`,
    );
    // the two people's faces, front and 3/4
    {
      const rowsP: Tile[][] = [];
      const labP: string[][] = [];
      for (const [who, w] of [["base", {}], ...Object.entries(PEOPLE[sex])] as [string, Record<string, number>][]) {
        const P = posed(f, w) as Float64Array;
        rowsP.push([0, 35, 90].map((a) => renderTex(P, f.triangles, uvOf(f), open, viewAt(a, a === 35 ? 8 : 0), 300, 300, faceC(f), 300 / 0.24)));
        labP.push(["front", "3/4", "profile"].map((v) => `${sex} ${who} ${v}`));
      }
      await save(`faces-people-${sex}`, rowsP, labP, `${sex}: the base and two people, faces from the morphs`);
    }
    await save(
      `expressions-${sex}`,
      [tiles.slice(0, 4), tiles.slice(4, 8), tiles.slice(8)],
      [0, 4, 8].map((k) => EX.slice(k, k + 4).map(([n]) => `${sex} ${n}`)),
      `${sex} expressions (morph weight 1)`,
    );
  }
}
fs.writeFileSync(path.join(ev, `skin-${tag}.log`), log.join("\n") + "\n");
console.log(log.join("\n"));
void posed;
void ({} as View);
