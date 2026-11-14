// P2.8e part B: the machine gun's surface, written as an agent would with the surface statements
// (P4.2 to P4.5). No picture, name or lettering is in this file: the tracing document (with the two
// side pictures and their perspective cameras), the lettering and the folders come from a list file
// outside the repository; sheets with the pictures on them go to the list's private out folder.
//
//   node docs/plans/3d-replan/handover/P2.8e/surface.ts <list.json> [sheets]
//
// list.json: { "state": dir with weapon.json + recipe.json, "out": dir, "tracing": doc .asset.json,
//              "lettering": { "M1": ..., } }
// sheets: comma list of eight, L, R, close, marks, uv (default all)
import fs from "node:fs";
import path from "node:path";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { Studio, sheetLine } = await import(S("look/sheet.ts"));
const { decode } = await import(S("backends/picture.ts"));
const { texturedMesh } = await import(S("surface/look.ts"));
const { uvSheet } = await import(S("surface/sheet.ts"));
const { bodyOwners, bodyOf } = await import(S("surface/select.ts"));
const { rayOf } = await import(S("ref/perspective.ts"));
const { perspectiveReference } = await import(S("ref/persp-sheet.ts"));
const St = await import(S("surface/statements.ts"));
const { hardDoc } = await import(
  new URL("test/3d/surface/solids.ts", root).href
);

type V2 = [number, number];
type V3 = [number, number, number];
const list = JSON.parse(fs.readFileSync(process.argv[2]!, "utf8"));
const want = new Set(
  (process.argv[3] ?? "eight,L,R,close,marks,uv").split(","),
);
const out: string = list.out;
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

// ---- the pictures: two perspective side pictures from the tracing document ----
const tdoc = JSON.parse(fs.readFileSync(list.tracing, "utf8"));
const pics: Record<string, any> = {};
for (const p of tdoc.references.pictures) if (p.perspective) pics[p.name] = p;
const BL = pics.L.perspective.basis;
// A colour mask by picture points takes only a plain view with a scale (no perspective camera):
// a plain left view "Lp" stands in, and each point of the left picture is carried along its
// camera ray onto the plane x = X (the side face it lies on) and written in Lp's pixels.
const MPP = 0.0008;
const OP: V2 = [1000, 600];
const Lp = (x: number, y: number, X: number): V2 => {
  const d = rayOf(BL, [x, y]) as V3;
  const s = (X - BL.P[0]) / d[0];
  const z = BL.P[2] + s * d[2];
  const yy = BL.P[1] + s * d[1];
  return [OP[0] - z / MPP, OP[1] - yy / MPP];
};
doc = {
  ...doc,
  references: {
    pictures: [
      {
        name: "Lp",
        file: pics.L.file,
        view: "left",
        mirrored: false,
        kind: "photo",
        size_px: pics.L.size_px,
        scale: { from: [0, 0], to: [1, 0], metres: MPP, metres_per_px: MPP },
        origin_px: OP,
      },
    ],
    outlines: [],
  },
} as any;
const maskL = (pts: V2[], X: number, side = "both") => ({
  outline: {
    points_px: pts.map(([x, y]) => Lp(x, y, X)),
    picture: "Lp",
    view: "left",
    side,
  },
});

// ---- statements ----
let statements = 0;
doc = St.setUnwrap(doc, { size: 4096 }, { occlusion: { rays: 12 } }).doc;
statements++;

