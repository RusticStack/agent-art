// N4 kit run (not product code): orchestration only. A craft call, the surface pass, the game
// export (`writeGlb`, one map set per material slot, nodes, level-of-detail copy, the sway weight
// as `_SWAY` on the swaying sets only), close-up sheets beside the N3 sheet of the same slot, and
// the delivery list. No shape or texel is authored here.
//
// Output: C:\dev-overflow\claude-tmp\N4\final\ (kit\, sheets\, delivery.md), work logs in work\.
import fs from "node:fs";
import path from "node:path";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const K3 = await import(new URL("../K3/lib.ts", import.meta.url).href);
const { buildCraft } = await import(S("soft/craft.ts"));
const { MeshKernel } = await import(S("kernel/mesh/index.ts"));
const { createDoc } = await import(S("doc/index.ts"));
const { refsOf } = await import(S("ref/refset.ts"));
const { writeGlb, readGlb } = await import(S("backends/gltf.ts"));
const { lodCopy } = await import(S("backends/lod.ts"));
export const { trunkUVs } = await import(S("surface/trunk-uv.ts"));

export type V3 = [number, number, number];
export const sharp = K3.sharp;
export const rng = K3.rng as (s: number) => () => number;
export const OUT = "C:\\dev-overflow\\claude-tmp\\N4";
export const FINAL = path.join(OUT, "final");
export const KIT = path.join(FINAL, "kit");
export const SHEETS = path.join(FINAL, "sheets");
export const WORK = path.join(OUT, "work");
const BEFORE = "C:\\dev-overflow\\claude-tmp\\N3\\final\\sheets";
const LOCAL = new URL("../../../../../evidence/N4/", import.meta.url);
for (const d of [KIT, SHEETS, WORK]) fs.mkdirSync(d, { recursive: true });
fs.mkdirSync(LOCAL, { recursive: true });

export const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "n4" }).doc);

const lines: string[] = [];
export const say = (s: string) => {
  lines.push(s);
  console.log(s);
};
export const saveLog = (name: string) =>
  fs.writeFileSync(path.join(WORK, `${name}.log`), lines.join("\n") + "\n");

