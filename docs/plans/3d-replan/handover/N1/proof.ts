// N1 proof (not product code): four nature assets from statements only, through the new calls:
// `branches` (blended tree of tubes, thin fins, roots into the ground, displacement), `sheet`
// (fronds with leaflets), `foliage` (clumps on limbs), patterns in a body frame (bark), the facing
// mask (moss), COLOR_0 sway weights, JPEG maps and a level-of-detail copy. Each asset: a glb (PNG
// and JPEG), a lod copy, and a sheet of eye-height close-ups beside the matching K3 sheet.
// Run: node docs/plans/3d-replan/handover/N1/proof.ts <trunk|fern|crown|plate> [round]
// with AGENT_ART_HOME set to a temp folder. Output: C:\dev-overflow\claude-tmp\N1\evidence\.
import fs from "node:fs";
import path from "node:path";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const L = await import(new URL("../K3/lib.ts", import.meta.url).href);
const { buildCraft } = await import(S("soft/craft.ts"));
const { MeshKernel } = await import(S("kernel/mesh/index.ts"));
const { createDoc } = await import(S("doc/index.ts"));
const { refsOf } = await import(S("ref/refset.ts"));
const { writeGlb, readGlb } = await import(S("backends/gltf.ts"));
const { lodCopy } = await import(S("backends/lod.ts"));

type V3 = [number, number, number];
const OUT = "C:\\dev-overflow\\claude-tmp\\N1\\evidence";
const K3 = "C:\\dev-overflow\\claude-tmp\\K3\\final\\sheets";
fs.mkdirSync(OUT, { recursive: true });
const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "n1" }).doc);
const which = process.argv[2] ?? "trunk";
const round = process.argv[3] ?? "r1";
const log: string[] = [];
const say = (s: string) => {
  log.push(s);
  console.log(s);
};