const materials = {
  green: { colour: "#5d6e63", roughness: 0.55, metallic: 0.1 },
  polymer: { colour: "#202225", roughness: 0.72, metallic: 0 },
  gunmetal: { colour: "#3b4046", roughness: 0.45, metallic: 0.6 },
  black: { colour: "#16171a", roughness: 0.5, metallic: 0.4 },
  steel: { colour: "#b5b9be", roughness: 0.25, metallic: 1 },
  grey: { colour: "#7d858d", roughness: 0.35, metallic: 0.9 },
  brass: { colour: "#b48f4e", roughness: 0.3, metallic: 1 },
  rubber: { colour: "#1a1b1e", roughness: 0.92, metallic: 0 },
  interior: { colour: "#111214", roughness: 0.8, metallic: 0 },
};
const entries = [
  // whole bodies, by what each shows in the pictures
  {
    id: "gr",
    material: "green",
    body: ["housing", "lower_rail", "mag_well", "butt_block"],
  },
  {
    id: "po",
    material: "polymer",
    body: [
      "stock_body",
      "trigger_block",
      "butt_pad",
      "pad_slider",
      "front_frame",
      "under_rail",
      "button_block",
      "trigger",
      "strut_web",
    ],
  },
  {
    id: "gm",
    material: "gunmetal",
    body: [
      "handle",
      "handle_arm",
      "top_rail",
      "strut_top",
      "strut_low",
      "foot_lever",
      "guard_band",
      "guard_band_r",
      "arm_hinge",
      "arm_top",
      "lever_pivot",
    ],
  },
  { id: "rb", material: "rubber", body: ["c_band", "c_band_r"] },
  {
    id: "st",
    material: "steel",
    body: [
      "latch",
      "hinge_barrel",
      "hinge_barrel_r",
      "lug_1",
      "lug_2",
      "lug_3",
    ],
  },
  // the round group by section: black sleeve and steps, silver neck and rings, brass collar
  { id: "rg_black", material: "black", region: "rg" },
  { id: "rg_brass", material: "brass", region: ["rg:seg0", "rg:seg5"] },
  {
    id: "rg_steel",
    material: "steel",
    region: ["rg:seg4", "rg:seg7", "rg:seg8", "rg:seg10"],
  },
  { id: "rg_grey", material: "grey", region: ["rg:seg9", "rg:seg1.core"] },
  {
    id: "rg_parts",
    material: "brass",
    name: ["collar_panel*"],
  },
  {
    id: "steel_parts",
    material: "steel",
    name: ["knurl_a*", "knurl_b*", "neck_rings*", "latch_knob*"],
  },
  // recess floors, windows and the opening's lining dark
  {
    id: "dk_floor",
    material: "interior",
    kind: ["pocket", "opening"],
    role: "floor",
  },
  {
    id: "dk_parts",
    material: "polymer",
    name: [
      "mag_win_*",
      "mag_ridge*",
      "mag_grip*",
      "mag_rib_*",
      "rear_band*",
      "band_win*",
      "ring_recess*",
      "chamber_win*",
    ],
  },
  { id: "lining", material: "rubber", name: ["lining*", "ring_hole*"] },
  { id: "grip", material: "rubber", name: ["grip_panel*", "grip_dots*"] },
  // fasteners: every small round boss
  {
    id: "bolts",
    material: "steel",
    kind: "boss",
    round: true,
    diameter_mm: [3, 16],
  },
  { id: "label_plate", material: "steel", name: ["mag_label*", "warn_plate*"] },
  // the housing's recessed panels keep the housing's green (the picture shows them green)
  { id: "gr_floor", material: "green", name: ["rx_panel*", "front_panel*"] },
];
doc = St.assign(doc, entries as any, materials).doc;
statements += entries.length;

// ---- colour inside a body by picture points: the lower rail's dark lower half, the housing's
// dark lower receiver round the chamber window ----
const HX = 0.044; // the housing's side plane
const layers = [
  {
    id: "housing_low",
    kind: "fill",
    on: { body: "housing" },
    colour: "#25282b",
    roughness: 0.6,
    metallic: 0.3,
    mask: maskL(
      [
        [862, 387],
        [1226, 385],
        [1226, 460],
        [862, 460],
      ],
      HX,
    ),
  },
  {
    id: "rail_dark",
    kind: "fill",
    on: { body: "lower_rail" },
    colour: "#2a2f2e",
    roughness: 0.6,
    mask: maskL(
      [
        [176, 456],
        [600, 456],
        [600, 500],
        [176, 500],
      ],
      0.04,
    ),
  },
];
doc = St.addLayers(doc, layers as any).doc;
statements += layers.length;

