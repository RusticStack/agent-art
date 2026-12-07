// N6 kit run (not product code): conifers and understory, each from statements through the
// nature tools (a `trunk` body with its habit, `foliage` spray cards from the conifer spray atlas,
// the surface pass on the wood), exported for the game, then sheets. Orchestration only.
// Run: node docs/plans/3d-replan/handover/N6/kit.ts <class> <variant> <round> [lod]
//   class: medium | giant | pole | snag | broken | shrub | sapling   variant: 1..3
// with AGENT_ART_HOME set to a temp folder. Output: C:\dev-overflow\claude-tmp\N6\.
import fs from "node:fs";
import path from "node:path";
import * as L from "./lib.ts";

type V3 = [number, number, number];
const cls = process.argv[2] ?? "medium";
const v = Number(process.argv[3] ?? 1) - 1;
const round = process.argv[4] ?? "r1";
const t0 = performance.now();
const secs = () => +((performance.now() - t0) / 1000).toFixed(0);

/** Bark albedo: muted red-brown, darker than N4's (sRGB). */
export const BARK = { colour: "#4e3226", roughness: 0.9, metallic: 0 };
/** Moss on one side and at the foot, dirt and occlusion low down: the unique low-frequency map. */
export const groundedBark = (mossTop: number) => [
  {
    id: "moss_side",
    kind: "fill",
    colour: "#465a28",
    opacity: 0.85,
    roughness: 0.95,
    mask: {
      all: [
        { facing: { direction: [0.8, 0.15, 0.55], from_deg: 15, to_deg: 75, noise: { degrees: 18, scale_mm: 900, seed: 41 } } },
        { height: { axis: "y", from: -1, to: mossTop } },
        { noise: { scale_mm: 1400, from: -0.1, to: 0.35, seed: 43 } },
      ],
      breakup: { scale_mm: 300, amount: 0.35, seed: 45, sharp: false },
    },
  },
  { id: "foot_dirt", kind: "fill", colour: "#2e2119", opacity: 0.7, mask: { height: { axis: "y", from: -1, to: 0.7 } } },
  {
    id: "foot_moss",
    kind: "fill",
    colour: "#3c5024",
    opacity: 0.7,
    mask: { all: [{ height: { axis: "y", from: -1, to: 0.45 } }, { noise: { scale_mm: 500, from: 0, to: 0.45, seed: 47 } }] },
  },
  { id: "deep", kind: "fill", colour: "#1a110c", opacity: 0.55, mask: { occlusion: [0, 0.5] } },
];

interface Tree {
  name: string;
  trunk: Record<string, unknown>;
  cards?: Record<string, unknown> | null;
  material: string;
  tile: number;
  mossTop: number;
  /** For the sheet: height, thickness, the bark's tiling material in M4's kit. */
  H: number;
  R: number;
  barkMat: string;
}

