// T2b use run (not product code): the NK-9's look, second pass (from T1b's look.ts). Two map sets
// at 2048 (A: the rear half and the top, the parts the player sees; B: the rest), smooth shading
// normals per corner (hard bodies: smooth under 40 degrees, region borders hard from 30; the soft
// grip and cheek: smooth under 75), colour blocking on the grip and stock, material contrast layers,
// sharp decals, a lit reticle. FINAL=1: views, hero, close-ups, the game .glb (own writer, below),
// the .glb loaded back and seen from the first-person camera, and before | after against T1b.
//
//   node docs/plans/3d-replan/handover/T2b/look.ts <build dir> <out dir> clay|pass
//
// Env: MAP (2048), RAYS, EXPO, ENV, PLAIN (detail statements baked), CAGE, FINAL=1, BEFORE (T1b's
// .glb), WEAR, OCC, DEBUG.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { Studio } = await import(S("look/sheet.ts"));
const { texturedMesh } = await import(S("surface/look.ts"));
const { bodyOf } = await import(S("surface/select.ts"));
const St = await import(S("surface/statements.ts"));
const { fromRegionMesh } = await import(S("look/mesh.ts"));
const { documentNormals, shadingText } = await import(S("look/normals.ts"));
const { hardDoc } = await import(
  new URL("test/3d/surface/solids.ts", root).href
);
const { validateGLB } = await import(new URL("src/gltfvalidate.js", root).href);
const { encodePNG } = await import(new URL("src/base/png.js", root).href);
const sharp = createRequire(import.meta.url)("sharp");

const [buildDir, outDir, stage = "pass"] = process.argv.slice(2);
const env = process.env;
const DESIGN = env.DESIGN ?? "C:/dev-overflow/claude-tmp/T1b/design";
const BEFORE = env.BEFORE ?? "C:/dev-overflow/claude-tmp/T1b/final/nk9_smg.glb";
fs.mkdirSync(outDir!, { recursive: true });
const now = () => performance.now();
const secs = (t0: number) => +((now() - t0) / 1000).toFixed(1);
const times: Record<string, number> = {};
const T0 = now();
type V3 = [number, number, number];
/** Gun frame (u toward the butt, v up, x across; mm) to the build's world metres. */
const Wp = (u: number, v: number, x = 0): V3 => [x / 1000, v / 1000, -u / 1000];

