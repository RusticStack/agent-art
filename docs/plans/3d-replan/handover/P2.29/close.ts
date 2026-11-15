// P2.29 use run (not product code): close-up sheets of a built weapon mesh.
// 1. `closeups` on the side picture (flat left view, its scale and origin, its outline mask), the
//    crops given as extra boxes, parts off.
// 2. For each oblique picture (no camera solved): the model rendered from a hand-chosen angle, its
//    crop box from the side crop's metres, set beside the picture's crop by hand: picture | clay |
//    colour.
//   node docs/plans/3d-replan/handover/P2.29/close.ts <config.json> <weapon.json> <out> [crop,crop]
// The config is private (picture paths): { side: { file, mpp, origin, outline }, crops: [{ name,
// box }], obliques: [{ name, file, view: "az:el", boxes: { <crop>: box } }], colours: { <colour>:
// [region prefix, ...] } }. Boxes are picture px [x, y, w, h].
import fs from "node:fs";
import { createRequire } from "node:module";
import { closeups } from "../../../../../src/core3d/compare/closeups.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
const require = createRequire(import.meta.url);
const sharp = require("sharp");

type Box = [number, number, number, number];
const [cfgFile, meshFile, out, only] = process.argv.slice(2);
if (!out)
  throw new Error("usage: close.ts <config> <weapon.json> <out> [crops]");
const cfg = JSON.parse(fs.readFileSync(cfgFile!, "utf8")) as {
  side: {
    file: string;
    mpp: number;
    origin: [number, number];
    outline?: string;
  };
  crops: { name: string; box: Box }[];
  obliques: {
    name: string;
    file: string;
    view: string;
    boxes: Record<string, Box>;
  }[];
  colours: Record<string, { colour: string; prefixes: string[] }>;
};
const want = (n: string) => !only || only.split(",").includes(n);
const t0 = Date.now();
const j = JSON.parse(fs.readFileSync(meshFile!, "utf8"));
const rm = {
  positions: Float64Array.from(j.positions),
  triangles: Uint32Array.from(j.triangles),
  region: Uint32Array.from(j.region),
  regions: j.regions,
  hardEdges: Uint32Array.from(j.hardEdges ?? []),
};
const names: string[] = rm.regions.map((r: { name: string }) => r.name);
// a finish face `fin:chamfer.<a>|<b>` reads as its first face <a>
const key = (n: string) =>
  n.startsWith("fin:")
    ? n
        .slice(4)
        .replace(/^[a-z_]+\./, "")
        .split("|")[0]!
    : n;
const hit = (n: string, p: string) =>
  n === p ||
  n.startsWith(`${p}:`) ||
  n.startsWith(`${p}#`) ||
  n.startsWith(`${p}.`) ||
  (p.includes(":") && n.startsWith(p)) ||
  (p.endsWith("_") && n.startsWith(p));
const rgb = (h: string) =>
  [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const regionColour = names.map((n) => {
  let best: [number[], number] | null = null;
  for (const c of Object.values(cfg.colours))
    for (const p of c.prefixes)
      if (hit(key(n), p) && (!best || best[1] < p.length))
        best = [rgb(c.colour), p.length];
  return best ? best[0] : [0.6, 0.6, 0.6];
});
const clay = fromRegionMesh(rm, "clay");
const colour = fromRegionMesh(rm, "clay");
const fc = new Float32Array((rm.triangles.length / 3) * 3);
for (let t = 0; t < rm.region.length; t++)
  fc.set(regionColour[rm.region[t]!]!, t * 3);
colour.faceColors = fc;
console.log(
  `mesh read: ${rm.region.length} triangles, ${names.length} regions, ${((Date.now() - t0) / 1000).toFixed(1)} s`,
);

const crops = cfg.crops.filter((c) => want(c.name));
const studio = new Studio();
const r = await closeups(
  { clay, colour },
  {
    asset: "the compact weapon",
    pictures: [
      {
        name: "side",
        file: cfg.side.file,
        camera: { view: "left", mpp: cfg.side.mpp, origin: cfg.side.origin },
        ...(cfg.side.outline ? { outline: cfg.side.outline } : {}),
        extra: crops,
        grid: [1, 1],
      },
    ],
    out,
    parts: false,
    studio,
  },
);
console.log(r.lines.join("\n"));

// obliques: the side crop's box in metres, the model through a hand-chosen angle
const { mpp, origin } = cfg.side;
const Y = (y: number) => -(y - origin[1]) * mpp;
const Z = (x: number) => -(x - origin[0]) * mpp;
const tileOf = async (
  s: {
    png: Uint8Array;
    tiles: { name: string; x: number; y: number; w: number; h: number }[];
  },
  name: string,
) => {
  const t = s.tiles.find((x) => x.name === name);
  return t
    ? await sharp(Buffer.from(s.png))
        .extract({ left: t.x, top: t.y, width: t.w, height: t.h })
        .toBuffer()
    : Buffer.from(s.png);
};
const H = 460;
for (const o of cfg.obliques) {
  fs.mkdirSync(`${out}/${o.name}`, { recursive: true });
  const [az, el] = o.view.split(":");
  for (const c of crops) {
    const pb = o.boxes[c.name];
    if (!pb) continue;
    const [bx, by, bw, bh] = c.box;
    const box = [
      [-0.04, Y(by + bh), Z(bx + bw)],
      [0.04, Y(by), Z(bx)],
    ];
    const panels: Buffer[] = [
      await sharp(o.file)
        .extract({ left: pb[0], top: pb[1], width: pb[2], height: pb[3] })
        .resize({ height: H })
        .png()
        .toBuffer(),
    ];
    for (const [m, mode] of [
      [clay, { mode: "clay", edges: "feature" }],
      [colour, { mode: "colors", edges: false }],
    ] as const) {
      const s = await studio.sheet(
        m as never,
        {
          tile: 700,
          views: [o.view],
          close: { box, margin: 0.05 },
          ...mode,
        } as never,
      );
      panels.push(
        await sharp(await tileOf(s as never, `az${az}_el${el}`))
          .resize({ height: H })
          .png()
          .toBuffer(),
      );
    }
    const ws = await Promise.all(
      panels.map(async (b) => (await sharp(b).metadata()).width as number),
    );
    let x = 0;
    const comp = panels.map((b, i) => {
      const e = { input: b, left: x, top: 0 };
      x += ws[i]! + 4;
      return e;
    });
    const f = `${out}/${o.name}/${c.name}.png`;
    await sharp({
      create: { width: x, height: H, channels: 3, background: "#101010" },
    })
      .composite(comp)
      .png()
      .toFile(f);
    console.log(`${f}: ${o.name} picture crop | clay | colour, view ${o.view}`);
  }
}
await studio.close();
console.log(`whole run ${((Date.now() - t0) / 1000).toFixed(1)} s`);
process.exit(0);