/** The statements of one tree class and variant (lod 0 full, 1 mid, 2 far). */
function statements(c: string, k: number, lod: number): Tree {
  const rnd = L.K3.rng(1000 + k * 97 + c.length * 13);
  const j = (a: number, b: number) => a + (b - a) * rnd();
  if (c === "medium") {
    const H = [36, 42, 48][k];
    const R = [0.32, 0.4, 0.48][k];
    return {
      name: `conifer_medium_${k + 1}`,
      H,
      R,
      material: "bark",
      barkMat: "giant_bark",
      tile: 1,
      mossTop: 2.5,
      trunk: {
        height: H,
        radius: [
          [0, R * 1.45],
          [1.3, R],
          [6, R * 0.9],
          [H * 0.5, R * 0.62],
          [H * 0.85, R * 0.3],
          [H, 0.03],
        ],
        lean: [j(-0.6, 0.6), j(-0.6, 0.6)],
        flutes: { count: 4, depth: 0.06 },
        furrows: { width: 0.07, depth: 0.022 },
        swell: { height: 0.9, extra: 0.4, toes: 5, dive: 0.45, reach: 0.5 },
        burls: { count: 1, size: 0.18, from: 2, to: 10 },
        scars: { count: 3, size: 0.12, from: 3, to: H * 0.4 },
        rings: lod ? { around: lod > 1 ? 24 : 64, step: [0.3, lod > 1 ? 3 : 1] } : undefined,
        habit: {
          crown: [0.42 + 0.04 * k, 0.985],
          spacing: lod > 1 ? 1.2 : lod ? 0.6 : 0.42,
          length: [
            [0, 4.6 + k * 0.6],
            [0.18, 5.4 + k * 0.6],
            [0.6, 3.2 + k * 0.3],
            [1, 0.5],
          ],
          out: [-28, 12],
          droop: 0.38,
          lift: 0.12,
          thickness: 0.15,
          sides: lod ? 4 : 6,
          twigs: { secondary: lod > 1 ? 0 : lod ? 4 : 9, tertiary: lod ? 0 : 2, hang: 0.65 },
          dead: lod > 1
            ? undefined
            : { from: 2.2, to: H * (0.42 + 0.04 * k) - 0.5, stubs: lod ? 0.4 : 1.3, branches: lod ? 0.3 : 1.1, length: [0.5, 2.2] },
        },
        seed: 11 + k,
        material: "bark",
      },
      cards: {
        size: lod > 1 ? 2.2 : lod ? 1.2 : 0.75,
        density: lod > 1 ? 0.8 : lod ? 1.6 : 3.4,
        layers: lod ? 1 : 2,
        droop: 0.3,
        cross: 1,
        bend: 0.7,
        gaps: 0.12,
        ...(lod > 1 ? { kinds: ["far_shelf", "far_mass"] } : {}),
      },
    };
  }
  if (c === "giant" || c === "broken") {
    const broken = c === "broken";
    const H = broken ? [52, 58, 64][k] : [68, 78, 88][k];
    const R = [1.2, 1.45, 1.75][k];
    return {
      name: broken ? `conifer_giant_broken_${k + 1}` : `conifer_giant_${k + 1}`,
      H,
      R,
      material: "giant_bark",
      barkMat: "giant_bark",
      tile: 3,
      mossTop: 5,
      trunk: {
        height: H,
        radius: [
          [0, R * 1.5],
          [1.3, R * 1.1],
          [3, R],
          [20, R * 0.9],
          [H * 0.5, R * (broken ? 0.8 : 0.7)],
          [H * 0.8, R * (broken ? 0.65 : 0.42)],
          [H, broken ? R * 0.55 : 0.12],
        ],
        lean: [j(-0.8, 0.8), j(-0.8, 0.8)],
        flutes: { count: 6, depth: 0.07 },
        furrows: { width: 0.16, depth: 0.07 },
        swell: { height: 1.9, extra: 0.6, toes: 7, dive: 0.8, reach: 0.6 },
        burls: { count: 4, size: 0.5, from: 3, to: 30 },
        scars: { count: 7, size: 0.35, from: 4, to: H * 0.5 },
        top: broken ? "broken" : "point",
        rings: lod ? { around: lod > 1 ? 32 : 120, step: [0.4, lod > 1 ? 4 : 1.5] } : { step: [0.12, 0.6] },
        habit: {
          crown: broken ? [0.6, 0.96] : [0.55, 0.99],
          spacing: lod > 1 ? 1.6 : lod ? 0.9 : 0.6,
          length: broken
            ? [
                [0, 6],
                [0.5, 5],
                [1, 3],
              ]
            : [
                [0, 9 + k],
                [0.25, 10 + k],
                [0.7, 5],
                [1, 1],
              ],
          out: [-22, 15],
          droop: 0.32,
          lift: 0.1,
          thickness: 0.11,
          sides: lod ? 4 : 7,
          twigs: { secondary: lod > 1 ? 0 : lod ? 5 : 12, tertiary: lod ? 0 : 3, hang: 0.6 },
          dead: lod > 1 ? undefined : { from: 6, to: H * (broken ? 0.58 : 0.53), stubs: lod ? 0.25 : 0.7, branches: lod ? 0.15 : 0.5, length: [1, 3.5] },
        },
        seed: 31 + k,
        material: "giant_bark",
      },
      cards: {
        size: lod > 1 ? 3 : lod ? 1.5 : 0.95,
        density: lod > 1 ? 0.7 : lod ? 1.5 : 3,
        layers: lod ? 1 : 2,
        droop: 0.3,
        cross: 1,
        bend: 0.7,
        gaps: 0.15,
        ...(lod > 1 ? { kinds: ["far_shelf", "far_mass"] } : {}),
      },
    };
  }
  if (c === "pole") {
    const H = [9, 13, 17][k];
    const R = [0.06, 0.09, 0.13][k];
    return {
      name: `conifer_pole_${k + 1}`,
      H,
      R,
      material: "bark",
      barkMat: "giant_bark",
      tile: 1,
      mossTop: 0.8,
      trunk: {
        height: H,
        radius: [
          [0, R * 1.35],
          [1.3, R],
          [H * 0.5, R * 0.7],
          [H, 0.012],
        ],
        lean: [j(-0.25, 0.25), j(-0.25, 0.25)],
        furrows: { width: 0.035, depth: 0.006 },
        swell: { height: 0.3, extra: 0.3, toes: 4, dive: 0.2, reach: 0.4 },
        rings: lod ? { around: lod > 1 ? 8 : 16, step: [0.3, lod > 1 ? 2 : 0.8] } : { step: [0.05, 0.2] },
        habit: {
          crown: [0.3 + 0.05 * k, 0.99],
          spacing: lod > 1 ? 0.7 : lod ? 0.45 : 0.28,
          length: [
            [0, 1.4 + 0.3 * k],
            [0.3, 1.7 + 0.3 * k],
            [1, 0.25],
          ],
          out: [-25, 20],
          droop: 0.35,
          lift: 0.1,
          thickness: 0.32,
          sides: lod ? 3 : 5,
          twigs: { secondary: lod > 1 ? 0 : lod ? 2 : 5, tertiary: lod ? 0 : 1, hang: 0.5 },
          dead: lod > 1 ? undefined : { from: 0.6, to: H * (0.3 + 0.05 * k) - 0.2, stubs: lod ? 0.5 : 1.5, branches: lod ? 0.5 : 1.6, length: [0.3, 1.2] },
        },
        seed: 61 + k,
        material: "bark",
      },
      cards: {
        size: lod > 1 ? 1.2 : lod ? 0.8 : 0.5,
        density: lod > 1 ? 1.2 : lod ? 2.2 : 4,
        layers: lod ? 1 : 2,
        droop: 0.28,
        cross: 1,
        bend: 0.7,
        gaps: 0.15,
        ...(lod > 1 ? { kinds: ["far_shelf", "far_mass"] } : {}),
      },
    };
  }
  if (c === "snag") {
    const H = [18, 26, 34][k];
    const R = [0.25, 0.35, 0.5][k];
    return {
      name: `conifer_snag_${k + 1}`,
      H,
      R,
      material: "bark",
      barkMat: "giant_bark",
      tile: 1,
      mossTop: 3,
      trunk: {
        height: H,
        radius: [
          [0, R * 1.4],
          [1.3, R],
          [H * 0.6, R * 0.7],
          [H, R * 0.45],
        ],
        lean: [j(-0.8, 0.8), j(-0.8, 0.8)],
        flutes: { count: 4, depth: 0.08 },
        furrows: { width: 0.08, depth: 0.025 },
        swell: { height: 0.8, extra: 0.4, toes: 5, dive: 0.4, reach: 0.5 },
        scars: { count: 5, size: 0.15, from: 2, to: H * 0.8 },
        top: "broken",
        rings: lod ? { around: lod > 1 ? 24 : 64, step: [0.3, lod > 1 ? 2 : 0.8] } : undefined,
        habit: {
          crown: [0.999, 0.9995],
          length: [[0, 0.1]],
          sides: lod ? 4 : 5,
          dead: { from: 1.5, to: H - 1, stubs: lod > 1 ? 0.3 : 1.4, branches: lod > 1 ? 0.1 : 0.6, length: [0.5, 2] },
        },
        seed: 81 + k,
        material: "bark",
      },
      cards: null,
    };
  }
  if (c === "shrub" || c === "sapling") {
    const sap = c === "sapling";
    const H = sap ? [3.5, 5, 7][k] : [1.2, 1.6, 2][k];
    const R = sap ? [0.03, 0.045, 0.06][k] : [0.015, 0.02, 0.025][k];
    return {
      name: `${c}_leafy_${k + 1}`,
      H,
      R,
      material: "bark",
      barkMat: "giant_bark",
      tile: 1,
      mossTop: 0.2,
      trunk: {
        height: H,
        radius: [
          [0, R * 1.2],
          [H * 0.3, R],
          [H, 0.004],
        ],
        lean: [j(-0.2, 0.2) * H, j(-0.2, 0.2) * H],
        rings: { around: lod ? 5 : 8, step: [0.1, lod ? 0.6 : 0.25] },
        habit: {
          crown: sap ? [0.3, 0.99] : [0.08, 0.99],
          spacing: (sap ? 0.3 : 0.12) * (lod ? 2 : 1),
          length: sap
            ? [
                [0, 1.3],
                [0.4, 1.2],
                [1, 0.2],
              ]
            : [
                [0, 0.75],
                [0.5, 0.6],
                [1, 0.15],
              ],
          out: sap ? [0, 35] : [20, 55],
          droop: 0.15,
          lift: 0.12,
          thickness: 0.6,
          sides: lod ? 3 : 4,
          twigs: { secondary: lod ? 1 : 4, tertiary: lod ? 0 : 1, hang: 0.2 },
        },
        seed: 91 + k + (sap ? 10 : 0),
        material: "bark",
      },
      cards: {
        size: (sap ? 0.42 : 0.32) * (lod ? 1.5 : 1),
        density: (sap ? 5 : 7) / (lod ? 2 : 1),
        layers: 1,
        droop: 0.15,
        cross: 1,
        bend: 0.55,
        gaps: 0.1,
        angle: 50,
        from: 0.1,
        kinds: ["leaves", "leaves_small"],
      },
    };
  }
  throw new Error(`class ${c} not stated`);
}

