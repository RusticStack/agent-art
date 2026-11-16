// P2.33c use run (not product code): P2.32's whole.ts for one part built alone (build.ts here):
// GROUPS=1 (one map, MAP px, default 2048), PART names the part (its regions' materials, its
// shallow detail layers, its placeholder lettering), the part round sheet is the PARTBOX sheet
// (a row per camera: picture | textured | clay with the normal map). LIST_HIGH / LIST_PLAIN
// override the list's mesh folders, so one list serves every round.
//
// P2.32's description: from P2.31's whole.ts: the compact weapon whole and textured
// with the tools as they are, plus (P2.32) LOOK=1: darker plates, bright worn edges from the baked
// curvature, edge lines and scuffs; GRIP=1: the grip restated as one soft piece (grip.ts) spliced
// into both builds at the mesh level; PARTBOX: part crops cut from the same sheet renders
// (picture | textured | clay with the normal map), one sheet per part.
//
// P2.31's description: every body gets a material; the weapon is split into groups of bodies along its length, each
// unwrapped onto its own 2048 map (one map cannot hold the weapon at a useful density); where a
// plain build exists the detailed build is baked onto it (normal, occlusion); the whole weapon is
// drawn textured through the three pictures' cameras, each beside its picture.
//
//   node docs/plans/3d-replan/handover/P2.32/whole.ts <list.json> <stage> [name]
//
// stage: "tile" (the material tile), "pass" (textured sheets, turntable with TURN=1),
// "close" (closeups through the three cameras, every body a crop, clay with the normal map).
// list.json (private, outside the repository): { "high": dir, "plain"?: dir, "out": dir, "store":
// dir, "side": file, "ob1": file, "ob2": file, "crops": { "side": [x, y, w, h], "ob1", "ob2" } }.
// Env: GROUPS (default 4), EXPO (exposure, default 1), SURR (surround, default studio), OCC (the
// occlusion strength drawn, default 0.6), RAYS (occlusion rays, default 12).
// The look's single texture: the group maps are laid 2 x 2 into one 4096 sheet texture here (the
// stored maps stay 2048 each).
import fs from "node:fs";
import path from "node:path";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { Studio } = await import(S("look/sheet.ts"));
const { materialTile } = await import(S("look/material-tile.ts"));
const { decode } = await import(S("backends/picture.ts"));
const D = await import(S("ref/depth.ts"));
const { texturedMesh } = await import(S("surface/look.ts"));
const { lookCameraOf } = await import(S("surface/guide.ts"));
const { bodyOf } = await import(S("surface/select.ts"));
const St = await import(S("surface/statements.ts"));
const { fromRegionMesh } = await import(S("look/mesh.ts"));
const { closeups } = await import(S("compare/closeups.ts"));
const { hardDoc } = await import(
  new URL("test/3d/surface/solids.ts", root).href
);
const { encodePNG } = await import(new URL("src/base/png.js", root).href);
const { createRequire } = await import("node:module");
const sharp = createRequire(import.meta.url)("sharp");

const [listFile, stage = "pass", name = "pass1"] = process.argv.slice(2);
const list = JSON.parse(fs.readFileSync(listFile!, "utf8"));
if (process.env.LIST_HIGH) list.high = process.env.LIST_HIGH;
if (process.env.LIST_PLAIN) list.plain = process.env.LIST_PLAIN;
if (process.env.LIST_PLAIN === "none") delete list.plain;
const PART = process.env.PART ?? "housing";
const out = path.join(list.out, name);
fs.mkdirSync(out, { recursive: true });
const now = () => performance.now();
const secs = (t0: number) => +((now() - t0) / 1000).toFixed(1);
const env = process.env;

// the side picture's scale and origin (the tracing state's)
const mpp = 0.0003259452411994785;
const O: [number, number] = [778, 260];
const px = (x: number, y: number, X = 0): [number, number, number] => [
  X,
  -(y - O[1]) * mpp,
  -(x - O[0]) * mpp,
];

