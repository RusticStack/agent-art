// N2 proof (not product code): the four nature assets of N1 again, from statements only, through
// the improved calls: `branches` with flanges, hollows, cut / taper / torn ends, wander and lean;
// the bark pattern along the body's own frame lines (`craft.frames`); `foliage` pads; the fern
// `sheet` with broad-based leaflets and a crown. Each asset: a glb (JPEG maps), a lod copy, and a
// sheet of eye-height views from three sides and close-ups, beside the N1 sheet of the same asset.
// Run: node docs/plans/3d-replan/handover/N2/proof.ts <trunk|fern|crown|plate> <round>
// with AGENT_ART_HOME set to a temp folder. Output: C:\dev-overflow\claude-tmp\N2\evidence\.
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
const OUT = "C:\\dev-overflow\\claude-tmp\\N2\\evidence";
const N1 = "C:\\dev-overflow\\claude-tmp\\N1\\evidence";
const LOCAL = new URL("../../../../../evidence/N2/", import.meta.url);
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(LOCAL, { recursive: true });
const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "n2" }).doc);
const which = process.argv[2] ?? "trunk";
const round = process.argv[3] ?? "r1";
const log: string[] = [];
const say = (s: string) => {
  log.push(s);
  console.log(s);
};

function craft(bodies: object[]) {
  const t0 = performance.now();
  const r = buildCraft("n2", { bodies, compare: "none", walls: false } as never, { refs, kernel });
  say(`craft ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  for (const l of r.report) say(`  ${l}`);
  return r;
}

/** Surface, export (JPEG maps), lod copy, sheet beside N1's. */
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
  n1: string;
  lod?: number;
  lodSize?: number;
  densityClass?: string;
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
  const base = { name: o.name, material: o.material, ...(o.colour ? { colour: o.colour } : {}), ...(o.densityClass ? { densityClass: o.densityClass } : {}) };
  const jpg = writeGlb(input, { ...base, maps: { base: "jpeg", orm: "jpeg", quality: 85 } });
  const fJpg = path.join(OUT, `${o.name}.glb`);
  fs.writeFileSync(fJpg, jpg.glb);
  for (const l of jpg.reply.split("\n")) say(`  ${l}`);
  const back = readGlb(new Uint8Array(fs.readFileSync(fJpg)));
  say(`  read back: ${back.reply.split("\n")[0]}; problems ${back.problems.length}`);
  const lod = lodCopy(kernel.lib, input, { ratio: o.lod ?? 0.3, ...(o.lodSize ? { mapSize: o.lodSize } : {}) });
  say(`  ${lod.words}`);
  const lodOut = writeGlb(lod.input, { ...base, name: `${o.name}_lod1`, maps: { base: "jpeg", orm: "jpeg", quality: 85 } });
  const fLod = path.join(OUT, `${o.name}_lod1.glb`);
  fs.writeFileSync(fLod, lodOut.glb);
  say(`  lod1 ${(lodOut.glb.length / 1e6).toFixed(2)} MB, ${lodOut.facts.triangles} triangles; full ${(jpg.glb.length / 1e6).toFixed(2)} MB`);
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
  const a = await L.sharp(sheet).metadata();
  const before = path.join(N1, o.n1);
  const parts: object[] = [{ input: sheet, left: 0, top: 0 }];
  let h = a.height;
  if (fs.existsSync(before)) {
    const k = await L.sharp(before).resize({ width: a.width }).png().toBuffer();
    const kb = await L.sharp(k).metadata();
    parts.push({ input: await L.label(k, `before (N1 ${o.n1})`), left: 0, top: a.height + 6 });
    h += kb.height + 40;
  }
  const vs = path.join(OUT, `${o.name}-${round}-vs-n1.png`);
  await L.sharp({ create: { width: a.width, height: h, channels: 3, background: "#202226" } })
    .composite(parts)
    .png()
    .toFile(vs);
  for (const f of [sheet, vs]) fs.copyFileSync(f, new URL(path.basename(f), LOCAL));
  say(`sheet ${vs}`);
  fs.writeFileSync(path.join(OUT, `${o.name}-${round}.log`), log.join("\n") + "\n");
  await L.closeStudio();
}

const rnd = L.rng(11);
const BARK = { giant_bark: { colour: "#6e3f2a", roughness: 0.88, metallic: 0 } };
/** Bark along the body's own frame lines, and moss on upward faces and in hollows, low down. */
const barkLayers = (paths: object[], o: { mossTo?: number; mossTop?: number; regions?: string[] } = {}) => {
  const on = o.regions ? { on: { region: o.regions.filter((n) => !/\.(end|start|plate)~/.test(n)) } } : {};
  return [
  {
    id: "bark",
    kind: "pattern",
    ...on,
    colour: "#8c5638",
    pattern: { type: "bark", frame: "body", paths, scale_mm: 230, depth_mm: 24, stretch: 6, colour2: "#2a140b", seed: 3 },
  },
  {
    id: "moss",
    kind: "fill",
    ...on,
    colour: "#4f6b26",
    opacity: 0.85,
    roughness: 0.95,
    mask: {
      all: [
        {
          any: [
            { facing: { direction: [0, 1, 0], from_deg: 20, to_deg: o.mossTo ?? 50, noise: { degrees: 16, scale_mm: 450, seed: 4 } } },
            { occlusion: [0, 0.55] },
          ],
        },
        { noise: { scale_mm: 1600, from: -0.3, to: 0.15, seed: 6 } },
        { height: { axis: "y", from: -1, to: o.mossTop ?? 2.2 } },
      ],
      breakup: { scale_mm: 220, amount: 0.45, seed: 8, sharp: false },
    },
  },
];
};
/** End grain on the cut and torn end faces: rings round the branch's own axis. */
const ringLayers = (regions: string[], origin: V3, axis: V3) => {
  const ends = regions.filter((n) => /\.(end|start)~/.test(n));
  return ends.length
    ? [
        {
          id: "rings",
          kind: "pattern",
          on: { region: ends },
          colour: "#b07a4e",
          pattern: { type: "ribs", frame: "radial", axis, origin, scale_mm: 110, depth_mm: 1, colour2: "#8a5a38" },
        },
      ]
    : [];
};

if (which === "trunk") {
  // a giant trunk's foot: the first 8 m, five buttress flanges each running on into a root that
  // snakes over the ground and dives, two roots forking, hollows between the flanges, a flat cut
  // on top where the next piece joins
  const roots = [12, 84, 150, 218, 290].map((a, i) => {
    const r = ((a + (rnd() * 2 - 1) * 10) * Math.PI) / 180;
    const c = Math.cos(r),
      s = Math.sin(r);
    const L1 = 5.2 + rnd() * 1.8;
    return {
      name: `root${i + 1}`,
      from: "trunk",
      path: [
        [c * 1.0, 1.1, s * 1.0],
        [c * 2.4, 0.5, s * 2.4],
        [c * (2 + L1 * 0.45), 0.25, s * (2 + L1 * 0.45)],
        [c * (2 + L1 * 0.8), 0.05, s * (2 + L1 * 0.8)],
        [c * (2 + L1), -0.7, s * (2 + L1)],
      ] as V3[],
      radius: [0.75, 0.5, 0.36, 0.26, 0.16],
      blend: 0.5,
      end: "taper",
      wander: { amplitude: 0.45, wavelength: 2.6, seed: 10 + i },
      flange: { top: 4 + rnd() * 1.6, thickness: 0.34, edge: 0.12, reach: 2.8 + rnd() * 1.4, sweep: 2.0, wave: 0.12 },
    };
  });
  const forks = [1, 3].map((k, j) => {
    const p = roots[k].path;
    const m = p[2];
    const dir = [p[3][0] - p[1][0], 0, p[3][2] - p[1][2]];
    const l = Math.hypot(dir[0], dir[2]);
    const side: V3 = [-dir[2] / l, 0, dir[0] / l];
    const sg = j ? -1 : 1;
    return {
      name: `fork${j + 1}`,
      from: roots[k].name,
      path: [
        [m[0], m[1] + 0.05, m[2]],
        [m[0] + (dir[0] / l) * 1.2 + side[0] * sg * 1.0, 0.12, m[2] + (dir[2] / l) * 1.2 + side[2] * sg * 1.0],
        [m[0] + (dir[0] / l) * 2.2 + side[0] * sg * 2.0, -0.45, m[2] + (dir[2] / l) * 2.2 + side[2] * sg * 2.0],
      ] as V3[],
      radius: [0.28, 0.2, 0.12],
      blend: 0.3,
      end: "taper",
      wander: { amplitude: 0.2, wavelength: 1.5, seed: 30 + j },
    };
  });
  const r = craft([
    {
      name: "trunk_foot",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "trunk",
            path: [[0, -0.6, 0], [0, 2.5, 0], [0, 5, 0], [0, 8, 0]],
            radius: [1.85, 1.75, 1.66, 1.6],
            flutes: { count: 11, depth: 0.05 },
            hollows: { depth: 0.24, to: 5.5 },
            lean: [0.35, -0.15],
            end: "cut",
          },
          ...roots,
          ...forks,
        ],
        ground: { y: 0, depth: 0.4 },
        displace: { kind: "furrows", depth: 0.07, wavelength: 0.75, stretch: 7, seed: 2 },
        facets: { size: 0.3 },
        seed: 3,
        material: "giant_bark",
      },
    },
  ]);
  await finish({
    name: "giant_trunk_foot",
    mesh: r.mesh,
    materials: BARK,
    assign: [{ id: "bark", material: "giant_bark", body: ["trunk_foot"] }],
    layers: [...barkLayers(r.craft.frames.trunk_foot, { regions: r.mesh.regions.map((g: any) => g.name) }), ...ringLayers(r.mesh.regions.map((g: any) => g.name), [0.35, 8, -0.15], [0, 1, 0])],
    densityClass: "large_nature",
    size: 2048,
    material: "giant_bark",
    views: [
      { az: 30, el: 4, name: "eye height az30" },
      { az: 150, el: 4, name: "eye height az150" },
      { az: 270, el: 4, name: "eye height az270" },
      { az: 30, el: 60, name: "from above" },
    ],
    closes: [
      { name: "first 3 m, az30", box: [[-3, 0, -3], [3, 3, 3]], az: 30, el: 3 },
      { name: "flange into root, az150", box: [[-5, 0, -5], [1, 3, 1]], az: 150, el: 6 },
      { name: "root into ground, az270", box: [[-1.5, -0.2, -7.5], [2, 1.5, -3]], az: 270, el: 8 },
      { name: "cut top at 8 m", box: [[-2.5, 6.5, -2.5], [2.5, 8.2, 2.5]], az: 60, el: 25 },
    ],
    n1: "giant_trunk_foot-r7.png",
    lodSize: 512,
  });
}

if (which === "fern") {
  // a big fern: fronds from a crown (a short stock with curled young fronds), leaflets with a broad
  // base on the rib, alternate, folded, longest in the lower middle; fronds arch up then droop
  const r = craft([
    {
      name: "giant_fern",
      kind: "sheet",
      spec: {
        length: 1.25,
        width: 0.024,
        droop: 95,
        twist: 10,
        stations: 4,
        leaflets: {
          count: 10,
          length: [[0, 0.09], [0.3, 0.24], [0.55, 0.22], [0.85, 0.12], [1, 0.05]],
          width: 0.5,
          angle: 60,
          droop: 16,
          fold: 22,
          shape: [[0, 1], [0.45, 0.72], [1, 0]],
          base: "broad",
          alternate: true,
          stations: 2,
          from: 0.16,
          to: 0.96,
        },
        array: { count: 7, seed: 7, tilt: [16, 42], length: [0.82, 1.08], droop: [-15, 15] },
        crown: { height: 0.08, radius: 0.07, sides: 6, fiddleheads: 3, curl_length: 0.2 },
        material: "fern_fronds",
      },
    },
  ]);
  await finish({
    name: "giant_fern",
    mesh: r.mesh,
    materials: { fern_fronds: { colour: "#4c8a2a", roughness: 0.7, metallic: 0 } },
    assign: [{ id: "f", material: "fern_fronds", body: ["giant_fern"] }],
    layers: [
      { id: "base_dark", kind: "fill", mask: { near: { point: [0, 0.1, 0], radius: 0.3 } }, colour: "#3d6a22", opacity: 0.7 },
      { id: "tips", kind: "fill", mask: { near: { point: [0, 0.1, 0], radius: 0.95 }, invert: true }, colour: "#86b848", opacity: 0.55 },
    ],
    size: 1024,
    material: "fern_fronds",
    colour: { from: [0, 0, 0], radius: [0.1, 1.1] },
    views: [
      { az: 30, el: 12, name: "eye height az30" },
      { az: 150, el: 12, name: "az150" },
      { az: 270, el: 12, name: "az270" },
      { az: 30, el: 80, name: "from above" },
    ],
    closes: [
      { name: "arm's length, az30", box: [[-0.6, 0, -0.6], [0.6, 0.9, 0.6]], az: 30, el: 25 },
      { name: "crown and frond roots", box: [[-0.3, 0, -0.3], [0.3, 0.45, 0.3]], az: 60, el: 20 },
      { name: "leaflets on the rib", box: [[0.1, 0.2, 0.1], [0.8, 0.8, 0.8]], az: 45, el: 40 },
    ],
    n1: "giant_fern-r4.png",
  });
}

if (which === "crown") {
  // a crown piece: a stem cut flat at its foot (it joins the trunk there), three limbs carrying
  // distinct pads that overlap like roof tiles, twigs into each pad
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
      end: "taper",
      wander: { amplitude: 0.25, wavelength: 2.2, seed: 20 + i },
    };
  });
  const stem: V3[] = [[0, -0.5, 0], [0, 1.2, 0], [0, 2.1, 0]];
  const r = craft([
    {
      name: "crown",
      kind: "branches",
      spec: {
        branches: [{ name: "stem", path: stem, radius: [0.55, 0.45, 0.36], start: "cut" }, ...limbs],
        displace: { kind: "furrows", depth: 0.025, wavelength: 0.22, stretch: 6 },
        facets: { size: 0.22 },
        material: "giant_bark",
      },
    },
    {
      name: "foliage",
      kind: "foliage",
      spec: {
        on: "crown",
        clump: { shape: "pad", size: 1.5, thickness: 0.5, overlap: 0.45, from: 0.25, raggedness: 0.12 },
        twigs: { radius: 0.045, material: "giant_bark" },
        seed: 5,
        material: "giant_foliage",
      },
    },
  ]);
  await finish({
    name: "giant_crown_piece",
    mesh: r.mesh,
    materials: { ...BARK, giant_foliage: { colour: "#3a6236", roughness: 0.8, metallic: 0 } },
    assign: [
      { id: "bark", material: "giant_bark", body: ["crown"] },
      { id: "leaves", material: "giant_foliage", body: ["foliage"] },
      { id: "twigs", material: "giant_bark", region: ["foliage:twigs~giant_bark"] },
    ],
    layers: [
      { id: "lit", kind: "fill", on: { body: ["foliage"] }, colour: "#6d9848", opacity: 0.75, mask: { facing: { direction: [0, 1, 0], from_deg: 15, to_deg: 60, noise: { degrees: 12, scale_mm: 500 } } } },
      { id: "under", kind: "fill", on: { body: ["foliage"] }, colour: "#24401f", opacity: 0.7, mask: { facing: { direction: [0, -1, 0], from_deg: 10, to_deg: 60 } } },
      { id: "bark", kind: "pattern", on: { body: ["crown"] }, colour: "#8a5236", pattern: { type: "bark", frame: "body", paths: r.craft.frames.crown, scale_mm: 160, depth_mm: 6, colour2: "#5a3420" } },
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
    closes: [
      { name: "pads on a limb", box: [[1, 1.5, -1.5], [5, 5, 1.5]], az: 20, el: 5 },
      { name: "stem cut", box: [[-1, -0.7, -1], [1, 1, 1]], az: 40, el: -30 },
    ],
    n1: "giant_crown_piece-r5.png",
  });
}

if (which === "plate") {
  // a fallen giant's root plate: the trunk lying along +x, a torn disc of roots at its foot, the
  // plate face soil and stone between the roots, root ends torn or tapered, the far end torn
  const trunk: V3[] = [[-0.4, 1.6, 0], [0.8, 1.5, 0], [4, 1.4, 0], [9, 1.3, 0]];
  const roots = Array.from({ length: 20 }, (_, i) => {
    const a = (i / 20) * Math.PI * 2 + (rnd() - 0.5) * 0.4;
    const c = Math.cos(a),
      s = Math.sin(a);
    const R = 2.2 + rnd() * 1.6;
    const y = (v: number) => Math.max(0.25, 1.5 + v);
    return {
      name: `root${i + 1}`,
      from: "trunk",
      path: [
        [0.3, y(c * 1.0), s * 1.0],
        [-0.2, y(c * (R * 0.55)), s * (R * 0.55)],
        [-0.6 - rnd() * 0.4, y(c * R), s * R],
        [-1.1 - rnd() * 0.7, y(c * (R + 0.7)) - 0.2, s * (R + 0.7)],
      ] as V3[],
      radius: [0.55, 0.4, 0.26, 0.14],
      blend: 0.7,
      end: i % 3 === 0 ? "torn" : "taper",
      wander: { amplitude: 0.25, wavelength: 1.6, seed: 40 + i },
    };
  });
  const r = craft([
    {
      name: "root_plate",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "trunk",
            path: trunk,
            radius: [2.0, 1.5, 1.35, 1.25],
            flutes: { count: 11, depth: 0.05 },
            end: "torn",
            plate: { depth: 0.7, material: "soil" },
          },
          ...roots,
        ],
        ground: { y: 0, depth: 0.3 },
        displace: { kind: "furrows", depth: 0.05, wavelength: 0.45, stretch: 6 },
        facets: { size: 0.26 },
        seed: 4,
        material: "giant_bark",
      },
    },
  ]);
  await finish({
    name: "fallen_root_plate",
    mesh: r.mesh,
    materials: { ...BARK, soil: { colour: "#3a2a1c", roughness: 0.95, metallic: 0 } },
    assign: [
      { id: "bark", material: "giant_bark", body: ["root_plate"] },
      { id: "soil", material: "soil", region: ["root_plate:trunk.plate~soil"] },
    ],
    layers: [
      ...barkLayers(r.craft.frames.root_plate, { mossTop: 4 }).map((l: any) => ({ ...l, on: { region: r.mesh.regions.map((g: any) => g.name).filter((n: string) => !n.includes(".plate")) } })),
      // soil with stones caught in it: a darker and lighter soil, then a few stones (high noise peaks)
      { id: "soil_var", kind: "fill", on: { region: ["root_plate:trunk.plate~soil"] }, colour: "#53392a", opacity: 0.7, mask: { noise: { scale_mm: 900, from: 0.0, to: 0.4, seed: 8 } } },
      { id: "stones", kind: "fill", on: { region: ["root_plate:trunk.plate~soil"] }, colour: "#7a756b", opacity: 1, mask: { noise: { scale_mm: 380, from: 0.42, to: 0.5, seed: 5 } } },
    ],
    size: 2048,
    material: "giant_bark",
    views: [
      { az: 300, el: 6, name: "root plate face, eye height" },
      { az: 20, el: 6, name: "side az20" },
      { az: 200, el: 6, name: "side az200" },
      { az: 300, el: 50, name: "from above" },
    ],
    closes: [
      { name: "plate face", box: [[-2, 0, -4], [1, 4.5, 4]], az: 270, el: 6 },
      { name: "root ends", box: [[-2.5, 0, 1], [0.5, 3.5, 4.5]], az: 300, el: 10 },
      { name: "torn far end", box: [[7.5, 0, -2], [9.5, 3, 2]], az: 70, el: 10 },
    ],
    n1: "fallen_root_plate-r6.png",
  });
}
