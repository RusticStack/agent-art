// P2.33b use run (not product code), from P2.32's whole.ts reduced to one part: the part-only
// build (build.ts KEEP=...) unwrapped onto one map, the detailed build baked onto the plain one
// when there is one, P2.32's look (dark plates, worn edges from the curvature, edge lines), and a
// round sheet: one row per camera (side, ob1, ob2), each row picture crop | textured | clay with
// the normal map, cut from renders through the three pictures' cameras (side: the traced scale;
// obliques: cameras solved from point pairs, as P2.31 and P2.32).
//
//   node docs/plans/3d-replan/handover/P2.33b/part.ts <list.json> <part> <name>
//
// list.json (private, outside the repository): { "high": dir, "plain"?: dir, "out": dir, "store":
// dir, "side": file, "ob1": file, "ob2": file, "boxes": { "<part>": { "side": [x, y, w, h], "ob1",
// "ob2" } } } (boxes in picture px). Env: MAP (map size, default 1024), TILE (render tile, default
// 2400; larger tiles do not line up with the crops), EXPO (exposure, default 1.5), RAYS (occlusion rays, default 12), PLAIN (the statements
// left out of the plain build, for the detail bake), MATS (JSON material overrides), EDGE (JSON:
// curv, soft, opacity, line, wear), WEAR_ON (a pattern of the bodies that get the worn edges), XLAYERS (JSON: extra surface layers), CROPH (crop height).
import fs from "node:fs";
import path from "node:path";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { Studio } = await import(S("look/sheet.ts"));
const { decode } = await import(S("backends/picture.ts"));
const D = await import(S("ref/depth.ts"));
const { texturedMesh } = await import(S("surface/look.ts"));
const { lookCameraOf } = await import(S("surface/guide.ts"));
const { bodyOf } = await import(S("surface/select.ts"));
const St = await import(S("surface/statements.ts"));
const { hardDoc } = await import(
  new URL("test/3d/surface/solids.ts", root).href
);
const { encodePNG } = await import(new URL("src/base/png.js", root).href);
const { createRequire } = await import("node:module");
const sharp = createRequire(import.meta.url)("sharp");

const [listFile, partName = "hinge", name = "r1"] = process.argv.slice(2);
const list = JSON.parse(fs.readFileSync(listFile!, "utf8"));
const env = process.env;
const now = () => performance.now();
const secs = (t0: number) => +((now() - t0) / 1000).toFixed(1);

const mpp = 0.0003259452411994785;
const O: [number, number] = [778, 260];
const px = (x: number, y: number, X = 0): [number, number, number] => [
  X,
  -(y - O[1]) * mpp,
  -(x - O[0]) * mpp,
];