function build(c: string, k: number, lod: number) {
  const st = statements(c, k, lod);
  const tag = `${st.name}${lod ? `_lod${lod}` : ""}`;
  const r = L.craft(tag, [
    { name: "wood", kind: "trunk", spec: st.trunk },
    ...(st.cards
      ? [{ name: "foliage", kind: "foliage", spec: { on: "wood", clump: { shape: "cards", size: (st.cards as any).size }, cards: st.cards, seed: 5 + k, material: "conifer_sprays" } }]
      : []),
  ]);
  const wood = L.pick(r.mesh, (n) => n.startsWith("wood:"));
  const sb = L.surface(`${tag}_wood`, {
    mesh: wood,
    materials: { [st.material]: BARK },
    assign: [{ id: "bark", material: st.material, body: ["wood"] }],
    layers: groundedBark(st.mossTop),
    size: lod > 1 ? 512 : lod ? 1024 : 2048,
    rays: lod ? 4 : 8,
  });
  const lines = r.craft.frames.wood.map((l: any) => ({ path: l.path, radius: l.radius }));
  const file = path.join(L.KIT, `${tag}.glb`);
  const e = L.exportTree(file, {
    wood: sb,
    material: st.material,
    lines,
    cards: r.craft.cards?.foliage,
    atlas: st.cards ? L.atlas() : undefined,
    tileMetres: st.tile,
  });
  // the tiling's v direction between neighbouring trunk faces (a turned patch shows as a large angle)
  const uv = L.columnUVs(wood, { metres: st.tile, lines, trunk: (n: string) => /:trunk/.test(n) });
  const turn = L.uvTurn(wood, uv.uv, (n: string) => /:trunk/.test(n));
  L.say(`${tag}: ${e.mb.toFixed(2)} MB, ${e.tris} triangles; trunk tiling v turns at most ${turn.max} deg between neighbouring faces (99 % under ${turn.p99} deg, ${turn.pairs} pairs)`);
  return { st, file, e, turn };
}

