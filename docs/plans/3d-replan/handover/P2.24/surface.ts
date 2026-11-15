// The compact weapon's surface, written as an agent would with the surface statements.
// No picture is named here: picture paths and the state folder come from a list file outside the
// repository. Outputs (sheets with the pictures on them) go to the list's private out folder.
//
// P2.24: item 1 (the pad's rubber is its own body, pad_band) and item 7 (the foregrip's lettering
// pressed in and in the body's colour, catching light only at its edges); OLD_M8=1 as before.
//   node docs/plans/3d-replan/handover/P2.24/surface.ts <list.json> [sheets] [label]
//
// list.json: { "state": dir with weapon.json + recipe.json, "out": dir, "lettering": file, "lookpairs": file,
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
  (process.argv[3] ?? "eight,side,grey,flat,look,close,uv,regions").split(","),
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
      ...(process.env.OLD ? [] : ["fg_plate"]),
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
    region: [
      "rim",
      "inlay_g",
      "inlay_g_tex",
      ...(process.env.OLD ? ["pad_ribs"] : []),
    ],
  },
  ...(process.env.OLD
    ? []
    : [{ id: "ln_pad", material: "lining", body: "pad_band" }]),
  { id: "ln_hole", material: "lining", region: "fg_hole", role: "rim" },
  // P2.21: the far side's frames are their own statements now (rings raised on the far face);
  // P2.24: not with OLD_FG_HOLE=1 (P2.22's framed through openings, as this package builds)
  ...(process.env.OLD || process.env.OLD_FG_HOLE
    ? []
    : [
        {
          id: "ln_hole_r",
          material: "lining",
          region: "fg_hole_r",
          role: "top",
        },
      ]),
  {
    id: "st_soft",
    material: { from: "steel", colour: "#8c9096", roughness: 0.35 },
    body: ["fg_bracket_rear", "c_clip_a", "c_clip_b"],
  },
  {
    id: "rb_parts",
    material: "rubber",
    region: [
      "g_panel",
      "g_tex",
      "guard",
      "guard_pad",
      "lever",
      "lever_ribs",
      ...(process.env.OLD || process.env.OLD_FG_HOLE ? [] : ["guard_r"]),
    ],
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

// ---- P4.3 markings (private lettering), now in our letter forms ----
const TXT = JSON.parse(fs.readFileSync(list.lettering, "utf8"));
const sideCam = { view: "left" as const, mpp, origin_px: O };
doc = St.guide(doc, [
  { id: "side", picture: list.side, camera: sideCam, strength: 0 },
]).doc;
statements++;
const at = (x: number, y: number) => ({ picture_px: [x, y], guide: "side" });
const ENG = "#6a6e72";
const REG = { weight: "regular" },
  DISPLAY = { weight: "heavy", width: "wide" };
const MARKS: any[] = [
  {
    id: "m1",
    kind: "decal",
    colour: ENG,
    decal: {
      text: TXT.M1,
      letters: REG,
      height_mm: 3.6,
      width_mm: 57.7,
      effect: "engraved",
      at: at(316, 64.5),
    },
  },
  {
    id: "m2",
    kind: "decal",
    colour: ENG,
    decal: {
      text: TXT.M2,
      letters: REG,
      height_mm: 2.0,
      width_mm: 41,
      effect: "engraved",
      at: at(291, 76.5),
    },
  },
  {
    id: "m3",
    kind: "decal",
    colour: "#c4c8cc",
    decal: {
      text: TXT.M3.toLowerCase(),
      letters: DISPLAY,
      height_mm: 5.2,
      width_mm: 52,
      slant: 10,
      outline: { width_mm: 0.35, inline: { width_mm: 0.15, gap_mm: 0.2 } },
      effect: "raised",
      depth_mm: 0.3,
      at: at(335, 137),
    },
  },
  {
    id: "m4",
    kind: "decal",
    colour: ENG,
    decal: {
      text: TXT.M4,
      letters: { weight: "heavy", width: "wide" },
      height_mm: 2.0,
      width_mm: 52,
      effect: "engraved",
      at: at(335, 154),
    },
  },
  {
    id: "m5a",
    kind: "decal",
    colour: "#b02424",
    decal: {
      symbol: "chevrons",
      size_mm: [2.6, 5],
      rotate: 90,
      at: at(664, 114),
    },
  },
  {
    id: "m5b",
    kind: "decal",
    colour: "#24282c",
    decal: {
      text: TXT.M5,
      letters: { weight: "heavy", width: "condensed" },
      height_mm: 1.9,
      width_mm: 15,
      box: { colour: "#c4c8cc", padding_mm: 0.4 },
      at: at(707, 114),
    },
  },
  {
    id: "m6",
    kind: "decal",
    decal: {
      picture: {
        guide: "side",
        outline_px: [
          [542, 231],
          [611, 231],
          [611, 263],
          [542, 263],
        ],
      },
    },
  },
  {
    id: "m7a",
    kind: "decal",
    colour: "#d8dce0",
    decal: {
      symbol: "warning",
      size_mm: [10, 9],
      weight: 0.3,
      at: at(464, 311),
    },
  },
  {
    id: "m7b",
    kind: "decal",
    colour: "#d8dce0",
    decal: {
      text: TXT.M7,
      letters: { weight: "heavy", width: "condensed" },
      height_mm: 0.7,
      width_mm: 13,
      line_gap: 0.6,
      at: at(463, 329.5),
    },
  },
  process.env.OLD_M8
    ? {
        id: "m8",
        kind: "decal",
        colour: "#c4c8cc",
        decal: {
          text: TXT.M8.toLowerCase(),
          letters: DISPLAY,
          height_mm: 4.5,
          width_mm: 40,
          slant: 10,
          outline: { width_mm: 0.3, inline: { width_mm: 0.15, gap_mm: 0.18 } },
          effect: "raised",
          depth_mm: 0.3,
          at: at(298, 455),
        },
      }
    : // P2.24 item 7: pressed in, in the polymer's colour; its edges catch the light
      {
        id: "m8",
        kind: "decal",
        colour: "#25272a",
        decal: {
          text: TXT.M8.toLowerCase(),
          letters: DISPLAY,
          height_mm: 4.5,
          width_mm: 40,
          slant: 10,
          outline: { width_mm: 0.3, inline: { width_mm: 0.15, gap_mm: 0.18 } },
          effect: "engraved",
          depth_mm: 0.3,
          at: at(298, 455),
        },
      },
  {
    id: "m9",
    kind: "decal",
    colour: "#1c1e20",
    decal: {
      text: TXT.M9,
      letters: { weight: "heavy" },
      height_mm: 2.6,
      width_mm: 12,
      box: {
        colour: "#e4e8e8",
        padding_mm: 1,
        border_mm: 0.5,
        border: "#202224",
      },
      at: at(1079, 276),
    },
  },
  {
    id: "m10",
    kind: "decal",
    colour: "#d4d8d8",
    decal: { symbol: "bar", size_mm: [17.6, 2.3], at: at(1083, 309.5) },
  },
];
doc = St.addLayers(doc, MARKS).doc;
statements += MARKS.length;

// ---- P4.5: textures as patterns (before the markings), edge lines over everything ----
const PATTERNS: any[] = [
  // the woven lining: band at the stock opening, the grip's back panel, the inlays
  {
    id: "weave_lining",
    kind: "pattern",
    on: { region: ["rim", "inlay_g", "inlay_g_tex"] },
    colour: "#5e3828",
    roughness: 0.9,
    pattern: {
      type: "weave",
      scale_mm: 0.7,
      depth_mm: 0.12,
      colour2: "#3a2219",
      along: { direction: [0, 0, 1] },
    },
  },
  {
    id: "weave_band",
    kind: "pattern",
    on: { region: "frame" },
    mask: {
      band: {
        between: [{ region: "rim" }, { region: "frame" }],
        width: 0.0035,
      },
    },
    colour: "#5e3828",
    roughness: 0.9,
    pattern: {
      type: "weave",
      scale_mm: 0.7,
      depth_mm: 0.12,
      colour2: "#3a2219",
      along: { direction: [0, 0, 1] },
    },
  },
  // the grip's side panel: a fine pebbled rubber
  {
    id: "grip_rubber",
    kind: "pattern",
    on: { region: ["g_panel", "g_tex"] },
    colour: "#24262a",
    roughness: 0.92,
    pattern: {
      type: "knurl",
      scale_mm: 0.9,
      depth_mm: 0.1,
      colour2: "#17181b",
      angle: 30,
      along: { direction: [0, 1, 0] },
    },
  },
  // the butt pad. P4.5 put ribs over the whole pad body (its smooth sides too). P2.21: the flat
  // pictures show a fine dark-brown mesh only on the rear face, set into a recess (pad_mesh)
  process.env.OLD
    ? {
        id: "pad_rubber",
        kind: "pattern",
        on: { body: "butt_pad" },
        colour: "#25272a",
        roughness: 0.92,
        pattern: {
          type: "ribs",
          scale_mm: 2.2,
          depth_mm: 0.25,
          along: { direction: [0, 1, 0] },
        },
      }
    : {
        id: "pad_rubber",
        kind: "pattern",
        on: { body: "pad_band" },
        colour: "#4a2c22",
        roughness: 0.95,
        pattern: {
          type: "weave",
          scale_mm: 0.8,
          depth_mm: 0.15,
          colour2: "#24150f",
          along: { direction: [0, 1, 0] },
        },
      },
];
const firstMark = MARKS[0].id;
doc = St.addLayers(doc, PATTERNS, { before: firstMark }).doc;
// the look picture's facets read by a light convex edge and a darker groove; no wear in it
doc = St.addLayers(doc, [
  {
    id: "lines",
    kind: "edges",
    edges: {
      convex: { width_mm: 0.4, strength: 0.3 },
      concave: { width_mm: 0.45, strength: 0.4 },
    },
  },
]).doc;
statements += PATTERNS.length + 1;

const cache = new St.SurfaceCache({ disk: true });
let t0 = t();
const r = St.evaluateSurface(doc, mesh, { origin_px: { side: O } }, cache);
console.log(`evaluate ${secs(t0)}`);
fs.appendFileSync(
  path.join(out, "times.txt"),
  `${process.argv[4] ?? "run"}: weapon surface ${secs(t0)}; ${r.reply
    .split("\n")
    .filter((l: string) => /^cache:/.test(l))
    .join(" ")}\n`,
);
fs.writeFileSync(path.join(out, "reply.txt"), r.reply);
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
  return { file: f, W: p.width, H: p.height, data: d };
};

