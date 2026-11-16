// T2a use run (not product code): the pan pistol's second-pass look, after T1a's look.ts. One
// 2048 map set (materials by body, wear layers, the detailed build baked onto the plain one), a
// script paint pass for what the layers cannot state (paint.ts), smooth shading from the document
// (hard only past 40 degrees) in every sheet and in the glb, sheets target | textured | clay through
// the target's four views, eight views, close-ups; with FINAL=1 the hero, the game glb (origin at
// the grip, -Z forward, named nodes, muzzle and eject empties), its first-person render and the
// before | after sheet against T1a's glb.
//
//   node docs/plans/3d-replan/handover/T2a/look.ts <build dir> <out dir> clay|pass
//
// Env: MAP, RAYS, OCC, EXPO, ENV, CAGE, FINAL, NOPAINT (layers only), DENS (JSON unwrap regions),
// BEFORE (T1a glb, default C:/dev-overflow/claude-tmp/T1a/final/pan-pistol.glb).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { CENTRE } from "./target.ts";
import { S as DS } from "./design.ts";
import { paint } from "./paint.ts";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { Studio } = await import(S("look/sheet.ts"));
const { texturedMesh } = await import(S("surface/look.ts"));
const { bodyOf } = await import(S("surface/select.ts"));
const St = await import(S("surface/statements.ts"));
const { fromRegionMesh } = await import(S("look/mesh.ts"));
const { documentNormals } = await import(S("look/normals.ts"));
const { hardDoc } = await import(
  new URL("test/3d/surface/solids.ts", root).href
);
const sharp = createRequire(import.meta.url)("sharp");

const [buildDir, outDir, stage = "clay"] = process.argv.slice(2);
const env = process.env;
const out = outDir!;
fs.mkdirSync(out, { recursive: true });
const TARGET = env.TARGET ?? "C:/dev-overflow/claude-tmp/T1a/design";
const now = () => performance.now();
const secs = (t0: number) => +((now() - t0) / 1000).toFixed(1);
const times: Record<string, number> = {};
const T0 = now();
/** Smooth shading: hard only at creases past 40 degrees (stated edges, borders and folds alike). */
const SHADE = { angle: 40, border: 40, least: 40 };

// ---------------------------------------------------------------- the target's views
const SC = 2.6;
const TW = 1000,
  TH = 700;
const VIEW_NAME: Record<string, string> = {
  side: "left",
  top: "top",
  front: "front",
  three_quarter: "front_left",
};
const originPx = (v: string): [number, number] => [
  TW / 2 - CENTRE[v]![0] * SC,
  TH / 2 + CENTRE[v]![1] * SC,
];
const VIEWS = ["side", "top", "front", "three_quarter"];

// ---------------------------------------------------------------- materials
const materials: Record<string, any> = {
  paint: { colour: "#46565a", roughness: 0.6, metallic: 0.1 },
  raw: { colour: "#67645e", roughness: 0.5, metallic: 0.9 },
  dark: { colour: "#232426", roughness: 0.6, metallic: 0.65 },
  pipe: { colour: "#4e4640", roughness: 0.8, metallic: 0.5 },
  galv: { colour: "#8a8d88", roughness: 0.5, metallic: 0.9 },
  bright: { colour: "#6c6964", roughness: 0.5, metallic: 1 },
  stainless: { colour: "#b6b9bb", roughness: 0.3, metallic: 1 },
  olive: { colour: "#3c4528", roughness: 0.66, metallic: 0.05 },
  brass: { colour: "#a8823f", roughness: 0.38, metallic: 1 },
  wood: { colour: "#7a5130", roughness: 0.72, metallic: 0 },
  tape: { colour: "#1b1b1a", roughness: 0.5, metallic: 0 },
  cloth: { colour: "#7a2a20", roughness: 0.95, metallic: 0 },
  copper: { colour: "#a8603a", roughness: 0.4, metallic: 1 },
  weld: { colour: "#3a3430", roughness: 0.75, metallic: 0.6 },
  knob: { colour: "#1d1d1c", roughness: 0.45, metallic: 0 },
  zinc: { colour: "#949288", roughness: 0.45, metallic: 0.9 },
  ...JSON.parse(env.MATS ?? "{}"),
};
const RIBS = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => `rib${k}`);
const BODIES: Record<string, string[]> = {
  paint: ["receiver", "throat"],
  raw: ["patch", "strap", "guard", "latch"],
  dark: [
    "barrel",
    "rear_post",
    "front_post",
    "bridge",
    "front_sight",
    "collar",
  ],
  pipe: ["shroud"],
  galv: ["union", "end_nut", "cscrew0", "cscrew1", "ferrule"],
  bright: ["brake", "trigger", "handle", "end_bolt", "gstud0", "gstud1"],
  stainless: ["clamp0", "clamp1", "cbox0", "cbox1"],
  olive: ["pan", ...RIBS],
  brass: ["key_stem", "key_wing"],
  wood: ["grip"],
  tape: ["tape0", "tape1", "tape2", "tape3", "tape_tail"],
  cloth: ["rag0", "rag1", "rag2", "rag_knot", "rag_end0", "rag_end1"],
  copper: ["wire"],
  weld: [
    "bead",
    "w_patch",
    "w_top",
    "w_topr",
    "w_bot",
    "w_throat",
    "w_rpost",
    "w_union",
  ],
  knob: ["knob"],
  zinc: [
    "rear_sight",
    "gbolt0",
    "gbolt1",
    "gnut0",
    "gnut1",
    "gwash0",
    "gwash1",
    "gnwash0",
    "gnwash1",
    "sscrew0",
    "sscrew1",
    "collar_bolt",
  ],
};
const SOFT = new Set([
  ...BODIES.wood!,
  ...BODIES.tape!,
  ...BODIES.cloth!,
  "knob",
]);