/** A look-only copy with the shared tiling bark from M4 laid on the tiling UVs. */
function tiled(file: string, st: Tree) {
  return L.layTiling(file, path.join(L.WORK, `${path.basename(file, ".glb")}-tiled.glb`), st.material, L.M4MAT, st.barkMat);
}

/** A ground disc (forest floor from M4's kit, tiling), rolling a little: look-only scenes. */
let groundFile: string | null = null;
export function ground(radius = 30) {
  if (groundFile) return groundFile;
  const f0 = path.join(L.WORK, `ground-${radius}.glb`);
  const f1 = path.join(L.WORK, `ground-${radius}-tiled.glb`);
  if (fs.existsSync(f1)) return (groundFile = f1);
  const r = L.craft("ground", [
    {
      name: "ground",
      kind: "branches",
      spec: {
        branches: [{ name: "disc", path: [[0, -0.8, 0], [0, -0.05, 0]], radius: [radius, radius], end: "cut", start: "cut" }],
        ground: { y: 0, depth: 0.8 },
        resolution: 0.3,
        displace: { kind: "noise", depth: 0.35, wavelength: 5, seed: 3 },
        facets: { size: 0.6 },
        material: "forest_floor",
      },
    },
  ]);
  const s = L.surface("ground", {
    mesh: r.mesh,
    materials: { forest_floor: { colour: "#6a4a34", roughness: 0.95, metallic: 0 } },
    assign: [{ id: "g", material: "forest_floor", body: ["ground"] }],
    layers: [],
    size: 256,
    rays: 0,
  });
  L.exportTree(f0, { wood: s, material: "forest_floor", lines: null, tileMetres: 4 });
  groundFile = L.layTiling(f0, f1, "forest_floor", L.M4MAT);
  return groundFile;
}