// ---------------------------------------------------------------- materials
const materials: Record<string, any> = {
  bone: { colour: "#d6cfbd", roughness: 0.48, metallic: 0 },
  graphite: { colour: "#3b3f47", roughness: 0.34, metallic: 0.75 },
  polymer: { colour: "#24282d", roughness: 0.6, metallic: 0 },
  slate: { colour: "#343a42", roughness: 0.56, metallic: 0 },
  orange: { colour: "#ff5418", roughness: 0.42, metallic: 0 },
  steel: { colour: "#b8bdc2", roughness: 0.2, metallic: 1 },
  steel_dark: { colour: "#565b62", roughness: 0.3, metallic: 1 },
  rubber: { colour: "#141516", roughness: 0.92, metallic: 0 },
  cyan: {
    colour: "#16d6c8",
    roughness: 0.3,
    metallic: 0,
    emissive: "#22ffe8",
    emissiveStrength: 2,
  },
  glass: {
    colour: "#b9eef0",
    roughness: 0.04,
    metallic: 0,
    glass: { transmission: 0.9, ior: 1.5, thickness: 0.0015, tint: "#a8eaee" },
  },
  socket: { colour: "#0c0d0e", roughness: 0.6, metallic: 0.4 },
  ...JSON.parse(env.MATS ?? "{}"),
};
const assign: any[] = [
  { id: "a_all", material: "polymer", name: ["*"] },
  {
    id: "a_bone",
    material: "bone",
    body: ["handguard", "plate", "sight_rear"],
  },
  {
    id: "a_graphite",
    material: "graphite",
    body: [
      "receiver",
      "rail",
      "sup",
      "drum",
      "feed",
      "hinge",
      "sight_base",
      "sight_spine",
      "sight_frame",
      "sight_body",
      "sight_elev",
      "sight_wind",
      "sight_knob",
    ],
  },
  // r3: the sight's turret caps and clamp knob orange, its battery cap bare steel
  {
    id: "a_sight_caps",
    material: "orange",
    name: ["sight_elev:seg1.*", "sight_wind:seg1.*", "sight_knob:*"],
  },
  { id: "a_sight_batt", material: "steel", body: ["sight_batt"] },
  {
    id: "a_steel",
    material: "steel",
    body: ["barrel", "bolt", "drum_hub", "drum_pin", "bolt_lugs"],
  },
  {
    id: "a_orange",
    material: "orange",
    body: [
      "trigger",
      "charging",
      "selector",
      "magrel",
      "drum_bezel",
      "drum_key",
      "hinge_pin",
    ],
  },
  { id: "a_sup_ring", material: "orange", name: ["sup:seg3.*"] },
  { id: "a_sup_collar", material: "steel", name: ["sup:seg0.*", "sup:seg1.*"] },
  {
    id: "a_sup_grooves",
    material: "steel_dark",
    name: [
      "sup:seg5.*",
      "sup:seg7.*",
      "sup:seg9.*",
      "sup:seg11.*",
      "sup:seg13.*",
      "sup:seg15.*",
    ],
  },
  // T2b: colour blocking. The stock a slate frame with an orange inner border round its opening;
  // the grip slate with a bone backstrap and a rubber front strap and panel; the cheek bone on an
  // orange foot line
  { id: "a_stock", material: "slate", body: ["stock"] },
  // r3: the drum's front face and its chamfer moulded slate (r2's metal face read as a mirror disc);
  // r4: the whole moulded drum slate, its ribs and lugs too, the sunk face floors darker polymer
  {
    id: "a_drum_front",
    material: "slate",
    name: ["drum:*", "drum_rib*", "drum_lug*"],
  },
  {
    id: "a_drum_floor",
    material: "polymer",
    name: ["drum_face:floor*", "drum_face_r:floor*"],
  },
  { id: "a_stock_hole", material: "orange", name: ["stock:hole0.*"] },
  { id: "a_grip", material: "slate", name: ["grip:*~gpoly"] },
  { id: "a_grip_bone", material: "bone", name: ["grip:*~gbone"] },
  { id: "a_grip_rubber", material: "rubber", name: ["grip:*~grubber"] },
  { id: "a_cheek", material: "bone", name: ["cheek:*~cbone"] },
  { id: "a_cheek_foot", material: "orange", name: ["cheek:*~corange"] },
  { id: "a_rubber", material: "rubber", body: ["buttpad"] },
  { id: "a_cyan", material: "cyan", body: ["sight_led", "drum_win"] },
  { id: "a_glass", material: "glass", name: ["sight_glass:*"] },
  {
    id: "a_sock",
    material: "socket",
    name: [
      "*_win:*",
      "*_win_p:*",
      "*:groove*",
      "*_seat.*",
      "drum_face:wall*",
      "drum_face_r:wall*",
      "pad_rib*",
    ],
  },
  { id: "a_sup_bore", material: "socket", name: ["sup:seg19.bore*"] },
];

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
  const ops = JSON.parse(
    fs.readFileSync(path.join(dir, "recipe.json"), "utf8"),
  );
  // r5: the glass op squares the corners of an arched window: small glass pieces at the arch's
  // shoulders stand outside the hoop. Drop glass triangles with a corner outside the window
  // (16-sided arch, radius 11.5 mm about v 52 mm, sides at x +-11.5 mm), 0.4 mm tolerance.
  if (env.R2_SIGHT !== "r3") {
    const P = mesh.positions;
    const out = (v: number) => {
      const x = P[v * 3]! * 1000,
        y = P[v * 3 + 1]! * 1000;
      return y > 52 ? Math.hypot(x, y - 52) > 11.9 : Math.abs(x) > 11.9;
    };
    const keep: number[] = [];
    let dropped = 0;
    for (let t = 0; t < mesh.region.length; t++) {
      const nm = mesh.regions[mesh.region[t]!]!.name;
      const tri = [0, 1, 2].map((c) => mesh.triangles[t * 3 + c]!);
      if (nm.startsWith("sight_glass:") && tri.some(out)) {
        dropped++;
        continue;
      }
      keep.push(t);
    }
    if (dropped) {
      mesh.triangles = new Uint32Array(
        keep.flatMap((t) => [0, 1, 2].map((c) => mesh.triangles[t * 3 + c]!)),
      );
      mesh.region = new Uint32Array(keep.map((t) => mesh.region[t]!));
      console.log(
        `${dir}: ${dropped} glass triangles outside the window dropped`,
      );
    }
  }
  return { mesh, ops };
};
const docOf = (ops: any[]) =>
  hardDoc(
    "weapon",
    ops.map((o: any) => [o.id, o.kind, o.stage, o.params, o.inputs]),
  );
const high = load(path.join(buildDir!, "high"));
const plainDir = path.join(buildDir!, "plain");
const plain = fs.existsSync(path.join(plainDir, "weapon.json"))
  ? load(plainDir)
  : null;
const low = plain ?? high;
const docLow = docOf(low.ops);
const owners = St.surfaceParts(docLow, low.mesh as never).strips.owners;
const bodyOfRegion = (name: string) => {
  const b = bodyOf(name, owners) as string;
  return b && b !== "?" ? b : name.split(":")[0]!;
};
const SOFT = new Set(["grip", "cheek"]);