// ---------------------------------------------------------------- materials (P2.32's look)
const materials: Record<string, any> = {
  plate: { colour: "#141719", roughness: 0.42, metallic: 0.35 },
  plate_light: { colour: "#1c2023", roughness: 0.4, metallic: 0.4 },
  metal: {
    colour: env.METAL ?? "#b9bdc2",
    roughness: Number(env.METALR ?? 0.22),
    metallic: 1,
  },
  metal_dark: { colour: "#5d6266", roughness: 0.35, metallic: 1 },
  black: { colour: "#0e0f10", roughness: 0.35, metallic: 0.5 },
  rubber: { colour: "#121314", roughness: 0.9, metallic: 0 },
  butt: { colour: "#171312", roughness: 0.9, metallic: 0 },
  fabric: { colour: "#3a1f1a", roughness: 0.95, metallic: 0 },
  brass: { colour: "#c0905a", roughness: 0.35, metallic: 1 },
  socket: { colour: "#101112", roughness: 0.5, metallic: 0.6 },
  shell: { colour: "#121416", roughness: 0.3, metallic: 0.3 },
  ...JSON.parse(env.MATS ?? "{}"),
};
// last wins: everything plate, then what reads otherwise; ASSIGN (JSON list) appends
const assign = [
  { id: "a_all", material: "plate", name: ["*"] },
  {
    id: "a_metal",
    material: "metal",
    region: [
      "hw_hinge_br",
      "hw_hinge_eye",
      "hw_hinge_loop",
      "h33_leaf",
      "h33_strip",
      "h33_outline",
      "h33_eye",
      "h33_loop",
      "h33_bolt_0",
      "h33_bolt_1",
      "h33_bolt_2",
    ],
  },
  { id: "a_black", material: "black", region: ["h33_knuckle", "h33_link"] },
  // P2.33d: the pad's shell a smoother black, its cushion the fabric, the bracket's hardware bright
  { id: "a_shell", material: "shell", region: ["p33_shell"] },
  { id: "a_fabric", material: "fabric", region: ["p33_cushion"] },
  {
    id: "a_p33metal",
    material: "metal",
    region: [
      "p33_latch_0",
      "p33_latch_1",
      "p33_screw_0",
      "p33_screw_1",
      "p33_screw_2",
      "p33_screw_3",
      "p33_bolt_0",
      "p33_bolt_1",
      "p33_csk_0",
      "p33_csk_1",
      "p33_cskp_0",
      "p33_cskp_1",
    ],
  },
  { id: "a_brass", material: "brass", region: ["h33_pin"] },
  {
    id: "a_sock",
    material: "socket",
    name: ["hw_*:socket_*", "hw_*_seat.*", "h33_*:socket_*", "h33_eye_hole*"],
  },
  // the turned bolts' faces by profile segment: 5 counterbore floor, 6 to 8 the head, 9 and 10
  // the socket; the eye's hole (6, 7)
  {
    id: "a_head",
    material: "metal_dark",
    name: ["h33_bolt_*:side.6", "h33_bolt_*:side.7", "h33_bolt_*:side.8"],
  },
  {
    id: "a_bsock",
    material: "socket",
    name: [
      "h33_bolt_*:side.5",
      "h33_bolt_*:side.9",
      "h33_bolt_*:side.10",
      "h33_eye:side.6",
      "h33_eye:side.7",
    ],
  },
  ...JSON.parse(env.ASSIGN ?? "[]"),
];

type RM = {
  positions: Float64Array;
  triangles: Uint32Array;
  region: Uint32Array;
  regions: { name: string }[];
  hardEdges: Uint32Array;
};
const load = (dir: string) => {
  const j = JSON.parse(fs.readFileSync(path.join(dir, "weapon.json"), "utf8"));
  const mesh: RM = {
    positions: new Float64Array(j.positions),
    triangles: new Uint32Array(j.triangles),
    region: new Uint32Array(j.region),
    regions: j.regions,
    hardEdges: new Uint32Array(j.hardEdges ?? []),
  };
  const ops = JSON.parse(
    fs.readFileSync(path.join(dir, "recipe.json"), "utf8"),
  );
  return { mesh, ops };
};
const docOf = (ops: any[]) =>
  hardDoc(
    "weapon",
    ops.map((o: any) => [o.id, o.kind, o.stage, o.params, o.inputs]),
  );

const T0 = now();
const high = load(list.high);
const plain = list.plain && fs.existsSync(list.plain) ? load(list.plain) : null;
const low = plain ?? high;
const docLow = docOf(low.ops);
const owners = St.surfaceParts(docLow, low.mesh as never).strips.owners;

// ---------------------------------------------------------------- the surface, one map
const sidePic = await decode(list.side);
let doc: any = {
  ...(plain ? docOf(high.ops) : docLow),
  references: {
    pictures: [
      {
        name: "side",
        file: list.side,
        view: "left",
        mirrored: false,
        kind: "photo",
        size_px: [sidePic.width, sidePic.height],
        scale: { from: [0, 0], to: [1, 0], metres: mpp, metres_per_px: mpp },
        origin_px: O,
      },
    ],
    outlines: [],
  },
};
const MAP = Number(env.MAP ?? 1024);
doc = St.setUnwrap(
  doc,
  { size: MAP, maxSize: MAP },
  { occlusion: { rays: Number(env.RAYS ?? 12) } },
).doc;
const present = new Set<string>();
const bodies = new Set<string>();
for (let t = 0; t < low.mesh.region.length; t++) {
  const n = low.mesh.regions[low.mesh.region[t]!]!.name;
  const op = n.split(":")[0]!;
  present.add(op);
  present.add(op.replace(/\.\d+$/, ""));
  const b = bodyOf(n, owners);
  present.add(b);
  bodies.add(b);
}
const kept = assign
  .map((a: any) => {
    const b = { ...a };
    for (const k of ["region", "body"])
      if (b[k]) {
        b[k] = (b[k] as string[]).filter((x) => present.has(x));
        if (!b[k].length) return null;
      }
    return b;
  })
  .filter(Boolean);