/** One craft call; its reply lines go to the log. */
export function craft(op: string, bodies: object[], join = false) {
  const t0 = performance.now();
  const r = buildCraft(
    op,
    { bodies, join, compare: "none", walls: false } as never,
    { refs, kernel },
  );
  say(`craft ${op} ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  for (const l of r.report as string[])
    if (l.trim())
      say(
        `  ${l.length > 900 ? `${l.slice(0, 300)} ... ${l.slice(-600)}` : l}`,
      );
  // a trial of the statements only (no surface, no file)
  if (process.env.CRAFT_ONLY) process.exit(0);
  return r;
}

/** The triangles of some regions as a mesh of their own (a split by region, no vertex moved). */
export function pick(m: any, keep: (name: string) => boolean) {
  const keepR = m.regions.map((g: any) => keep(g.name));
  const map = new Map<number, number>();
  const P: number[] = [],
    T: number[] = [],
    R: number[] = [];
  const rmap = new Map<number, number>();
  const regions: any[] = [];
  for (let t = 0; t < m.triangles.length / 3; t++) {
    const r = m.region[t];
    if (!keepR[r]) continue;
    if (!rmap.has(r)) {
      rmap.set(r, regions.length);
      regions.push(m.regions[r]);
    }
    for (let k = 0; k < 3; k++) {
      const v = m.triangles[t * 3 + k];
      let n = map.get(v);
      if (n === undefined) {
        n = P.length / 3;
        map.set(v, n);
        P.push(
          m.positions[v * 3],
          m.positions[v * 3 + 1],
          m.positions[v * 3 + 2],
        );
      }
      T.push(n);
    }
    R.push(rmap.get(r)!);
  }
  return {
    positions: Float64Array.from(P),
    triangles: Uint32Array.from(T),
    region: Uint32Array.from(R),
    regions,
    hardEdges: new Uint32Array(0),
  };
}

/** Meshes side by side (no welding), optionally moved / turned about y (a placement). */
export function concat(ms: { m: any; at?: V3; turn?: number }[]) {
  const P: number[] = [],
    T: number[] = [],
    R: number[] = [],
    regions: any[] = [];
  for (const { m, at = [0, 0, 0], turn = 0 } of ms) {
    const v0 = P.length / 3,
      r0 = regions.length;
    const c = Math.cos(turn),
      s = Math.sin(turn);
    for (let i = 0; i < m.positions.length; i += 3) {
      const x = m.positions[i],
        z = m.positions[i + 2];
      P.push(
        x * c + z * s + at[0],
        m.positions[i + 1] + at[1],
        -x * s + z * c + at[2],
      );
    }
    for (const t of m.triangles) T.push(t + v0);
    for (const r of m.region) R.push(r + r0);
    regions.push(...m.regions);
  }
  return {
    positions: Float64Array.from(P),
    triangles: Uint32Array.from(T),
    region: Uint32Array.from(R),
    regions,
    hardEdges: new Uint32Array(0),
  };
}

export const tris = (m: any) => m.triangles.length / 3;
export function box(m: any) {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], m.positions[i + k]);
      hi[k] = Math.max(hi[k], m.positions[i + k]);
    }
  return { lo, hi, size: hi.map((h, k) => +(h - lo[k]).toFixed(2)) };
}

/** The surface pass on one mesh (one material slot): K3's surface call. */
export function surface(
  name: string,
  o: {
    mesh: any;
    materials: object;
    assign: object[];
    layers: object[];
    size: number;
    rays?: number;
  },
) {
  const s = K3.surface(name, { ...o, rays: o.rays ?? 12 });
  say(`surface ${name} ${s.secs.toFixed(1)} s`);
  for (const l of s.r.reply.split("\n").slice(0, 16))
    say(`  ${l.slice(0, 300)}`);
  return { mesh: o.mesh, ...s.r };
}

export interface Set {
  s: any;
  material: string;
  set: string;
}

/** Writes kit/<name>.glb (and _lod1) from map sets; returns sizes and triangles. */
export function exportKit(
  name: string,
  sets: Set[],
  o: {
    nodes?: object[];
    colour?: object;
    sway?: string[];
    densityClass?: string;
    tiling?: object;
    lod?: { ratio: number; mapSize?: number };
    /** lod1 from the same tools at a lower budget (a lace stays a lace), instead of reducing. */
    lodSets?: Set[];
  },
) {
  const inputs = sets.map((x) => ({
    ...x.s,
    material: x.material,
    set: x.set,
  }));
  const base = {
    axes: { forward: "-Z", up: "+Y" },
    origin: [0, 0, 0],
    maps: { base: "jpeg", orm: "jpeg", quality: 85 },
    ...(o.nodes ? { nodes: o.nodes } : {}),
    // the sway weight as `_SWAY`, only on the sets that sway (base colour untouched)
    ...(o.colour ? { colour: { ...o.colour, on: o.sway ?? [] } } : {}),
    ...(o.densityClass ? { densityClass: o.densityClass } : {}),
    ...(o.tiling ? { tiling: o.tiling } : {}),
  };
  const write = (file: string, ins: object[], nm: string) => {
    const out = writeGlb(ins.length === 1 ? ins[0] : ins, {
      ...base,
      name: nm,
    });
    for (const l of out.reply.split("\n")) say(`  ${l}`);
    const bytes: Uint8Array = out.glb;
    fs.writeFileSync(file, bytes);
    const back = readGlb(new Uint8Array(fs.readFileSync(file)));
    say(
      `  read back: ${back.reply.split("\n")[0]}; problems ${back.problems.length}${back.problems.length ? ": " + back.problems.join("; ") : ""}`,
    );
    return { mb: bytes.length / 1e6, tris: out.facts.triangles as number };
  };
  const file = path.join(KIT, `${name}.glb`);
  const full = write(file, inputs, name);
  say(`${name}: ${full.mb.toFixed(2)} MB, ${full.tris} triangles`);
  let lod: { mb: number; tris: number } | null = null;
  let lodFile: string | null = null;
  if (o.lodSets) {
    const li = o.lodSets.map((x) => ({
      ...x.s,
      material: x.material,
      set: x.set,
    }));
    lodFile = path.join(KIT, `${name}_lod1.glb`);
    lod = write(lodFile, li, `${name}_lod1`);
    say(
      `${name}_lod1 (built again at a lower budget): ${lod.mb.toFixed(2)} MB, ${lod.tris} triangles`,
    );
  } else if (o.lod) {
    const li = inputs.map((inp) => {
      const r = lodCopy(kernel.lib, inp, o.lod);
      say(`  ${r.words}`);
      return { ...r.input, material: inp.material, set: inp.set };
    });
    lodFile = path.join(KIT, `${name}_lod1.glb`);
    lod = write(lodFile, li, `${name}_lod1`);
    say(`${name}_lod1: ${lod.mb.toFixed(2)} MB, ${lod.tris} triangles`);
  }
  return { file, lodFile, full, lod };
}

/** A sheet of the file as read back: views (angles or a camera) and close-ups (boxes in the build frame), the lod, the N3 sheet below. */
export async function sheet(
  name: string,
  round: string,
  file: string,
  views: { az?: number; el?: number; name: string; camera?: object }[],
  closes: { name: string; box: [V3, V3]; az: number; el: number }[],
  o: {
    lodFile?: string | null;
    before?: string;
    cols?: number;
    target?: string;
  } = {},
) {
  const studio = K3.getStudio();
  const m = await studio.readMesh(file);
  const tiles: Buffer[] = [];
  for (const v of views)
    tiles.push(await K3.label(await K3.shot(m, v), v.name));
  for (const c of closes)
    tiles.push(
      await K3.label(
        await K3.shot(
          m,
          { az: c.az, el: c.el, name: c.name },
          // boxes stated in the build frame; the file is turned (front -Z): x and z flip
          {
            close: {
              box: [
                [-c.box[1][0], c.box[0][1], -c.box[1][2]],
                [-c.box[0][0], c.box[1][1], -c.box[0][2]],
              ],
              pad: 0.05,
            },
          },
        ),
        `close: ${c.name}`,
      ),
    );
  if (o.lodFile) {
    const ml = await studio.readMesh(o.lodFile);
    tiles.push(
      await K3.label(await K3.shot(ml, views[0]), `lod1, ${views[0].name}`),
    );
  }
  const own = path.join(OUT, "work", `${name}-${round}-own.png`);
  await K3.grid(tiles, o.cols ?? 3, own);
  const a = await sharp(own).metadata();
  const parts: object[] = [{ input: own, left: 0, top: 0 }];
  let h = a.height;
  const bf = o.before ? path.join(BEFORE, o.before) : null;
  if (bf && fs.existsSync(bf)) {
    const k = await sharp(bf).resize({ width: a.width }).png().toBuffer();
    const lk = await K3.label(k, `before: N3 ${o.before}`);
    const kb = await sharp(lk).metadata();
    parts.push({ input: lk, left: 0, top: a.height + 12 });
    h += kb.height + 12;
  }
  // the owner's target picture beside it (private: such a sheet stays out of the repository's evidence)
  if (o.target) {
    const tp = path.join(
      "C:\\dev-overflow\\claude-tmp\\forest-target\\private",
      o.target,
    );
    const k = await sharp(tp).resize({ width: a.width }).png().toBuffer();
    const lk = await K3.label(k, "target look (private, not to copy)");
    const kb = await sharp(lk).metadata();
    parts.push({ input: lk, left: 0, top: h + 12 });
    h += kb.height + 12;
  }
  const out = path.join(SHEETS, `${name}-${round}.png`);
  await sharp({
    create: { width: a.width, height: h, channels: 3, background: "#202226" },
  })
    .composite(parts)
    .png()
    .toFile(out);
  // a smaller copy of the own part, for reading at a glance
  const small = path.join(SHEETS, `${name}-${round}-own.png`);
  await sharp(own)
    .resize({ width: Math.min(a.width, 1800) })
    .png()
    .toFile(small);
  for (const f of [out, small]) {
    if (!o.target || f === small)
      fs.copyFileSync(f, new URL(path.basename(f), LOCAL));
    fs.mkdirSync(path.join(OUT, "evidence"), { recursive: true });
    fs.copyFileSync(f, path.join(OUT, "evidence", path.basename(f)));
  }
  say(`sheet ${out}`);
  return out;
}

export const closeStudio = K3.closeStudio;

/** The delivery list: one row per slot in delivery.json, written out as delivery.md. */
const DJ = path.join(FINAL, "delivery.json");
export function deliver(slot: string, row: Record<string, unknown>) {
  const all = fs.existsSync(DJ) ? JSON.parse(fs.readFileSync(DJ, "utf8")) : {};
  all[slot] = { ...all[slot], ...row };
  fs.writeFileSync(DJ, JSON.stringify(all, null, 1));
  writeDelivery(all);
}
const ORDER = [
  "giant_crown",
  "giant_crown_full",
  "giant_trunk",
  "medium_conifer",
  "pole",
  "shrub",
  "understory_tree",
  "rock",
  "giant_fern",
  "small_fern",
  "fallen_giant",
  "stump",
  "moss_mound",
  "stepping_stone",
  "fallen_log",
  "backdrop_trunk",
];
function writeDelivery(all: Record<string, any>) {
  const stopsF = path.join(FINAL, "stops.md");
  const stops = fs.existsSync(stopsF) ? fs.readFileSync(stopsF, "utf8") : "";
  const rows = ORDER.map((k) => {
    const r = { ...(all[k] ?? {}) };
    // variants (v1..v4) listed in the files column, each with its size and triangles
    const vs = ["v1", "v2", "v3", "v4"].filter((x) => r[x]).map((x) => r[x]);
    if (vs.length) {
      r.files = vs.join("; ");
      r.mb = "see files";
      r.tris = "see files";
    }
    return `| \`${k}\` | ${r.state ?? "missing"} | ${r.files ?? "-"} | ${r.mb ?? "-"} | ${r.tris ?? "-"} | ${r.budget ?? "-"} | ${r.fault ?? "-"} |`;
  });
  const md = [
    "# N4 nature kit: delivery list",
    "",
    "For N5 first: the giant trunk's foot is 2.75 m in radius at the ground (2.4 m at 3 m, 2.2 m at 9 m); 5 to 7 buttress flanges, tops 5 to 7.2 m up, reaching 3.4 to 5.2 m from the axis, 0.44 m thick with rounded 0.2 m edges; the skirt is drawn in under the ground (nothing past the footprint at y 0). The giant trunk has a second UV set (TEXCOORD_1) in metres for a tiling bark (one tile a metre; the seam matched, in a hollow); the baked map on TEXCOORD_0 carries moss, damp, dirt and occlusion. Bark albedo #5e3a2a (muted red-brown), needles #24432c with #2f5a35, #3a5228 and lit tips #7a9a3c.",
    "",
    "Files in `kit\\` laid out as the game's `public/world/kit/` (copy the folder over). Sheets in `sheets\\`: each slot's views and close-ups on top, the N3 sheet of the same slot below. Same file names as N3 (drops in over it).",
    "Every glb: metres, +Y up, front -Z, origin on the ground at the footprint centre; materials named after the kit's material slots, JPEG base colour and ORM, PNG normals; the sway weight is the vertex attribute `_SWAY` (one float a vertex, 0 rooted to 1 free) on foliage and fronds only; no COLOR_0, so no viewer darkens the base colour. The game's loader reads `geometry.attributes._sway` (three.js lower-cases custom attribute names) instead of the vertex colour's red.",
    "",
    "| slot | state | files | MB | triangles (lod1) | budget | worst remaining fault |",
    "|---|---|---|---|---|---|---|",
    ...rows,
    "",
    "## Stops",
    "",
    stops || "(none yet)",
    "",
  ].join("\n");
  fs.writeFileSync(path.join(FINAL, "delivery.md"), md);
}