// ---------------------------------------------------------------- meshes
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
  const used = new Uint8Array(mesh.regions.length);
  for (const r of mesh.region) used[r] = 1;
  const map = new Int32Array(mesh.regions.length).fill(-1);
  const regions: { name: string }[] = [];
  mesh.regions.forEach((r, i) => {
    if (used[i]) {
      map[i] = regions.length;
      regions.push(r);
    }
  });
  mesh.region = mesh.region.map((r) => map[r]!);
  mesh.regions = regions;
  const ops = JSON.parse(
    fs.readFileSync(path.join(dir, "recipe.json"), "utf8"),
  );
  return { mesh, ops, file: path.join(dir, "weapon.json") };
};
const docOf = (ops: any[]) =>
  hardDoc(
    "pistol",
    ops.map((o: any) => [o.id, o.kind, o.stage, o.params, o.inputs]),
  );
const high = load(path.join(buildDir!, "high"));
const plainDir = path.join(buildDir!, "plain");
const plain = fs.existsSync(path.join(plainDir, "weapon.json"))
  ? load(plainDir)
  : null;
const low = plain ?? high;
console.log(
  `plain ${low.mesh.region.length} triangles${plain ? `, detailed ${high.mesh.region.length}` : " (no plain build: detailed only)"}`,
);

// ---------------------------------------------------------------- sheet helpers
const studio = new Studio();
const LOOK = {
  exposure: Number(env.EXPO ?? 1.0),
  environment: env.ENV ?? "bench",
};
type Tile = { x: number; y: number; w: number; h: number };
const render = async (m: any, v: string, opts: object) => {
  const s = await studio.sheet(m, {
    tile: TW,
    edges: false,
    views: [],
    reference: {
      file: path.join(TARGET, `target-${v}.png`),
      view: VIEW_NAME[v],
      mpp: 0.001 / SC,
      origin: originPx(v),
      overlay: false,
    },
    light: { key: [0.35, 0.8, 0.5], space: "camera" },
    shading: SHADE,
    ...opts,
  } as never);
  const tiles = (s as any).tiles as Tile[];
  return {
    png: Buffer.from(s.png),
    pic: tiles[0]!,
    model: tiles[tiles.length > 1 ? 1 : 0]!,
    line: String((s as any).line ?? ""),
  };
};
const cut = (r: Awaited<ReturnType<typeof render>>, t: Tile, h: number) =>
  sharp(r.png)
    .extract({ left: t.x, top: t.y, width: t.w, height: t.h })
    .resize({ height: h })
    .png()
    .toBuffer() as Promise<Buffer>;
const stack = async (rows: Buffer[][], file: string) => {
  const comp: any[] = [];
  let y = 0,
    Wd = 0;
  for (const r of rows) {
    let x = 0,
      hmax = 0;
    for (const b of r) {
      const md = await sharp(b).metadata();
      comp.push({ input: b, left: x, top: y });
      x += md.width + 6;
      hmax = Math.max(hmax, md.height);
    }
    Wd = Math.max(Wd, x);
    y += hmax + 6;
  }
  await sharp({
    create: { width: Wd, height: y, channels: 3, background: "#101010" },
  })
    .composite(comp)
    .png()
    .toFile(file);
};
const label = async (png: Buffer, name: string, w = 700, h = 700) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="40"><rect width="${w}" height="40" fill="#101010"/><text x="10" y="28" font-family="Arial" font-size="22" fill="#e0e0e0">${name}</text></svg>`;
  const img = await sharp(png).resize(w, h, { fit: "cover" }).png().toBuffer();
  return (await sharp({
    create: { width: w, height: h + 40, channels: 3, background: "#101010" },
  })
    .composite([
      { input: Buffer.from(svg), left: 0, top: 0 },
      { input: img, left: 0, top: 40 },
    ])
    .png()
    .toBuffer()) as Buffer;
};

// ---------------------------------------------------------------- clay
if (stage === "clay") {
  const t = now();
  const clay = fromRegionMesh(high.mesh as never, "clay");
  const rows: Buffer[][] = [];
  for (const v of VIEWS) {
    const r = await render(clay, v, { mode: "clay" });
    rows.push([await cut(r, r.pic, 520), await cut(r, r.model, 520)]);
  }
  const f = path.join(out, "clay.png");
  await stack(rows, f);
  console.log(`${f}: target | clay; ${secs(t)} s`);
  await studio.close();
  process.exit(0);
}

// ---------------------------------------------------------------- the surface
const owners = St.surfaceParts(docOf(low.ops), low.mesh as never).strips.owners;
const bodies = new Set<string>();
for (let t = 0; t < low.mesh.region.length; t++)
  bodies.add(bodyOf(low.mesh.regions[low.mesh.region[t]!]!.name, owners));
console.log(`bodies: ${[...bodies].join(" ")}`);
const has = (b: string) => bodies.has(b);
const hasName = (pat: string) => {
  const re = new RegExp(
    `^${pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
  );
  return low.mesh.regions.some((r) => re.test(r.name));
};
const assign: any[] = [
  { id: "a_all", material: "raw", name: ["*"] },
  ...Object.entries(BODIES)
    .map(([mat, bs]) => ({
      id: `a_${mat}`,
      material: mat,
      body: bs.filter(has),
    }))
    .filter((a) => a.body.length),
  { id: "a_pb", material: "zinc", name: ["pb0*", "pb3*"].filter(hasName) },
  { id: "a_pb1", material: "dark", name: ["pb1*"].filter(hasName) },
  { id: "a_pb2", material: "brass", name: ["pb2*"].filter(hasName) },
  ...JSON.parse(env.ASSIGN ?? "[]"),
].filter((a) => !a.name || a.name.length);

