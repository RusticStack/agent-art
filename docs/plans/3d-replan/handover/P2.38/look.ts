// P2.38 use run (not product code): P2.36c's look.ts for the whole weapon put together again.
// Changed: the whole sheet per camera is picture | P2.34 whole (cut from P2.34's final sheet,
// list.beforeWhole, panel list.beforePanel) | P2.38 textured under the camera's environment (ENVS)
// | P2.38 clay with the normal map (detail); the part rows are the same four columns; the
// turntable takes TURN_ENV (an environment); materials for the restated parts (the foot's two
// halves and polished bar, the housing's roller bodies, the receiver's polished bar, a matte
// capsule). Everything below is P2.36c's / P4.12's text.
// P4.12 proof run (not product code): P2.34's look.ts with a stated environment per camera. The
// pass draws per camera picture | P2.34 look (no environment) | P4.12 look (ENVS), and the fit
// numbers of the regions in FITS. Env added: ENVS (JSON { side, ob1, ob2 }: the sheet's
// environment per camera), TONE (JSON, the sheet's tone), EXPO4 (exposure with the environment,
// default EXPO), FITS (JSON { <camera>: [{ name, region, box }] }, picture boxes in picture px),
// ONLY_ENV=1 (the P4.12 column only). From P2.34: the compact weapon put together, one
// look for every part. One set of materials and layers, assigned by body and region for the whole
// weapon; the unwrap grouped by part (each group mesh compacted to its own vertices, so a part's
// change re-bakes only its group); the detailed build baked onto the plain one per group.
//
//   node docs/plans/3d-replan/handover/P2.34/look.ts <list.json> <stage> [name]
//
// stage: "tile" (the material tile), "clay" (no surface: clay sheets through the three cameras,
// part crops picture | clay), "pass" (textured: per camera picture | earlier whole | textured |
// clay with the normal map; TURN=1 eight turntable views; part rows picture | textured).
// list.json (private, outside the repository): { high, plain?, out, store, side, ob1, ob2,
// crops: { side, ob1, ob2 }, parts: { <part>: { side, ob1, ob2 } }, before?: { side, ob1, ob2 } }
// (before: the earlier whole sheets, picture | model, whose model panel is laid beside ours).
// Env: MAP (px, default 2048), RAYS (occlusion rays, default 12), EXPO, SURR, OCC, CAGE, EDGE
// (JSON: curv, soft, opacity, occ, line, wear), MATS (JSON material overrides), PARTS (a, b: only
// these part rows), TAG (file name tag for the part rows).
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
const { hardDoc } = await import(
  new URL("test/3d/surface/solids.ts", root).href
);
const { encodePNG } = await import(new URL("src/base/png.js", root).href);
const { createRequire } = await import("node:module");
const sharp = createRequire(import.meta.url)("sharp");

const [listFile, stage = "pass", name = "pass1"] = process.argv.slice(2);
const list = JSON.parse(fs.readFileSync(listFile!, "utf8"));
const out = path.join(list.out, name);
fs.mkdirSync(out, { recursive: true });
const now = () => performance.now();
const secs = (t0: number) => +((now() - t0) / 1000).toFixed(1);
const env = process.env;
const times: Record<string, number> = {};

const mpp = 0.0003259452411994785;
const O: [number, number] = [778, 260];
const px = (x: number, y: number, X = 0): [number, number, number] => [
  X,
  -(y - O[1]) * mpp,
  -(x - O[0]) * mpp,
];

