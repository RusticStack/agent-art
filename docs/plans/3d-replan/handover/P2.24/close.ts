// P2.24: close-ups of the compact weapon's mesh (no surface: shaded grey, feature edges), each
// beside the same region of each picture: the flat side picture at its scale and origin, the two
// perspective pictures through cameras solved from point pairs (the pairs of P2.21's surface
// script). Several meshes are drawn one above the other (before, after). No picture is named
// here: the paths come from a list file outside the repository.
//   node docs/plans/3d-replan/handover/P2.24/close.ts <list.json> <out dir> <a weapon.json>[,<b>...] [regions]
// list.json: { "side": file, "grey": file, "flat": file }. regions: comma list of the names below
// (default all). REGIONS='[["name", x0, y0, x1, y1], ...]' (side picture px) replaces the list.
// PICS=side,grey,flat picks the pictures.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { decode } from "../../../../../src/core3d/backends/picture.ts";
import { solvePointCamera } from "../../../../../src/core3d/ref/depth.ts";
import { decalPictureClose } from "../../../../../src/core3d/surface/decal.ts";
import { encodePNG } from "../../../../../src/base/png.js";

const sharp = createRequire(import.meta.url)("sharp");
const [listFile, out, meshArg, onlyArg] = process.argv.slice(2);
if (!meshArg) {
  console.log(
    "usage: close.ts <list.json> <out> <weapon.json>[,...] [regions]",
  );
  process.exit(2);
}
const list = JSON.parse(fs.readFileSync(listFile!, "utf8"));
fs.mkdirSync(out!, { recursive: true });
const mpp = 0.0003259452411994785;
const O: [number, number] = [778, 260];
const px = (x: number, y: number, X = 0): [number, number, number] => [
  X,
  -(y - O[1]) * mpp,
  -(x - O[0]) * mpp,
];
type Pair = [string, [number, number], [number, number], string, number];
// side picture px, the same point in the other picture, a group, X across (metres)
const PAIRS: Record<string, Pair[]> = {
  grey: [
    ["rod_front", [1218, 232], [1018, 890], "", 0],
    ["rod_rear", [1320, 232], [1105, 957], "", 0],
    ["frame_a", [1321, 322.5], [1042.5, 1010], "frame", 0.011],
    ["frame_f", [1377.5, 470], [975, 1164], "frame", 0.011],
    ["upr_b", [1415, 322.5], [1120, 1099], "upright", 0.012],
    ["upr_d", [1415, 422.5], [1045, 1170], "upright", 0.012],
    ["padb_c", [1451.5, 322.5], [1148.5, 1120], "pad_bracket", 0.015],
    ["padb_e", [1451.5, 422.5], [1075, 1191], "pad_bracket", 0.015],
    ["grip_g1", [915, 596], [540, 929], "grip", 0.016],
    ["foot_g2", [996.5, 611.5], [582.5, 997.5], "foot", 0.015],
    ["toe_pin", [879, 704], [440, 984], "foot", 0.015],
    ["rx_g4", [763.5, 460], [542.5, 750], "lower", 0.015],
    ["hous_f", [573, 53], [703, 403], "housing", 0.02],
    ["fg_low", [391, 664], [172, 668], "foregrip", 0.011],
    ["fg_pin", [480, 646], [238, 703], "fg_pin", 0.012],
  ],
  flat: [
    ["rod_front", [1218, 232], [1136, 471], "", 0],
    ["rod_rear", [1320, 232], [1206, 499], "", 0],
    ["frame_a", [1321, 322.5], [1173, 574], "frame", 0.011],
    ["frame_f", [1377.5, 470], [1159, 724], "frame", 0.011],
    ["upr_b", [1415, 322.5], [1272, 627], "upright", 0.012],
    ["upr_d", [1415, 422.5], [1227, 708], "upright", 0.012],
    ["padb_c", [1451.5, 322.5], [1298, 634], "pad_bracket", 0.015],
    ["padb_e", [1451.5, 422.5], [1253, 718], "pad_bracket", 0.015],
    ["grip_g1", [915, 596], [739, 655], "grip", 0.016],
    ["foot_g2", [996.5, 611.5], [793, 699], "foot", 0.015],
    ["toe_pin", [879, 704], [675, 730], "foot", 0.015],
    ["rx_g4", [763.5, 460], [706, 512], "lower", 0.015],
    ["hous_f", [573, 53], [761, 193], "housing", 0.02],
    ["fg_low", [391, 664], [407, 555], "foregrip", 0.011],
    ["fg_pin", [480, 646], [461, 565], "fg_pin", 0.012],
  ],
};
// the items of the brief, by the side picture's px box
const REG: [string, number, number, number, number][] = JSON.parse(
  process.env.REGIONS ??
    JSON.stringify([
      ["1-pad", 1400, 190, 1568, 510],
      ["2-housing", 150, 0, 1200, 330],
      ["3-muzzle", 0, 180, 220, 300],
      ["4-guard", 560, 370, 790, 530],
      ["5-upright", 1290, 240, 1470, 540],
      ["6-tube", 0, 340, 180, 460],
      ["7-m8", 190, 425, 420, 490],
      ["8-foregrip", 140, 420, 530, 760],
      ["9-cable", 680, 250, 1180, 420],
    ]),
);
const only = onlyArg ? new Set(onlyArg.split(",")) : null;
const keys: Record<string, [number, number, number]> = {
  side: [0.45, 0.75, 0.45],
  grey: [-0.2, 0.9, 0.35],
  flat: [0.35, 0.8, 0.5],
};
const rgbaPng = async (file: string, name: string) => {
  const p = await decode(file);
  const d = new Uint8ClampedArray(p.width * p.height * 4);
  for (let i = 0; i < p.width * p.height; i++) {
    for (let c = 0; c < 3; c++)
      d[i * 4 + c] = p.data[i * p.channels + Math.min(c, p.channels - 1)]!;
    d[i * 4 + 3] = 255;
  }
  const f = path.join(out!, `${name}-rgba.png`);
  fs.writeFileSync(f, encodePNG(p.width, p.height, d));
  return { file: f, W: p.width, H: p.height };
};
const pics = (process.env.PICS ?? "side,grey,flat").split(",");
const sideP = await decode(list.side);
const cams: [string, any, { file: string; width: number; height: number }][] =
  [];