let doc: any = docOf(high.ops);
const MAP = Number(env.MAP ?? 2048);
// texel density: the parts the player sees from behind and above get more of the map; the bore
// and the inner faces less (DENS overrides)
const DENS: any[] = env.DENS
  ? JSON.parse(env.DENS)
  : [
      {
        body: [
          "grip",
          "receiver",
          "patch",
          "pan",
          ...RIBS,
          "strap",
          "end_nut",
          "rear_post",
          "bridge",
          "rear_sight",
          ...BODIES.tape!,
          ...BODIES.cloth!,
          "handle",
          "knob",
          "throat",
        ].filter(has),
        factor: 1.6,
      },
      { body: ["wire", "w_union", "bead"].filter(has), factor: 0.6 },
    ].filter((d) => d.body.length);
doc = St.setUnwrap(
  doc,
  { size: MAP, maxSize: MAP, ...(DENS.length ? { regions: DENS } : {}) },
  { occlusion: { rays: Number(env.RAYS ?? 12) } },
).doc;
doc = St.assign(doc, assign as never, materials).doc;
if (plain) {
  doc = St.setDetail(doc, {
    features: JSON.parse(
      fs.readFileSync(path.join(buildDir!, "detail.json"), "utf8"),
    ),
    cage_mm: Number(env.CAGE ?? 1.4),
    occlusion: { rays: Number(env.RAYS ?? 12) },
  }).doc;
  doc = St.addLayers(doc, [
    { id: "detail", kind: "baked", baked: { normal: true, occlusion: 1 } },
  ] as never).doc;
}
const metal = [...bodies].filter((b) => !SOFT.has(b));
const painted = ["receiver", "throat", "pan", ...RIBS].filter(has);
const P = (z: number, y: number, x = 0): number[] => [
  x / 1000,
  y / 1000,
  z / 1000,
];
const layers: any[] = [
  // closed-in corners darken with old grime and rust (the script adds pitted patches and runs)
  {
    id: "rust",
    kind: "fill",
    on: {
      body: metal.filter(
        (b) =>
          !["pan", "brake", "key_stem", "key_wing", "wire"].includes(b) &&
          !/^rib/.test(b),
      ),
    },
    mask: [{ occlusion: [0, 0.45], soft: 0.12 }],
    colour: "#4a2412",
    roughness: 0.95,
    metallic: 0.1,
    opacity: 0.5,
  },
  // the paint wears through to bright steel on exposed edges
  {
    id: "bare_edges",
    kind: "fill",
    on: { body: metal },
    mask: [
      { curvature: [0.6, 1], soft: 0.12 },
      { occlusion: [0.8, 1], soft: 0.1 },
    ],
    colour: "#b9b4a8",
    roughness: 0.3,
    metallic: 1,
    opacity: 0.6,
  },
  // the barrel's heat tint past the shroud: straw, then purple and blue toward the brake
  {
    id: "heat_straw",
    kind: "fill",
    on: { body: ["barrel"].filter(has) },
    mask: [{ height: { axis: "z", from: 0.1, to: 0.118 }, soft: 0.004 }],
    colour: "#8a6a32",
    roughness: 0.4,
    metallic: 0.9,
    opacity: 0.45,
  },
  {
    id: "heat_blue",
    kind: "fill",
    on: { body: ["barrel", "bead"].filter(has) },
    mask: [{ height: { axis: "z", from: 0.115, to: 0.13 }, soft: 0.004 }],
    colour: "#3b3466",
    roughness: 0.35,
    metallic: 0.9,
    opacity: 0.55,
  },
  // the shroud's drilled holes: dark inside (the bake gives their walls and floors)
  ...(plain
    ? [
        {
          id: "holes_dark",
          kind: "fill",
          on: { body: ["shroud"].filter(has) },
          mask: [{ baked: { detail: true } }],
          colour: "#0d0b0a",
          roughness: 0.9,
          metallic: 0.2,
        },
      ]
    : []),
  {
    id: "scuffs",
    kind: "wear",
    on: {
      body: [...painted, "brake", "bridge", "patch", "guard", "strap"].filter(
        has,
      ),
    },
    wear: { strength: 0.6, scuffs: { width_mm: 0.6, scale_mm: 3 } },
  },
  {
    id: "grime",
    kind: "wear",
    on: { body: [...bodies] },
    wear: { strength: 0.45, dust: { scale_mm: 20 }, smudges: { scale_mm: 35 } },
  },
  {
    id: "lines",
    kind: "edges",
    edges: {
      convex: { width_mm: 0.4, strength: 0.25 },
      concave: { width_mm: 0.5, strength: 0.6 },
      by: ["wood", "tape", "cloth"]
        .filter((mat) => assign.some((a: any) => a.material === mat))
        .map((mat) => ({ material: mat, convex: false })),
    },
  },
  // soot: round the brake's ports and the muzzle, on the brake's front face
  ...[
    [138, 1],
    [150, 1],
    [138, -1],
    [150, -1],
  ].map(([z, s], k) => ({
    id: `soot${k}`,
    kind: "paint",
    on: { body: ["brake", "bead", "barrel"].filter(has) },
    at: { point: P(z!, 0, s! * 12) },
    radius: 0.013,
    hardness: 0.15,
    colour: "#14110f",
    roughness: 0.9,
    metallic: 0.1,
    opacity: 0.85,
  })),
  {
    id: "soot_muzzle",
    kind: "paint",
    on: { body: ["brake"].filter(has) },
    at: { point: P(160, 0) },
    radius: 0.011,
    hardness: 0.3,
    colour: "#100e0c",
    roughness: 0.9,
    metallic: 0.1,
    opacity: 0.9,
  },
  // grease along the charging slot and on the bolt handle's root
  ...[-62, -48, -34].map((z, k) => ({
    id: `grease${k}`,
    kind: "paint",
    on: { body: ["receiver", "handle"].filter(has) },
    at: { point: P(z, -4, -13) },
    radius: 0.008,
    hardness: 0.25,
    colour: "#17130e",
    roughness: 0.22,
    metallic: 0.3,
    opacity: 0.65,
  })),
  {
    id: "weave",
    kind: "pattern",
    on: { body: BODIES.cloth!.filter(has) },
    colour: "#7a2a20",
    roughness: 0.95,
    pattern: {
      type: "weave",
      scale_mm: 0.8,
      depth_mm: 0.15,
      colour2: "#45150f",
      along: { direction: [0, 1, 0] },
    },
  },
  {
    id: "tape_ribs",
    kind: "pattern",
    on: { body: BODIES.tape!.filter(has) },
    colour: "#202020",
    roughness: 0.45,
    pattern: {
      type: "ribs",
      scale_mm: 2.5,
      depth_mm: 0.05,
      colour2: "#121212",
      along: { direction: [0, 0.27, -0.96] },
    },
  },
  {
    id: "knurl",
    kind: "pattern",
    on: { body: ["knob"].filter(has) },
    colour: "#232322",
    roughness: 0.6,
    pattern: {
      type: "knurl",
      scale_mm: 1.2,
      depth_mm: 0.2,
      colour2: "#0e0e0e",
      along: { direction: [1, 0, 0] },
    },
  },
].filter((l) => !l.on?.body || l.on.body.length);
const decals: any[] = [];
if (has("patch") && hasName("patch:side_left*"))
  decals.push({
    id: "stamp",
    kind: "decal",
    colour: "#1c1a18",
    opacity: 0.92,
    decal: {
      face: "patch:side_left",
      text: ["HOLLOW-9", "No 7"],
      height_mm: Number(env.STAMP_MM ?? 3.0),
      weight: 0.6,
      line_gap: 0.7,
      contrast: "keep",
      effect: "engraved",
      depth_mm: 0.15,
    },
  });