// ---------------------------------------------------------------- one set of materials
// near-black satin plates (bright only at worn exposed edges); polished mid-grey metal on the pad
// shell, the hinge plate and the foot bar; bright bare metal on the turned and small parts;
// red-brown capsule, outer tube and padded band; brass pins and button
const materials: Record<string, any> = {
  plate: { colour: "#171b1e", roughness: 0.4, metallic: 0.35 },
  plate_light: { colour: "#1e2326", roughness: 0.4, metallic: 0.4 },
  polished: { colour: "#8a9196", roughness: 0.2, metallic: 0.9 },
  // round 2: the pad shell reads dark and glossy in the oblique pictures, bright only in its highlights
  shell: { colour: "#3e4448", roughness: 0.2, metallic: 0.9 },
  metal: { colour: "#b9bdc2", roughness: 0.22, metallic: 1 },
  metal_dark: { colour: "#5d6266", roughness: 0.35, metallic: 1 },
  black: { colour: "#0e0f10", roughness: 0.35, metallic: 0.5 },
  socket: { colour: "#101112", roughness: 0.5, metallic: 0.6 },
  rubber: { colour: "#121314", roughness: 0.9, metallic: 0 },
  redbrown: { colour: "#6a2a20", roughness: 0.4, metallic: 0.1 },
  // P2.38: the polished bars (the foot's, P2.36b; the receiver channel's) and a matte capsule
  polished_bar: { colour: "#dfe2e5", roughness: 0.16, metallic: 1 },
  capsule: { colour: "#5e2a22", roughness: 0.7, metallic: 0.05 },
  lining: { colour: "#3a1d17", roughness: 0.92, metallic: 0 },
  fabric: { colour: "#2f1a16", roughness: 0.95, metallic: 0 },
  brass: { colour: "#c0905a", roughness: 0.35, metallic: 1 },
  label: { colour: "#a9acae", roughness: 0.4, metallic: 0.7 },
  bright: { colour: "#d8dbde", roughness: 0.3, metallic: 0.25 },
  ...JSON.parse(env.MATS ?? "{}"),
};
// last wins: every face plate, then each body and region read otherwise
const assign: any[] = [
  { id: "a_all", material: "plate", name: ["*"] },
  { id: "a_shroud", material: "plate_light", body: ["shroud"] },
  // bright bare metal: the base's small parts, the front block's rings, pill, gear, clip, rail,
  // lip and lugs, the housing's roller, tab and bead, the hinge's bolt rings and wheel and loop,
  // the pad's screws and bolts, the frame's clips and washers
  {
    id: "a_metal",
    material: "metal",
    region: [
      "tube",
      "tube_flutes",
      "cyl",
      "rx_pin",
      "pin1",
      "hw_fg_bolts",
      "hw_tg_low",
      "hw_tg_clip",
      "sh_spring",
      "sh_hook_c",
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
      "hs_roller",
      "hs_roller_r",
      "hs_rcap_a",
      "hs_rcap_b",
      "hs_rcap_a_r",
      "hs_rcap_b_r",
      "hs_tab",
      "hs_bead",
      "h33_eye",
      "h33_loop",
      "h33_bolt_0",
      "h33_bolt_1",
      "h33_bolt_2",
      "h33_hex_0",
      "h33_hex_1",
      "h33_hex_2",
      "p33_screw_0",
      "p33_screw_1",
      "p33_hex_0",
      "p33_hex_1",
      "p33_bolt_0",
      "p33_bolt_1",
      "p33_csk_0",
      "p33_csk_1",
      "p33_cskp_0",
      "p33_cskp_1",
      "bolt_l",
      "bolt_r",
    ],
  },
  { id: "a_pbar", material: "polished_bar", region: ["bar", "rx_bar"] },
  // polished mid-grey: the hinge plate (round 2: the foot bar is bright, the pad shell darker)
  {
    id: "a_polished",
    material: "polished",
    region: ["h33_leaf", "h33_strip", "h33_outline"],
  },
  { id: "a_shell", material: "shell", region: ["p33_shell"] },
  {
    id: "a_mdark",
    material: "metal_dark",
    region: [
      "barrel",
      "drum",
      "mag",
      "mag_rings",
      "cyl_end_1",
      "cyl_end_2",
      "cyl_end_1_kn",
      "cyl_end_2_kn",
      "hs_rail",
      "seat_0",
      "seat_1",
      "clip_0",
      "clip_1",
    ],
  },
  { id: "a_black", material: "black", region: ["h33_knuckle", "h33_link"] },
  {
    id: "a_sock",
    material: "socket",
    name: [
      "hw_*:socket_*",
      "hw_*_seat.*",
      "h33_*:socket_*",
      "bolts_*:socket_*",
      "bolts_*_seat.*",
      "f4s:*",
      "f7s:*",
      "hs_win:*",
      "hs_notch:*",
      "fp_pocket:*",
      "rod_slot:*",
      "fb_slot:*",
      "clip_sl*",
      "mz1:*",
      "mz2:*",
      "mz_notchp*",
      "saddle_win:*",
      "fp_ring_*:side.5",
      "fp_ring_*:side.6",
      "fp_ring_*:side.7",
      "fp_ring_*:side.8",
      "fp_ring_*_hexp:*",
      "bsock_*",
      "h33_bolt_*:side.5",
      "h33_bolt_*:side.9",
      "h33_bolt_*:side.10",
      "h33_eye:side.6",
      "h33_eye:side.7",
      "p33_hexp_*",
      "*~socket",
    ],
  },
  // the hinge bolts' heads dark steel (their ring bright)
  {
    id: "a_head",
    material: "metal_dark",
    name: ["h33_bolt_*:side.6", "h33_bolt_*:side.7", "h33_bolt_*:side.8"],
  },
  {
    id: "a_red",
    material: "redbrown",
    region: ["pipe_1", "p_red_tab", "tab_ribs"],
  },
  { id: "a_capsule", material: "capsule", region: ["rod"] },
  {
    id: "a_rubber",
    material: "rubber",
    region: ["fg_strip", "cable", "pipe_2", "pipe_3", "pipe_4"],
  },
  { id: "a_grub", material: "rubber", name: ["*~rubber"] },
  {
    id: "a_lining",
    material: "lining",
    name: [
      "fg_hole:rim*",
      "fg_hole_r:top*",
      "fg_hole_r:inner*",
      "band:*",
      "stitch:*",
      "*~lining",
    ],
  },
  { id: "a_fabric", material: "fabric", region: ["p33_cushion"] },
  { id: "a_gmetal", material: "metal", name: ["*~metal"] },
  { id: "a_gbright", material: "bright", name: ["*~bright"] },
  { id: "a_hsbtn", material: "metal", name: ["hs_btn.*:head_*"] },
  {
    id: "a_brass",
    material: "brass",
    region: ["brass_fg_stud", "brass_tg_btn", "h33_pin", "pin"],
  },
  { id: "a_label", material: "label", region: ["p_fuse_label"] },
  ...JSON.parse(env.ASSIGN ?? "[]"),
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
  // regions without a triangle dropped (the detail bake stops on them, P2.33e)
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
  return { mesh, ops };
};
const docOf = (ops: any[]) =>
  hardDoc(
    "weapon",
    ops.map((o: any) => [o.id, o.kind, o.stage, o.params, o.inputs]),
  );