// ---------------------------------------------------------------- materials, read from the pictures
// satin black plate: the pictures' dark plates read a soft broad highlight (satin), not a mirror;
// bare metal: bright edges and reflections of the room; the red-brown: the side rod, the pipes,
// the tab, the linings; rubber: the foregrip strip, the grip panel, the butt pad
const materials: Record<string, any> = {
  plate: { colour: "#2b3033", roughness: 0.5, metallic: 0.2 },
  plate_light: { colour: "#3a4043", roughness: 0.45, metallic: 0.3 },
  metal: { colour: "#b9bdc2", roughness: 0.22, metallic: 1 },
  metal_dark: { colour: "#5d6266", roughness: 0.35, metallic: 1 },
  rubber: { colour: "#1b1e1f", roughness: 0.9, metallic: 0 },
  redbrown: { colour: "#6a2a20", roughness: 0.4, metallic: 0.1 },
  lining: { colour: "#4a2a20", roughness: 0.9, metallic: 0 },
  butt: { colour: "#2a1f1d", roughness: 0.9, metallic: 0 },
  brass: { colour: "#c0905a", roughness: 0.35, metallic: 1 },
  socket: { colour: "#26282a", roughness: 0.5, metallic: 0.6 },
  label: { colour: "#a9acae", roughness: 0.4, metallic: 0.7 },
  // part rounds (ROUND=1, 2): the top housing as worn bare metal, the fabric of the butt pad face
  housing_metal: { colour: "#4c5357", roughness: 0.38, metallic: 0.65 },
  fabric: { colour: "#3a1f1a", roughness: 0.95, metallic: 0 },
};
const ROUND = Number(process.env.ROUND ?? 0);
// P2.32 look: the pictures' plates read near black with a satin sheen; the bare metal a little darker
const LOOK = Number(process.env.LOOK ?? 0);
if (LOOK >= 1) {
  Object.assign(materials, {
    plate: { colour: "#141719", roughness: 0.42, metallic: 0.35 },
    plate_light: { colour: "#1c2023", roughness: 0.4, metallic: 0.4 },
    socket: { colour: "#101112", roughness: 0.5, metallic: 0.6 },
    rubber: { colour: "#121314", roughness: 0.9, metallic: 0 },
    butt: { colour: "#171312", roughness: 0.9, metallic: 0 },
    housing_metal: { colour: "#3a4044", roughness: 0.34, metallic: 0.7 },
    ...JSON.parse(process.env.MATS ?? "{}"),
  });
}
const GRIP = !!process.env.GRIP;
// P2.33e: the bolt heads (the ring profile's segments 5 to 8: counterbore floor, head side, head
// top; FHEAD overrides the face names)
const FHEAD: string[] = JSON.parse(
  process.env.FHEAD ??
    JSON.stringify(
      ["fp_ring_1", "fp_ring_2"].flatMap((r) => [
        ...[5, 6, 7, 8].map((k) => `${r}:side.${k}`),
        `${r}_hexp:*`,
      ]),
    ),
);
// last wins: everything plate first, then the bodies and features read otherwise
const assign = [
  { id: "a_all", material: "plate", name: ["*"] },
  { id: "a_hous", material: "plate_light", body: ["housing", "shroud"] },
  {
    id: "a_metal",
    material: "metal",
    region: [
      "coil",
      "coil_teeth",
      "coil_rings",
      "tube",
      "tube_flutes",
      "cyl",
      "hinge_0",
      "hinge_1",
      "hcap_a_0",
      "hcap_b_0",
      "hcap_a_1",
      "hcap_b_1",
      "hw_hinge_br",
      "hw_hinge_eye",
      "hw_hinge_loop",
      "fp_ring_1",
      "fp_ring_2",
      "ft_pin",
      "ft_bar",
      "rx_pin",
      "pin1",
      "f4",
      "f7",
      "f8",
      "f9",
      "f10",
      "f11",
      "hw_fg_bolts",
      "hw_tg_low",
      "hw_tg_clip",
      "fg_base",
      "sh_spring",
      "sh_hook_c",
    ],
  },
  {
    id: "a_mdark",
    material: "metal_dark",
    region: [
      "barrel",
      "drum",
      "drum_rings",
      "mag",
      "mag_rings",
      "cyl_end_1",
      "cyl_end_2",
      "cyl_end_1_kn",
      "cyl_end_2_kn",
      "strut_1",
      "strut_2",
    ],
  },
  {
    id: "a_sock",
    material: "socket",
    name: [
      "hw_*:socket_*",
      "hw_*_seat.*",
      "f4s:*",
      "f7s:*",
      "f8s:*",
      "f9s:*",
      "f10s:*",
      "f11s:*",
    ],
  },
  {
    id: "a_red",
    material: "redbrown",
    region: ["rod", "pipe_1", "pipe_2", "pipe_3", "p_red_tab", "tab_ribs"],
  },
  { id: "a_rubber", material: "rubber", body: ["fg_strip"] },
  { id: "a_gtex", material: "rubber", region: ["g_tex"] },
  { id: "a_butt", material: "butt", body: ["butt_pad"] },
  { id: "a_cable", material: "rubber", region: ["cable"] },
  {
    id: "a_lining",
    material: "lining",
    name: ["fg_hole:rim*", "fg_hole_r:top*", "fg_hole_r:inner*", "rim:*"],
  },
  // round 1, read from the part crops: the foregrip foot plate is dark (bare metal only at its
  // front edge), the grip panel rubber with the stitched red-brown band along its back and lower
  // arm, the butt pad black with a fabric face, the top housing worn bare metal
  ...(ROUND >= 1
    ? [
        { id: "r1_base", material: "plate", region: ["fg_base"] },
        { id: "r1_panel", material: "rubber", name: ["grip_shell:panel_*"] },
        { id: "r1_band", material: "lining", name: ["grip_shell:band_*"] },
        { id: "r1_butt", material: "plate", body: ["butt_pad"] },
        { id: "r1_buttf", material: "fabric", name: ["butt_pad:side_*"] },
        { id: "r1_hous", material: "housing_metal", body: ["housing"] },
      ]
    : []),
  { id: "a_brass", material: "brass", region: ["brass_fg_stud"] },
  { id: "a_label", material: "label", region: ["p_fuse_label"] },
  // P2.33c housing: the window and the hinge notch dark, the roller and its top cap bare, the lower
  // cap brass, the rail along the window's foot dark metal, the button head bare
  ...(PART === "housing"
    ? [
        { id: "h_win", material: "socket", name: ["hs_win:*", "hs_notch:*"] },
        {
          id: "h_metal",
          material: "metal",
          region: ["hinge", "hcap_a", "hs_roller", "hs_tab", "hs_bead"],
        },
        { id: "h_brass", material: "brass", region: ["hcap_b"] },
        { id: "h_rail", material: "metal_dark", region: ["hs_rail"] },
        { id: "h_btn", material: "metal", name: ["hs_btn.*:head_*"] },
      ]
    : []),
  // P2.33e front block: the plate and the muzzle worn bare metal, the block and the collar dark, the
  // rings, the pill, the toothed ring and the clip bright, the heads dark, the tubes black but the
  // outer one red-brown, the long capsule red-brown, the pocket floors dark
  ...(PART === "front"
    ? [
        {
          id: "f_bare",
          material: "housing_metal",
          body: ["front_plate", "muzzle"],
        },
        {
          id: "f_metal",
          material: "metal",
          region: [
            "fp_ring_1",
            "fp_ring_2",
            "fp_ring_1_hex",
            "fp_ring_2_hex",
            "fp_cap",
            "coil_ring",
            "clip",
            "mz_rail",
            "mz_lip",
            "mz_lug0",
            "mz_lug1",
          ],
        },
        {
          id: "f_head",
          material: "socket",
          name: FHEAD,
        },
        { id: "f_dark", material: "metal_dark", region: ["drum", "barrel"] },
        {
          id: "f_tube",
          material: "rubber",
          region: ["pipe_2", "pipe_3", "pipe_4"],
        },
        { id: "f_red", material: "redbrown", region: ["pipe_1", "rod"] },
        {
          id: "f_pk",
          material: "socket",
          name: [
            "fp_pocket:*",
            "rod_slot:*",
            "fb_slot:*",
            "clip_sl*",
            "mz1:*",
            "mz2:*",
            "mz_notchp*",
            "saddle_win:*",
          ],
        },
        { id: "f_tubectx", material: "metal", region: ["tube"] },
      ]
    : []),
  // P2.32: the soft grip's painted regions (`<op>:<cells>~<material>`)
  ...(GRIP
    ? [
        { id: "g_rubber", material: "rubber", name: ["grip:*~rubber"] },
        { id: "g_lining", material: "lining", name: ["grip:*~lining"] },
      ]
    : []),
];