// ---- markings: lettering (private text), symbols, labels from the picture, stripes ----
const TXT = JSON.parse(fs.readFileSync(list.lettering, "utf8"));
doc = St.guide(doc, [
  { id: "L", picture: pics.L.file, camera: { basis: BL }, strength: 0 },
]).doc;
statements++;
const at = (x: number, y: number) => ({ picture_px: [x, y], guide: "L" });
const INK = "#c9cdd0";
const ORANGE = "#d8862a";
const MARKS: any[] = [
  {
    id: "m1",
    kind: "decal",
    colour: INK,
    decal: {
      text: TXT.M1,
      letters: { weight: "heavy", width: "wide" },
      fit: {
        box_px: [
          [208, 465],
          [246, 475],
        ],
      },
      at: at(227, 470),
    },
  },
  {
    id: "m2",
    kind: "decal",
    colour: INK,
    decal: {
      text: TXT.M2,
      letters: { weight: "heavy" },
      fit: {
        box_px: [
          [716, 464],
          [752, 474],
        ],
      },
      at: at(734, 469),
    },
  },
  {
    id: "m2a",
    kind: "decal",
    colour: INK,
    decal: {
      symbol: "arrowhead",
      size_mm: [4, 5],
      rotate: 180,
      at: at(709, 469),
    },
  },
  {
    id: "m3",
    kind: "decal",
    colour: "#d8dcdf",
    decal: {
      symbol: "warning",
      size_mm: [12, 10],
      weight: 0.3,
      at: at(743, 330),
    },
  },
  {
    id: "m4",
    kind: "decal",
    colour: INK,
    decal: {
      symbol: "chevrons",
      size_mm: [10, 30],
      rotate: 90,
      at: at(1012, 342),
    },
  },
  {
    id: "m5",
    kind: "decal",
    colour: INK,
    decal: {
      text: TXT.M5,
      letters: { weight: "regular" },
      fit: {
        box_px: [
          [1124, 342],
          [1144, 350],
        ],
      },
      at: at(1134, 346),
    },
  },
  {
    id: "m6a",
    kind: "decal",
    colour: ORANGE,
    decal: { symbol: "triangle", size_mm: [5, 4], at: at(931, 357) },
  },
  {
    id: "m6b",
    kind: "decal",
    colour: ORANGE,
    decal: { symbol: "triangle", size_mm: [5, 4], at: at(1176, 357) },
  },
  {
    id: "m6c",
    kind: "decal",
    colour: ORANGE,
    decal: { symbol: "triangle", size_mm: [5, 4], at: at(380, 313) },
  },
  {
    id: "m7",
    kind: "decal",
    colour: INK,
    decal: {
      text: TXT.M7,
      letters: { weight: "regular", width: "wide" },
      fit: {
        box_px: [
          [1404, 375],
          [1428, 390],
        ],
      },
      at: at(1416, 382),
    },
  },
  {
    id: "m7a",
    kind: "decal",
    colour: ORANGE,
    decal: {
      symbol: "triangle",
      size_mm: [5, 5],
      rotate: -90,
      at: at(1437, 427),
    },
  },
  {
    id: "m9",
    kind: "decal",
    decal: {
      picture: {
        guide: "L",
        outline_px: [
          [722, 615],
          [768, 615],
          [768, 633],
          [722, 633],
        ],
      },
    },
  },
  {
    id: "m10",
    kind: "decal",
    decal: {
      picture: {
        guide: "L",
        outline_px: [
          [1218, 478],
          [1236, 478],
          [1236, 524],
          [1218, 524],
        ],
      },
    },
  },
  {
    id: "m11",
    kind: "decal",
    colour: "#121314",
    decal: { symbol: "bar", size_mm: [150, 1.2], at: at(370, 447) },
  },
];
doc = St.addLayers(doc, MARKS).doc;
statements += MARKS.length;

// ---- patterns where the pictures show them, then edge lines over everything; no wear ----
// the warning stripes: thin painted lines with wide gaps (a stripes decal has one width for the
// stripe and the gap, so these are stripe patterns masked by picture points)
const stripes = (
  id: string,
  colour: string,
  on: object,
  pts: V2[],
  X: number,
) => ({
  id,
  kind: "pattern",
  on,
  mask: maskL(pts, X),
  colour,
  roughness: 0.5,
  pattern: {
    type: "stripes",
    width_mm: 0.9,
    gap_mm: 2.6,
    angle: 40,
    depth_mm: 0,
    along: { direction: [0, 1, 0] },
  },
});
const PATTERNS: any[] = [
  stripes(
    "m8a",
    "#c9a032",
    { body: "mag_well" },
    [
      [606, 648],
      [640, 648],
      [640, 697],
      [616, 697],
    ],
    0.046,
  ),
  stripes(
    "m8b",
    "#c98a32",
    { body: "butt_pad" },
    [
      [1428, 498],
      [1448, 498],
      [1448, 536],
      [1428, 536],
    ],
    0.036,
  ),
  stripes(
    "m8c",
    "#c9a032",
    { region: "rg:seg9" },
    [
      [816, 382],
      [836, 382],
      [836, 416],
      [816, 416],
    ],
    0.028,
  ),
  {
    id: "grip_pebble",
    kind: "pattern",
    on: { name: "grip_panel*" },
    colour: "#1d1e21",
    roughness: 0.92,
    pattern: {
      type: "knurl",
      scale_mm: 1.0,
      depth_mm: 0.1,
      colour2: "#141517",
      angle: 30,
      along: { direction: [0, 1, 0] },
    },
  },
  {
    id: "band_ribs",
    kind: "pattern",
    on: { body: ["c_band", "c_band_r"] },
    colour: "#1c1d20",
    roughness: 0.9,
    pattern: {
      type: "ribs",
      scale_mm: 6,
      depth_mm: 0.3,
      along: { direction: [0, 0, 1] },
    },
  },
  {
    id: "pad_ribs",
    kind: "pattern",
    on: { body: "butt_pad" },
    mask: maskL(
      [
        [1440, 560],
        [1508, 560],
        [1508, 600],
        [1440, 600],
      ],
      0.036,
    ),
    colour: "#1f2023",
    roughness: 0.9,
    pattern: {
      type: "ribs",
      scale_mm: 2.4,
      depth_mm: 0.2,
      along: { direction: [0, 1, 0] },
    },
  },
];
doc = St.addLayers(doc, PATTERNS, { before: MARKS[0].id }).doc;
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
const r = St.evaluateSurface(doc, mesh, { origin_px: { Lp: OP } }, cache);
console.log(`evaluate ${secs(t0)}`);
fs.writeFileSync(path.join(out, "reply.txt"), r.reply);
console.log(
  r.reply
    .split("\n")
    .filter((l: string) => !/^(unwrap|bake):/.test(l))
    .join("\n")
    .slice(0, 2500),
);
console.log(`statements: ${statements}`);