doc = St.assign(doc, kept as never, materials).doc;
if (plain) {
  doc = St.setDetail(doc, {
    features: (env.PLAIN ?? "").split(",").filter(Boolean),
    cage_mm: Number(env.CAGE ?? 3),
    occlusion: { rays: Number(env.RAYS ?? 12) },
  }).doc;
  doc = St.addLayers(doc, [
    { id: "detail", kind: "baked", baked: { normal: true, occlusion: 1 } },
  ] as never).doc;
}
const E = JSON.parse(env.EDGE ?? "{}");
const soft = new Set(["butt_pad", "pad_face", "p33_cushion"]);
doc = St.addLayers(doc, [
  {
    id: "edge_wear",
    kind: "fill",
    on: {
      body: [...bodies].filter(
        (b) =>
          !soft.has(b) && (!env.WEAR_ON || new RegExp(env.WEAR_ON).test(b)),
      ),
    },
    mask: [{ curvature: E.curv ?? [0.6, 1], soft: E.soft ?? 0.1 }],
    colour: E.colour ?? "#8d959a",
    roughness: 0.3,
    metallic: 0.85,
    opacity: E.opacity ?? 0.6,
  },
  {
    id: "lines",
    kind: "edges",
    edges: {
      convex: { width_mm: 0.5, strength: E.line ?? 0.25 },
      concave: { width_mm: 0.5, strength: 0.5 },
      ...(present.has("butt_pad")
        ? { by: [{ material: "butt", convex: false }] }
        : {}),
      // P2.33d: no drawn lines on the pad's soft shell and fabric (its folds are a pillow's steps)
      ...(present.has("p33_shell")
        ? {
            by: [
              { material: "shell", convex: false, concave: false },
              { material: "fabric", convex: false, concave: false },
            ],
          }
        : {}),
    },
  },
  {
    id: "worn",
    kind: "wear",
    wear: {
      strength: E.wear ?? 0.35,
      scuffs: { width_mm: 1.2, scale_mm: 3 },
      smudges: { scale_mm: 40 },
    },
  },
  // P2.33d: the cushion's fabric a fine perforated mesh (a knurl in the normal map)
  ...(present.has("p33_cushion")
    ? [
        {
          id: "p33_mesh",
          kind: "pattern",
          on: { body: ["p33_cushion"] },
          colour: env.FAB1 ?? "#3a1f1a",
          roughness: 0.92,
          pattern: {
            type: "knurl",
            scale_mm: Number(env.FABMM ?? 0.9),
            depth_mm: 0.15,
            colour2: env.FAB2 ?? "#0c0707",
            along: { direction: [0, 1, 0] },
          },
        },
      ]
    : []),
  ...JSON.parse(env.XLAYERS ?? "[]"),
] as never).doc;
const cache = new St.SurfaceCache({ disk: path.join(list.store, "surface") });
const tE = now();
const r = St.evaluateSurface(
  doc,
  low.mesh as never,
  {
    origin_px: { side: O },
    ...(plain ? { high: high.mesh as never } : {}),
  } as never,
  cache,
);
console.log(
  `${low.mesh.region.length} triangles plain${plain ? `, ${high.mesh.region.length} detailed` : " (no plain build)"}; map ${r.maps.size} px at ${Math.round(r.layout.density)} texels/m (${(r.layout.density / 1000).toFixed(2)} per mm); evaluate ${secs(tE)} s`,
);
console.log(
  r.reply
    .split("\n")
    .slice(0, Number(env.REPLY ?? 16))
    .map((l: string) => `  ${l.slice(0, 700)}`)
    .join("\n"),
);
const outDir = path.join(list.out, partName);
fs.mkdirSync(outDir, { recursive: true });
if (env.MAPS)
  for (const k of ["baseColor", "normal"] as const)
    if (r.maps[k])
      fs.writeFileSync(
        path.join(outDir, `${name}-${k}.png`),
        encodePNG(r.maps.size, r.maps.size, r.maps[k]),
      );
const tm = texturedMesh(low.mesh as never, r.layout as never, r.maps as never, {
  occlusion: Number(env.OCC ?? 0.6),
});

