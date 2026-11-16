// N3 kit run (not product code): orchestration only. A craft call, the surface pass, the game
// export (`writeGlb`, one map set per material slot, nodes, level-of-detail copy), a format
// conversion of the vertex colour (see `swayColour`), close-up sheets beside the K3 sheet of the
// same slot, and the delivery list. No shape or texel is authored here.
//
// Output: C:\dev-overflow\claude-tmp\N3\final\ (kit\, sheets\, delivery.md), work logs in work\.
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

export type V3 = [number, number, number];
export const sharp = K3.sharp;
export const rng = K3.rng as (s: number) => () => number;
export const OUT = "C:\\dev-overflow\\claude-tmp\\N3";
export const FINAL = path.join(OUT, "final");
export const KIT = path.join(FINAL, "kit");
export const SHEETS = path.join(FINAL, "sheets");
export const WORK = path.join(OUT, "work");
const K3SHEETS = "C:\\dev-overflow\\claude-tmp\\K3\\final\\sheets";
const LOCAL = new URL("../../../../../evidence/N3/", import.meta.url);
for (const d of [KIT, SHEETS, WORK]) fs.mkdirSync(d, { recursive: true });
fs.mkdirSync(LOCAL, { recursive: true });

export const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "n3" }).doc);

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
    if (l.trim()) say(`  ${l.slice(0, 500)}`);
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

/**
 * Vertex colour as the game reads it (format conversion of the written file): the export writes
 * the sway weight as COLOR_0 with R = G = B = weight, and a glTF viewer multiplies the base colour
 * by COLOR_0, so everything near weight 0 (a fern's stock, a crown's limbs) draws near black. Here
 * R keeps the weight, G = B = A = 1 (a green leaf loses only its small red share near the base),
 * and primitives of materials that do not sway lose COLOR_0 altogether.
 */
export function swayColour(
  glb: Uint8Array,
  sway: string[],
): { glb: Uint8Array; words: string } {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(
    new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)),
  );
  const binStart = 20 + jsonLen + 8;
  let kept = 0,
    dropped = 0;
  for (const mesh of json.meshes ?? [])
    for (const p of mesh.primitives) {
      if (p.attributes.COLOR_0 === undefined) continue;
      const mat = json.materials?.[p.material]?.name ?? "";
      if (!sway.includes(mat)) {
        delete p.attributes.COLOR_0;
        dropped++;
        continue;
      }
      const acc = json.accessors[p.attributes.COLOR_0];
      const bv = json.bufferViews[acc.bufferView];
      const off = binStart + (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
      for (let i = 0; i < acc.count; i++)
        for (let k = 1; k < 4; k++)
          dv.setFloat32(off + (i * 4 + k) * 4, 1, true);
      kept++;
    }
  let js = new TextEncoder().encode(JSON.stringify(json));
  const pad = (4 - (js.length % 4)) % 4;
  const jsP = new Uint8Array(js.length + pad).fill(0x20);
  jsP.set(js);
  const bin = glb.subarray(20 + jsonLen);
  const out = new Uint8Array(12 + 8 + jsP.length + bin.length);
  const o = new DataView(out.buffer);
  out.set(glb.subarray(0, 12));
  o.setUint32(8, out.length, true);
  o.setUint32(12, jsP.length, true);
  o.setUint32(16, 0x4e4f534a, true);
  out.set(jsP, 20);
  out.set(bin, 20 + jsP.length);
  return {
    glb: out,
    words: `vertex colour: R = sway weight, G = B = 1 on ${kept} primitive(s); COLOR_0 left off ${dropped} that do not sway`,
  };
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
    ...(o.colour ? { colour: o.colour } : {}),
    ...(o.densityClass ? { densityClass: o.densityClass } : {}),
    ...(o.tiling ? { tiling: o.tiling } : {}),
  };
  const write = (file: string, ins: object[], nm: string) => {
    const out = writeGlb(ins.length === 1 ? ins[0] : ins, {
      ...base,
      name: nm,
    });
    for (const l of out.reply.split("\n")) say(`  ${l}`);
    let bytes: Uint8Array = out.glb;
    if (o.colour) {
      const c = swayColour(bytes, o.sway ?? []);
      bytes = c.glb;
      say(`  ${c.words}`);
    }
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
  if (o.lod) {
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

/** A sheet of the file as read back: views and close-ups (boxes in the file's frame), the lod, the K3 sheet below. */
export async function sheet(
  name: string,
  round: string,
  file: string,
  views: { az: number; el: number; name: string }[],
  closes: { name: string; box: [V3, V3]; az: number; el: number }[],
  o: { lodFile?: string | null; k3?: string; cols?: number } = {},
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
  const k3 = o.k3 ? path.join(K3SHEETS, o.k3) : null;
  if (k3 && fs.existsSync(k3)) {
    const k = await sharp(k3).resize({ width: a.width }).png().toBuffer();
    const lk = await K3.label(k, `before: K3 ${o.k3}`);
    const kb = await sharp(lk).metadata();
    parts.push({ input: lk, left: 0, top: a.height + 12 });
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
  "giant_trunk",
  "giant_crown",
  "giant_fern",
  "fallen_giant",
  "stump",
  "rock",
  "fallen_log",
  "understory_tree",
  "small_fern",
  "shrub",
  "moss_mound",
  "stepping_stone",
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
    "# N3 nature kit: delivery list",
    "",
    "Files in `kit\\` laid out as the game's `public/world/kit/` (copy the folder over). Sheets in `sheets\\`: each slot's views and close-ups on top, the K3 sheet of the same slot below.",
    "Every glb: metres, +Y up, front -Z, origin on the ground at the footprint centre; materials named after the kit's material slots, JPEG base colour and ORM, PNG normals; vertex colour R = sway weight on foliage and fronds only.",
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