/** Regions moved to another body (op) by name: a node split of one built surface, no vertex moved. */
export function regroup(m: any, opOf: (region: string) => string) {
  return {
    ...m,
    regions: m.regions.map((g: any) => {
      const op = opOf(g.name);
      return {
        ...g,
        op,
        name: `${op}:${g.name.slice(g.name.indexOf(":") + 1)}`,
      };
    }),
  };
}

/** A look-only file (in work\, not the kit): map sets moved apart along x, for a sheet of variants side by side. */
export function previewApart(file: string, sets: Set[], gap: number) {
  const ins = sets.map((x, i) => {
    const m = x.s.mesh;
    const P = Float64Array.from(m.positions);
    for (let k = 0; k < P.length; k += 3)
      P[k] += (i - (sets.length - 1) / 2) * gap;
    return {
      ...x.s,
      mesh: { ...m, positions: P },
      material: x.material,
      set: x.set,
    };
  });
  const out = writeGlb(ins, {
    name: "preview",
    axes: { forward: "-Z", up: "+Y" },
    maps: { base: "jpeg", orm: "jpeg", quality: 85 },
  });
  const f = path.join(WORK, file);
  fs.writeFileSync(f, out.glb);
  return f;
}

/**
 * Several glb files as one (a format conversion for a look-only scene in work\): their scenes'
 * root nodes placed by a translation and a turn about y, buffers, views, accessors, images,
 * textures, samplers, materials and meshes appended with their indices moved on.
 */