function craft(bodies: object[]) {
  const t0 = performance.now();
  const r = buildCraft("n1", { bodies, compare: "none", walls: false } as never, { refs, kernel });
  say(`craft ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  for (const l of r.report) say(`  ${l}`);
  return r.mesh;
}

/** Surface, export (PNG and JPEG), lod copy, sheet beside K3's. */
async function finish(o: {
  name: string;
  mesh: any;
  materials: Record<string, object>;
  assign: object[];
  layers: object[];
  size: number;
  material: string;
  colour?: object;
  views: { az: number; el: number; name: string }[];
  closes: { name: string; box: [V3, V3]; az: number; el: number }[];
  k3: string;
  lod?: number;
}) {
  const s = L.surface(o.name, {
    mesh: o.mesh,
    materials: o.materials,
    assign: o.assign,
    layers: o.layers,
    size: o.size,
    rays: 12,
  });
  say(`surface ${s.secs.toFixed(1)} s`);
  for (const l of s.r.reply.split("\n").slice(0, 30)) say(`  ${l.slice(0, 400)}`);
  const input = { mesh: o.mesh, ...s.r };
  const base = { name: o.name, material: o.material, ...(o.colour ? { colour: o.colour } : {}) };
  const png = writeGlb(input, base);
  const jpg = writeGlb(input, { ...base, maps: { base: "jpeg", orm: "jpeg", quality: 85 } });
  const fPng = path.join(OUT, `${o.name}-png.glb`);
  const fJpg = path.join(OUT, `${o.name}.glb`);
  fs.writeFileSync(fPng, png.glb);
  fs.writeFileSync(fJpg, jpg.glb);
  for (const l of jpg.reply.split("\n")) say(`  ${l}`);
  const back = readGlb(new Uint8Array(fs.readFileSync(fJpg)));
  say(`  read back: ${back.reply.split("\n")[0]}; problems ${back.problems.length}; colour ${JSON.stringify(back.facts.colour ?? null)}`);
  say(`  size: PNG ${(png.glb.length / 1e6).toFixed(2)} MB, JPEG maps ${(jpg.glb.length / 1e6).toFixed(2)} MB`);
  const lod = lodCopy(kernel.lib, input, { ratio: o.lod ?? 0.35 });
  say(`  ${lod.words}`);
  const lodOut = writeGlb(lod.input, { ...base, name: `${o.name}_lod1`, maps: { base: "jpeg", orm: "jpeg", quality: 85 } });
  const fLod = path.join(OUT, `${o.name}_lod1.glb`);
  fs.writeFileSync(fLod, lodOut.glb);
  say(`  lod1 ${(lodOut.glb.length / 1e6).toFixed(2)} MB, ${lodOut.facts.triangles} triangles`);
  // the sheet: whole views and close-ups of the file as read back, then the lod beside the full
  const studio = L.getStudio();
  const m = await studio.readMesh(fJpg);
  const ml = await studio.readMesh(fLod);
  const tiles: Buffer[] = [];
  for (const v of o.views) tiles.push(await L.label(await L.shot(m, v), v.name));
  for (const c of o.closes)
    tiles.push(
      await L.label(
        await L.shot(m, { az: c.az, el: c.el, name: c.name }, { close: { box: c.box, pad: 0.05 } }),
        `close: ${c.name}`,
      ),
    );
  tiles.push(await L.label(await L.shot(ml, o.views[0]), `lod1 ${lodOut.facts.triangles} tris (full ${jpg.facts.triangles})`));
  const sheet = path.join(OUT, `${o.name}-${round}.png`);
  await L.grid(tiles, 3, sheet);
  // beside the K3 sheet (K3 below)
  const a = await L.sharp(sheet).metadata();
  const k3 = await L.sharp(path.join(K3, o.k3)).resize({ width: a.width }).png().toBuffer();
  const kb = await L.sharp(k3).metadata();
  await L.sharp({ create: { width: a.width, height: a.height + kb.height + 40, channels: 3, background: "#202226" } })
    .composite([
      { input: sheet, left: 0, top: 0 },
      { input: await L.label(k3, `before (K3 ${o.k3})`), left: 0, top: a.height + 6 },
    ])
    .png()
    .toFile(path.join(OUT, `${o.name}-${round}-vs-k3.png`));
  say(`sheet ${sheet}`);
  fs.writeFileSync(path.join(OUT, `${o.name}-${round}.log`), log.join("\n") + "\n");
  await L.closeStudio();
}

const rnd = L.rng(11);
const BARK = { giant_bark: { colour: "#7a4630", roughness: 0.85, metallic: 0 } };
const barkLayers = (paths: V3[][], mossTo = 55) => [
  {
    id: "bark",
    kind: "pattern",
    colour: "#8a5236",
    pattern: { type: "bark", frame: "body", paths, scale_mm: 260, depth_mm: 22, stretch: 7, colour2: "#2c160d", seed: 3 },
  },
  {
    id: "moss",
    kind: "fill",
    colour: "#5f7f2c",
    opacity: 0.9,
    mask: { facing: { direction: [0, 1, 0], from_deg: 18, to_deg: mossTo, noise: { degrees: 14, scale_mm: 500, seed: 4 } } },
  },
];

if (which === "trunk") {
  // a giant trunk's foot: the first 8 m, five thin buttress fins, five roots diving into the ground
  const fins = [0, 70, 148, 215, 290].map((a) => ({
    angle: a + (rnd() * 2 - 1) * 8,
    reach: [3.2, 1.3, 0.25, 0],
    thickness: 0.4,
    edge: 0.2,
  }));
  const trunkPath: V3[] = [[0, -0.6, 0], [0, 1.8, 0], [0, 4.5, 0], [0, 8, 0]];
  const roots = [35, 110, 182, 252, 325].map((a, i) => {
    const r = (a * Math.PI) / 180;
    const c = Math.cos(r),
      s = Math.sin(r);
    const L1 = 4 + rnd() * 1.5;
    return {
      name: `root${i + 1}`,
      from: "trunk",
      path: [
        [c * 1.6, 0.9, s * 1.6],
        [c * 3.0, 0.35, s * 3.0],
        [c * (2 + L1 * 0.7), 0.05, s * (2 + L1 * 0.7)],
        [c * (2 + L1), -0.5, s * (2 + L1)],
      ] as V3[],
      radius: [0.75, 0.5, 0.32, 0.18],
      blend: 0.9,
    };
  });
  const mesh = craft([
    {
      name: "trunk_foot",
      kind: "branches",
      spec: {
        branches: [
          { name: "trunk", path: trunkPath, radius: [2.7, 2.1, 1.75, 1.6], flutes: { count: 13, depth: 0.07 }, fins },
          ...roots,
        ],
        ground: { y: 0, depth: 0.4 },
        displace: { kind: "furrows", depth: 0.09, wavelength: 0.55, stretch: 7, seed: 2 },
        facets: { size: 0.32 },
        material: "giant_bark",
      },
    },
  ]);
  await finish({
    name: "giant_trunk_foot",
    mesh,
    materials: BARK,
    assign: [{ id: "bark", material: "giant_bark", body: ["trunk_foot"] }],
    layers: barkLayers([trunkPath, ...roots.map((r) => r.path)]),
    size: 2048,
    material: "giant_bark",
    views: [
      { az: 30, el: 6, name: "eye height az30" },
      { az: 150, el: 6, name: "eye height az150" },
      { az: 270, el: 6, name: "eye height az270" },
      { az: 30, el: 60, name: "from above" },
    ],
    closes: [
      { name: "first 3 m, az30", box: [[-3, 0, -3], [3, 3, 3]], az: 30, el: 5 },
      { name: "fin and root, az150", box: [[-4, 0, -4], [1, 2.5, 1]], az: 150, el: 5 },
      { name: "root into ground, az270", box: [[-1, -0.2, -6], [2, 1.5, -2]], az: 270, el: 8 },
      { name: "bark at 5 m", box: [[-2, 4, -2], [2, 6.5, 2]], az: 60, el: 0 },
    ],
    k3: "giant_trunk-r5.png",
  });
}

if (which === "fern") {
  const mesh = craft([
    {
      name: "giant_fern",
      kind: "sheet",
      spec: {
        length: 1.15,
        width: 0.026,
        droop: 45,
        twist: 20,
        stations: 5,
        leaflets: {
          count: 13,
          length: [[0, 0.13], [0.3, 0.25], [0.75, 0.17], [1, 0.05]],
          width: 0.34,
          angle: 58,
          droop: 22,
          fold: 18,
          shape: "lance",
        },        array: { count: 7, seed: 7, tilt: [25, 58] },
        material: "fern_fronds",
      },
    },
  ]);
  await finish({
    name: "giant_fern",
    mesh,
    materials: { fern_fronds: { colour: "#4f8f2c", roughness: 0.7, metallic: 0 } },
    assign: [{ id: "f", material: "fern_fronds", body: ["giant_fern"] }],
    layers: [
      { id: "base_dark", kind: "fill", mask: { near: { point: [0, 0.1, 0], radius: 0.5 } }, colour: "#2f5a1e", opacity: 0.8 },
      { id: "tips", kind: "fill", mask: { near: { point: [0, 0.1, 0], radius: 1.0 }, invert: true }, colour: "#86b848", opacity: 0.6 },
    ],
    size: 1024,
    material: "fern_fronds",
    colour: { from: [0, 0, 0], radius: [0.1, 1.1] },
    views: [
      { az: 30, el: 12, name: "eye height az30" },
      { az: 160, el: 12, name: "az160" },
      { az: 280, el: 12, name: "az280" },
      { az: 30, el: 80, name: "from above" },
    ],
    closes: [
      { name: "arm's length, az30", box: [[-0.6, 0, -0.6], [0.6, 0.9, 0.6]], az: 30, el: 25 },
      { name: "frond tip", box: [[0.2, 0, 0.2], [1.1, 0.7, 1.1]], az: 45, el: 15 },
    ],
    k3: "giant_fern-r4.png",
  });
}

if (which === "crown") {
  const limbs = [0, 125, 240].map((a, i) => {
    const r = (a * Math.PI) / 180;
    const c = Math.cos(r),
      s = Math.sin(r);
    const y0 = 0.8 + i * 0.5;
    return {
      name: `limb${i + 1}`,
      from: "stem",
      path: [
        [c * 0.2, y0, s * 0.2],
        [c * 2.2, y0 + 0.9, s * 2.2],
        [c * 4.2, y0 + 1.4, s * 4.2],
        [c * 5.8, y0 + 2.1, s * 5.8],
      ] as V3[],
      radius: [0.32, 0.22, 0.14, 0.07],
      blend: 0.35,
    };
  });
  const stem: V3[] = [[0, -0.5, 0], [0, 1.5, 0], [0, 3.2, 0]];
  const mesh = craft([
    {
      name: "crown",
      kind: "branches",
      spec: {
        branches: [{ name: "stem", path: stem, radius: [0.55, 0.45, 0.3] }, ...limbs],
        displace: { kind: "furrows", depth: 0.025, wavelength: 0.22, stretch: 6 },
        facets: { size: 0.22 },
        material: "giant_bark",
      },
    },
    {
      name: "foliage",
      kind: "foliage",
      spec: { on: "crown", clump: { size: 1.0, raggedness: 0.55, gaps: 0.35, underside: "flat", from: 0.3 }, seed: 5, material: "giant_foliage" },
    },
  ]);
  await finish({
    name: "giant_crown_piece",
    mesh,
    materials: { ...BARK, giant_foliage: { colour: "#3f6b3a", roughness: 0.8, metallic: 0 } },
    assign: [
      { id: "bark", material: "giant_bark", body: ["crown"] },
      { id: "leaves", material: "giant_foliage", body: ["foliage"] },
    ],
    layers: [
      { id: "lit", kind: "fill", on: { body: ["foliage"] }, colour: "#6f9a4a", opacity: 0.7, mask: { facing: { direction: [0, 1, 0], from_deg: 10, to_deg: 70, noise: { degrees: 15, scale_mm: 400 } } } },
      { id: "bark", kind: "pattern", on: { body: ["crown"] }, colour: "#8a5236", pattern: { type: "bark", frame: "body", paths: [stem, ...limbs.map((l) => l.path)], scale_mm: 120, depth_mm: 6, colour2: "#3a2014" } },
    ],
    size: 1024,
    material: "giant_crown",
    colour: { from: [0, 1, 0], radius: [1.2, 6.5] },
    views: [
      { az: 30, el: 10, name: "az30" },
      { az: 150, el: 10, name: "az150" },
      { az: 270, el: -25, name: "from below (as in game)" },
      { az: 30, el: 80, name: "from above (gaps)" },
    ],
    closes: [{ name: "clumps on a limb", box: [[1, 1.5, -1.5], [5, 5, 1.5]], az: 20, el: 5 }],
    k3: "giant_crown-r3.png",
  });
}

if (which === "plate") {
  // a fallen giant's root plate: the trunk lying along +x, a torn disc of roots at its foot
  const trunk: V3[] = [[0, 1.5, 0], [4, 1.4, 0], [9, 1.3, 0]];
  const roots = Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2 + (rnd() - 0.5) * 0.3;
    const c = Math.cos(a),
      s = Math.sin(a);
    const R = 2.4 + rnd() * 1.6;
    const y = (v: number) => Math.max(-0.4, 1.5 + v);
    return {
      name: `root${i + 1}`,
      from: "trunk",
      path: [
        [0.3, y(c * 1.0), s * 1.0],
        [-0.2, y(c * (R * 0.55)), s * (R * 0.55)],
        [-0.6 - rnd() * 0.5, y(c * R), s * R],
        [-0.9 - rnd() * 0.8, y(c * (R + 0.8)), s * (R + 0.8)],
      ] as V3[],
      radius: [0.45, 0.3, 0.16, 0.06],
      blend: 0.7,
    };
  });
  const mesh = craft([
    {
      name: "root_plate",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "trunk",
            path: trunk,
            radius: [1.45, 1.35, 1.25],
            flutes: { count: 11, depth: 0.06 },
            fins: [0, 60, 120, 180, 240, 300].map((a) => ({ angle: a + 15, reach: [2.2, 0, 0], thickness: 0.3, edge: 0.12 })),
          },
          ...roots,
        ],
        ground: { y: 0, depth: 0.3 },
        displace: { kind: "furrows", depth: 0.06, wavelength: 0.45, stretch: 6 },
        facets: { size: 0.28 },
        material: "giant_bark",
      },
    },
  ]);
  await finish({
    name: "fallen_root_plate",
    mesh,
    materials: BARK,
    assign: [{ id: "bark", material: "giant_bark", body: ["root_plate"] }],
    layers: barkLayers([trunk, ...roots.map((r) => r.path)], 50),
    size: 2048,
    material: "giant_bark",
    views: [
      { az: 300, el: 8, name: "root plate face, eye height" },
      { az: 20, el: 8, name: "side az20" },
      { az: 200, el: 8, name: "side az200" },
      { az: 300, el: 50, name: "from above" },
    ],
    closes: [
      { name: "torn disc of roots", box: [[-2, 0, -4], [1, 4.5, 4]], az: 270, el: 6 },
      { name: "mossy top of the log", box: [[1, 1.5, -1.5], [6, 3, 1.5]], az: 20, el: 15 },
    ],
    k3: "fallen_giant-r3.png",
  });
}