/** The triangles of these bodies as their own mesh (regions renumbered, unused vertices kept). */
const subMesh = (m: RM, keep: (body: string) => boolean): RM => {
  const rb = m.regions.map((r) => keep(bodyOfRegion(r.name)));
  const tris: number[] = [];
  const reg: number[] = [];
  const map = new Int32Array(m.regions.length).fill(-1);
  const regions: { name: string }[] = [];
  for (let t = 0; t < m.region.length; t++) {
    const r = m.region[t]!;
    if (!rb[r]) continue;
    if (map[r]! < 0) {
      map[r] = regions.length;
      regions.push(m.regions[r]!);
    }
    tris.push(
      m.triangles[t * 3]!,
      m.triangles[t * 3 + 1]!,
      m.triangles[t * 3 + 2]!,
    );
    reg.push(map[r]!);
  }
  // compact the vertices
  const vm = new Int32Array(m.positions.length / 3).fill(-1);
  const pos: number[] = [];
  const T = tris.map((v) => {
    if (vm[v]! < 0) {
      vm[v] = pos.length / 3;
      pos.push(
        m.positions[v * 3]!,
        m.positions[v * 3 + 1]!,
        m.positions[v * 3 + 2]!,
      );
    }
    return vm[v]!;
  });
  const he: number[] = [];
  for (let i = 0; i < m.hardEdges.length; i += 2) {
    const a = vm[m.hardEdges[i]!]!,
      b = vm[m.hardEdges[i + 1]!]!;
    if (a >= 0 && b >= 0) he.push(a, b);
  }
  return {
    positions: new Float64Array(pos),
    triangles: new Uint32Array(T),
    region: new Uint32Array(reg),
    regions,
    hardEdges: new Uint32Array(he),
  };
};

// map set A: the rear half and the top (what the player sees); B: the rest. r4: the stock frame
// and its hinge (behind and below the first-person view; 38 000 of set A's 180 000 mm2) went to B,
// which lifts set A over 4 texels per mm (r3: 3.78 with the bigger sight)
const GROUP_A = new Set([
  "receiver",
  "plate",
  "rail",
  "bolt",
  "bolt_lugs",
  "charging",
  "selector",
  "lower",
  "trigger",
  "guard",
  "grip",
  "cheek",
  "sight_base",
  "sight_rear",
  "sight_spine",
  "sight_frame",
  "sight_glass",
  "sight_win",
  "sight_led",
  "sight_body",
  "sight_elev",
  "sight_wind",
  "sight_batt",
  "sight_knob",
  "rx_win_p",
  "pl_win_p",
]);
const inA = (b: string) => GROUP_A.has(b);
times.load = secs(T0);
console.log(
  `plain ${low.mesh.region.length} triangles, detailed ${high.mesh.region.length}`,
);

// ---------------------------------------------------------------- views and sheets
const studio = new Studio();
const MPP = 0.0005; // the target's 2 px per mm
const VIEWS = [
  { key: "side", view: "left" },
  { key: "top", view: { az: 90, el: 90, name: "top" } },
  { key: "front", view: "front" },
  { key: "ob", view: { az: 57, el: 24, name: "ob" } },
] as const;
const look = { exposure: Number(env.EXPO ?? 1.2) };
const BG = "#5c6066";
const SHADE = { shading: "document" };
const shot = async (m: any, v: any, opts: object, scale = MPP) => {
  const s = await studio.sheet(m, {
    tile: 1700,
    edges: false,
    views: [v],
    scale,
    light: { key: [0.45, 0.8, 0.4], space: "world" },
    ...look,
    ...opts,
  } as never);
  const line = String((s as any).line ?? "");
  const ti = (s as any).tiles[0];
  const cut = await sharp(Buffer.from(s.png))
    .extract({ left: ti.x, top: ti.y, width: ti.w, height: ti.h })
    .png()
    .toBuffer();
  const png = await sharp(cut)
    .trim({ threshold: 10 })
    .extend({ top: 10, bottom: 10, left: 10, right: 10, background: "#4c6a88" })
    .png()
    .toBuffer();
  return { png, line };
};
const row = async (panels: Buffer[], h: number, gap = 8, bg = BG) => {
  h = Math.max(
    h,
    ...(await Promise.all(
      panels.map(async (b) => (await sharp(b).metadata()).height as number),
    )),
  );
  const ws = await Promise.all(
    panels.map(async (b) => (await sharp(b).metadata()).width as number),
  );
  let x = 0;
  const comp = panels.map((b, i) => {
    const e = { input: b, left: x, top: 0 };
    x += ws[i]! + gap;
    return e;
  });
  return sharp({ create: { width: x, height: h, channels: 3, background: bg } })
    .composite(comp)
    .png()
    .toBuffer();
};
const stack = async (rows: Buffer[], file: string) => {
  const ms = await Promise.all(rows.map((b) => sharp(b).metadata()));
  const Wd = Math.max(...ms.map((m: any) => m.width));
  let y = 0;
  const comp = rows.map((b, i) => {
    const e = { input: b, left: 0, top: y };
    y += (ms[i] as any).height + 8;
    return e;
  });
  await sharp({
    create: { width: Wd, height: y, channels: 3, background: "#202226" },
  })
    .composite(comp)
    .png()
    .toFile(file);
};
const target = async (k: string) =>
  sharp(path.join(DESIGN, `target-${k}.png`))
    .trim({ threshold: 12 })
    .png()
    .toBuffer();