export function mergeGlb(
  parts: { file: string; at: V3; turn?: number }[],
  out: string,
) {
  const J: any = {
    asset: { version: "2.0", generator: "n3 merge" },
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
    materials: [],
    textures: [],
    images: [],
    samplers: [],
    accessors: [],
    bufferViews: [],
    buffers: [],
  };
  const bins: Uint8Array[] = [];
  let binLen = 0;
  for (const p of parts) {
    const g = new Uint8Array(fs.readFileSync(p.file));
    const dv = new DataView(g.buffer, g.byteOffset, g.byteLength);
    const jl = dv.getUint32(12, true);
    const j = JSON.parse(new TextDecoder().decode(g.subarray(20, 20 + jl)));
    const bin = g.subarray(
      20 + jl + 8,
      20 + jl + 8 + dv.getUint32(20 + jl, true),
    );
    const pad = (4 - (binLen % 4)) % 4;
    if (pad) {
      bins.push(new Uint8Array(pad));
      binLen += pad;
    }
    const base = binLen;
    bins.push(bin);
    binLen += bin.length;
    const o = {
      n: J.nodes.length,
      m: J.meshes.length,
      mat: J.materials.length,
      t: J.textures.length,
      i: J.images.length,
      s: J.samplers.length,
      a: J.accessors.length,
      v: J.bufferViews.length,
    };
    for (const v of j.bufferViews ?? [])
      J.bufferViews.push({
        ...v,
        buffer: 0,
        byteOffset: (v.byteOffset ?? 0) + base,
      });
    for (const a of j.accessors ?? [])
      J.accessors.push({ ...a, bufferView: a.bufferView + o.v });
    for (const im of j.images ?? [])
      J.images.push({ ...im, bufferView: im.bufferView + o.v });
    for (const s of j.samplers ?? []) J.samplers.push(s);
    for (const t of j.textures ?? [])
      J.textures.push({
        ...t,
        source: t.source + o.i,
        ...(t.sampler !== undefined ? { sampler: t.sampler + o.s } : {}),
      });
    const tex = (x: any) => (x ? { ...x, index: x.index + o.t } : x);
    for (const m of j.materials ?? []) {
      const pbr = m.pbrMetallicRoughness ?? {};
      J.materials.push({
        ...m,
        pbrMetallicRoughness: {
          ...pbr,
          ...(pbr.baseColorTexture
            ? { baseColorTexture: tex(pbr.baseColorTexture) }
            : {}),
          ...(pbr.metallicRoughnessTexture
            ? { metallicRoughnessTexture: tex(pbr.metallicRoughnessTexture) }
            : {}),
        },
        ...(m.normalTexture ? { normalTexture: tex(m.normalTexture) } : {}),
        ...(m.occlusionTexture
          ? { occlusionTexture: tex(m.occlusionTexture) }
          : {}),
        ...(m.emissiveTexture
          ? { emissiveTexture: tex(m.emissiveTexture) }
          : {}),
      });
    }
    for (const m of j.meshes ?? [])
      J.meshes.push({
        ...m,
        primitives: m.primitives.map((pr: any) => ({
          ...pr,
          attributes: Object.fromEntries(
            Object.entries(pr.attributes).map(([k, v]) => [
              k,
              (v as number) + o.a,
            ]),
          ),
          ...(pr.indices !== undefined ? { indices: pr.indices + o.a } : {}),
          ...(pr.material !== undefined
            ? { material: pr.material + o.mat }
            : {}),
        })),
      });
    for (const n of j.nodes ?? [])
      J.nodes.push({
        ...n,
        ...(n.mesh !== undefined ? { mesh: n.mesh + o.m } : {}),
        ...(n.children
          ? { children: n.children.map((c: number) => c + o.n) }
          : {}),
      });
    const holder = J.nodes.length;
    const tr = p.turn ?? 0;
    J.nodes.push({
      name: path.basename(p.file),
      translation: p.at,
      rotation: [0, Math.sin(tr / 2), 0, Math.cos(tr / 2)],
      children: j.scenes[j.scene ?? 0].nodes.map((c: number) => c + o.n),
    });
    J.scenes[0].nodes.push(holder);
  }
  J.buffers = [{ byteLength: binLen }];
  for (const k of ["textures", "images", "samplers"])
    if (!J[k].length) delete J[k];
  const js = new TextEncoder().encode(JSON.stringify(J));
  const jp = new Uint8Array(Math.ceil(js.length / 4) * 4).fill(0x20);
  jp.set(js);
  const bp = Math.ceil(binLen / 4) * 4;
  const outB = new Uint8Array(12 + 8 + jp.length + 8 + bp);
  const dv = new DataView(outB.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, outB.length, true);
  dv.setUint32(12, jp.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  outB.set(jp, 20);
  dv.setUint32(20 + jp.length, bp, true);
  dv.setUint32(24 + jp.length, 0x004e4942, true);
  let at = 28 + jp.length;
  for (const b of bins) {
    outB.set(b, at);
    at += b.length;
  }
  fs.writeFileSync(out, outB);
  return out;
}

/**
 * A look-only copy of a glb with a shared tiling material laid on one material slot (a format
 * step for the sheets): the slot's base colour and normal maps replaced by the tiling material's
 * (from `dir`, `<slot>_c.png` and `_n.png`) on the tiling UVs (TEXCOORD_1); the slot's own
 * occlusion (its baked ORM) kept on TEXCOORD_0.
 */
export function layTiling(
  file: string,
  out: string,
  slot: string,
  dir: string,
  texSlot = slot,
) {
  const g = new Uint8Array(fs.readFileSync(file));
  const dv = new DataView(g.buffer, g.byteOffset, g.byteLength);
  const jl = dv.getUint32(12, true);
  const J: any = JSON.parse(new TextDecoder().decode(g.subarray(20, 20 + jl)));
  const binLen = dv.getUint32(20 + jl, true);
  let bin = Buffer.from(g.subarray(20 + jl + 8, 20 + jl + 8 + binLen));
  const addImage = (png: string) => {
    const data = fs.readFileSync(png);
    const pad = (4 - (bin.length % 4)) % 4;
    bin = Buffer.concat([bin, Buffer.alloc(pad)]);
    J.bufferViews.push({
      buffer: 0,
      byteOffset: bin.length,
      byteLength: data.length,
    });
    bin = Buffer.concat([bin, data]);
    J.images = J.images ?? [];
    J.images.push({
      bufferView: J.bufferViews.length - 1,
      mimeType: "image/png",
    });
    J.samplers = J.samplers ?? [];
    J.samplers.push({
      wrapS: 10497,
      wrapT: 10497,
      magFilter: 9729,
      minFilter: 9987,
    });
    J.textures = J.textures ?? [];
    J.textures.push({
      source: J.images.length - 1,
      sampler: J.samplers.length - 1,
    });
    return J.textures.length - 1;
  };
  const c = addImage(path.join(dir, `${texSlot}_c.png`));
  const n = addImage(path.join(dir, `${texSlot}_n.png`));
  let hit = 0;
  for (const m of J.materials ?? []) {
    if (m.name !== slot) continue;
    hit++;
    m.pbrMetallicRoughness = {
      ...(m.pbrMetallicRoughness ?? {}),
      baseColorTexture: { index: c, texCoord: 1 },
      baseColorFactor: [1, 1, 1, 1],
    };
    m.normalTexture = { index: n, texCoord: 1 };
    if (m.pbrMetallicRoughness.metallicRoughnessTexture && !m.occlusionTexture)
      m.occlusionTexture = {
        index: m.pbrMetallicRoughness.metallicRoughnessTexture.index,
        texCoord: 0,
      };
  }
  if (!hit) throw new Error(`layTiling: no material named ${slot} in ${file}`);
  J.buffers[0].byteLength = bin.length;
  const js = Buffer.from(JSON.stringify(J));
  const jpad = Buffer.alloc((4 - (js.length % 4)) % 4, 0x20);
  const bpad = Buffer.alloc((4 - (bin.length % 4)) % 4);
  const jsonChunk = Buffer.concat([js, jpad]);
  const binChunk = Buffer.concat([bin, bpad]);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);
  const ch = (b: Buffer, type: number) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(b.length, 0);
    h.writeUInt32LE(type, 4);
    return Buffer.concat([h, b]);
  };
  fs.writeFileSync(
    out,
    Buffer.concat([head, ch(jsonChunk, 0x4e4f534a), ch(binChunk, 0x004e4942)]),
  );
  return out;
}