if (hasName("pan:side.8"))
  decals.push({
    id: "stencil",
    kind: "decal",
    colour: "#cfc8ae",
    opacity: 0.7,
    decal: {
      face: "pan:side.8",
      at: { point: [0.037, 0.044, -0.034] },
      text: ["40 RDS", "9MM"],
      height_mm: 4.5,
      stencil: true,
    },
  });
doc = St.addLayers(doc, [...layers, ...decals] as never).doc;
const cache = new St.SurfaceCache({
  disk: path.join(out, "..", "store", "surface"),
});
const tE = now();
let r: any;
try {
  r = St.evaluateSurface(
    doc,
    low.mesh as never,
    { ...(plain ? { high: high.mesh as never } : {}) } as never,
    cache,
  );
} catch (e) {
  console.log(
    `surface refused: ${String((e as Error).message).slice(0, 1500)}`,
  );
  throw e;
}
times.surface = secs(tE);
console.log(
  `surface: map ${r.maps.size} px at ${(r.layout.density / 1000).toFixed(2)} texels per mm, ${times.surface} s`,
);
console.log(
  r.reply
    .split("\n")
    .slice(0, Number(env.REPLY ?? 40))
    .map((l: string) => `  ${l.slice(0, 700)}`)
    .join("\n"),
);
// measured texel density per body (texels per mm, from the charts)
{
  const per = new Map<string, number[]>();
  for (const c of r.layout.charts) {
    const bname = bodyOf(low.mesh.regions[c.region]!.name, owners);
    (per.get(bname) ?? per.set(bname, []).get(bname)!).push(c.density / 1000);
  }
  console.log(
    `density by body (texels per mm): ${[...per]
      .map(([k, v]) => `${k} ${Math.min(...v).toFixed(2)}`)
      .join(", ")}`,
  );
}
if (!env.NOPAINT) {
  const tP = now();
  const R = DS.receiver;
  const runs: { at: [number, number, number]; len: number }[] = [
    // the patch's bolts
    ...[
      [-61, 3],
      [-36, 5],
      [-31, -5],
      [-55, -7.5],
    ].map(([z, y], k) => ({
      at: [R.half + 4, y! - 2.5, z!] as [number, number, number],
      len: 10 + k * 3,
    })),
    // the top welds, every 9 mm, both sides
    ...Array.from({ length: 11 }, (_, k) => -80 + k * 9.5).flatMap((z, k) => [
      {
        at: [R.half + 0.3, R.y1 - 3.2, z] as [number, number, number],
        len: 6 + (k % 4) * 4,
      },
      {
        at: [-R.half - 0.3, R.y1 - 3.2, z + 4] as [number, number, number],
        len: 5 + ((k + 2) % 4) * 4,
      },
    ]),
    // the patch's top weld
    ...[-66, -52, -38].map((z, k) => ({
      at: [R.half + 1.8, 8.5, z] as [number, number, number],
      len: 12 + k * 4,
    })),
    // the end nut, the strap's screws, the grip bolts
    { at: [9, -3, -89], len: 9 },
    { at: [-9, -3, -91], len: 7 },
    { at: [0, -30, -84], len: 18 },
    // the union's and collar's undersides, the clamp screws
    { at: [10, -8, 28], len: 6 },
    { at: [-10, -8, 30], len: 6 },
    { at: [13, 2, 98], len: 8 },
    { at: [6.5, 12.5, 44], len: 10 },
    { at: [6.5, 12.5, 88], len: 10 },
    { at: [-6, 12.5, 46], len: 12 },
  ];
  const lines = paint({
    bake: r.bake,
    maps: r.maps,
    chartOf: r.layout.chartOf,
    density: r.layout.density,
    runs,
    grip: { top: DS.grip.top, bottom: DS.grip.bottom },
    painted: ["receiver", "throat", "pan", ...RIBS, "bridge", "guard"].filter(
      has,
    ),
    rusty: [
      "receiver",
      "patch",
      "throat",
      "end_nut",
      "strap",
      "guard",
      "shroud",
      "union",
      "latch",
      "rear_post",
      "front_post",
      "bridge",
      "collar",
      "barrel",
      "w_patch",
      "w_top",
      "w_topr",
      "w_bot",
      "bead",
      "w_union",
      "gbolt0",
      "gbolt1",
      "gnut0",
      "gnut1",
      "clamp0",
      "clamp1",
    ].filter(has),
    scratched: [
      "receiver",
      "pan",
      "bridge",
      "patch",
      "brake",
      "guard",
      "strap",
      "throat",
    ].filter(has),
    cloth: BODIES.cloth!.filter(has),
    soot: [
      ...[138, 150].flatMap((z) =>
        [1, -1].map((sx) => ({
          body: "brake",
          at: [sx * 12, 0, z] as [number, number, number],
          r: 9,
        })),
      ),
      { body: "brake", at: [0, 0, 160], r: 11 },
      { body: "bead", at: [0, 0, 127], r: 5 },
    ].filter((s) => has(s.body)),
  });
  times.paint = secs(tP);
  for (const l of lines) console.log(`  ${l}`);
}
const tm = texturedMesh(low.mesh as never, r.layout as never, r.maps as never, {
  occlusion: Number(env.OCC ?? 0.6),
});