const studio = new Studio();
const base = Uint8ClampedArray.from(r.maps.baseColor);
const ov = r.maps.sheetOverlay;
if (ov)
  for (let i = 0; i < base.length; i += 4) {
    const a = ov[i + 3]! / 255;
    if (a)
      for (let k = 0; k < 3; k++)
        base[i + k] = Math.round(base[i + k]! * (1 - a) + ov[i + k]! * a);
  }
const tm = texturedMesh(mesh, r.layout, r.maps, {
  occlusion: 0.6,
  baseColor: base,
});
// the pictures' key light comes from above, in front and toward the seen side
const light = (side: number) => ({
  key: [0.45 * side, 0.8, 0.4] as V3,
  space: "world" as const,
});
const LOOK = {
  look: { preset: "flat_studio" as const, check: ["#5d6e63", "#202225"] },
};
const save = (s: any, name: string) => {
  fs.writeFileSync(path.join(out, name), s.png);
  console.log(sheetLine(s, name).slice(0, 160));
};
const through = (name: string, crop?: [number, number, number, number]) => {
  // the whole picture when no crop is given (the picture's own camera either way)
  const full = pics[name].size_px;
  const p = perspectiveReference(tdoc, name, crop ?? [0, 0, full[0], full[1]]);
  return {
    file: p.file,
    ...(p.crop ? { crop: p.crop } : {}),
    view: { name: `picture ${name}`, camera: p.camera },
    overlay: false,
  };
};
t0 = t();
if (want.has("eight"))
  save(
    await studio.sheet(tm, {
      mode: "textured",
      tile: 800,
      edges: false,
      ...LOOK,
      light: light(1),
    }),
    "eight.png",
  );
for (const [k, side] of [
  ["L", 1],
  ["R", -1],
] as const)
  if (want.has(k))
    save(
      await studio.sheet(tm, {
        mode: "textured",
        tile: 1100,
        edges: false,
        ...LOOK,
        light: light(side),
        views: [],
        reference: through(k),
      }),
      `beside-${k}.png`,
    );
if (want.has("close")) {
  const crops: Record<string, [number, number, number, number]> = {
    housing: [690, 280, 560, 200],
    shrouds: [110, 280, 620, 250],
    mag: [560, 460, 330, 270],
    butt: [1150, 300, 380, 330],
    front: [100, 320, 220, 180],
    stock: [860, 380, 390, 260],
  };
  for (const [n, crop] of Object.entries(crops))
    save(
      await studio.sheet(tm, {
        mode: "textured",
        tile: 800,
        edges: false,
        ...LOOK,
        light: light(1),
        views: [],
        reference: through("L", crop),
      }),
      `close-${n}.png`,
    );
}
if (want.has("marks")) {
  const { decalPictureClose } = await import(S("surface/decal.ts"));
  const pic = await decode(pics.L.file);
  const groups: [string, string[]][] = [
    ["rail", ["m1", "m11"]],
    ["button", ["m2", "m2a"]],
    ["housing", ["m3", "m4", "m5", "m6a", "m6b"]],
    ["pad", ["m7", "m7a"]],
    ["mag", ["m9"]],
    ["stock", ["m10"]],
  ];
  for (const [name, ids] of groups) {
    const ds = r.maps.decals.filter((d: any) => ids.includes(d.id));
    if (!ds.length) {
      console.log(`${name}: NOT PLACED`);
      continue;
    }
    const c = decalPictureClose(
      ds,
      { basis: BL },
      { file: pics.L.file, width: pic.width, height: pic.height },
      { aspect: 1.6, name },
    );
    console.log(c.text);
    save(
      await studio.sheet(tm, {
        mode: "textured",
        tile: 700,
        edges: false,
        ...LOOK,
        light: light(1),
        views: [],
        reference: c.reference,
      }),
      `mark-${name}.png`,
    );
  }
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