// ---------------------------------------------------------------- the meshes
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
  // P2.33e: regions without a triangle dropped (the detail bake stops on a body named by a region
  // that has no triangle: "trisOf.get(...) is not iterable"), the region indices remapped
  {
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
    if (regions.length < mesh.regions.length) {
      console.log(
        `${dir}: ${mesh.regions.length - regions.length} region(s) without a triangle dropped`,
      );
      mesh.region = mesh.region.map((r) => map[r]!);
      mesh.regions = regions;
    }
  }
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
/** Only the triangles of these bodies; positions and the region list kept whole. */
const sub = (m: RM, keep: (t: number) => boolean): RM => {
  const tris: number[] = [],
    reg: number[] = [];
  for (let t = 0; t < m.region.length; t++)
    if (keep(t)) {
      tris.push(
        m.triangles[t * 3]!,
        m.triangles[t * 3 + 1]!,
        m.triangles[t * 3 + 2]!,
      );
      reg.push(m.region[t]!);
    }
  return {
    ...m,
    triangles: new Uint32Array(tris),
    region: new Uint32Array(reg),
  };
};

const T0 = now();
const high = load(list.high);
const plain = list.plain ? load(list.plain) : null;
const low = plain ?? high;
const docLow = docOf(low.ops);
// P2.32 GRIP=1: the hard handle's triangles dropped from both builds, the soft grip appended
if (GRIP) {
  const G = await import(new URL("./grip.ts", import.meta.url).href);
  const t = now();
  const g = await G.buildGrip();
  console.log(
    `soft grip: ${g.mesh.region.length} triangles, ${secs(t)} s; ${g.report
      .filter((l: string) => /rails grip:|valid/.test(l))
      .join(" | ")
      .slice(0, 400)}`,
  );
  const drop = new Set((env.GRIP_DROP ?? "grip_shell").split(","));
  for (const m of plain ? [high, plain] : [high]) {
    const own = St.surfaceParts(docOf(m.ops), m.mesh as never).strips.owners;
    const r = G.splice(
      m.mesh,
      g.mesh,
      (t: number) => bodyOf(m.mesh.regions[m.mesh.region[t]!]!.name, own),
      drop,
    );
    console.log(
      `splice: ${r.dropped} triangles of the hard handle dropped, ${g.mesh.region.length} added`,
    );
    m.mesh = r.mesh;
  }
}
// body of every triangle (finish strips given to a neighbour body by the surface layer's owners)
const parts = St.surfaceParts(docLow, low.mesh as never);
const owners = parts.strips.owners;
const bodyOfTri = (m: RM, t: number) =>
  bodyOf(m.regions[m.region[t]!]!.name, owners);