// ---------------------------------------------------------------- sheets
const tS = now();
const rows: Buffer[][] = [];
for (const v of VIEWS) {
  const a = await render(tm, v, { mode: "textured", ...LOOK });
  const c = await render(tm, v, { mode: "clay", detail: true });
  rows.push([
    await cut(a, a.pic, 520),
    await cut(a, a.model, 520),
    await cut(c, c.model, 520),
  ]);
  if (v === "side") console.log(`  sheet: ${a.line.slice(0, 900)}`);
}
await stack(rows, path.join(out, "sheet.png"));
times.sheets = secs(tS);
console.log(
  `${path.join(out, "sheet.png")}: target | textured | clay with detail`,
);
const views8 = [0, 45, 90, 135, 180, 225, 270, 315].map((az) => ({
  az,
  el: 18,
  name: `az${az}`,
}));
{
  const s = await studio.sheet(tm, {
    mode: "textured",
    tile: 900,
    columns: 4,
    edges: false,
    views: views8,
    shading: SHADE,
    ...LOOK,
  } as never);
  fs.writeFileSync(path.join(out, "views.png"), Buffer.from(s.png));
}
console.log(`${path.join(out, "views.png")}: eight textured views`);
// close-ups: boxes in metres (model axes: x left, y up, z to the muzzle), a view each
const CROPS: [string, [number[], number[]], string][] = [
  [
    "handle: wood, tape, rag, strap (left)",
    [
      [-0.022, -0.118, -0.1],
      [0.024, -0.012, -0.03],
    ],
    "75:5",
  ],
  [
    "handle from behind and above",
    [
      [-0.024, -0.118, -0.105],
      [0.024, -0.005, -0.03],
    ],
    "200:35",
  ],
  [
    "pan rim, lid, key",
    [
      [-0.03, 0.015, -0.095],
      [0.06, 0.05, -0.0],
    ],
    "40:22",
  ],
  [
    "patch, stamp, welds",
    [
      [0.0, -0.018, -0.08],
      [0.018, 0.016, -0.018],
    ],
    "90:5",
  ],
  [
    "shroud, clamps, barrel tint",
    [
      [-0.016, -0.016, 0.034],
      [0.018, 0.02, 0.13],
    ],
    "60:20",
  ],
  [
    "brake, soot",
    [
      [-0.016, -0.016, 0.118],
      [0.016, 0.016, 0.166],
    ],
    "50:15",
  ],
];
const closeups = async (m: any, opts: object, file: string) => {
  const tiles: Buffer[] = [];
  for (const [name, box, view] of CROPS) {
    const s = await studio.sheet(m, {
      mode: "textured",
      tile: 700,
      edges: false,
      views: [view],
      close: { box, pad: 0.003 },
      ...LOOK,
      ...opts,
    } as never);
    tiles.push(await label(Buffer.from(s.png), name));
  }
  await stack([tiles.slice(0, 3), tiles.slice(3, 6)], file);
  return tiles;
};
const after = await closeups(
  tm,
  { shading: SHADE },
  path.join(out, "closeups.png"),
);
console.log(`${path.join(out, "closeups.png")}: six close-ups`);
times.closeups = secs(tS);