// key lights read by eye from each picture, world axes (x across toward the seen side, y up, z toward the muzzle)
const keys: Record<string, [number, number, number]> = {
  side: [0.45, 0.75, 0.45],
  grey: [-0.2, 0.9, 0.35],
  flat: [0.35, 0.8, 0.5],
};
const light = (k: string) => ({ key: keys[k], space: "world" as const });
const V = await import(S("surface/values.ts"));
const { decodePNG } = await import(new URL("src/base/png.js", root).href);
const studio = new Studio();
const tmOf = (res: any) => {
  const base = Uint8ClampedArray.from(res.maps.baseColor);
  const ov = res.maps.sheetOverlay;
  if (ov)
    for (let i = 0; i < base.length; i += 4) {
      const a = ov[i + 3] / 255;
      if (a)
        for (let k = 0; k < 3; k++)
          base[i + k] = Math.round(base[i + k] * (1 - a) + ov[i + k] * a);
    }
  return texturedMesh(mesh, res.layout, res.maps, {
    occlusion: 0.6,
    baseColor: base,
  });
};
const save = (s: any, name: string) => {
  fs.writeFileSync(path.join(out, name), s.png);
  console.log(sheetLine(s, name).slice(0, 160));
};

// ---- P4.7/P4.8: the look picture's camera and the colours written from it. P2.21: left out by
// default (VALUES=1 runs it): those colours and that look were judged wrong for this weapon; the
// stated colours (the P4.5 state, dark metal) under the plain studio are used instead.
const RS = await import(S("ref/refset.ts"));
const START = {
  preset: "flat_studio" as const,
  up: [1, 0, 0] as [number, number, number],
};
let docAfter: any = doc,
  r2: any = r,
  lookAfter: any = START,
  v: any = null;