export const M2MAT = "C:\\dev-overflow\\claude-tmp\\M2\\final\\kit\\mat";

/** A ground disc (forest floor laid from the shared tiling material) for look-only scenes. */
let groundFile: string | null = null;
export function groundDisc(radius = 30) {
  if (groundFile) return groundFile;
  const r = craft("ground", [
    {
      name: "ground",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "disc",
            path: [
              [0, -0.5, 0],
              [0, -0.01, 0],
            ],
            radius: [radius, radius],
            end: "cut",
            start: "cut",
          },
        ],
        ground: { y: 0, depth: 0.6 },
        facets: { size: 3 },
        material: "forest_floor",
      },
    },
  ]);
  const s = surface("ground", {
    mesh: r.mesh,
    materials: {
      forest_floor: { colour: "#6a4a34", roughness: 0.95, metallic: 0 },
    },
    assign: [{ id: "g", material: "forest_floor", body: ["ground"] }],
    layers: [],
    size: 256,
    rays: 0,
  });
  const out = writeGlb(
    { ...s, material: "forest_floor", set: "g" },
    {
      name: "ground",
      axes: { forward: "-Z", up: "+Y" },
      maps: { base: "jpeg", orm: "jpeg", quality: 85 },
      tiling: { metres: 2 },
    },
  );
  const f = path.join(WORK, "ground-plain.glb");
  fs.writeFileSync(f, out.glb);
  groundFile = layTiling(
    f,
    path.join(WORK, "ground.glb"),
    "forest_floor",
    M2MAT,
  );
  return groundFile;
}