/** The triangles that pass, with their own vertices and regions only (a compact group mesh). */
const compact = (m: RM, keep: (t: number) => boolean): RM => {
  const vmap = new Int32Array(m.positions.length / 3).fill(-1);
  const rmap = new Int32Array(m.regions.length).fill(-1);
  const pos: number[] = [],
    tri: number[] = [],
    reg: number[] = [],
    regions: { name: string }[] = [];
  for (let t = 0; t < m.region.length; t++) {
    if (!keep(t)) continue;
    for (let k = 0; k < 3; k++) {
      const v = m.triangles[t * 3 + k]!;
      if (vmap[v]! < 0) {
        vmap[v] = pos.length / 3;
        pos.push(
          m.positions[v * 3]!,
          m.positions[v * 3 + 1]!,
          m.positions[v * 3 + 2]!,
        );
      }
      tri.push(vmap[v]!);
    }
    const r = m.region[t]!;
    if (rmap[r]! < 0) {
      rmap[r] = regions.length;
      regions.push({ name: m.regions[r]!.name });
    }
    reg.push(rmap[r]!);
  }
  return {
    positions: new Float64Array(pos),
    triangles: new Uint32Array(tri),
    region: new Uint32Array(reg),
    regions,
    hardEdges: new Uint32Array(0),
  };
};

const T0 = now();
const high = load(list.high);
const plain = list.plain ? load(list.plain) : null;
const low = plain ?? high;
const docLow = docOf(low.ops);
const owners = St.surfaceParts(docLow, low.mesh as never).strips.owners;
const ownersHigh = plain
  ? St.surfaceParts(docOf(high.ops), high.mesh as never).strips.owners
  : owners;
times.load = secs(T0);

// ---------------------------------------------------------------- groups by part
// a body's part from its name (as build.ts); the rest of the weapon by where it sits along it
const partOf = (b: string): string =>
  /^(housing|hs_)/.test(b)
    ? "housing"
    : /^(front_plate|front_block|muzzle|fp_|fb_|mz_|barrel|drum|coil_ring|collar|saddle|clip$|clip_sl|pipe_|rod$)/.test(
          b,
        )
      ? "front"
      : /^h33_/.test(b)
        ? "hinge"
        : /^p33_/.test(b)
          ? "pad"
          : /^(frame|band$|arm_pad|clip_[01]|upright|seat_|bolts_)/.test(b)
            ? "frame"
            : /^(foot|bar$|pin$|bolt_[lr]|handle|sel_|screw_)/.test(b)
              ? "grip"
              : /^(foregrip|fg_|hw_fg|brass_fg)/.test(b)
                ? "foregrip"
                : "rest";
// the maps: front (front block, foregrip), middle (housing, hinge, the receiver and what is
// round it), grip (handle, foot, frame), stock (pad and what is behind the grip)
const GROUP_OF_PART: Record<string, number> = {
  front: 0,
  foregrip: 0,
  housing: 1,
  hinge: 1,
  grip: 2,
  frame: 2,
  pad: 3,
};
// P2.36c: ONEGROUP=1 puts a part build in one group (one map)
const NG = env.ONEGROUP ? 1 : 4;
const zOf = new Map<string, { z: number; a: number }>();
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
const bodyOfTri = (m: RM, t: number, own: any) =>
  bodyOf(m.regions[m.region[t]!]!.name, own);
