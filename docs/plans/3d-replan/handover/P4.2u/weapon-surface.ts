// The compact weapon's surface, written as an agent would with the surface statements.
// No picture is named here: picture paths and the state folder come from a list file outside the
// repository. Outputs (sheets with the pictures on them) go to the list's private out folder.
//
//   node docs/plans/3d-replan/handover/P4.2u/weapon-surface.ts <list.json> [sheets]
//
// list.json: { "state": dir with weapon.json + recipe.json, "out": dir,
//              "side": file, "grey": file, "flat": file, "look": file }
// sheets: comma list of eight, side, grey, flat, look, close, uv (default all)
import fs from "node:fs";
import path from "node:path";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { Studio, sheetLine } = await import(S("look/sheet.ts"));
const { decode } = await import(S("backends/picture.ts"));
const D = await import(S("ref/depth.ts"));
const { texturedMesh } = await import(S("surface/look.ts"));
const { uvSheet } = await import(S("surface/sheet.ts"));
const { lookCameraOf } = await import(S("surface/guide.ts"));
const { bodyOwners, bodyOf } = await import(S("surface/select.ts"));
const St = await import(S("surface/statements.ts"));
const { hardDoc } = await import(
  new URL("test/3d/surface/solids.ts", root).href
);
const { encodePNG } = await import(new URL("src/base/png.js", root).href);

const list = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const want = new Set(
  (process.argv[3] ?? "eight,side,grey,flat,look,close,uv").split(","),
);
const out = list.out;
fs.mkdirSync(out, { recursive: true });
const t = () => performance.now();
const secs = (t0: number) => `${((t() - t0) / 1000).toFixed(1)} s`;

const j = JSON.parse(
  fs.readFileSync(path.join(list.state, "weapon.json"), "utf8"),
);
const mesh = {
  positions: new Float64Array(j.positions),
  triangles: new Uint32Array(j.triangles),
  region: new Uint32Array(j.region),
  regions: j.regions,
  hardEdges: new Uint32Array(j.hardEdges ?? []),
};
const ops = JSON.parse(
  fs.readFileSync(path.join(list.state, "recipe.json"), "utf8"),
);
const owners = bodyOwners(ops);
let doc = hardDoc(
  "weapon",
  ops.map((o: any) => [o.id, o.kind, o.stage, o.params, o.inputs]),
);

// The side picture's scale and origin (from the tracing state), as a reference so that panels can
// be drawn by picture points.
const mpp = 0.0003259452411994785;
const O: [number, number] = [778, 260];
const side = await decode(list.side);
doc = {
  ...doc,
  references: {
    pictures: [
      {
        name: "side",
        file: list.side,
        view: "left",
        mirrored: false,
        kind: "photo",
        size_px: [side.width, side.height],
        scale: { from: [0, 0], to: [1, 0], metres: mpp, metres_per_px: mpp },
        origin_px: O,
      },
    ],
    outlines: [],
  },
} as any;

// ---- statements ----
let statements = 0;
doc = St.setUnwrap(doc, { size: 4096 }, { occlusion: { rays: 12 } }).doc;
statements++;

