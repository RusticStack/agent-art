// P4.11 generated proof: a block with a rounded front carrying fourteen slanted cut grooves, two
// socket bolts in counterbores and a raised border. One document; `surface.detail` names the
// grooves, the border and the bolts as detail; the plain build drops them (`plainDoc`). The
// detailed build is baked onto the plain one at 4 and 8 texels per mm. Three-column sheets
// (detailed geometry | plain with baked maps | difference) from the side and two oblique views.
//   node docs/plans/3d-replan/handover/P4.11/generated-proof.ts <out dir>
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { writePanels } from "../../../../../src/core3d/compare/closeups-raster.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type {
  AssetDoc,
  JsonObject,
} from "../../../../../src/core3d/doc/index.ts";
import {
  HardBuilder,
  buildReply,
} from "../../../../../src/core3d/hard/build.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { partMesh } from "../../../../../src/core3d/place/geometry.ts";
import { decodePNG } from "../../../../../src/base/png.js";
import { bake } from "../../../../../src/core3d/surface/bake.ts";
import { bakeDetail } from "../../../../../src/core3d/surface/detail.ts";
import { plainDoc } from "../../../../../src/core3d/surface/detail-doc.ts";
import { compose } from "../../../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../../../src/core3d/surface/look.ts";
import {
  unwrap,
  unwrapLine,
} from "../../../../../src/core3d/surface/unwrap.ts";

const out = process.argv[2] ?? "proof-out";
fs.mkdirSync(out, { recursive: true });
const log: string[] = [];
const say = (s: string) => {
  console.log(s);
  log.push(s);
};
const cad = await loadCad();

type Step = { id: string; kind: string; inputs?: string[]; params: object };
const W = 0.03; // the block's width across (x); left face at x = +W/2
const steps: Step[] = [
  {
    id: "blk",
    kind: "profile",
    params: {
      plane: "left",
      width: W,
      outline: {
        start: [0, 0],
        segments: [
          { to: [0.06, 0], name: "top" },
          { to: [0.06, -0.05], name: "back" },
          { to: [0, -0.05], name: "low" },
          { to: [0, 0], name: "front" },
        ],
      },
      // the front rounded across: the sides roll into it
      across: { pillow: { edge: 0.014, reach: 0.01 } },
      ridges: {
        on: "both",
        along: ["front"],
        count: 14,
        width: 0.0016,
        height: 0.015,
        length: 0.0025,
        lean: 30,
        margin: 0.004,
        cut: true,
      },
      band: { along: ["top", "back"], width: 0.003, raise: 0.0008, on: "both" },
    },
  },
  {
    id: "bolts",
    kind: "fastener",
    inputs: ["blk"],
    params: {
      face: "blk:side_left",
      kind: "socket",
      d: 0.004,
      head_h: 0.0024,
      seat: "counterbore",
      at: [
        [W / 2, -0.025, -0.03],
        [W / 2, -0.025, -0.045],
      ],
    },
  },
];
const docOf = (s: Step[]): AssetDoc =>
  addOps(
    createDoc({ name: "detail-block", solids: [{ name: "w", kind: "exact" }] })
      .doc,
    s.map((x) => ({
      id: x.id,
      kind: x.kind,
      solid: "w",
      stage: (x.kind === "profile" ? "form" : "features") as never,
      params: x.params as JsonObject,
      inputs: x.inputs ?? [],
      names: [],
    })),
  ).doc;

async function build(doc: AssetDoc, last: string, label: string) {
  const t = performance.now();
  const b = new HardBuilder(cad);
  const r = await b.build(doc);
  if (!r.ok || r.refusals.some((q) => q.class !== "caution"))
    throw new Error(buildReply(r).join("\n"));
  const m = partMesh(cad, r.results.get(last) as Part, 0.0001);
  b.dispose();
  const s = (performance.now() - t) / 1000;
  say(
    `${label}: ${m.triangles.length / 3} triangles, ${m.regions.length} regions, built in ${s.toFixed(1)} s`,
  );
  return m;
}

const detailed = docOf(steps);
const plain = plainDoc(detailed, ["blk.ridges", "blk.band", "bolts"]);
say(plain.text);
const high = await build(
  detailed,
  "bolts",
  "detailed build (grooves, border, bolts as geometry)",
);
const low = await build(plain.doc, "blk", "plain build");

const BASE: LayerSpec[] = [
  { id: "paint", kind: "fill", colour: "#7d838a", roughness: 0.55 },
];
const METAL = { colour: "#b8bcc2", roughness: 0.3, metallic: 1 } as const;