console.log(`load + owners ${secs(T0)} s`);

// groups of bodies along the length (side picture x of each body's centre), about equal area
const triArea = (m: RM, t: number) => {
  const p = (k: number) => {
    const v = m.triangles[t * 3 + k]! * 3;
    return [m.positions[v]!, m.positions[v + 1]!, m.positions[v + 2]!];
  };
  const a = p(0),
    b = p(1),
    c = p(2);
  const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
  const w = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
  return (
    Math.hypot(
      u[1]! * w[2]! - u[2]! * w[1]!,
      u[2]! * w[0]! - u[0]! * w[2]!,
      u[0]! * w[1]! - u[1]! * w[0]!,
    ) / 2
  );
};
const bodyStats = new Map<string, { area: number; z: number; n: number }>();
for (let t = 0; t < low.mesh.region.length; t++) {
  const b = bodyOfTri(low.mesh, t);
  const s = bodyStats.get(b) ?? { area: 0, z: 0, n: 0 };
  const a = triArea(low.mesh, t);
  const v = low.mesh.triangles[t * 3]! * 3;
  s.area += a;
  s.z += low.mesh.positions[v + 2]! * a;
  s.n++;
  bodyStats.set(b, s);
}
const NG = Number(env.GROUPS ?? 1);
const order = [...bodyStats.entries()]
  .map(([b, s]) => ({ b, area: s.area, z: s.z / (s.area || 1), n: s.n }))
  .sort((a, b) => b.z - a.z);
const totalArea = order.reduce((a, o) => a + o.area, 0);
const groupOf = new Map<string, number>();
{
  let acc = 0;
  for (const o of order) {
    const g = Math.min(NG - 1, Math.floor((acc / totalArea) * NG));
    groupOf.set(o.b, g);
    acc += o.area;
  }
}
const groups = Array.from({ length: NG }, (_, g) =>
  order.filter((o) => groupOf.get(o.b) === g),
);
groups.forEach((g, i) =>
  console.log(
    `group ${i}: ${g.length} bodies, ${(g.reduce((a, o) => a + o.area, 0) * 1e4).toFixed(1)} cm2, ${g.reduce((a, o) => a + o.n, 0)} triangles: ${g.map((o) => o.b).join(" ")}`,
  ),
);
console.log(
  `surface ${(totalArea * 1e4).toFixed(1)} cm2 over ${bodyStats.size} bodies; plain ${low.mesh.region.length} triangles, detailed ${high.mesh.region.length}`,
);

// ---------------------------------------------------------------- the material tile
const studio = new Studio();
if (stage === "tile") {
  const t = now();
  const s = await materialTile(studio, { materials, tile: 700, columns: 6 });
  fs.writeFileSync(path.join(out, "material-tile.png"), Buffer.from(s.png));
  console.log(
    `material tile ${secs(t)} s: ${path.join(out, "material-tile.png")}\n${(s as any).materials ?? ""}`,
  );
  await studio.close();
  process.exit(0);
}

