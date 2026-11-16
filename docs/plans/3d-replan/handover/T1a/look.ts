// T1a use run (not product code): the scrap pan pistol's look, after P2.34's look.ts. One group
// (the pistol is small: one 2048 map), materials by body, wear layers, the detailed build baked
// onto the plain one; sheets target | model through the target's own four views (the target
// picture is the sheet's reference, at its scale and origin), turntable, hero, close-ups, glb.
//
//   node docs/plans/3d-replan/handover/T1a/look.ts <build dir> <out dir> clay|pass
//
// <build dir> holds high/ and plain/ (build.ts). Target pictures: TARGET (default
// C:/dev-overflow/claude-tmp/T1a/design). Env: MAP, RAYS, OCC, EXPO, ENV (surround), CAGE, FINAL
// (hero, close-ups, glb), MATS / ASSIGN (JSON overrides).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { CENTRE } from "./target.ts";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { Studio } = await import(S("look/sheet.ts"));
const { texturedMesh } = await import(S("surface/look.ts"));
const { bodyOf } = await import(S("surface/select.ts"));
const St = await import(S("surface/statements.ts"));
const { fromRegionMesh } = await import(S("look/mesh.ts"));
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

// ---------------------------------------------------------------- the target's views
const SC = 2.6; // px per mm, as target.ts draws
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
  paint: { colour: "#4b5b5e", roughness: 0.62, metallic: 0.1 },
  raw: { colour: "#6f6c66", roughness: 0.5, metallic: 0.9 },
  dark: { colour: "#1f2022", roughness: 0.66, metallic: 0.6 },
  pipe: { colour: "#5b524a", roughness: 0.8, metallic: 0.45 },
  galv: { colour: "#8e918c", roughness: 0.45, metallic: 0.9 },
  bright: { colour: "#8f8b83", roughness: 0.38, metallic: 1 },
  stainless: { colour: "#c3c6c8", roughness: 0.26, metallic: 1 },
  olive: { colour: "#3e4729", roughness: 0.66, metallic: 0.05 },
  brass: { colour: "#b08a48", roughness: 0.35, metallic: 1 },
  wood: { colour: "#6a4428", roughness: 0.72, metallic: 0 },
  tape: { colour: "#1d1d1c", roughness: 0.55, metallic: 0 },
  cloth: { colour: "#7c2e24", roughness: 0.92, metallic: 0 },
  copper: { colour: "#b46a3c", roughness: 0.35, metallic: 1 },
  weld: { colour: "#3b3530", roughness: 0.75, metallic: 0.6 },
  knob: { colour: "#1f1f1e", roughness: 0.4, metallic: 0 },
  zinc: { colour: "#9c9a90", roughness: 0.45, metallic: 0.9 },
  ...JSON.parse(env.MATS ?? "{}"),
};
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
  bright: ["brake", "trigger", "handle", "end_bolt"],
  stainless: ["clamp0", "clamp1", "cbox0", "cbox1"],
  olive: [
    "pan",
    "rib0",
    "rib1",
    "rib2",
    "rib3",
    "rib4",
    "rib5",
    "rib6",
    "rib7",
  ],
  brass: ["key_stem", "key_wing"],
  wood: ["grip"],
  tape: ["tape"],
  cloth: ["cloth"],
  copper: ["wire"],
  weld: ["bead", "w_patch", "w_top", "w_rpost", "w_union"],
  knob: ["knob"],
  zinc: ["rear_sight", "gbolt0", "gbolt1", "gnut0", "gnut1", "collar_bolt"],
};
const SOFT = new Set(["grip", "tape", "cloth", "knob"]);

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
/** A render through a target view: the target picture as the reference, same scale and origin. */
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
/** Rows of panels on a dark ground, 6 px apart. */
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
  console.log(
    `${f}: target | clay, rows side, top, front, three-quarter; ${secs(t)} s`,
  );
  await studio.close();
  process.exit(0);
}

// ---------------------------------------------------------------- the surface
const owners = St.surfaceParts(docOf(low.ops), low.mesh as never).strips.owners;
const ownersHigh = plain
  ? St.surfaceParts(docOf(high.ops), high.mesh as never).strips.owners
  : owners;