// ---------------------------------------------------------------- final: hero, glb, first person, before | after
if (env.FINAL) {
  const tH = now();
  const hero = await studio.sheet(tm, {
    mode: "textured",
    tile: 2200,
    edges: false,
    views: [{ az: 38, el: 20, name: "hero" }],
    shading: SHADE,
    ...LOOK,
    environment: env.HERO_ENV ?? "dark-room",
    exposure: Number(env.HERO_EXPO ?? 1.4),
  } as never);
  fs.writeFileSync(path.join(out, "hero.png"), Buffer.from(hero.png));
  times.hero = secs(tH);
  console.log(`${path.join(out, "hero.png")}: hero`);
  const tG = now();
  const glbFile = path.join(out, "pan-pistol.glb");
  const info = await writeGameGlb(
    low.mesh,
    r.layout.uv as Float32Array,
    r.maps,
    glbFile,
  );
  times.glb = secs(tG);
  console.log(`${glbFile}: ${info}`);
  const back = await studio.readMesh(glbFile);
  // first person: 0.25 m behind the grip, 0.08 m above it, looking along -Z
  const fp = await studio.sheet(back, {
    mode: "textured",
    tile: 1600,
    edges: false,
    views: [
      {
        name: "first person",
        camera: { fov: 55, position: [0, 0.08, 0.25], target: [0, 0.08, -1] },
      },
    ],
    ...LOOK,
    environment: env.HERO_ENV ?? "dark-room",
    exposure: Number(env.HERO_EXPO ?? 1.3),
  } as never);
  fs.writeFileSync(path.join(out, "first-person.png"), Buffer.from(fp.png));
  console.log(
    `${path.join(out, "first-person.png")}: the glb read back, first-person camera; ${String((fp as any).line ?? "").slice(0, 400)}`,
  );
  const s = await studio.sheet(back, {
    mode: "textured",
    tile: 900,
    columns: 2,
    edges: false,
    views: ["front_left", "back_right"],
    ...LOOK,
  } as never);
  fs.writeFileSync(path.join(out, "glb-loaded.png"), Buffer.from(s.png));
  console.log(
    `${path.join(out, "glb-loaded.png")}: the glb read back and drawn`,
  );
  // before | after: T1a's glb (model axes as ours before the export turn) against this pass
  const beforeFile =
    env.BEFORE ?? "C:/dev-overflow/claude-tmp/T1a/final/pan-pistol.glb";
  if (fs.existsSync(beforeFile)) {
    const before = await studio.readMesh(beforeFile);
    const vv = [
      { az: 38, el: 20, name: "three-quarter" },
      { az: 90, el: 0, name: "left" },
      { az: 200, el: 30, name: "behind, above" },
    ];
    const rowsBA: Buffer[][] = [];
    for (const v of vv) {
      const a = await studio.sheet(before, {
        mode: "textured",
        tile: 800,
        edges: false,
        views: [v],
        ...LOOK,
      } as never);
      const b = await studio.sheet(tm, {
        mode: "textured",
        tile: 800,
        edges: false,
        views: [v],
        shading: SHADE,
        ...LOOK,
      } as never);
      rowsBA.push([
        await label(Buffer.from(a.png), `first pass: ${v.name}`, 640, 640),
        await label(Buffer.from(b.png), `second pass: ${v.name}`, 640, 640),
      ]);
    }
    const beforeTiles = await closeups(
      before,
      {},
      path.join(out, "closeups-before.png"),
    );
    for (const k of [0, 2, 4])
      rowsBA.push([
        await sharp(beforeTiles[k]!).resize(640).png().toBuffer(),
        await sharp(after[k]!).resize(640).png().toBuffer(),
      ]);
    await stack(rowsBA, path.join(out, "before-after.png"));
    console.log(
      `${path.join(out, "before-after.png")}: first pass | second pass, three views and three close-ups`,
    );
  }
}
times.total = secs(T0);
console.log(
  `seconds: ${Object.entries(times)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ")}`,
);
await studio.close();
process.exit(0);

/**
 * The game glb (glTF 2.0 binary, our own writer): origin at the grip where the hand holds, -Z
 * forward along the barrel, +Y up, metres; nodes `body`, `pan`, `bolt_handle`, `trigger` (each with
 * its pivot as the node's translation), empties `muzzle` and `eject`; normals smooth from the
 * document (hard only past 40 degrees, `documentNormals`), tangents from the UVs; one material with
 * base colour, occlusion-roughness-metallic and normal maps.
 */