// ---------------------------------------------------------------- evaluate per group
const sidePic = await decode(list.side);
const res: any[] = [];
const tEval = now();
for (let g = 0; g < NG; g++) {
  const inG = (m: RM) => (t: number) => groupOf.get(bodyOfTri(m, t)) === g;
  const lowG = sub(low.mesh, inG(low.mesh));
  // P2.33e: a body only the detailed build has (a cutting prism's faces) has no group: kept when
  // there is one group (else its regions stay listed without a triangle and the detail bake stops)
  const highG = plain
    ? sub(high.mesh, (t: number) => (NG <= 1 ? true : inG(high.mesh)(t)))
    : null;
  // the detailed document: the detail statement names its features (dropped in the plain build)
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
  doc = St.setUnwrap(
    doc,
    {
      size: Number(env.MAP ?? 2048),
      maxSize: Number(env.MAP ?? 2048),
      ...(env.DENS ? { density: Number(env.DENS) } : {}),
    },
    { occlusion: { rays: Number(env.RAYS ?? 12) } },
  ).doc;
  // an assignment whose list holds one name absent from the mesh is dropped whole ("LOST"), so
  // each group's assignment keeps only the region and body names present in that group
  const present = new Set<string>();
  for (let t = 0; t < lowG.region.length; t++) {
    const n = lowG.regions[lowG.region[t]!]!.name;
    const op = n.split(":")[0]!;
    present.add(op);
    present.add(op.replace(/\.\d+$/, ""));
    present.add(bodyOf(n, owners));
  }
  const groupAssign = assign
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
  doc = St.assign(doc, groupAssign as never, materials).doc;
  if (highG) {
    doc = St.setDetail(doc, {
      features: (env.PLAIN ?? "").split(",").filter(Boolean),
      cage_mm: Number(env.CAGE ?? 3),
      occlusion: { rays: Number(env.RAYS ?? 12) },
    }).doc;
    doc = St.addLayers(doc, [
      { id: "detail", kind: "baked", baked: { normal: true, occlusion: 1 } },
    ] as never).doc;
  }
  // round 1: the stitched bands and the pad fabric as a weave in the normal map (only the
  // layers whose faces are in this group: a layer naming no face here is lost)
  if (ROUND >= 1) {
    const weave = (
      id: string,
      names: string[],
      colour: string,
      c2: string,
    ) => ({
      id,
      kind: "pattern",
      on: { name: names },
      colour,
      roughness: 0.92,
      pattern: {
        type: "weave",
        scale_mm: 0.7,
        depth_mm: 0.15,
        colour2: c2,
        along: { direction: [0, 1, 0] },
      },
    });
    const layers = [
      weave(
        "w_lining",
        ["fg_hole:rim*", "fg_hole_r:top*", "fg_hole_r:inner*"],
        "#3a2119",
        "#140a07",
      ),
      weave("w_rim", ["rim:*"], "#3a2119", "#140a07"),
      weave("w_band", ["grip_shell:band_*"], "#3a2119", "#140a07"),
      weave("w_butt", ["butt_pad:side_*"], "#3a1f1a", "#1a0c09"),
      // round 2: the stitched band and the pad face darker (round 1 read redder than the
      // pictures); the grip panel a fine knurl for its pebbled rubber
      ...(ROUND >= 2
        ? [
            weave("w_band", ["grip_shell:band_*"], "#2a1813", "#0e0705"),
            weave("w_butt", ["butt_pad:side_*"], "#261b19", "#0c0707"),
            {
              id: "k_panel",
              kind: "pattern",
              on: { name: ["grip_shell:panel_floor*"] },
              colour: "#1b1e1f",
              roughness: 0.9,
              pattern: {
                type: "knurl",
                scale_mm: 1.2,
                depth_mm: 0.15,
                colour2: "#101213",
                along: { direction: [0, 1, 0] },
              },
            },
          ]
        : []),
      // P2.32: the soft grip's band a dark weave, its panel a pebbled knurl
      ...(GRIP
        ? [
            weave("g_band", ["grip:*~lining"], "#2a1813", "#0e0705"),
            {
              id: "g_panel",
              kind: "pattern",
              on: { name: ["grip:*~rubber"] },
              colour: "#1d2022",
              roughness: 0.92,
              pattern: {
                type: "knurl",
                scale_mm: Number(env.KNURL ?? 1.4),
                depth_mm: 0.2,
                colour2: "#0b0c0d",
                along: { direction: [0, 1, 0] },
              },
            },
          ]
        : []),
    ]
      .filter((l, i, a) => a.findLastIndex((x) => x.id === l.id) === i)
      .filter((l) => l.on.name.some((n) => present.has(n.split(":")[0]!)));
    if (layers.length) doc = St.addLayers(doc, layers as never).doc;
  }
  // P2.32 look: bright worn edges from the baked curvature (not on rubber, lining or fabric), light
  // lines on convex folds, broken scuffs on exposed edges
  if (LOOK >= 1) {
    // a mask term reads only region, face and body (not `name`), so the worn edges go on the
    // bodies that are not rubber or fabric
    const soft = new Set(["fg_strip", "butt_pad", "cable", "grip"]);
    const hardBodies = groups[g]!.map((o) => o.b).filter((b) => !soft.has(b));
    const E = JSON.parse(env.EDGE ?? "{}");
    // the stitched band round the stock opening: a band mask along the opening's inner edge (the
    // traced opening, side-picture px, at x 0) reaches the inner face and a rim on each side
    const opening: [number, number][] = [
      [809, 385],
      [858, 337],
      [863, 334],
      [869, 333],
      [1304, 333],
      [1314, 337],
      [1319, 347],
      [1324, 435],
      [1322, 443],
      [1315, 447],
      [963, 543],
      [955, 543],
      [948, 538],
      [888, 470],
      [809, 391],
      [808, 388],
      [809, 385],
    ];
    const bandBodies = ["frame", "grip_shell"].filter((b) =>
      groups[g]!.some((o) => o.b === b),
    );
    const frameBand =
      env.FRAMEBAND && bandBodies.length
        ? [
            {
              id: "frame_band",
              kind: "pattern",
              on: { body: bandBodies },
              mask: {
                band: {
                  path: opening.map(([x, y]) => px(x, y, 0)),
                  width: Number(env.FRAMEBAND) / 1000,
                },
              },
              colour: "#2a1813",
              roughness: 0.92,
              pattern: {
                type: "weave",
                scale_mm: 0.7,
                depth_mm: 0.15,
                colour2: "#0e0705",
                along: { direction: [0, 1, 0] },
              },
            },
          ]
        : [];
    doc = St.addLayers(doc, [
      {
        id: "edge_wear",
        kind: "fill",
        on: { body: hardBodies },
        mask: [{ curvature: E.curv ?? [0.35, 1], soft: E.soft ?? 0.15 }],
        colour: E.colour ?? "#8d959a",
        roughness: 0.3,
        metallic: 0.85,
        opacity: E.opacity ?? 0.85,
      },
      {
        id: "lines",
        kind: "edges",
        edges: {
          convex: { width_mm: 0.5, strength: E.line ?? 0.45 },
          concave: { width_mm: 0.5, strength: 0.5 },
          by: [{ material: "rubber", convex: false }],
        },
      },
      {
        id: "worn",
        kind: "wear",
        wear: {
          strength: E.wear ?? 0.5,
          scuffs: { width_mm: 1.2, scale_mm: 3 },
          smudges: { scale_mm: 40 },
        },
      },
      ...frameBand,
    ] as never).doc;
  }
  // P2.33c: the housing's placeholder lettering (our own words, engraved): a line on the bevel, a
  // larger line and a small line on the side, placed by world point (side picture px)
  if (PART === "housing" && !env.NOTEXT) {
    const D = JSON.parse(env.DECALS ?? "{}");
    const dec = (
      id: string,
      face: string,
      text: string,
      h: number,
      x: number,
      y: number,
      X: number,
    ) => ({
      id,
      kind: "decal",
      colour: D.ink ?? "#0b0d0e",
      decal: {
        face,
        text,
        height_mm: h,
        effect: "engraved",
        at: { point: px(x, y, X) },
      },
    });
    doc = St.addLayers(doc, [
      dec(
        "t_top",
        "housing:section.3",
        D.top ?? "NORTHLINE",
        4.2,
        345,
        63,
        0.017,
      ),
      dec(
        "t_side",
        "housing:side_left",
        D.side ?? "agent works",
        7,
        310,
        140,
        0.022,
      ),
      dec(
        "t_sub",
        "housing:side_left",
        D.sub ?? "MODEL 7  UNIT 2",
        2,
        310,
        157,
        0.022,
      ),
    ] as never).doc;
  }
  const cache = new St.SurfaceCache({
    disk: path.join(list.store, "surface"),
  });
  const t = now();
  const r = St.evaluateSurface(
    doc,
    lowG as never,
    {
      origin_px: { side: O },
      ...(highG ? { high: highG as never } : {}),
    } as never,
    cache,
  );
  const s = secs(t);
  console.log(
    `group ${g}: ${lowG.region.length} triangles plain${highG ? `, ${highG.region.length} detailed` : ""}; map ${r.maps.size} px at ${Math.round(r.layout.density)} texels/m (${(r.layout.density / 1000).toFixed(2)} per mm); evaluate ${s} s`,
  );
  console.log(
    r.reply
      .split("\n")
      .slice(0, Number(env.REPLY ?? 14))
      .map((l: string) => `  ${l.slice(0, 600)}`)
      .join("\n"),
  );
  res.push({ r, mesh: lowG });
  if (env.MAPS)
    for (const k of ["baseColor", "normal"] as const)
      if (r.maps[k])
        fs.writeFileSync(
          path.join(out, `g${g}-${k}.png`),
          encodePNG(r.maps.size, r.maps.size, r.maps[k]),
        );
}
console.log(`evaluate all groups ${secs(tEval)} s`);