/** Corner normals: hard bodies smooth under 40 degrees (region borders hard from 30), soft bodies under 75. */
const cornerNormals = (m: RM) => {
  const names = m.regions.map((r) => r.name);
  const soft = names.map((n) => SOFT.has(bodyOfRegion(n)));
  const out = new Float32Array(m.triangles.length * 3);
  const lines: string[] = [];
  for (const want of [false, true]) {
    const idx: number[] = [];
    const which: number[] = [];
    for (let t = 0; t < m.region.length; t++)
      if (soft[m.region[t]!] === want) {
        idx.push(
          m.triangles[t * 3]!,
          m.triangles[t * 3 + 1]!,
          m.triangles[t * 3 + 2]!,
        );
        which.push(t);
      }
    if (!idx.length) continue;
    const { normals, counts } = documentNormals(
      {
        positions: m.positions,
        indices: idx,
        region: which.map((t) => m.region[t]!),
        regionNames: names,
        hardEdges: want ? [] : m.hardEdges,
      },
      want ? { angle: 75, border: 75 } : { angle: 40, border: 30 },
    );
    which.forEach((t, k) => out.set(normals.subarray(k * 9, k * 9 + 9), t * 9));
    lines.push(
      `${want ? "soft bodies" : "hard bodies"}: ${shadingText(counts)}`,
    );
  }
  return { normals: out, lines };
};

if (stage === "clay") {
  const nm = cornerNormals(low.mesh);
  const clay = {
    ...fromRegionMesh(low.mesh as never, "clay"),
    normals: nm.normals,
  };
  const rows: Buffer[] = [];
  for (const { key, view } of VIEWS) {
    const r = await shot(clay, view, { mode: "clay", ...SHADE });
    rows.push(await row([await target(key), r.png], 0));
  }
  const f = path.join(outDir!, "clay.png");
  await stack(rows, f);
  console.log(nm.lines.join("\n"));
  console.log(
    `${f}: rows side / top / front / three-quarter: target | clay; ${secs(T0)} s`,
  );
  await studio.close();
  process.exit(0);
}