async function writeGameGlb(
  mesh: RM,
  uv: Float32Array,
  maps: any,
  file: string,
) {
  const nT = mesh.triangles.length / 3;
  if (uv.length !== nT * 6)
    throw new Error(`uv length ${uv.length}: want ${nT * 6} (per corner)`);
  const { normals, counts } = documentNormals(
    {
      positions: mesh.positions,
      indices: mesh.triangles,
      region: mesh.region,
      regionNames: mesh.regions.map((r) => r.name),
      hardEdges: mesh.hardEdges,
    },
    SHADE,
  );
  // the grip's hold: 40 % down the handle's spine (mm), the export turn: half round about Y
  const g = DS.grip;
  const O = [
    0,
    g.top[1] + (g.bottom[1] - g.top[1]) * 0.4,
    g.top[2] + (g.bottom[2] - g.top[2]) * 0.4,
  ].map((v) => v / 1000);
  const X = (p: number[]): number[] => [
    -(p[0]! - O[0]!),
    p[1]! - O[1]!,
    -(p[2]! - O[2]!),
  ];
  const Xn = (n: number[]): number[] => [-n[0]!, n[1]!, -n[2]!];
  const GROUP: Record<string, string> = {};
  for (const b of ["pan", ...RIBS, "key_stem", "key_wing"]) GROUP[b] = "pan";
  for (const b of ["handle", "knob"]) GROUP[b] = "bolt_handle";
  GROUP.trigger = "trigger";
  // pivots in model mm: the pan's spindle, the handle's root in the slot, the trigger's pin
  const PIVOT: Record<string, number[]> = {
    body: X(O),
    pan: X([0, 0.02, -0.034]),
    bolt_handle: X([-0.008, -0.004, -0.03]),
    trigger: X([0, -0.0155, -0.0015]),
  };
  PIVOT.body = [0, 0, 0];
  const groups = ["body", "pan", "bolt_handle", "trigger"];
  const perGroup = new Map<
    string,
    {
      pos: number[];
      nrm: number[];
      tex: number[];
      idx: number[];
      weld: Map<string, number>;
    }
  >();
  for (const gname of groups)
    perGroup.set(gname, {
      pos: [],
      nrm: [],
      tex: [],
      idx: [],
      weld: new Map(),
    });
  const regionGroup = mesh.regions.map(
    (rg) => GROUP[bodyOf(rg.name, owners)] ?? "body",
  );
  for (let t = 0; t < nT; t++) {
    const G = perGroup.get(regionGroup[mesh.region[t]!]!)!;
    const pv = PIVOT[regionGroup[mesh.region[t]!]!]!;
    for (let k = 0; k < 3; k++) {
      const v = mesh.triangles[t * 3 + k]!;
      const p = X([
        mesh.positions[v * 3]!,
        mesh.positions[v * 3 + 1]!,
        mesh.positions[v * 3 + 2]!,
      ]);
      const n = Xn([
        normals[(t * 3 + k) * 3]!,
        normals[(t * 3 + k) * 3 + 1]!,
        normals[(t * 3 + k) * 3 + 2]!,
      ]);
      const u = uv[(t * 3 + k) * 2]!,
        w = uv[(t * 3 + k) * 2 + 1]!;
      const key = `${v},${u.toFixed(6)},${w.toFixed(6)},${n.map((x) => x.toFixed(4)).join(",")}`;
      let id = G.weld.get(key);
      if (id === undefined) {
        id = G.pos.length / 3;
        G.weld.set(key, id);
        G.pos.push(p[0]! - pv[0]!, p[1]! - pv[1]!, p[2]! - pv[2]!);
        G.nrm.push(...n);
        G.tex.push(u, w);
      }
      G.idx.push(id);
    }
  }
  const png = async (data: Uint8ClampedArray) =>
    (await sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), {
      raw: { width: maps.size, height: maps.size, channels: 4 },
    })
      .removeAlpha()
      .png({ compressionLevel: 9, adaptiveFiltering: true })
      .toBuffer()) as Buffer;
  // base colour as JPEG (the glb stays under 12 MB), the data maps as PNG
  const jpg = async (data: Uint8ClampedArray) =>
    (await sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), {
      raw: { width: maps.size, height: maps.size, channels: 4 },
    })
      .removeAlpha()
      .jpeg({ quality: 92, chromaSubsampling: "4:4:4" })
      .toBuffer()) as Buffer;
  // every map as RGB PNG (the toolset's reader takes PNG only); the base colour falls back to
  // JPEG only when the PNGs would pass the 12 MB budget
  const images = [
    await png(maps.baseColor),
    await png(maps.metallicRoughness),
    await png(maps.normal),
  ];
  const baseJpeg = images.reduce((a, b) => a + b.length, 0) > 10.8e6;
  if (baseJpeg) images[0] = await jpg(maps.baseColor);
  const bufs: Buffer[] = [];
  let len = 0;
  const views: any[] = [];
  const addView = (b: Buffer, target?: number) => {
    const pad = (4 - (len % 4)) % 4;
    if (pad) {
      bufs.push(Buffer.alloc(pad));
      len += pad;
    }
    views.push({
      buffer: 0,
      byteOffset: len,
      byteLength: b.length,
      ...(target ? { target } : {}),
    });
    bufs.push(b);
    len += b.length;
    return views.length - 1;
  };
  const f32 = (a: number[]) => Buffer.from(new Float32Array(a).buffer);
  const accessors: any[] = [];
  const meshes: any[] = [];
  const nodes: any[] = [{ name: "pan_pistol", children: [] as number[] }];
  let tris = 0,
    verts = 0;
  for (const gname of groups) {
    const G = perGroup.get(gname)!;
    if (!G.idx.length) continue;
    // tangents from the UVs (per vertex, accumulated over triangles)
    const vc = G.pos.length / 3;
    const tan = new Float64Array(vc * 3),
      bit = new Float64Array(vc * 3);
    for (let i = 0; i < G.idx.length; i += 3) {
      const [a, b2, c] = [G.idx[i]!, G.idx[i + 1]!, G.idx[i + 2]!];
      const e1 = [0, 1, 2].map((q) => G.pos[b2 * 3 + q]! - G.pos[a * 3 + q]!);
      const e2 = [0, 1, 2].map((q) => G.pos[c * 3 + q]! - G.pos[a * 3 + q]!);
      const du1 = G.tex[b2 * 2]! - G.tex[a * 2]!,
        dv1 = G.tex[b2 * 2 + 1]! - G.tex[a * 2 + 1]!;
      const du2 = G.tex[c * 2]! - G.tex[a * 2]!,
        dv2 = G.tex[c * 2 + 1]! - G.tex[a * 2 + 1]!;
      const det = du1 * dv2 - du2 * dv1;
      if (Math.abs(det) < 1e-14) continue;
      const rr = 1 / det;
      for (const v of [a, b2, c])
        for (let q = 0; q < 3; q++) {
          tan[v * 3 + q] += (e1[q]! * dv2 - e2[q]! * dv1) * rr;
          bit[v * 3 + q] += (e2[q]! * du1 - e1[q]! * du2) * rr;
        }
    }
    const tg: number[] = [];
    for (let v = 0; v < vc; v++) {
      const n = [G.nrm[v * 3]!, G.nrm[v * 3 + 1]!, G.nrm[v * 3 + 2]!];
      let t3 = [tan[v * 3]!, tan[v * 3 + 1]!, tan[v * 3 + 2]!];
      const d = t3[0]! * n[0]! + t3[1]! * n[1]! + t3[2]! * n[2]!;
      t3 = t3.map((x, q) => x - n[q]! * d);
      let l = Math.hypot(...t3);
      if (!(l > 1e-12)) {
        t3 = Math.abs(n[0]!) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        const d2 = t3[0]! * n[0]! + t3[1]! * n[1]! + t3[2]! * n[2]!;
        t3 = t3.map((x, q) => x - n[q]! * d2);
        l = Math.hypot(...t3);
      }
      t3 = t3.map((x) => x / l);
      const cr = [
        n[1]! * t3[2]! - n[2]! * t3[1]!,
        n[2]! * t3[0]! - n[0]! * t3[2]!,
        n[0]! * t3[1]! - n[1]! * t3[0]!,
      ];
      // glTF bitangent = cross(normal, tangent) * w; the map's +Y runs toward -v, so w follows -dv
      const bdot =
        cr[0]! * bit[v * 3]! +
        cr[1]! * bit[v * 3 + 1]! +
        cr[2]! * bit[v * 3 + 2]!;
      tg.push(t3[0]!, t3[1]!, t3[2]!, bdot < 0 ? 1 : -1);
    }
    const min = [0, 1, 2].map((i) =>
      G.pos.reduce(
        (m2, x, j) => (j % 3 === i ? Math.min(m2, x) : m2),
        Infinity,
      ),
    );
    const max = [0, 1, 2].map((i) =>
      G.pos.reduce(
        (m2, x, j) => (j % 3 === i ? Math.max(m2, x) : m2),
        -Infinity,
      ),
    );
    const a0 = accessors.length;
    accessors.push(
      {
        bufferView: addView(f32(G.pos), 34962),
        componentType: 5126,
        count: vc,
        type: "VEC3",
        min,
        max,
      },
      {
        bufferView: addView(f32(G.nrm), 34962),
        componentType: 5126,
        count: vc,
        type: "VEC3",
      },
      {
        bufferView: addView(f32(tg), 34962),
        componentType: 5126,
        count: vc,
        type: "VEC4",
      },
      {
        bufferView: addView(f32(G.tex), 34962),
        componentType: 5126,
        count: vc,
        type: "VEC2",
      },
      {
        bufferView: addView(Buffer.from(new Uint32Array(G.idx).buffer), 34963),
        componentType: 5125,
        count: G.idx.length,
        type: "SCALAR",
      },
    );
    meshes.push({
      name: gname,
      primitives: [
        {
          attributes: {
            POSITION: a0,
            NORMAL: a0 + 1,
            TANGENT: a0 + 2,
            TEXCOORD_0: a0 + 3,
          },
          indices: a0 + 4,
          material: 0,
        },
      ],
    });
    nodes.push({
      name: gname,
      mesh: meshes.length - 1,
      translation: PIVOT[gname],
    });
    nodes[0].children.push(nodes.length - 1);
    tris += G.idx.length / 3;
    verts += vc;
  }
  // empties: the bore's front and the ejection port (on the right side, its middle)
  for (const [name, p] of [
    ["muzzle", [0, 0, 0.16]],
    ["eject", [-0.0135, 0.005, -0.003]],
  ] as const) {
    nodes.push({ name, translation: X([...p]) });
    nodes[0].children.push(nodes.length - 1);
  }
  const imgViews = images.map((b) => addView(b));
  const json = {
    asset: { version: "2.0", generator: "agent-art T2a look.ts (use run)" },
    scene: 0,
    scenes: [{ name: "pan pistol", nodes: [0] }],
    nodes,
    meshes,
    materials: [
      {
        name: "pan_pistol",
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicRoughnessTexture: { index: 1 },
          metallicFactor: 1,
          roughnessFactor: 1,
        },
        occlusionTexture: { index: 1 },
        normalTexture: { index: 2 },
      },
    ],
    samplers: [
      { magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 },
    ],
    images: imgViews.map((bv, i) => ({
      bufferView: bv,
      mimeType: i === 0 && baseJpeg ? "image/jpeg" : "image/png",
      name: ["base_colour", "occlusion_roughness_metallic", "normal"][i],
    })),
    textures: [0, 1, 2].map((i) => ({ sampler: 0, source: i })),
    accessors,
    bufferViews: views,
    buffers: [{ byteLength: 0 }],
  };
  const bin = Buffer.concat(bufs);
  const binPad = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  json.buffers[0]!.byteLength = binPad.length;
  let js = Buffer.from(JSON.stringify(json));
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + js.length + 8 + binPad.length, 8);
  const ch = (n: number, t: number) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(n, 0);
    b.writeUInt32LE(t, 4);
    return b;
  };
  fs.writeFileSync(
    file,
    Buffer.concat([
      header,
      ch(js.length, 0x4e4f534a),
      js,
      ch(binPad.length, 0x004e4942),
      binPad,
    ]),
  );
  const sm = counts.smooth,
    hd = counts.hard;
  return `${tris} triangles, ${verts} vertices in nodes ${nodes.map((n) => n.name).join(", ")}; origin at the grip's hold, -Z forward, +Y up, metres; normals smooth across ${sm.soft + sm.least + sm.border + sm.unstated} edges, hard across ${hd.stated + hd.borders + hd.folds + hd.faceted + hd.open} (over 40 deg); maps ${maps.size} px; ${(fs.statSync(file).size / 1e6).toFixed(1)} MB`;
}