if (process.env.VALUES) {
  const { cameraFromLook } = await import(S("ref/lookcam.ts"));
  const look = await rgbaPng(list.look, "look");
  const lp = JSON.parse(fs.readFileSync(list.lookpairs, "utf8"));
  t0 = t();
  const camFile = path.join(out, "look-camera.json");
  const camOpts = JSON.parse(process.env.CAMOPTS ?? "{}");
  let fit: any;
  if (process.env.REUSECAM && fs.existsSync(camFile)) {
    const c = JSON.parse(fs.readFileSync(camFile, "utf8"));
    fit = { ...c, mask: Uint8Array.from(Buffer.from(c.mask, "base64")) };
  } else {
    fit = cameraFromLook(
      mesh,
      { width: look.W, height: look.H, data: look.data },
      {
        pairs: lp.map(([name, s, g, _gr, x]: any) => ({
          name,
          model: px(s[0], s[1], x),
          picture: g,
        })),
        ...camOpts,
      },
    );
    fs.writeFileSync(
      camFile,
      JSON.stringify({
        basis: fit.basis,
        look: fit.look,
        text: fit.text,
        mask: Buffer.from(fit.mask).toString("base64"),
      }),
    );
  }
  console.log(fit.text);
  fs.writeFileSync(
    path.join(out, "camera-reply.txt"),
    `${fit.text}\n${secs(t0)}\n`,
  );
  const basisL = fit.basis;
  doc = RS.addPicture(doc, {
    name: "look",
    file: look.file,
    view: "perspective",
    size_px: [look.W, look.H],
  }).doc;
  doc = RS.setCamera(doc, "look", fit.look).doc;
  t0 = t();
  v = V.valuesFromLook(doc, mesh, r, {
    picture: { width: look.W, height: look.H, data: look.data },
    camera: { basis: basisL },
    mask: fit.mask,
    look: {
      ...START,
      ...(process.env.KEYDIR ? { dir: JSON.parse(process.env.KEYDIR) } : {}),
    },
    solve: (process.env.SOLVE === "light" ? undefined : "colours") as any,
    contrast: (process.env.CONTRAST
      ? process.env.CONTRAST === "fit"
        ? "fit"
        : Number(process.env.CONTRAST)
      : "fit") as any,
    apply: true,
  });
  console.log(`values ${secs(t0)}`);
  console.log(v.text);
  fs.writeFileSync(
    path.join(out, "values-reply.txt"),
    `${v.text}\n\nvalues call ${secs(t0)}\n`,
  );
  docAfter = v.doc ?? doc;
  r2 = St.evaluateSurface(docAfter, mesh, { origin_px: { side: O } }, cache);
  lookAfter = v.doc ? V.lookOfSurface(v.doc) : START;
}
console.log(`look after: ${JSON.stringify(lookAfter)}`);
const tmB = tmOf(r),
  tmA = tmOf(r2);