const LOW_SUN = { light: { key: [0.85, 0.32, 0.4], space: "world" }, backdrop: "#b9c3c9", exposure: 1.15 };

if (["medium", "giant", "pole", "snag", "broken", "shrub", "sapling"].includes(cls)) {
  const full = build(cls, v, 0);
  const mid = build(cls, v, 1);
  const far = build(cls, v, 2);
  const st = full.st;
  const scene = L.mergeGlb(
    [
      { file: ground(), at: [0, 0, 0] },
      { file: tiled(full.file, st), at: [0, 0, 0] },
    ],
    path.join(L.WORK, `${st.name}-scene.glb`),
  );
  const H = st.H,
    R = st.R;
  const views = [
    { name: `alone from 30 m, eye height (${H} m tall, ${(R * 2).toFixed(2)} m thick at 1.3 m)`, camera: { fov: 75, position: [30, 1.65, 6], target: [0, H * 0.45, 0] } },
    { name: "from 1.65 m, 5 m out, looking up 50 deg", camera: { fov: 75, position: [5, 1.65, 1], target: [0, 1.65 + 5 * Math.tan((50 * Math.PI) / 180), 0] } },
    { name: "crown from below (straight up beside the trunk)", camera: { fov: 85, position: [R + 1.2, 1.65, 0.4], target: [R + 1.15, H, 0.38] } },
    { name: "trunk foot at 2 m", camera: { fov: 60, position: [R + 2, 1.4, 0.6], target: [0, 0.7, 0] } },
    { name: "bark at 0.5 m", camera: { fov: 60, position: [R * 1.1 + 0.5, 1.6, 0.2], target: [0, 1.5, 0] } },
  ];
  const tiles: Buffer[] = [];
  for (const vw of views) tiles.push(await L.view(scene, vw, 800, LOW_SUN));
  // mid and far copies from 30 m
  for (const [f, nm] of [
    [mid.file, `lod1 (${mid.e.tris} triangles) from 30 m`],
    [far.file, `lod2 (${far.e.tris} triangles) from 30 m`],
  ] as [string, string][]) {
    const sc = L.mergeGlb([{ file: ground(), at: [0, 0, 0] }, { file: tiled(f, st), at: [0, 0, 0] }], path.join(L.WORK, `${path.basename(f, ".glb")}-scene.glb`));
    tiles.push(await L.view(sc, { ...views[0], name: nm }, 800, LOW_SUN));
  }
  const own = await L.sheetOut(tiles, 4, `${st.name}-${round}`, false);
  // beside it, privately: the target picture and N4's sheet of the class
  const before = cls === "medium" ? "medium_conifer_1-r5-own.png" : cls === "pole" ? "pole_1-r6-own.png" : cls === "giant" ? "scene-r10.png" : null;
  const m = await L.sharp(own).metadata();
  const parts: Buffer[] = [await L.sharp(own).png().toBuffer()];
  const tgt = await L.sharp(path.join(L.TARGETS, "target-forest-1.jpeg")).resize({ width: m.width }).png().toBuffer();
  parts.push(await L.K3.label(tgt, "target look (private, not to copy)"));
  if (before) {
    const b = await L.sharp(path.join("C:\\dev-overflow\\claude-tmp\\N4\\final\\sheets", before)).resize({ width: m.width }).png().toBuffer();
    parts.push(await L.K3.label(b, `before: N4 ${before}`));
  }
  await L.sheetOut(parts, 1, `${st.name}-${round}-beside`, true);
  L.deliver(st.name, {
    what: `${cls} conifer, variant ${v + 1}, with _lod1 and _lod2`,
    size: `${(full.st.H).toFixed(0)} m tall, ${(R * 2).toFixed(2)} m thick at 1.3 m`,
    nodes: "`<name>` (wood, material `bark` or `giant_bark` on TEXCOORD_1 tiling), `conifer_sprays` (cards)",
    collision: "cylinder (trunk)",
    tris: `${full.e.tris} (lod1 ${mid.e.tris}, lod2 ${far.e.tris})`,
    where: "-",
    look: `trunk tiling v turns at most ${full.turn.max} deg between neighbouring faces`,
  });
  L.say(`time ${secs()} s`);
  L.saveLog(`${st.name}-${round}`);
  await L.closeStudio();
}