if (pics.includes("side"))
  cams.push([
    "side",
    { view: "left", mpp, origin_px: O },
    { file: list.side, width: sideP.width, height: sideP.height },
  ]);
for (const k of ["grey", "flat"]) {
  if (!pics.includes(k)) continue;
  const ref = await rgbaPng(list[k], k);
  const c = solvePointCamera(
    PAIRS[k]!.map(([name, s, g, grp, x]) => ({
      name,
      model: px(s[0], s[1], x),
      picture: [g[0], g[1]] as [number, number],
      ...(grp ? { free: grp } : {}),
    })),
    ref.W,
    ref.H,
    { fov: [10, 60] },
  );
  console.log(`${k} camera: ${c.lines[0]}`);
  cams.push([
    k,
    { basis: c.basis },
    { file: ref.file, width: ref.W, height: ref.H },
  ]);
}
const studio = new Studio();
const meshes = [];
for (const f of meshArg.split(",")) meshes.push(await studio.readMesh(f));
for (const [name, x0, y0, x1, y1] of REG) {
  if (only && !only.has(name) && !only.has(name.split("-")[0]!)) continue;
  const a = px(x0, y0);
  const b = px(x1, y1);
  const box = [
    [-0.025, Math.min(a[1], b[1]), Math.min(a[2], b[2])],
    [0.025, Math.max(a[1], b[1]), Math.max(a[2], b[2])],
  ];
  for (const [k, cam, pic] of cams) {
    const c = decalPictureClose([{ id: name, box } as any], cam, pic, {
      aspect: (x1 - x0) / (y1 - y0) > 1.6 ? 2.4 : 1.2,
      name,
      pad: 0,
      margin: 0.05,
    });
    const bufs: Buffer[] = [];
    for (const m of meshes) {
      const s = await studio.sheet(m, {
        tile: 700,
        edges: "feature",
        light: { key: keys[k], space: "world" },
        views: [],
        reference: c.reference,
      });
      bufs.push(Buffer.from(s.png));
    }
    const W = 1600;
    const parts = await Promise.all(
      bufs.map((b) => sharp(b).resize({ width: W }).png().toBuffer()),
    );
    const hs = await Promise.all(
      parts.map(async (p) => (await sharp(p).metadata()).height as number),
    );
    const H = hs.reduce((s, h) => s + h + 6, 0);
    const file = path.join(out!, `close-${name}-${k}.png`);
    let top = 0;
    await sharp({
      create: { width: W, height: H, channels: 3, background: "#fff" },
    })
      .composite(
        parts.map((p, i) => {
          const o = { input: p, left: 0, top };
          top += hs[i]! + 6;
          return o;
        }),
      )
      .png()
      .toFile(file);
    console.log(
      `${file} (crop ${c.crop.map((v) => Math.round(v)).join(",")} px)`,
    );
  }
}
await studio.close();
process.exit(0);