const references = RS.refsOf(docAfter);
const besideLook = async (
  tm: any,
  lk: any,
  name: string,
  opacity?: number,
  lt?: any,
) =>
  save(
    await studio.sheet(tm, {
      mode: "textured",
      tile: 900,
      edges: false,
      look: lk,
      ...(lt ? { light: lt } : {}),
      views: [],
      references,
      reference: {
        camera: "look",
        gap: false,
        ...(opacity !== undefined ? { opacity } : { overlay: false }),
      },
    }),
    `beside-look-${name}.png`,
  );
if (want.has("look")) {
  await besideLook(tmB, START, "before", undefined, light("flat"));
  await besideLook(tmA, lookAfter, "after");
  await besideLook(tmA, lookAfter, "over", 0.5);
}
const table = !v
  ? "values: not run (stated colours)"
  : [
      "material | colour stated -> solved | used / left out | per group: picture, ours before, ours after (luminance 0..255)",
      ...v.materials.map(
        (m: any) =>
          `${m.name} | ${m.colour} -> ${m.base} | ${m.used} / ${m.rejected} | ${m.groups.map((g: any) => `${g.group}: picture ${g.picture} ${g.pictureColour}, ours before ${g.ours}, after ${g.fit}`).join("; ")}`,
      ),
    ].join("\n");
console.log(table);
fs.appendFileSync(path.join(out, "values-reply.txt"), `\n${table}\n`);
if (process.env.SKIPSHEETS) process.exit(0);
// ---- after: 8 views, beside each picture, the marking close-ups ----
const plainAfter = { ...lookAfter, up: undefined };
const lit = {
  ...lookAfter,
  up: undefined,
  dir: undefined,
  check: ["#4c5158", "#25272a"],
};
t0 = t();
if (want.has("eight"))
  save(
    await studio.sheet(tmA, {
      mode: "textured",
      tile: 800,
      edges: false,
      look: plainAfter,
    }),
    "eight-after.png",
  );