const materials = {
  gunmetal: { colour: "#4c5158", roughness: 0.42, metallic: 0.55 },
  polymer: { colour: "#25272a", roughness: 0.7, metallic: 0 },
  steel: { colour: "#b4b8be", roughness: 0.25, metallic: 1 },
  accent: { colour: "#76302a", roughness: 0.5, metallic: 0 },
  lining: { colour: "#553226", roughness: 0.9, metallic: 0 },
  rubber: { colour: "#1b1c1f", roughness: 0.92, metallic: 0 },
  brass: { colour: "#c0905a", roughness: 0.35, metallic: 1 },
  interior: { colour: "#121315", roughness: 0.8, metallic: 0 },
};
const entries = [
  // whole bodies
  {
    id: "gm",
    material: "gunmetal",
    body: [
      "band_rear",
      "barrel",
      "cheek",
      "coil",
      "cyl_end_1",
      "cyl_end_2",
      "drum",
      "fore_tube",
      "front_block",
      "front_plate",
      "gun",
      "housing",
      "lower",
      "muzzle",
      "notch_block",
      "receiver",
      "shroud",
      "strut_1",
      "strut_2",
      "top_strip",
      "trigger",
    ],
  },
  {
    id: "po",
    material: "polymer",
    body: [
      "butt_pad",
      "fg_bracket_front",
      "foregrip",
      "frame",
      "grip_foot",
      "grip_shell",
      "pad_bracket",
      "trigger_housing",
      "upright",
    ],
  },
  {
    id: "st",
    material: "steel",
    body: [
      "c_clip_a",
      "c_clip_b",
      "cyl",
      "fastener_13",
      "fastener_5",
      "fastener_6",
      "fg_base",
      "fg_bracket_rear",
      "fp_ring_1",
      "fp_ring_2",
      "hcap_a_0",
      "hcap_a_1",
      "hcap_b_0",
      "hcap_b_1",
      "hinge_0",
      "hinge_1",
      "mag",
      "tube",
    ],
  },
  { id: "ac", material: "accent", body: ["fuse_box", "pipe_1", "rod"] },
  { id: "rb", material: "rubber", body: ["cable", "pipe_2", "pipe_3"] },
  { id: "br", material: "brass", body: ["fg_pin", "ft_pin"] },
  // inside bodies, on top: recess floors and windows first, then the parts
  {
    id: "dk_floor",
    material: "interior",
    kind: ["pocket", "opening"],
    role: "floor",
  },
  {
    id: "dk_win",
    material: "interior",
    region: ["cheek_win", "hs_win", "mz1", "mz2"],
  },
  {
    id: "st_parts",
    material: "steel",
    region: [
      "f1",
      "f2",
      "f3",
      "f4",
      "f7",
      "f8",
      "f9",
      "f10",
      "f11",
      "f12",
      "ft_bar",
      "p_selector",
      "sh_spring",
      "coil_teeth",
      "hs_tab",
      "hs_bead",
      "p_fuse_label",
      "hs_btn",
    ],
  },
  { id: "ac_parts", material: "accent", region: ["p_red_tab", "tab_ribs"] },
  {
    id: "ln_parts",
    material: "lining",
    region: ["rim", "inlay_g", "inlay_g_tex", "pad_ribs"],
  },
  { id: "ln_hole", material: "lining", region: "fg_hole", role: "rim" },
  {
    id: "st_soft",
    material: { from: "steel", colour: "#8c9096", roughness: 0.35 },
    body: ["fg_bracket_rear", "c_clip_a", "c_clip_b"],
  },
  {
    id: "rb_parts",
    material: "rubber",
    region: ["g_panel", "g_tex", "guard", "guard_pad", "lever", "lever_ribs"],
  },
  { id: "br_parts", material: "brass", region: ["tg_pin", "rx_pin", "pin1"] },
  { id: "po_parts", material: "polymer", region: ["hs_ribs"] },
];
doc = St.assign(doc, entries as any, materials).doc;
statements += entries.length;

// Colour inside a body that no region names: picture points on the side view, both sides.
const strip = (x0: number, x1: number, y0: number, y1: number) =>
  [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ] as [number, number][];
const layers = [
  // the thin bright trim line along the shroud's side
  {
    id: "trim_shroud",
    kind: "fill",
    on: { body: "shroud" },
    colour: "#c9ccd0",
    roughness: 0.3,
    metallic: 1,
    mask: {
      outline: {
        points_px: strip(736, 1166, 152.5, 155.5),
        picture: "side",
        view: "left",
        side: "both",
      },
    },
  },
  // the woven lining of the stock opening: a band on the frame along the rim
  {
    id: "lining_band",
    kind: "fill",
    on: { region: "frame" },
    colour: "#553226",
    roughness: 0.9,
    mask: {
      band: {
        between: [{ region: "rim" }, { region: "frame" }],
        width: 0.0035,
      },
    },
  },
  // the woven panel on the grip's back, between the texture panel and the stock opening
  {
    id: "grip_weave",
    kind: "fill",
    on: { body: "grip_shell" },
    colour: "#553226",
    roughness: 0.9,
    mask: {
      outline: {
        points_px: [
          [789, 397],
          [852, 397],
          [886, 472],
          [919, 525],
          [905, 539],
          [871, 510],
          [818, 452],
        ],
        picture: "side",
        view: "left",
        side: "both",
      },
    },
  },
  // the fore tube's light front cap
  {
    id: "cap_fore",
    kind: "fill",
    on: { body: "fore_tube" },
    colour: "#9a9ea4",
    roughness: 0.3,
    metallic: 1,
    mask: {
      outline: {
        points_px: strip(20, 50, 362, 442),
        picture: "side",
        view: "left",
        side: "both",
      },
    },
  },
  // the light slider in the grip's selector
  {
    id: "slider",
    kind: "fill",
    on: { region: "p_sel_sw" },
    colour: "#e2e4e6",
    roughness: 0.35,
  },
  // the fuse label face: near white
  {
    id: "label",
    kind: "fill",
    on: { region: "p_fuse_label", role: "top" },
    colour: "#d4d6d8",
    roughness: 0.4,
    metallic: 0.2,
  },
];
doc = St.addLayers(doc, layers as any).doc;
statements += layers.length;

const cache = new St.SurfaceCache();
let t0 = t();
const r = St.evaluateSurface(doc, mesh, { origin_px: { side: O } }, cache);
console.log(`evaluate ${secs(t0)}`);
console.log(
  r.reply
    .split("\n")
    .filter((l: string) => !/^(unwrap|bake):/.test(l))
    .join("\n")
    .slice(0, 1500),
);
console.log(`statements: ${statements}`);