// ---------------------------------------------------------------- one sheet texture, 2 x 2
const tC = now();
const cells = NG <= 1 ? 1 : 2;
const MS = res[0].r.maps.size as number;
const BIG = MS * cells;
const cat = (k: "baseColor" | "metallicRoughness" | "emissive" | "normal") => {
  const o = new Uint8ClampedArray(BIG * BIG * 4);
  if (k === "normal")
    for (let i = 0; i < BIG * BIG; i++) {
      o[i * 4] = 128;
      o[i * 4 + 1] = 128;
      o[i * 4 + 2] = 255;
      o[i * 4 + 3] = 255;
    }
  res.forEach(({ r }, g) => {
    const src = r.maps[k] as Uint8ClampedArray | null;
    if (!src) return;
    const gx = g % cells,
      gy = Math.floor(g / cells);
    for (let y = 0; y < MS; y++)
      o.set(
        src.subarray(y * MS * 4, (y + 1) * MS * 4),
        ((gy * MS + y) * BIG + gx * MS) * 4,
      );
  });
  return o;
};
const allTris: number[] = [],
  allReg: number[] = [],
  allUV: number[] = [];
const mats: any[] = [];
const mor = new Int32Array(low.mesh.regions.length).fill(-1);
res.forEach(({ r, mesh }, g) => {
  const gx = g % cells,
    gy = Math.floor(g / cells);
  for (let i = 0; i < mesh.triangles.length; i++)
    allTris.push(mesh.triangles[i]);
  for (let i = 0; i < mesh.region.length; i++) allReg.push(mesh.region[i]);
  const uv = r.layout.uv as Float32Array;
  for (let i = 0; i < uv.length; i += 2)
    allUV.push((uv[i]! + gx) / cells, (uv[i + 1]! + gy) / cells);
  const off = mats.length;
  mats.push(...r.maps.materials);
  r.maps.materialOfRegion.forEach((k: number, ri: number) => {
    if (k >= 0) mor[ri] = k + off;
  });
});
const whole: RM = {
  ...low.mesh,
  triangles: new Uint32Array(allTris),
  region: new Uint32Array(allReg),
};
const maps = {
  size: BIG,
  baseColor: cat("baseColor"),
  metallicRoughness: cat("metallicRoughness"),
  emissive: cat("emissive"),
  normal: cat("normal"),
  height: null,
  materials: mats,
  materialOfRegion: mor,
};
const tm = texturedMesh(
  whole as never,
  { uv: new Float32Array(allUV) } as never,
  maps as never,
  { occlusion: Number(env.OCC ?? 0.6) },
);
console.log(`sheet texture ${BIG} px from ${NG} maps, ${secs(tC)} s`);