if (want.has("side"))
  save(
    await studio.sheet(tmA, {
      mode: "textured",
      tile: 900,
      edges: false,
      look: lit,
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
for (const [k, pairs, file] of [
  ["grey", greyPairs, list.grey],
  ["flat", flatPairs, list.flat],
] as [string, Pair[], string][]) {
  if (!want.has(k)) continue;
  const ref = await rgbaPng(file, k);
  const cam = solve(pairs, ref.W, ref.H, k);
  const c = lookCameraOf(cam.basis, ref.W, ref.H, 0.4);
  save(
    await studio.sheet(tmA, {
      mode: "textured",
      tile: 900,
      edges: false,
      look: { ...lit, up: [1, 0, 0] },
      light: light(k),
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
}
const { decalPictureClose } = await import(S("surface/decal.ts"));
const groups: [string, string[]][] = [
  ["m1-m2", ["m1", "m2"]],
  ["m3-m4", ["m3", "m4"]],
  ["m5", ["m5a", "m5b"]],
  ["m6", ["m6"]],
  ["m7", ["m7a", "m7b"]],
  ["m8", ["m8"]],
  ["m9-m10", ["m9", "m10"]],
];
for (const [name, ids] of groups) {
  if (!want.has("close")) break;
  const ds = r2.maps.decals.filter((d: any) => ids.includes(d.id));
  if (!ds.length) {
    console.log(`${name}: NOT PLACED`);
    continue;
  }
  const c = decalPictureClose(
    ds,
    sideCam,
    { file: list.side, width: side.width, height: side.height },
    { aspect: 1.6, name },
  );
  save(
    await studio.sheet(tmA, {
      mode: "textured",
      tile: 700,
      edges: false,
      look: lit,
      light: light("side"),
      views: [],
      reference: c.reference,
    }),
    `mark-${name}.png`,
  );
}
// ---- P2.21: region close-ups, each beside the same region of each picture ----
if (want.has("regions")) {
  const REG: [string, number, number, number, number][] = JSON.parse(
    process.env.REGIONS ??
      JSON.stringify([
        ["pad", 1400, 190, 1568, 590],
        ["foregrip", 140, 420, 530, 760],
        ["m8", 200, 425, 420, 485],
        ["muzzle", 0, 60, 280, 470],
        ["housing", 200, 0, 1220, 240],
        ["magwell", 430, 180, 820, 480],
        ["grip", 620, 280, 1010, 720],
        ["stock", 800, 180, 1440, 570],
      ]),
  );
  const cams: [string, any, { file: string; width: number; height: number }][] =
    [
      [
        "side",
        sideCam,
        { file: list.side, width: side.width, height: side.height },
      ],
    ];
  for (const [k, pairs, file] of [
    ["grey", greyPairs, list.grey],
    ["flat", flatPairs, list.flat],
  ] as [string, Pair[], string][]) {
    const ref = await rgbaPng(file, k);
    const cam = solve(pairs, ref.W, ref.H, k);
    cams.push([
      k,
      { basis: cam.basis },
      { file: ref.file, width: ref.W, height: ref.H },
    ]);
  }
  const only = process.env.REGION_ONLY
    ? new Set(process.env.REGION_ONLY.split(","))
    : null;
  for (const [name, x0, y0, x1, y1] of REG) {
    if (only && !only.has(name)) continue;
    const box = [
      [
        -0.025,
        Math.min(px(x0, y0)[1], px(x1, y1)[1]),
        Math.min(px(x0, y0)[2], px(x1, y1)[2]),
      ],
      [
        0.025,
        Math.max(px(x0, y0)[1], px(x1, y1)[1]),
        Math.max(px(x0, y0)[2], px(x1, y1)[2]),
      ],
    ];
    for (const [k, cam, pic] of cams) {
      if (process.env.PICS && !process.env.PICS.split(",").includes(k))
        continue;
      const c = decalPictureClose([{ id: name, box } as any], cam, pic, {
        aspect: (x1 - x0) / (y1 - y0) > 1.6 ? 2.4 : 1.2,
        name,
        pad: 0,
        margin: 0.05,
      });
      save(
        await studio.sheet(tmA, {
          mode: "textured",
          tile: 700,
          edges: false,
          look: lit,
          light: light(k),
          views: [],
          reference: c.reference,
        }),
        `close-${name}-${k}.png`,
      );
    }
  }
}
console.log(`sheets ${secs(t0)}`);
await studio.close();
process.exit(0);