// ---- cameras: grey and flat from point pairs (side picture pixels plus a depth across, metres) ----
const px = (x: number, y: number, X = 0): [number, number, number] => [
  X,
  -(y - O[1]) * mpp,
  -(x - O[0]) * mpp,
];
type Pair = [string, [number, number], [number, number], string, number];
const solve = (pairs: Pair[], W: number, H: number, what: string) => {
  const c = D.solvePointCamera(
    pairs.map(([name, s, g, grp, x]) => ({
      name,
      model: px(s[0], s[1], x),
      picture: [g[0], g[1]],
      ...(grp ? { free: grp } : {}),
    })),
    W,
    H,
    { fov: [10, 60] },
  );
  console.log(`${what} camera: ${c.lines[0]}`);
  return c;
};
const greyPairs: Pair[] = [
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
// the flat picture: the same points read from it by eye on a pixel grid
const flatPairs: Pair[] = [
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
const rgbaPng = async (file: string, name: string) => {
  const p = await decode(file);
  const d = new Uint8ClampedArray(p.width * p.height * 4);
  for (let i = 0; i < p.width * p.height; i++) {
    for (let c = 0; c < 3; c++)
      d[i * 4 + c] = p.data[i * p.channels + Math.min(c, p.channels - 1)];
    d[i * 4 + 3] = 255;
  }
  const f = path.join(out, `${name}-rgba.png`);
  fs.writeFileSync(f, encodePNG(p.width, p.height, d));
  return { file: f, W: p.width, H: p.height };
};

// key lights read by eye from each picture, world axes (x across toward the seen side, y up, z toward the muzzle)
const keys: Record<string, [number, number, number]> = {
  side: [0.45, 0.75, 0.45],
  grey: [-0.2, 0.9, 0.35],
  flat: [0.35, 0.8, 0.5],
};

const studio = new Studio();
const tm = texturedMesh(mesh, r.layout, r.maps, { occlusion: 0.6 });
const light = (k: string) => ({ key: keys[k], space: "world" as const });
const save = (s: any, name: string) => {
  fs.writeFileSync(path.join(out, name), s.png);
  console.log(sheetLine(s, name).slice(0, 160));
};
t0 = t();
if (want.has("eight"))
  save(
    await studio.sheet(tm, {
      mode: "textured",
      tile: 800,
      edges: false,
      light: light("side"),
    }),
    "eight.png",
  );
if (want.has("side"))
  save(
    await studio.sheet(tm, {
      mode: "textured",
      tile: 900,
      edges: false,
      light: light("side"),
      views: [],
      reference: {
        file: list.side,
        view: "left",
        mpp,
        origin: O,
        overlay: false,
      },
    }),
    "beside-side.png",
  );
const perspective = async (
  k: string,
  pairs: Pair[],
  file: string,
  camFrom = file,
) => {
  const ref = await rgbaPng(file, k);
  const from = camFrom === file ? ref : await rgbaPng(camFrom, `${k}-cam`);
  const cam = solve(pairs, from.W, from.H, k);
  const c = lookCameraOf(cam.basis, ref.W, ref.H, 0.4);
  save(
    await studio.sheet(tm, {
      mode: "textured",
      tile: 900,
      edges: false,
      light: light(k === "look" ? "flat" : k),
      views: [],
      reference: {
        file: ref.file,
        view: {
          camera: {
            fov: c.fov,
            matrix: c.matrix,
            projection: c.projection,
            aspect: c.aspect,
          },
          name: k,
        },
        overlay: false,
      },
    }),
    `beside-${k}.png`,
  );
};
if (want.has("grey")) await perspective("grey", greyPairs, list.grey);
if (want.has("flat")) await perspective("flat", flatPairs, list.flat);
if (want.has("look"))
  await perspective("look", flatPairs, list.look, list.flat);
if (want.has("close")) {
  const crops: Record<string, [number, number, number, number]> = {
    grip: [760, 380, 300, 340],
    stock: [1040, 250, 460, 300],
    housing: [160, 0, 500, 240],
    front: [0, 80, 320, 300],
    mag: [400, 180, 360, 150],
    butt: [1380, 180, 188, 330],
  };
  for (const [n, crop] of Object.entries(crops))
    save(
      await studio.sheet(tm, {
        mode: "textured",
        tile: 700,
        edges: false,
        light: light("side"),
        views: [],
        reference: {
          file: list.side,
          crop,
          view: "left",
          mpp,
          origin: O,
          overlay: false,
        },
      }),
      `close-${n}.png`,
    );
}
if (want.has("uv"))
  fs.writeFileSync(
    path.join(out, "uv.png"),
    uvSheet(r.layout, {
      image: r.maps.baseColor,
      bodyOf: (n: string) => bodyOf(n, owners),
    }),
  );
console.log(`sheets ${secs(t0)}`);
await studio.close();
process.exit(0);