for (let t = 0; t < low.mesh.region.length; t++) {
  const b = bodyOfTri(low.mesh, t, owners);
  const s = zOf.get(b) ?? { z: 0, a: 0 };
  const a = triArea(low.mesh, t);
  s.z += low.mesh.positions[low.mesh.triangles[t * 3]! * 3 + 2]! * a;
  s.a += a;
  zOf.set(b, s);
}
// the rest by side picture x: front of x 330 the front map, to x 850 the middle, to x 1200 the
// grip's, behind it the stock's
const groupOfBody = (b: string): number => {
  if (NG === 1) return 0;
  const p = partOf(b.replace(/_hexp$/, ""));
  if (p in GROUP_OF_PART) return GROUP_OF_PART[p]!;
  const s = zOf.get(b);
  const x = s ? O[0] - s.z / (s.a || 1) / mpp : 600;
  return x < 330 ? 0 : x < 850 ? 1 : x < 1200 ? 2 : 3;
};
const stats = Array.from({ length: NG }, () => ({
  area: 0,
  tris: 0,
  high: 0,
  bodies: new Set<string>(),
}));
for (let t = 0; t < low.mesh.region.length; t++) {
  const b = bodyOfTri(low.mesh, t, owners);
  const g = groupOfBody(b);
  stats[g]!.area += triArea(low.mesh, t);
  stats[g]!.tris++;
  stats[g]!.bodies.add(b);
}
for (let t = 0; t < high.mesh.region.length; t++)
  stats[groupOfBody(bodyOfTri(high.mesh, t, ownersHigh))]!.high++;
stats.forEach((s, g) =>
  console.log(
    `group ${g}: ${s.bodies.size} bodies, ${(s.area * 1e4).toFixed(1)} cm2, ${s.tris} plain / ${s.high} detailed triangles: ${[...s.bodies].join(" ")}`,
  ),
);
console.log(
  `plain ${low.mesh.region.length} triangles, detailed ${high.mesh.region.length}`,
);

// ---------------------------------------------------------------- cameras (P2.31's solved pairs)
const studio = new Studio();
if (stage === "tile") {
  const t = now();
  const s = await materialTile(studio, { materials, tile: 700, columns: 5 });
  fs.writeFileSync(path.join(out, "material-tile.png"), Buffer.from(s.png));
  console.log(
    `material tile ${secs(t)} s: ${path.join(out, "material-tile.png")}`,
  );
  await studio.close();
  process.exit(0);
}
const sidePic = await decode(list.side);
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
const keys: Record<string, [number, number, number]> = {
  side: [0.45, 0.75, 0.45],
  ob1: [-0.2, 0.9, 0.35],
  ob2: [0.35, 0.8, 0.5],
};
const look = {
  exposure: Number(env.EXPO ?? 1.5),
  surround: env.SURR ?? "dark",
};
const H = Number(env.SHEET_H ?? 760);
const ENVS = JSON.parse(env.ENVS ?? "{}");
const FITS = JSON.parse(env.FITS ?? "{}");
const envOf = (k: string) =>
  ENVS[k]
    ? {
        environment: ENVS[k],
        ...(env.TONE ? { tone: JSON.parse(env.TONE) } : {}),
        ...(env.EXPO4 ? { exposure: Number(env.EXPO4) } : {}),
        ...(FITS[k]
          ? {
              fit: FITS[k].map((x: any) => ({
                name: x.name,
                region: x.region,
                picture: { box: x.box },
              })),
            }
          : {}),
      }
    : {};
const fitLog: string[] = [];
const VIEWS = ["side", "ob1", "ob2"] as const;
type Tile = { x: number; y: number; w: number; h: number };
/** A render through one picture's camera: the sheet png and its tiles (picture, model). */
const render = async (m: any, k: (typeof VIEWS)[number], opts: object) => {
  const cam = k === "side" ? null : cams[k];
  const reference = cam
    ? { file: cam.file, view: cam.view, overlay: false }
    : { file: list.side, view: "left", mpp, origin: O, overlay: false };
  const s = await studio.sheet(m, {
    tile: 2400,
    edges: false,
    light: { key: keys[k], space: "world" },
    views: [],
    reference,
    ...look,
    ...opts,
  } as never);
  const tiles = (s as any).tiles as Tile[];
  return {
    png: Buffer.from(s.png),
    pic: tiles[0]!,
    model: tiles[tiles.length > 1 ? 1 : 0]!,
    W: cam ? cam.W : sidePic.width,
    line: String((s as any).line ?? (s as any).text ?? ""),
    env: String((s as any).environment ?? ""),
    fit: ((s as any).fit ?? []) as any[],
  };
};
const cut = (
  r: Awaited<ReturnType<typeof render>>,
  ti: Tile,
  c: number[],
  h: number,
) => {
  const f = ti.w / r.W;
  return sharp(r.png)
    .extract({
      left: ti.x + Math.round(c[0]! * f),
      top: ti.y + Math.round(c[1]! * f),
      width: Math.round(c[2]! * f),
      height: Math.round(c[3]! * f),
    })
    .resize({ height: h })
    .png()
    .toBuffer();
};
/** Panels side by side (6 px apart) on a dark ground. */
const row = async (panels: Buffer[], file: string, h: number) => {
  const ws = await Promise.all(
    panels.map(async (b) => (await sharp(b).metadata()).width as number),
  );
  let x = 0;
  const comp = panels.map((b, i) => {
    const e = { input: b, left: x, top: 0 };
    x += ws[i]! + 6;
    return e;
  });
  await sharp({
    create: { width: x, height: h, channels: 3, background: "#101010" },
  })
    .composite(comp)
    .png()
    .toFile(file);
};
/** Rows stacked (6 px apart). */
const stack = async (rows: Buffer[][], file: string, h: number) => {
  const comp: any[] = [];
  let y = 0,
    Wd = 0;
  for (const r of rows) {
    let x = 0;
    for (const b of r) {
      comp.push({ input: b, left: x, top: y });
      x += ((await sharp(b).metadata()).width as number) + 6;
    }
    Wd = Math.max(Wd, x);
    y += h + 6;
  }
  await sharp({
    create: { width: Wd, height: y, channels: 3, background: "#101010" },
  })
    .composite(comp)
    .png()
    .toFile(file);
};
const PARTS: Record<string, Record<string, number[]>> = Object.fromEntries(
  Object.entries(list.parts ?? {}).filter(
    ([p]) => !env.PARTS || env.PARTS.split(",").includes(p),
  ),
) as never;
const partRows: Record<string, Buffer[][]> = {};