// ---------------------------------------------------------------- cameras
const keys: Record<string, [number, number, number]> = {
  side: [0.45, 0.75, 0.45],
  ob1: [-0.2, 0.9, 0.35],
  ob2: [0.35, 0.8, 0.5],
};
type V2 = [number, number];
type Pair = [string, V2, V2, string, number];
// point pairs (side picture px, oblique picture px), the P4.2u pairs as P2.30 used them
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
  console.log(`${k} camera: ${c.lines[0]}`);
  const lc = lookCameraOf(c.basis, ref.W, ref.H, 0.4);
  return {
    W: ref.W,
    file: ref.file,
    basis: c.basis,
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

const look = {
  ...(env.EXPO ? { exposure: Number(env.EXPO) } : {}),
  ...(env.SURR ? { surround: env.SURR } : {}),
};

// ---------------------------------------------------------------- closeups (ranking)
if (stage === "close") {
  const t = now();
  const c = await closeups(
    { clay: fromRegionMesh(whole as never, "clay"), colour: tm },
    {
      asset: "the compact weapon",
      pictures: [
        {
          name: "side",
          file: list.side,
          camera: { view: "left", mpp, origin: O },
          light: { key: keys.side, space: "world" },
          colourOptions: { ...look },
        },
        {
          name: "ob1",
          file: cams.ob1.file,
          camera: { basis: cams.ob1.basis },
          light: { key: keys.ob1, space: "world" },
          colourOptions: { ...look },
        },
        {
          name: "ob2",
          file: cams.ob2.file,
          camera: { basis: cams.ob2.basis },
          light: { key: keys.ob2, space: "world" },
          colourOptions: { ...look },
        },
      ],
      out: path.join(out, "closeups"),
      parts: env.PARTS ? env.PARTS.split(",") : true,
      clayDetail: true,
      studio,
    } as never,
  );
  console.log(`closeups ${secs(t)} s:\n${c.lines.join("\n").slice(0, 3000)}`);
  await studio.close();
  process.exit(0);
}

// ---------------------------------------------------------------- sheets: picture | model
const H = Number(env.SHEET_H ?? 760);
const tS = now();
const partRows: Record<string, Buffer[][]> = {};
for (const k of ["side", "ob1", "ob2"] as const) {
  const cam = k === "side" ? null : cams[k];
  const reference = cam
    ? { file: cam.file, view: cam.view, overlay: false }
    : { file: list.side, view: "left", mpp, origin: O, overlay: false };
  const t = now();
  const s = await studio.sheet(tm, {
    mode: "textured",
    tile: 2400,
    edges: false,
    light: { key: keys[k], space: "world" },
    views: [],
    reference,
    ...look,
  } as never);
  const tiles = (s as any).tiles as {
    name: string;
    x: number;
    y: number;
    w: number;
    h: number;
  }[];
  const W = cam ? cam.W : sidePic.width;
  console.log(
    `  tiles ${k}: ${tiles.map((t: any) => `${t.name} ${t.x},${t.y} ${t.w}x${t.h}${t.mpp ? ` mpp ${t.mpp}` : ""}`).join("; ")}`,
  );
  // P2.32 PARTBOX='{"part": {"side": [x, y, w, h], "ob1": [...], "ob2": [...]}}' (picture px):
  // each part's box cut from the picture tile, the textured tile and (CLAY=1) a clay tile with the
  // normal map drawn, kept for the per-part sheet
  if (env.PARTBOX) {
    const PB = JSON.parse(env.PARTBOX);
    const clay = env.CLAY
      ? await studio.sheet(tm, {
          mode: "clay",
          detail: true,
          tile: 2400,
          edges: false,
          light: { key: keys[k], space: "world" },
          views: [],
          reference,
          ...look,
        } as never)
      : null;
    for (const [part, boxes] of Object.entries(PB) as [string, any][]) {
      const c = boxes[k] as number[] | undefined;
      if (!c) continue;
      const cut = (png: Uint8Array, ti: any) => {
        const f = ti.w / W;
        return sharp(Buffer.from(png))
          .extract({
            left: ti.x + Math.round(c[0]! * f),
            top: ti.y + Math.round(c[1]! * f),
            width: Math.round(c[2]! * f),
            height: Math.round(c[3]! * f),
          })
          .resize({ height: 460 })
          .png()
          .toBuffer();
      };
      const row = [
        await cut(s.png, tiles[0]),
        await cut(s.png, tiles[tiles.length > 1 ? 1 : 0]),
      ];
      if (clay) {
        const ct = (clay as any).tiles;
        row.push(await cut(clay.png, ct[ct.length > 1 ? 1 : 0]));
      }
      partRows[part] ??= [];
      partRows[part]!.push(row);
    }
  }
  const pick = (i: number) => {
    const ti = tiles[i]!;
    const f = ti.w / W;
    const c = list.crops[k] as number[];
    const box = {
      left: ti.x + Math.round(c[0]! * f),
      top: ti.y + Math.round(c[1]! * f),
      width: Math.round(c[2]! * f),
      height: Math.round(c[3]! * f),
    };
    return sharp(Buffer.from(s.png))
      .extract(box)
      .resize({ height: H })
      .png()
      .toBuffer();
  };
  const panels = [await pick(0), await pick(tiles.length > 1 ? 1 : 0)];
  const ws = await Promise.all(
    panels.map(async (b) => (await sharp(b).metadata()).width as number),
  );
  let x = 0;
  const comp = panels.map((b, i) => {
    const e = { input: b, left: x, top: 0 };
    x += ws[i]! + 6;
    return e;
  });
  const f = path.join(out, `${k}.png`);
  await sharp({
    create: { width: x, height: H, channels: 3, background: "#101010" },
  })
    .composite(comp)
    .png()
    .toFile(f);
  console.log(`${f}: picture | textured model, ${k}, ${secs(t)} s`);
  if (k === "side")
    console.log(
      `  sheet: ${String((s as any).line ?? (s as any).text ?? "").slice(0, 800)}`,
    );
}
console.log(`sheets ${secs(tS)} s`);
// one sheet per part: a row per camera (side, ob1, ob2), picture | textured | clay
for (const [part, rows] of Object.entries(partRows)) {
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
    y += 466;
  }
  const dir = path.join(list.out, "..", "parts", part);
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${name}.png`);
  await sharp({
    create: { width: Wd, height: y, channels: 3, background: "#101010" },
  })
    .composite(comp)
    .png()
    .toFile(f);
  console.log(
    `${f}: ${part}, rows side / ob1 / ob2, picture | textured | clay`,
  );
}
if (env.TURN) {
  const t = now();
  const views = [0, 45, 90, 135, 180, 225, 270, 315].map((az) => ({
    az,
    el: 20,
    name: `az${az}`,
  }));
  const s = await studio.sheet(tm, {
    mode: "textured",
    tile: 900,
    columns: 4,
    edges: false,
    light: { key: [0.4, 0.8, 0.45], space: "world" },
    views,
    ...look,
  } as never);
  const f = path.join(out, "turntable.png");
  fs.writeFileSync(f, Buffer.from(s.png));
  console.log(`${f}: eight views textured, ${secs(t)} s`);
}
console.log(`total ${secs(T0)} s`);
await studio.close();
process.exit(0);