// ---------------------------------------------------------------- layers
const decalsAll = JSON.parse(
  fs.readFileSync(new URL("./decals.json", import.meta.url), "utf8"),
);
const hardBodiesAll = [
  ...new Set(low.mesh.regions.map((r) => bodyOfRegion(r.name))),
].filter((b) => !["buttpad", "sight_glass", "grip", "cheek"].includes(b));
// r4: the drum is a moulded polymer drum (ribbed faces, rim lugs): polymer grain and edges, not
// machined metal
const DRUM_MOULD = [
  ...new Set(low.mesh.regions.map((r) => bodyOfRegion(r.name))),
].filter((b) => /^drum(_rib\d+|_lug\d+)?$/.test(b));
const DRUM_POLY = DRUM_MOULD.some((b) => b.startsWith("drum_rib"));
const METAL = [
  "sight_body",
  "sight_elev",
  "sight_wind",
  "sight_batt",
  "sight_knob",
  "receiver",
  "rail",
  "sup",
  "drum",
  "feed",
  "hinge",
  "sight_base",
  "sight_spine",
  "sight_frame",
  "barrel",
  "bolt",
  "bolt_lugs",
  "drum_hub",
].filter((b) => !(DRUM_POLY && b === "drum"));
const POLY_BONE = ["handguard", "plate", "sight_rear"];
const POLY_DARK = ["lower", "guard", "stock", ...DRUM_MOULD];
const layersAll = (): any[] => [
  // satin polymer: a fine moulding grain (a light knurl relief, colour nearly the base's)
  {
    id: "grain_bone",
    kind: "pattern",
    on: { body: POLY_BONE },
    colour: "#d4cdbb",
    roughness: 0.5,
    opacity: 0.55,
    pattern: {
      type: "knurl",
      scale_mm: 0.7,
      depth_mm: 0.025,
      colour2: "#c9c2b0",
    },
  },
  {
    id: "grain_bone_cheek",
    kind: "pattern",
    on: { name: ["cheek:*~cbone", "grip:*~gbone"] },
    colour: "#d4cdbb",
    roughness: 0.5,
    opacity: 0.55,
    pattern: {
      type: "knurl",
      scale_mm: 0.7,
      depth_mm: 0.025,
      colour2: "#c9c2b0",
    },
  },
  {
    id: "grain_dark",
    kind: "pattern",
    on: { body: POLY_DARK },
    colour: "#272b30",
    roughness: 0.6,
    opacity: 0.6,
    pattern: {
      type: "knurl",
      scale_mm: 0.7,
      depth_mm: 0.025,
      colour2: "#202328",
    },
  },
  {
    id: "grain_slate",
    kind: "pattern",
    on: { name: ["grip:*~gpoly", "stock:side_*", "stock:border_*"] },
    colour: "#353b43",
    roughness: 0.55,
    opacity: 0.6,
    pattern: {
      type: "knurl",
      scale_mm: 0.7,
      depth_mm: 0.025,
      colour2: "#2e333a",
    },
  },
  // anodised metal: machining lines along the rail and the bolt
  {
    id: "machined_rail",
    kind: "pattern",
    on: { body: ["rail", "receiver", "sight_base"] },
    colour: "#3d424a",
    roughness: 0.3,
    metallic: 0.8,
    opacity: 0.7,
    pattern: {
      type: "ribs",
      scale_mm: 0.45,
      depth_mm: 0.012,
      colour2: "#33373e",
      along: { direction: [0, 0, 1] },
    },
  },
  {
    id: "machined_bolt",
    kind: "pattern",
    on: { body: ["bolt", "bolt_lugs", "drum_hub", "drum_pin", "barrel"] },
    colour: "#c3c8cd",
    roughness: 0.18,
    metallic: 1,
    opacity: 0.6,
    pattern: {
      type: "ribs",
      scale_mm: 0.35,
      depth_mm: 0.008,
      colour2: "#9fa5ab",
      along: { direction: [0, 0, 1] },
      angle: 90,
    },
  },
  // bare steel on worn edges: strong on metal and the orange controls, light on polymer
  {
    id: "edge_steel",
    kind: "fill",
    on: {
      body: METAL.concat([
        "drum_bezel",
        "drum_key",
        "charging",
        "selector",
        "magrel",
        "trigger",
      ]),
    },
    mask: [
      { curvature: [0.72, 1], soft: 0.08 },
      { occlusion: [0.8, 1], soft: 0.1 },
    ],
    colour: "#b9bec3",
    roughness: 0.26,
    metallic: 0.95,
    opacity: Number(env.WEAR ?? 0.55),
  },
  {
    id: "edge_poly",
    kind: "fill",
    on: { body: POLY_BONE.concat(POLY_DARK) },
    mask: [
      { curvature: [0.8, 1], soft: 0.08 },
      { occlusion: [0.85, 1], soft: 0.1 },
    ],
    colour: "#8d9196",
    roughness: 0.4,
    opacity: 0.25,
  },
  // bare steel round the ejection window (the brass and the hand wear it)
  {
    id: "eject_wear",
    kind: "fill",
    on: { body: ["plate", "receiver"] },
    mask: [
      { near: { point: Wp(186, 4, 17), radius: 0.045 }, soft: 0.01 },
      { curvature: [0.62, 1], soft: 0.1 },
    ],
    colour: "#aeb3b8",
    roughness: 0.3,
    metallic: 0.9,
    opacity: 0.75,
  },
  {
    id: "lines",
    kind: "edges",
    edges: {
      convex: { width_mm: 0.4, strength: 0.14 },
      concave: { width_mm: 0.5, strength: 0.5 },
    },
  },
  {
    id: "worn",
    kind: "wear",
    on: { body: hardBodiesAll },
    wear: {
      strength: 0.22,
      scuffs: { width_mm: 0.6, scale_mm: 3 },
      dust: { scale_mm: 6 },
      smudges: { scale_mm: 30 },
    },
  },
  // carbon at the suppressor's front: black soot fading back from the cap, and in the bore
  {
    id: "carbon",
    kind: "fill",
    on: { body: ["sup"] },
    mask: [{ height: { axis: "z", from: 0.162, to: 0.19 }, soft: 0.014 }],
    colour: "#0b0b0c",
    roughness: 0.92,
    metallic: 0,
    opacity: 0.8,
  },
  // r2: the cap's soot one smooth fade (r1's smudges read as marble blotches)
  {
    id: "carbon_cap",
    kind: "fill",
    on: { name: ["sup:seg17.*", "sup:seg18.*", "sup:seg19.*"] },
    mask: [{ height: { axis: "z", from: 0.176, to: 0.19 }, soft: 0.006 }],
    colour: "#050505",
    roughness: 0.95,
    metallic: 0,
    opacity: 0.6,
  },
  // handling: polish and finger smudges at the controls and on the grip
  ...[
    ["polish_ch", Wp(133, 9, 25), 0.016],
    ["polish_sel", Wp(196, -14, 19), 0.014],
    ["polish_mag", Wp(100, -36, 19), 0.012],
    ["polish_trig", Wp(140, -38, 0), 0.012],
  ].map(([id, p, r]) => ({
    id,
    kind: "fill",
    mask: [{ near: { point: p, radius: r }, soft: 0.006 }],
    colour: "#6c7076",
    roughness: 0.18,
    opacity: 0.35,
  })),
  {
    id: "prints",
    kind: "wear",
    on: { body: ["plate", "lower", "charging", "selector"] },
    mask: [{ near: { point: Wp(165, -6, 18), radius: 0.06 }, soft: 0.02 }],
    wear: { strength: 0.7, cap: 0.2, smudges: { scale_mm: 5 } },
  },
  // r3: the turrets' knurled rings
  {
    id: "k_turrets",
    kind: "pattern",
    on: { name: ["sight_elev:seg0.round", "sight_wind:seg0.round"] },
    colour: "#3b3f47",
    roughness: 0.4,
    metallic: 0.8,
    pattern: { type: "ribs", scale_mm: 0.9, depth_mm: 0.2, colour2: "#24272c" },
  },
  // r3: large soft tone variation on the bone shells and the slate stock (a moulded part is never
  // one flat colour), under the wear
  {
    id: "mottle_bone",
    kind: "pattern",
    // r4: names only (r3 gave body and name together, which match both at once: nothing)
    on: {
      name: ["handguard:*", "plate:*", "cheek:*~cbone", "grip:*~gbone"],
    },
    colour: "#d8d1bf",
    opacity: 0.45,
    pattern: {
      type: "camo",
      scale_mm: 28,
      colours: ["#cfc7b3", "#ddd7c6", "#d3ccb9"],
    },
  },
  {
    id: "mottle_slate",
    kind: "pattern",
    // the stock's sides and borders, not its orange inner stripe
    on: {
      name: [
        "stock:side_*",
        "stock:border_*",
        "stock:close*",
        "lower:*",
        "grip:*~gpoly",
      ],
    },
    colour: "#30353c",
    opacity: 0.4,
    pattern: {
      type: "camo",
      scale_mm: 30,
      colours: ["#2a2e34", "#363c44", "#2e3339"],
    },
  },
  // the grip's moulded stipple panel and front strap (relief in the normal map), the pad's grain
  {
    id: "k_grip",
    kind: "pattern",
    on: { name: ["grip:*~grubber"] },
    colour: "#18191b",
    roughness: 0.94,
    pattern: {
      type: "knurl",
      scale_mm: 1.1,
      depth_mm: 0.25,
      colour2: "#0b0c0d",
      along: { direction: [0, 1, 0] },
    },
  },
  {
    id: "k_pad",
    kind: "pattern",
    on: { body: ["buttpad"] },
    colour: "#161718",
    roughness: 0.92,
    pattern: {
      type: "knurl",
      scale_mm: 1.6,
      depth_mm: 0.2,
      colour2: "#0a0b0c",
      along: { direction: [0, 1, 0] },
    },
  },
  ...decalsAll,
];