function textured(
  mesh: RegionMesh,
  density: number,
  layers: LayerSpec[],
  ctx: Parameters<typeof compose>[4] = {},
) {
  const t = performance.now();
  const l = unwrap(mesh, { density, maxSize: 2048 });
  const b = bake(mesh, l, { occlusion: { rays: 16 } });
  const tu = (performance.now() - t) / 1000;
  return { l, b, tu, make: (c = ctx) => compose(mesh, l, b, layers, c) };
}

// the detailed build textured plainly (its bolts metal): the geometry's own look
const G = textured(high, 4000, [
  ...BASE,
  { id: "bolts", kind: "fill", on: { region: "bolts" }, ...METAL },
]);
say(`G: ${unwrapLine(G.l)}; unwrap and bake ${G.tu.toFixed(1)} s`);
const gMaps = G.make();
const gMesh = texturedMesh(high, G.l, gMaps, { occlusion: 0.6 });

const studio = new Studio();
const VIEWS: { name: string; view: string }[] = [
  { name: "side", view: "left" },
  { name: "oblique1", view: "50:20" },
  { name: "oblique2", view: "20:-12" },
];
const MPP = 0.00008;
const TILE = 900;
const shot = async (m: Parameters<Studio["sheet"]>[0], view: string) => {
  const s = await studio.sheet(m, {
    mode: "textured",
    views: [view],
    tile: TILE,
    edges: false,
    scale: MPP,
    light: { key: "upper_front_left" },
  });
  const d = decodePNG(Buffer.from(s.png));
  const t = s.tiles[0];
  const rgb = new Uint8Array(t.w * t.h * 3);
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      const i = ((t.y + y) * d.width + t.x + x) * 4;
      rgb.set([d.data[i], d.data[i + 1], d.data[i + 2]], (y * t.w + x) * 3);
    }
  return { rgb, w: t.w, h: t.h, line: s.detail };
};

for (const perMm of [4, 8]) {
  const T = textured(low, perMm * 1000, [
    ...BASE,
    { id: "detail", kind: "baked" },
    {
      id: "bolts",
      kind: "fill",
      mask: { baked: { region: "bolts" } },
      ...METAL,
    },
  ]);
  say(
    `T at ${perMm} per mm: ${unwrapLine(T.l)}; unwrap and bake ${T.tu.toFixed(1)} s`,
  );
  const d = bakeDetail(low, high, {
    layout: T.l,
    cage_mm: 5,
    occlusion: { rays: 16 },
  });
  say(d.text);
  const maps = T.make({ detail: d });
  say(maps.effects.find((e) => e.startsWith("baked detail")) ?? "");
  const tMesh = texturedMesh(low, T.l, maps, { occlusion: 0.6 });
  for (const v of VIEWS) {
    const t0 = performance.now();
    const a = await shot(gMesh, v.view);
    const b = await shot(tMesh, v.view);
    const diff = new Uint8Array(a.rgb.length);
    let sum = 0,
      n = 0;
    for (let i = 0; i < a.rgb.length; i += 3) {
      const la =
        0.2126 * a.rgb[i] + 0.7152 * a.rgb[i + 1] + 0.0722 * a.rgb[i + 2];
      const lb =
        0.2126 * b.rgb[i] + 0.7152 * b.rgb[i + 1] + 0.0722 * b.rgb[i + 2];
      const dd = Math.min(255, Math.abs(la - lb) * 3);
      if (Math.abs(la - lb) > 2) ((sum += Math.abs(la - lb)), n++);
      diff[i] = dd;
      diff[i + 1] = dd * 0.6;
      diff[i + 2] = dd * 0.2;
    }
    const file = path.join(out, `${v.name}-${perMm}mm.png`);
    await writePanels(
      [
        {
          rgb: a.rgb,
          caption: `detailed geometry (${high.triangles.length / 3} triangles)`,
        },
        {
          rgb: b.rgb,
          caption: `plain + baked maps (${low.triangles.length / 3} triangles, ${perMm} texels/mm)`,
        },
        { rgb: diff, caption: "difference (luminance x 3)" },
      ],
      a.w,
      a.h,
      [
        `the generated block, view ${v.view}, ${perMm} texels per mm (map ${T.l.size} px)`,
        `difference: ${n} px differ by more than 2 levels, mean ${(sum / Math.max(1, n)).toFixed(1)} levels on them`,
        b.line ?? "",
      ],
      [],
      file,
    );
    say(
      `${file}: ${n} px differ, mean ${(sum / Math.max(1, n)).toFixed(1)}; renders ${((performance.now() - t0) / 1000).toFixed(1)} s`,
    );
  }
}
await studio.close();
fs.writeFileSync(path.join(out, "log.txt"), log.join("\n") + "\n");
process.exit(0);