void ownersHigh;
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
  // the patch bolts: hex and plug zinc, socket dark, slot brass; seats and sockets dark
  { id: "a_pb", material: "zinc", name: ["pb0*", "pb3*"].filter(hasName) },
  { id: "a_pb1", material: "dark", name: ["pb1*"].filter(hasName) },
  { id: "a_pb2", material: "brass", name: ["pb2*"].filter(hasName) },
  ...JSON.parse(env.ASSIGN ?? "[]"),
].filter((a) => !a.name || a.name.length);

let doc: any = docOf(high.ops);
const MAP = Number(env.MAP ?? 2048);
doc = St.setUnwrap(
  doc,
  { size: MAP, maxSize: MAP },
  { occlusion: { rays: Number(env.RAYS ?? 12) } },
).doc;
doc = St.assign(doc, assign as never, materials).doc;
if (plain) {
  doc = St.setDetail(doc, {
    features: JSON.parse(
      fs.readFileSync(path.join(buildDir!, "detail.json"), "utf8"),
    ),
    cage_mm: Number(env.CAGE ?? 3),
    occlusion: { rays: Number(env.RAYS ?? 12) },
  }).doc;
  doc = St.addLayers(doc, [
    { id: "detail", kind: "baked", baked: { normal: true, occlusion: 1 } },
  ] as never).doc;
}
const metal = [...bodies].filter(
  (b) => !SOFT.has(b) && !["tape", "cloth", "wood"].includes(b),
);
const painted = [
  "receiver",
  "throat",
  "pan",
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((k) => `rib${k}`),
].filter(has);
const layers: any[] = [
  // rust gathers in the recesses and on the raw steel: closed-in texels
  {
    id: "rust",
    kind: "fill",
    // round 4: not on the pan (round 3: the bridge's shadow on the lid read as a rust band)
    on: {
      body: metal.filter(
        (b) =>
          ![
            "clamp0",
            "clamp1",
            "cbox0",
            "cbox1",
            "brake",
            "key_stem",
            "key_wing",
            "wire",
            "pan",
          ].includes(b) && !/^rib/.test(b),
      ),
    },
    // round 3: tighter, so only true recesses rust (round 2: a band across the pan lid under the bridge)
    mask: [{ occlusion: [0, 0.45], soft: 0.12 }],
    colour: "#6a3519",
    roughness: 0.95,
    metallic: 0.1,
    opacity: 0.75,
  },
  // round 2: rust as broad flat-and-hollow areas on the pipe, the welds and the raw steel (round 1:
  // a camo pattern, which read as square checks)
  {
    id: "rust_pipe",
    kind: "fill",
    on: {
      body: [
        "shroud",
        "bead",
        "w_patch",
        "w_top",
        "w_rpost",
        "strap",
        "end_nut",
        "patch",
      ].filter(has),
    },
    mask: [
      { curvature: [-1, 0.25], soft: 0.2 },
      { occlusion: [0, 0.9], soft: 0.2 },
    ],
    colour: "#5e3018",
    roughness: 0.95,
    metallic: 0.1,
    opacity: 0.42,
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
    colour: "#bdb8ac",
    roughness: 0.28,
    metallic: 1,
    opacity: 0.7,
  },
  {
    id: "scratches",
    kind: "wear",
    on: { body: [...painted, "brake", "bridge", "patch"].filter(has) },
    wear: {
      strength: 0.6,
      scuffs: { width_mm: 0.8, scale_mm: 4 },
      smudges: { scale_mm: 30 },
    },
  },
  {
    id: "grime",
    kind: "wear",
    on: { body: [...bodies] },
    wear: { strength: 0.35, dust: { scale_mm: 25 }, smudges: { scale_mm: 40 } },
  },
  {
    id: "lines",
    kind: "edges",
    edges: {
      convex: { width_mm: 0.5, strength: 0.25 },
      concave: { width_mm: 0.6, strength: 0.6 },
      by: ["wood", "tape", "cloth"]
        .filter((mat) => assign.some((a: any) => a.material === mat))
        .map((mat) => ({ material: mat, convex: false })),
    },
  },
  // wood grain along the grip, cloth weave on the red wrap, the tape's fine ribs, knurled knob
  {
    id: "grain",
    kind: "pattern",
    on: { body: ["grip"].filter(has) },
    colour: "#3e2414",
    roughness: 0.75,
    opacity: 0.7,
    pattern: {
      type: "stripes",
      width_mm: 0.4,
      gap_mm: 2.6,
      angle: 90,
      along: { direction: [0, -0.96, -0.27] },
    },
  },
  {
    id: "weave",
    kind: "pattern",
    on: { body: ["cloth"].filter(has) },
    colour: "#7c2e24",
    roughness: 0.95,
    pattern: {
      type: "weave",
      scale_mm: 0.8,
      depth_mm: 0.15,
      colour2: "#4a1812",
      along: { direction: [0, 1, 0] },
    },
  },
  {
    id: "tape_ribs",
    kind: "pattern",
    on: { body: ["tape"].filter(has) },
    colour: "#222221",
    roughness: 0.5,
    pattern: {
      type: "ribs",
      scale_mm: 3,
      depth_mm: 0.12,
      colour2: "#141413",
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
// invented marks: the maker's stamp on the patch, the pan's stencil
const decals: any[] = [];
if (has("patch") && hasName("patch:side_left*"))
  decals.push({
    id: "stamp",
    kind: "decal",
    colour: "#2a2826",
    opacity: 0.85,
    decal: {
      face: "patch:side_left",
      text: ["HOLLOW-9", "No 7"],
      height_mm: 3.2,
      weight: 0.5,
      line_gap: 0.6,
      contrast: "keep",
    },
  });
if (hasName("pan:side.8"))
  decals.push({
    id: "stencil",
    kind: "decal",
    colour: "#d8d2bc",
    opacity: 0.75,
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
const r = St.evaluateSurface(
  doc,
  low.mesh as never,
  { ...(plain ? { high: high.mesh as never } : {}) } as never,
  cache,
);
times.surface = secs(tE);
console.log(
  `surface: map ${r.maps.size} px at ${(r.layout.density / 1000).toFixed(2)} texels per mm, ${times.surface} s`,
);
console.log(
  r.reply
    .split("\n")
    .slice(0, Number(env.REPLY ?? 30))
    .map((l: string) => `  ${l.slice(0, 600)}`)
    .join("\n"),
);
const tm = texturedMesh(low.mesh as never, r.layout as never, r.maps as never, {
  occlusion: Number(env.OCC ?? 0.6),
});

// ---------------------------------------------------------------- sheets: target | textured | clay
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
  if (v === "side") console.log(`  sheet: ${a.line.slice(0, 700)}`);
}
await stack(rows, path.join(out, "sheet.png"));
times.sheets = secs(tS);
console.log(
  `${path.join(out, "sheet.png")}: target | textured | clay with detail`,
);
const tT = now();
{
  const views = [0, 45, 90, 135, 180, 225, 270, 315].map((az) => ({
    az,
    el: 18,
    name: `az${az}`,
  }));
  const s = await studio.sheet(tm, {
    mode: "textured",
    tile: 900,
    columns: 4,
    edges: false,
    views,
    ...LOOK,
  } as never);
  fs.writeFileSync(path.join(out, "views.png"), Buffer.from(s.png));
}
times.turntable = secs(tT);
console.log(`${path.join(out, "views.png")}: eight textured views`);

// ---------------------------------------------------------------- final: hero, close-ups, glb
if (env.FINAL) {
  const tH = now();
  const hero = await studio.sheet(tm, {
    mode: "textured",
    tile: 2200,
    edges: false,
    views: [{ az: 38, el: 20, name: "hero" }],
    ...LOOK,
    environment: env.HERO_ENV ?? "dark-room",
    exposure: Number(env.HERO_EXPO ?? 1.4),
  } as never);
  fs.writeFileSync(path.join(out, "hero.png"), Buffer.from(hero.png));
  times.hero = secs(tH);
  console.log(`${path.join(out, "hero.png")}: hero`);
  // close-ups: boxes in metres, a view each
  const crops: [string, [number[], number[]], string][] = [
    [
      "brake",
      [
        [-0.016, -0.016, 0.118],
        [0.016, 0.016, 0.166],
      ],
      "50:15",
    ],
    [
      "pan key and lid",
      [
        [-0.03, 0.03, -0.07],
        [0.03, 0.066, 0.0],
      ],
      "40:40",
    ],
    [
      "patch, stamp, bolts",
      [
        [0.0, -0.018, -0.08],
        [0.018, 0.016, -0.018],
      ],
      "90:5",
    ],
    [
      "clamps, shroud holes",
      [
        [-0.016, -0.016, 0.034],
        [0.018, 0.02, 0.104],
      ],
      "60:25",
    ],
    [
      "grip wraps",
      [
        [-0.022, -0.115, -0.1],
        [0.022, -0.02, -0.025],
      ],
      "70:10",
    ],
    [
      "guard, trigger, handle",
      [
        [-0.035, -0.052, -0.06],
        [0.015, -0.002, 0.02],
      ],
      "-60:-10",
    ],
  ];
  const tiles: Buffer[] = [];
  for (const [name, box, view] of crops) {
    const s = await studio.sheet(tm, {
      mode: "textured",
      tile: 700,
      edges: false,
      views: [view],
      close: { box, pad: 0.003 },
      ...LOOK,
    } as never);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="40"><rect width="700" height="40" fill="#101010"/><text x="10" y="28" font-family="Arial" font-size="22" fill="#e0e0e0">${name}</text></svg>`;
    const img = await sharp(Buffer.from(s.png))
      .resize(700, 700, { fit: "cover" })
      .png()
      .toBuffer();
    tiles.push(
      await sharp({
        create: { width: 700, height: 740, channels: 3, background: "#101010" },
      })
        .composite([
          { input: Buffer.from(svg), left: 0, top: 0 },
          { input: img, left: 0, top: 40 },
        ])
        .png()
        .toBuffer(),
    );
  }
  await stack(
    [tiles.slice(0, 3), tiles.slice(3, 6)],
    path.join(out, "closeups.png"),
  );
  console.log(`${path.join(out, "closeups.png")}: six close-ups`);
  // glb: one mesh, one material with the three maps
  const tG = now();
  const glbFile = path.join(out, "pan-pistol.glb");
  const info = await writeGlb(
    low.mesh,
    r.layout.uv as Float32Array,
    r.maps as any,
    glbFile,
  );
  times.glb = secs(tG);
  console.log(`${glbFile}: ${info}`);
  const back = await studio.readMesh(glbFile);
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
}
times.total = secs(T0);
console.log(
  `seconds: ${Object.entries(times)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ")}`,
);
await studio.close();
process.exit(0);

/** A minimal glTF 2.0 binary: positions, smoothed normals (crease 35 deg), UVs, one PBR material. */
async function writeGlb(mesh: RM, uv: Float32Array, maps: any, file: string) {
  const nT = mesh.triangles.length / 3;
  const nV = mesh.positions.length / 3;
  const perCorner = uv.length === nT * 6;
  if (!perCorner && uv.length !== nV * 2)
    throw new Error(
      `uv length ${uv.length} fits neither ${nV} vertices nor ${nT} corners`,
    );
  // corners: one vertex per triangle corner, then welded where position, uv and normal agree
  const fn: number[][] = [];
  for (let t = 0; t < nT; t++) {
    const P = [0, 1, 2].map((k) => {
      const v = mesh.triangles[t * 3 + k]! * 3;
      return [
        mesh.positions[v]!,
        mesh.positions[v + 1]!,
        mesh.positions[v + 2]!,
      ];
    });
    const a = P[1]!.map((x, i) => x - P[0]![i]!),
      b = P[2]!.map((x, i) => x - P[0]![i]!);
    const n = [
      a[1]! * b[2]! - a[2]! * b[1]!,
      a[2]! * b[0]! - a[0]! * b[2]!,
      a[0]! * b[1]! - a[1]! * b[0]!,
    ];
    const l = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    fn.push(n.map((x) => x / l));
  }
  const key = (v: number) =>
    `${mesh.positions[v * 3]!.toFixed(6)},${mesh.positions[v * 3 + 1]!.toFixed(6)},${mesh.positions[v * 3 + 2]!.toFixed(6)}`;
  const around = new Map<string, number[]>();
  for (let t = 0; t < nT; t++)
    for (let k = 0; k < 3; k++) {
      const kk = key(mesh.triangles[t * 3 + k]!);
      (around.get(kk) ?? around.set(kk, []).get(kk)!).push(t);
    }
  const cos = Math.cos((35 * Math.PI) / 180);
  const pos: number[] = [],
    nrm: number[] = [],
    tex: number[] = [],
    idx: number[] = [];
  const weld = new Map<string, number>();
  for (let t = 0; t < nT; t++)
    for (let k = 0; k < 3; k++) {
      const v = mesh.triangles[t * 3 + k]!;
      const n = [0, 0, 0];
      for (const o of around.get(key(v))!) {
        const f = fn[o]!;
        if (f[0]! * fn[t]![0]! + f[1]! * fn[t]![1]! + f[2]! * fn[t]![2]! >= cos)
          for (let i = 0; i < 3; i++) n[i] += f[i]!;
      }
      const l = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
      const u = perCorner ? uv[(t * 3 + k) * 2]! : uv[v * 2]!;
      const w = perCorner ? uv[(t * 3 + k) * 2 + 1]! : uv[v * 2 + 1]!;
      const nn = n.map((x) => x / l);
      const wk = `${v},${u.toFixed(6)},${w.toFixed(6)},${nn.map((x) => x.toFixed(3)).join(",")}`;
      let id = weld.get(wk);
      if (id === undefined) {
        id = pos.length / 3;
        weld.set(wk, id);
        pos.push(
          mesh.positions[v * 3]!,
          mesh.positions[v * 3 + 1]!,
          mesh.positions[v * 3 + 2]!,
        );
        nrm.push(...nn);
        tex.push(u, w);
      }
      idx.push(id);
    }
  const png = async (data: Uint8ClampedArray) =>
    (await sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), {
      raw: { width: maps.size, height: maps.size, channels: 4 },
    })
      .png()
      .toBuffer()) as Buffer;
  const images = [
    await png(maps.baseColor),
    await png(maps.metallicRoughness),
    await png(maps.normal),
  ];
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
  const min = [0, 1, 2].map((i) =>
    Math.min(...pos.filter((_, j) => j % 3 === i)),
  );
  const max = [0, 1, 2].map((i) =>
    Math.max(...pos.filter((_, j) => j % 3 === i)),
  );
  const vc = pos.length / 3;
  const accessors = [
    {
      bufferView: addView(f32(pos), 34962),
      componentType: 5126,
      count: vc,
      type: "VEC3",
      min,
      max,
    },
    {
      bufferView: addView(f32(nrm), 34962),
      componentType: 5126,
      count: vc,
      type: "VEC3",
    },
    {
      bufferView: addView(f32(tex), 34962),
      componentType: 5126,
      count: vc,
      type: "VEC2",
    },
    {
      bufferView: addView(Buffer.from(new Uint32Array(idx).buffer), 34963),
      componentType: 5125,
      count: idx.length,
      type: "SCALAR",
    },
  ];
  const imgViews = images.map((b) => addView(b));
  const json = {
    asset: { version: "2.0", generator: "agent-art T1a look.ts (use run)" },
    scene: 0,
    scenes: [{ name: "pan pistol", nodes: [0] }],
    nodes: [{ name: "pan_pistol", mesh: 0 }],
    meshes: [
      {
        name: "pan_pistol",
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
            indices: 3,
            material: 0,
          },
        ],
      },
    ],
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
      mimeType: "image/png",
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
  return `${idx.length / 3} triangles, ${vc} vertices, maps ${maps.size} px (base colour, occlusion-roughness-metallic, normal), ${(fs.statSync(file).size / 1e6).toFixed(1)} MB`;
}