// ---------------------------------------------------------------- the surface (two map sets)
const regionNames = (m: RM) => m.regions.map((r) => r.name);
const evalGroup = (key: string, m: RM) => {
  const names = regionNames(m);
  const present = new Set(names.map(bodyOfRegion));
  const hasName = (pat: string) => {
    const re = new RegExp(
      `^${pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
    );
    return names.some((n) => re.test(n));
  };
  const filt = (a: any) => {
    const b = JSON.parse(JSON.stringify(a));
    if (b.body) {
      b.body = b.body.filter((x: string) => present.has(x));
      if (!b.body.length) return null;
    }
    if (b.name) {
      b.name = b.name.filter((p: string) => p === "*" || hasName(p));
      if (!b.name.length) return null;
    }
    if (b.on) {
      const o = filt(b.on);
      if (!o) return null;
      b.on = o;
    }
    if (b.decal) {
      const fs2: string[] = b.decal.faces ?? [b.decal.face];
      const ok = fs2.filter((f) => hasName(f) || hasName(f + "#*"));
      if (!ok.length) return null;
    }
    return b;
  };
  let doc: any = docOf((plain ? high : low).ops);
  doc = St.setUnwrap(
    doc,
    { size: Number(env.MAP ?? 2048), maxSize: Number(env.MAP ?? 2048) },
    { occlusion: { rays: Number(env.RAYS ?? 12) } },
  ).doc;
  doc = St.assign(
    doc,
    assign.map(filt).filter(Boolean) as never,
    materials,
  ).doc;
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
  const layers = layersAll().map(filt).filter(Boolean) as any[];
  // a decal listed on several faces: the one face nearest its point
  for (const d of layers) {
    const p = d.decal?.at?.point;
    if (!d.decal?.faces || !p) continue;
    const want = new Set<string>(d.decal.faces);
    let best = Infinity,
      name = "";
    for (let t = 0; t < m.region.length; t++) {
      const n = names[m.region[t]!]!;
      if (!want.has(n)) continue;
      let dd = 0;
      for (let c = 0; c < 3; c++) {
        let q = 0;
        for (let k = 0; k < 3; k++)
          q += m.positions[m.triangles[t * 3 + k]! * 3 + c]!;
        dd += (q / 3 - p[c]) ** 2;
      }
      if (dd < best) {
        best = dd;
        name = n;
      }
    }
    if (name) {
      delete d.decal.faces;
      d.decal.face = name;
    }
  }
  doc = St.addLayers(doc, layers as never).doc;
  const cache = new St.SurfaceCache({
    disk: path.join(outDir!, "..", "..", "surface-store"),
  });
  const t = now();
  const r = St.evaluateSurface(
    doc,
    m as never,
    { ...(plain ? { high: high.mesh as never } : {}) } as never,
    cache,
  );
  times[`surface_${key}`] = secs(t);
  console.log(
    `surface ${key}: ${m.region.length} triangles, map ${r.maps.size} px at ${(r.layout.density / 1000).toFixed(2)} texels per mm; ${times[`surface_${key}`]} s`,
  );
  console.log(
    r.reply
      .split("\n")
      .slice(0, Number(env.REPLY ?? 60))
      .map((l: string) => `  ${l.slice(0, 700)}`)
      .join("\n"),
  );
  return { r, m };
};
const groups = [
  evalGroup("A", subMesh(low.mesh, inA)),
  evalGroup(
    "B",
    subMesh(low.mesh, (b) => !inA(b)),
  ),
];

// one mesh for the sheets: the two map sets side by side in one texture
const MS = Math.max(...groups.map((g) => g.r.maps.size as number));
const BIG = MS * 2;
const cat = (k: "baseColor" | "metallicRoughness" | "emissive" | "normal") => {
  const o = new Uint8ClampedArray(BIG * BIG * 4);
  if (k === "normal")
    for (let i = 0; i < BIG * BIG; i++) {
      o[i * 4] = 128;
      o[i * 4 + 1] = 128;
      o[i * 4 + 2] = 255;
      o[i * 4 + 3] = 255;
    }
  groups.forEach(({ r }, g) => {
    const src = r.maps[k] as Uint8ClampedArray | null;
    if (!src) return;
    const ms = r.maps.size as number;
    for (let y = 0; y < ms; y++)
      o.set(src.subarray(y * ms * 4, (y + 1) * ms * 4), (y * BIG + g * MS) * 4);
  });
  return o;
};
const allPos: number[] = [],
  allTris: number[] = [],
  allReg: number[] = [],
  allUV: number[] = [],
  allHE: number[] = [],
  regions: { name: string }[] = [],
  mats: any[] = [],
  morL: number[] = [];
groups.forEach(({ r, m }, g) => {
  const v0 = allPos.length / 3,
    r0 = regions.length;
  for (const p of m.positions) allPos.push(p);
  for (const t of m.triangles) allTris.push(t + v0);
  for (const x of m.region) allReg.push(x + r0);
  for (const h of m.hardEdges) allHE.push(h + v0);
  regions.push(...m.regions);
  const ms = r.maps.size as number;
  const uv = r.layout.uv as Float32Array;
  for (let i = 0; i < uv.length; i += 2)
    allUV.push(((uv[i]! * ms) / MS + g) / 2, (uv[i + 1]! * ms) / MS / 2);
  const off = mats.length;
  mats.push(...r.maps.materials);
  for (let ri = 0; ri < m.regions.length; ri++) {
    const k = r.maps.materialOfRegion[ri];
    morL[r0 + ri] = k >= 0 ? k + off : -1;
  }
});
const whole: RM = {
  positions: new Float64Array(allPos),
  triangles: new Uint32Array(allTris),
  region: new Uint32Array(allReg),
  regions,
  hardEdges: new Uint32Array(allHE),
};
const nm = cornerNormals(whole);
for (const l of nm.lines) console.log(`  ${l}`);
const tm = {
  ...texturedMesh(
    whole as never,
    { uv: new Float32Array(allUV) } as never,
    {
      size: BIG,
      baseColor: cat("baseColor"),
      metallicRoughness: cat("metallicRoughness"),
      emissive: cat("emissive"),
      normal: cat("normal"),
      height: null,
      materials: mats,
      materialOfRegion: Int32Array.from(morL),
    } as never,
    { occlusion: Number(env.OCC ?? 0.6) },
  ),
  normals: nm.normals,
};

// ---------------------------------------------------------------- the four views
const tS = now();
const rowsOut: Buffer[] = [];
for (const { key, view } of VIEWS) {
  const a = await shot(tm, view, {
    mode: "textured",
    environment: env.SHEET_ENV ?? "bench",
    ...SHADE,
  });
  const c = await shot(tm, view, { mode: "clay", detail: true, ...SHADE });
  if (key === "side") console.log(`  sheet: ${a.line.slice(0, 900)}`);
  rowsOut.push(await row([await target(key), a.png, c.png], 0));
}
await stack(rowsOut, path.join(outDir!, "sheet.png"));
times.sheets = secs(tS);

// close-up boxes in the gun frame (mm): [u0, v0, u1, v1, x0, x1]
const B = (
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  x0 = -30,
  x1 = 30,
) => [
  [x0 / 1000, v0 / 1000, -u1 / 1000],
  [x1 / 1000, v1 / 1000, -u0 / 1000],
];
const CLOSES: [string, any, any][] = [
  ["grip", B(150, -128, 240, -24), { az: 62, el: 2 }],
  ["reflex sight", B(150, 25, 210, 68), { az: 50, el: 18 }],
  ["drum face", B(18, -146, 120, -40, -30, 30), { az: 70, el: 10 }],
  [
    "receiver and ejection window",
    B(112, -14, 250, 22, 0, 30),
    { az: 70, el: 15 },
  ],
  ["suppressor front", B(-186, -24, -100, 24), { az: 35, el: 15 }],
  ["stock, cheek and pad", B(290, -92, 476, 30), { az: 118, el: 15 }],
];
const closeTiles = async (m: any, extra: object) => {
  const tiles: Buffer[] = [];
  for (const [nm2, box, v] of CLOSES) {
    const s = await studio.sheet(m, {
      mode: "textured",
      tile: 760,
      edges: false,
      views: [{ ...v, name: nm2 }],
      close: { box, pad: 0.004 },
      environment: env.ENV ?? "bench",
      ...look,
      ...extra,
    } as never);
    tiles.push(Buffer.from(s.png));
  }
  return tiles;
};
const tc = now();
const after = await closeTiles(tm, SHADE);
await stack(
  [await row(after.slice(0, 3), 600), await row(after.slice(3), 600)],
  path.join(outDir!, "closeups.png"),
);
times.closeups = secs(tc);
console.log(`${outDir}: sheet.png, closeups.png`);

if (env.FINAL) {
  const t = now();
  const turn = [0, 45, 90, 135, 180, 225, 270, 315].map((az) => ({
    az,
    el: 18,
    name: `az${az}`,
  }));
  const s = await studio.sheet(tm, {
    mode: "textured",
    tile: 900,
    columns: 4,
    edges: false,
    views: turn,
    environment: env.ENV ?? "bench",
    ...look,
    ...SHADE,
  } as never);
  fs.writeFileSync(path.join(outDir!, "views.png"), Buffer.from(s.png));
  times.turntable = secs(t);
  const th = now();
  const hero = await studio.sheet(tm, {
    mode: "textured",
    tile: 2200,
    edges: false,
    views: [{ name: "hero", camera: { fov: 30, az: 52, el: 16, distance: 1 } }],
    close: { box: B(-190, -142, 476, 80), pad: 0.01 },
    environment: env.ENV ?? "dark-room",
    ...look,
    ...SHADE,
    look: { backdrop: "#17191c", ground: "#202226" },
    exposure: Number(env.HERO_EXPO ?? 1.4),
  } as never);
  const heroFull = path.join(outDir!, "hero-full.png");
  fs.writeFileSync(heroFull, Buffer.from(hero.png));
  // r3: the hero cut from its own tile (below the label) and trimmed to the gun and its shadow
  {
    const ti = (hero as any).tiles[0];
    const tile = await sharp(heroFull)
      .extract({ left: ti.x, top: ti.y, width: ti.w, height: ti.h })
      .png()
      .toBuffer();
    await sharp(tile)
      .trim({ threshold: 14 })
      .extend({
        top: 40,
        bottom: 40,
        left: 40,
        right: 40,
        background: "#17191c",
      })
      .toFile(path.join(outDir!, "hero.png"));
  }
  times.hero = secs(th);

  // ---------------------------------------------------------------- the game .glb
  const tg = now();
  const { writeGameGlb, readBack } = await import("./glb.ts");
  const glbFile = path.join(outDir!, "nk9_smg.glb");
  const info = await writeGameGlb({
    file: glbFile,
    groups: groups.map(({ r, m }) => ({ m, maps: r.maps, uv: r.layout.uv })),
    bodyOf: bodyOfRegion,
    normalsOf: cornerNormals,
    sharp,
    encodePNG,
  });
  console.log(info.lines.join("\n"));
  const back = readBack(fs.readFileSync(glbFile));
  console.log(back.lines.join("\n"));
  console.log(
    `glb check: ${JSON.stringify(validateGLB(fs.readFileSync(glbFile))).slice(0, 400)}`,
  );
  times.glb = secs(tg);

  // first person: the .glb as loaded, camera 0.25 m behind and 0.08 m above the grip, along -Z
  const tf = now();
  const glbMesh = await studio.readMesh(glbFile);
  // the brief's camera (0.25 m behind, 0.08 m above the grip) and, beside it, the eye on the
  // sight line (the reticle's centre is 0.108 m above the grip; r4's compact sight 0.097 m)
  const fp = await studio.sheet(glbMesh, {
    mode: "textured",
    tile: 1200,
    columns: 2,
    edges: false,
    views: [
      {
        name: "first person: 0.25 m behind, 0.08 m above the grip, along -Z",
        camera: { fov: 55, position: [0, 0.08, 0.25], target: [0, 0.08, -1] },
      },
      {
        name: "eye on the sight line: 0.25 m behind, 0.097 m above the grip",
        camera: { fov: 55, position: [0, 0.097, 0.25], target: [0, 0.097, -1] },
      },
    ],
    environment: env.ENV ?? "bench",
    ...look,
    ground: false,
  } as never);
  fs.writeFileSync(path.join(outDir!, "first-person.png"), Buffer.from(fp.png));
  times.firstPerson = secs(tf);

  // before | after: T1b's .glb and this pass, three matching views and three matching close-ups
  const tb = now();
  if (fs.existsSync(BEFORE)) {
    const before = await studio.readMesh(BEFORE);
    const pairs: Buffer[] = [];
    const vs = [
      { az: 52, el: 16, name: "three-quarter" },
      { az: 90, el: 0, name: "left side" },
      { az: 140, el: 25, name: "from behind and above" },
    ];
    for (const v of vs) {
      const one = async (m: any, extra: object) =>
        Buffer.from(
          (
            await studio.sheet(m, {
              mode: "textured",
              tile: 900,
              edges: false,
              views: [v],
              environment: env.ENV ?? "bench",
              ...look,
              ...extra,
            } as never)
          ).png,
        );
      pairs.push(
        await row(
          [await one(before, {}), await one(tm, SHADE)],
          0,
          12,
          "#ff5418",
        ),
      );
    }
    const pick = [0, 1, 5];
    const bt = await (async () => {
      const tiles: Buffer[] = [];
      for (const i of pick) {
        const [nm2, box, v] = CLOSES[i]!;
        const s1 = await studio.sheet(before, {
          mode: "textured",
          tile: 760,
          edges: false,
          views: [{ ...v, name: `before: ${nm2}` }],
          close: { box, pad: 0.004 },
          environment: env.ENV ?? "bench",
          ...look,
        } as never);
        tiles.push(
          await row([Buffer.from(s1.png), after[i]!], 0, 12, "#ff5418"),
        );
      }
      return tiles;
    })();
    await stack([...pairs, ...bt], path.join(outDir!, "before-after.png"));
  }
  times.beforeAfter = secs(tb);
}
times.total = secs(T0);
console.log(
  `seconds: ${Object.entries(times)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ")}`,
);
await studio.close();
process.exit(0);