// ---------------------------------------------------------------- cameras (P2.31's pairs)
const keys: Record<string, [number, number, number]> = {
  side: [0.45, 0.75, 0.45],
  ob1: [-0.2, 0.9, 0.35],
  ob2: [0.35, 0.8, 0.5],
};
type V2 = [number, number];
type Pair = [string, V2, V2, string, number];
const ob1Pairs: Pair[] = [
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
];
const ob2Pairs: Pair[] = [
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
];
const rgbaPng = async (file: string, nm: string) => {
  const p = await decode(file);
  const d = new Uint8ClampedArray(p.width * p.height * 4);
  for (let i = 0; i < p.width * p.height; i++) {
    for (let c = 0; c < 3; c++)
      d[i * 4 + c] = p.data[i * p.channels + Math.min(c, p.channels - 1)];
    d[i * 4 + 3] = 255;
  }
  const f = path.join(list.out, `${nm}-rgba.png`);
  if (!fs.existsSync(f)) fs.writeFileSync(f, encodePNG(p.width, p.height, d));
  return { file: f, W: p.width, H: p.height };
};
const cameraOf = async (k: "ob1" | "ob2") => {
  const ref = await rgbaPng(list[k], k);
  const pairs = k === "ob1" ? ob1Pairs : ob2Pairs;
  const c = D.solvePointCamera(
    pairs.map(([nm, s, g, grp, x]) => ({
      name: nm,
      model: px(s[0], s[1], x),
      picture: [g[0], g[1]],
      ...(grp ? { free: grp } : {}),
    })),
    ref.W,
    ref.H,
    { fov: [10, 60] },
  );
  const lc = lookCameraOf(c.basis, ref.W, ref.H, 0.4);
  return {
    W: ref.W,
    file: ref.file,
    view: {
      camera: {
        fov: lc.fov,
        matrix: lc.matrix,
        projection: lc.projection,
        aspect: lc.aspect,
      },
      name: k,
    },
  };
};
const cams = { ob1: await cameraOf("ob1"), ob2: await cameraOf("ob2") };
const look = { exposure: Number(env.EXPO ?? 1.5) };

// ---------------------------------------------------------------- the round sheet
const studio = new Studio();
const TILE = Number(env.TILE ?? 2400);
const CH = Number(env.CROPH ?? 520);
const box = list.boxes[partName] as Record<string, number[]>;
const tS = now();
const rows: Buffer[][] = [];
for (const k of ["side", "ob1", "ob2"] as const) {
  const cam = k === "side" ? null : cams[k];
  const reference = cam
    ? { file: cam.file, view: cam.view, overlay: false }
    : { file: list.side, view: "left", mpp, origin: O, overlay: false };
  const W = cam ? cam.W : sidePic.width;
  const c = box[k]!;
  const opts = {
    tile: TILE,
    edges: false,
    light: { key: keys[k], space: "world" },
    views: [],
    reference,
    ...look,
  };
  const tex = await studio.sheet(tm, { mode: "textured", ...opts } as never);
  const clay = await studio.sheet(tm, {
    mode: "clay",
    detail: !!r.maps.normal,
    ...opts,
  } as never);
  const cut = (png: Uint8Array, ti: any) => {
    const f = ti.w / W;
    return sharp(Buffer.from(png))
      .extract({
        left: ti.x + Math.round(c[0]! * f),
        top: ti.y + Math.round(c[1]! * f),
        width: Math.round(c[2]! * f),
        height: Math.round(c[3]! * f),
      })
      .resize({ height: CH })
      .png()
      .toBuffer();
  };
  const tt = (tex as any).tiles,
    ct = (clay as any).tiles;
  rows.push([
    await cut(tex.png, tt[0]),
    await cut(tex.png, tt[tt.length > 1 ? 1 : 0]),
    await cut(clay.png, ct[ct.length > 1 ? 1 : 0]),
  ]);
}
const comp: any[] = [];
let y = 0,
  Wd = 0;
for (const row of rows) {
  let x = 0;
  for (const b of row) {
    comp.push({ input: b, left: x, top: y });
    x += ((await sharp(b).metadata()).width as number) + 6;
  }
  Wd = Math.max(Wd, x);
  y += CH + 6;
}
const f = path.join(outDir, `${name}.png`);
await sharp({
  create: { width: Wd, height: y, channels: 3, background: "#101010" },
})
  .composite(comp)
  .png()
  .toFile(f);
console.log(
  `${f}: rows side / ob1 / ob2, picture | textured | clay; sheets ${secs(tS)} s`,
);
console.log(`total ${secs(T0)} s`);
await studio.close();
process.exit(0);