// ---------------------------------------------------------------- clay (no surface)
if (stage === "clay") {
  const clay = fromRegionMesh(low.mesh as never, "clay");
  const t = now();
  for (const k of VIEWS) {
    const r = await render(clay, k, { mode: "clay" });
    await row(
      [
        await cut(r, r.pic, list.crops[k], H),
        await cut(r, r.model, list.crops[k], H),
      ],
      path.join(out, `${k}-clay.png`),
      H,
    );
    for (const [p, boxes] of Object.entries(PARTS)) {
      const c = boxes[k];
      if (!c) continue;
      (partRows[p] ??= []).push([
        await cut(r, r.pic, c, 460),
        await cut(r, r.model, c, 460),
      ]);
    }
    console.log(`${path.join(out, `${k}-clay.png`)}: picture | clay`);
  }
  for (const [p, rows] of Object.entries(partRows)) {
    const dir = path.join(list.out, "..", "parts", p);
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `${name}-clay.png`);
    await stack(rows, f, 460);
    console.log(`${f}: ${p}, rows side / ob1 / ob2, picture | clay`);
  }
  console.log(`clay sheets ${secs(t)} s; total ${secs(T0)} s`);
  await studio.close();
  process.exit(0);
}

// ---------------------------------------------------------------- the surface, per group
const res: any[] = [];
const tEval = now();
const E = JSON.parse(env.EDGE ?? "{}");
const softMats = new Set(["rubber", "lining", "fabric"]);
for (let g = 0; g < NG; g++) {
  const lowG = compact(
    low.mesh,
    (t) => groupOfBody(bodyOfTri(low.mesh, t, owners)) === g,
  );
  const highG = plain
    ? compact(
        high.mesh,
        (t) => groupOfBody(bodyOfTri(high.mesh, t, ownersHigh)) === g,
      )
    : null;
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
    { size: Number(env.MAP ?? 2048), maxSize: Number(env.MAP ?? 2048) },
    { occlusion: { rays: Number(env.RAYS ?? 12) } },
  ).doc;
  // an assignment naming a region or body absent from this group is dropped whole ("LOST"):
  // each group keeps only the names present in it
  const present = new Set<string>();
  const bodies = new Set<string>();
  for (let t = 0; t < lowG.region.length; t++) {
    const n = lowG.regions[lowG.region[t]!]!.name;
    const op = n.split(":")[0]!;
    present.add(op);
    present.add(op.replace(/\.\d+$/, ""));
    const b = bodyOf(n, owners);
    present.add(b);
    bodies.add(b);
  }
  const hasName = (pat: string) => {
    const re = new RegExp(
      `^${pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
    );
    return lowG.regions.some((r) => re.test(r.name));
  };
  const groupAssign = assign
    .map((a: any) => {
      const b = { ...a };
      for (const k of ["region", "body"])
        if (b[k]) {
          b[k] = (b[k] as string[]).filter((x) => present.has(x));
          if (!b[k].length) return null;
        }
      // a name pattern with no face in this group is dropped too (round 2)
      if (b.name) {
        b.name = (b.name as string[]).filter((p) => p === "*" || hasName(p));
        if (!b.name.length) return null;
      }
      return b;
    })
    .filter(Boolean);
  doc = St.assign(doc, groupAssign as never, materials).doc;
  if (highG) {
    doc = St.setDetail(doc, {
      // P2.36c: only the statements this build has (a part build has fewer)
      features: (env.PLAIN ?? "")
        .split(",")
        .filter(
          (x) => x && high.ops.some((o: any) => o.id === x.split(".")[0]),
        ),
      cage_mm: Number(env.CAGE ?? 3),
      occlusion: { rays: Number(env.RAYS ?? 12) },
    }).doc;
    doc = St.addLayers(doc, [
      { id: "detail", kind: "baked", baked: { normal: true, occlusion: 1 } },
    ] as never).doc;
  }
  // the hard bodies: every body that is not rubber, band or fabric (a mask reads no names)
  const softBodies = new Set([
    "fg_strip",
    "cable",
    "p33_cushion",
    "band",
    "handle",
    "pipe_2",
    "pipe_3",
    "pipe_4",
  ]);
  const hardBodies = [...bodies].filter((b) => !softBodies.has(b));
  const layers: any[] = [
    // worn bright edges only where an edge is convex AND open (the occlusion term): exposed corners
    {
      id: "edge_wear",
      kind: "fill",
      on: { body: hardBodies },
      mask: [
        // round 2: narrower and fainter (round 1 drew every edge as a bright outline)
        { curvature: E.curv ?? [0.75, 1], soft: E.soft ?? 0.1 },
        { occlusion: E.occ ?? [0.85, 1], soft: 0.1 },
      ],
      colour: E.colour ?? "#8c949a",
      roughness: 0.3,
      metallic: 0.85,
      opacity: E.opacity ?? 0.35,
    },
    {
      id: "lines",
      kind: "edges",
      edges: {
        convex: { width_mm: 0.5, strength: E.line ?? 0.2 },
        concave: { width_mm: 0.5, strength: 0.5 },
        // only materials assigned in this group (a missing one drops the whole layer, round 1)
        by: [...softMats, "polished", "shell"]
          .filter((m) => groupAssign.some((a: any) => a.material === m))
          .map((m) => ({
            material: m,
            convex: false,
            ...(m === "fabric" || m === "polished" ? { concave: false } : {}),
          })),
      },
    },
    {
      id: "worn",
      kind: "wear",
      on: { body: hardBodies },
      wear: {
        strength: E.wear ?? 0.35,
        scuffs: { width_mm: 1.2, scale_mm: 3 },
        smudges: { scale_mm: 40 },
      },
    },
    // the padded bands (foregrip window lining, the frame's band, the grip's back band): a weave
    {
      id: "w_band",
      kind: "pattern",
      on: {
        name: [
          "fg_hole:rim*",
          "fg_hole_r:top*",
          "fg_hole_r:inner*",
          "band:*",
          "*~lining",
        ].filter(hasName),
      },
      colour: "#301a15",
      roughness: 0.92,
      pattern: {
        type: "weave",
        scale_mm: 0.7,
        depth_mm: 0.15,
        colour2: "#120806",
        along: { direction: [0, 1, 0] },
      },
    },
    // the grip panel's pebbles (a knurl), the pad's fabric mesh (a finer knurl)
    {
      id: "k_panel",
      kind: "pattern",
      on: { name: ["*~rubber"].filter(hasName) },
      colour: "#1d2022",
      roughness: 0.92,
      pattern: {
        type: "knurl",
        scale_mm: 2,
        depth_mm: 0.35,
        colour2: "#0b0c0d",
        along: { direction: [0, 1, 0] },
      },
    },
    {
      id: "k_fabric",
      kind: "pattern",
      on: { body: ["p33_cushion"].filter((b) => bodies.has(b)) },
      colour: "#2f1a16",
      roughness: 0.92,
      pattern: {
        type: "knurl",
        scale_mm: 1.1,
        depth_mm: 0.15,
        colour2: "#070404",
        along: { direction: [0, 1, 0] },
      },
    },
  ].filter(
    (l) =>
      (!l.on?.name || l.on.name.length) && (!l.on?.body || l.on.body.length),
  );
  doc = St.addLayers(doc, layers as never).doc;
  const cache = new St.SurfaceCache({ disk: path.join(list.store, "surface") });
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
  times[`group${g}`] = secs(t);
  console.log(
    `group ${g}: ${lowG.region.length} plain${highG ? ` / ${highG.region.length} detailed` : ""} triangles, ${lowG.positions.length / 3} vertices; map ${r.maps.size} px at ${(r.layout.density / 1000).toFixed(2)} texels per mm; evaluate ${times[`group${g}`]} s`,
  );
  console.log(
    r.reply
      .split("\n")
      .slice(0, Number(env.REPLY ?? 16))
      .map((l: string) => `  ${l.slice(0, 500)}`)
      .join("\n"),
  );
  res.push({ r, mesh: lowG });
}
times.evaluate = secs(tEval);

// ---------------------------------------------------------------- one sheet texture, 2 x 2
const tC = now();
const MS = res[0].r.maps.size as number;
const BIG = NG === 1 ? MS : MS * 2;
const cat = (k: "baseColor" | "metallicRoughness" | "emissive" | "normal") => {
  const o = new Uint8ClampedArray(BIG * BIG * 4);
  if (k === "normal")
    for (let i = 0; i < BIG * BIG; i++) o.set([128, 128, 255, 255], i * 4);
  res.forEach(({ r }, g) => {
    const src = r.maps[k] as Uint8ClampedArray | null;
    if (!src) return;
    const gx = g % 2,
      gy = Math.floor(g / 2);
    const ms = r.maps.size as number;
    for (let y = 0; y < ms; y++)
      o.set(
        src.subarray(y * ms * 4, (y + 1) * ms * 4),
        ((gy * MS + y) * BIG + gx * MS) * 4,
      );
  });
  return o;
};
const parts: RM[] = res.map((x) => x.mesh);
const pos: number[] = [],
  tri: number[] = [],
  reg: number[] = [],
  allUV: number[] = [];
const regions: { name: string }[] = [];
const mats: any[] = [];
const mor: number[] = [];
res.forEach(({ r, mesh }, g) => {
  const v0 = pos.length / 3,
    r0 = regions.length;
  for (const p of mesh.positions) pos.push(p);
  for (const t of mesh.triangles) tri.push(t + v0);
  for (const x of mesh.region) reg.push(x + r0);
  regions.push(...mesh.regions);
  const gx = g % 2,
    gy = Math.floor(g / 2);
  const s = (r.maps.size as number) / MS;
  const uv = r.layout.uv as Float32Array;
  const n = NG === 1 ? 1 : 2;
  for (let i = 0; i < uv.length; i += 2)
    allUV.push((uv[i]! * s + gx) / n, (uv[i + 1]! * s + gy) / n);
  const off = mats.length;
  mats.push(...r.maps.materials);
  for (let ri = 0; ri < mesh.regions.length; ri++) {
    const k = r.maps.materialOfRegion[ri] as number;
    mor.push(k >= 0 ? k + off : -1);
  }
});
void parts;
const whole: RM = {
  positions: new Float64Array(pos),
  triangles: new Uint32Array(tri),
  region: new Uint32Array(reg),
  regions,
  hardEdges: new Uint32Array(0),
};
const maps = {
  size: BIG,
  baseColor: cat("baseColor"),
  metallicRoughness: cat("metallicRoughness"),
  emissive: cat("emissive"),
  normal: cat("normal"),
  height: null,
  materials: mats,
  materialOfRegion: Int32Array.from(mor),
};
const tm = texturedMesh(
  whole as never,
  { uv: new Float32Array(allUV) } as never,
  maps as never,
  { occlusion: Number(env.OCC ?? 0.6) },
);
times.texture = secs(tC);
console.log(`sheet texture ${BIG} px from ${NG} maps, ${times.texture} s`);

// ---------------------------------------------------------------- sheets
const tS = now();
const before = list.before ?? {};
// P2.36c: ROWS=1 draws only the part rows: picture | before | textured (with the camera's
// environment) | clay with the normal map. "before" is cut from an earlier whole sheet
// (list.beforeWhole[k]: picture | ... panels of one crop, list.beforePanel the panel index).
const beforeCut = async (k: string, c: number[], hh = 460) => {
  const f = list.beforeWhole?.[k];
  if (!f) return null;
  const cr = list.crops[k] as number[];
  const s = 760 / cr[3]!;
  const pw = Math.round(cr[2]! * s);
  const left =
    (list.beforePanel ?? 2) * (pw + 6) + Math.round((c[0]! - cr[0]!) * s);
  // P2.38: a part box may reach past the earlier sheet's crop: pad it first
  const PAD = 1200;
  const padded = await sharp(f)
    .extend({
      top: PAD,
      bottom: PAD,
      left: 0,
      right: PAD,
      background: "#101010",
    })
    .png()
    .toBuffer();
  return sharp(padded)
    .extract({
      left,
      top: PAD + Math.round((c[1]! - cr[1]!) * s),
      width: Math.round(c[2]! * s),
      height: Math.round(c[3]! * s),
    })
    .resize({ height: hh })
    .png()
    .toBuffer();
};
if (env.ROWS) {
  for (const k of VIEWS) {
    const t = now();
    const r = await render(tm, k, { mode: "textured", ...envOf(k) });
    const rc = await render(tm, k, { mode: "clay", detail: true });
    for (const f of r.fit) {
      fitLog.push(`${k}: ${f.text}`);
      console.log(`  ${f.text}`);
    }
    for (const [p, boxes] of Object.entries(PARTS)) {
      const c = boxes[k];
      if (!c) continue;
      const b = await beforeCut(k, c);
      (partRows[p] ??= []).push([
        await cut(r, r.pic, c, 460),
        ...(b ? [b] : []),
        await cut(r, r.model, c, 460),
        await cut(rc, rc.model, c, 460),
      ]);
    }
    console.log(`  ${k}: ${secs(t)} s`);
  }
  if (fitLog.length)
    fs.writeFileSync(path.join(out, "fit.txt"), fitLog.join("\n") + "\n");
  times.sheets = secs(tS);
  for (const [p, rows] of Object.entries(partRows)) {
    const dir = path.join(list.out, "..", "parts", p);
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `${env.TAG ?? name}.png`);
    await stack(rows, f, 460);
    // each camera's row also alone, to open at full size
    for (const [i, r] of rows.entries())
      await row(r, f.replace(/\.png$/, `-${VIEWS[i]}.png`), 460);
    console.log(
      `${f}: ${p}, rows side / ob1 / ob2, picture | before | textured | clay with detail (and -<camera>.png per row)`,
    );
  }
  times.total = secs(T0);
  console.log(`times ${JSON.stringify(times)}`);
  await studio.close();
  process.exit(0);
}
for (const k of VIEWS) {
  const t = now();
  const r0 =
    env.ONLY_ENV || env.WHOLE4
      ? null
      : await render(tm, k, { mode: "textured" });
  const r = await render(tm, k, { mode: "textured", ...envOf(k) });
  if (r.env) console.log(`  ${k}: ${r.env}`);
  for (const f of r.fit) {
    fitLog.push(`${k}: ${f.text}`);
    console.log(`  ${f.text}`);
  }
  // P2.38: picture | P2.34 whole | textured | clay with detail
  if (env.WHOLE4) {
    const rcl = await render(tm, k, { mode: "clay", detail: true });
    const b = await beforeCut(k, list.crops[k], H);
    const f = path.join(out, `${k}.png`);
    await row(
      [
        await cut(r, r.pic, list.crops[k], H),
        ...(b ? [b] : []),
        await cut(r, r.model, list.crops[k], H),
        await cut(rcl, rcl.model, list.crops[k], H),
      ],
      f,
      H,
    );
    console.log(
      `${f}: picture | P2.34 | P2.38 textured | P2.38 clay, ${secs(t)} s`,
    );
    for (const [p, boxes] of Object.entries(PARTS)) {
      const c = boxes[k];
      if (!c) continue;
      const bc = await beforeCut(k, c);
      (partRows[p] ??= []).push([
        await cut(r, r.pic, c, 460),
        ...(bc ? [bc] : []),
        await cut(r, r.model, c, 460),
        await cut(rcl, rcl.model, c, 460),
      ]);
    }
    continue;
  }
  const rc = r0 ?? r;
  const panels = [
    await cut(r, r.pic, list.crops[k], H),
    ...(r0 ? [await cut(r0, r0.model, list.crops[k], H)] : []),
    ...(env.NO_BEFORE
      ? []
      : before[k]
        ? [
            await (async () => {
              // the earlier whole sheet is picture | model, two panels of one width
              const md = await sharp(before[k]).metadata();
              const w = Math.round(((md.width as number) - 6) / 2);
              return sharp(before[k])
                .extract({ left: w + 6, top: 0, width: w, height: md.height })
                .resize({ height: H })
                .png()
                .toBuffer();
            })(),
          ]
        : []),
    await cut(r, r.model, list.crops[k], H),
  ];
  void rc;
  const f = path.join(out, `${k}.png`);
  await row(panels, f, H);
  console.log(
    `${f}: picture | ${r0 ? "P2.34 look | " : ""}P4.12 look, ${secs(t)} s`,
  );
  if (k === "side") console.log(`  sheet: ${r.line.slice(0, 600)}`);
  for (const [p, boxes] of Object.entries(PARTS)) {
    const c = boxes[k];
    if (!c) continue;
    (partRows[p] ??= []).push([
      await cut(r, r.pic, c, 460),
      ...(r0 ? [await cut(r0, r0.model, c, 460)] : []),
      await cut(r, r.model, c, 460),
    ]);
  }
}
if (fitLog.length)
  fs.writeFileSync(path.join(out, "fit.txt"), fitLog.join("\n") + "\n");
times.sheets = secs(tS);
for (const [p, rows] of Object.entries(partRows)) {
  const dir = path.join(list.out, "..", "parts", p);
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${env.TAG ?? name}.png`);
  await stack(rows, f, 460);
  for (const [i, r] of rows.entries())
    await row(r, f.replace(/\.png$/, `-${VIEWS[i]}.png`), 460);
  console.log(
    `${f}: ${p}, rows side / ob1 / ob2, picture | P2.34 | textured | clay`,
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
    ...(env.TURN_ENV ? { environment: JSON.parse(env.TURN_ENV) } : {}),
  } as never);
  const f = path.join(out, "turntable.png");
  fs.writeFileSync(f, Buffer.from(s.png));
  times.turntable = secs(t);
  console.log(`${f}: eight views textured, ${times.turntable} s`);
}
times.total = secs(T0);
console.log(
  `seconds: ${Object.entries(times)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ")}`,
);
await studio.close();
process.exit(0);
