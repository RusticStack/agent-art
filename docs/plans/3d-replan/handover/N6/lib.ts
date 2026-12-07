// N6 kit run (not product code): orchestration only. Craft calls (a `trunk` body and `foliage`
// cards), the spray atlas bake, the surface pass on the wood, the game export (`writeGlb` with the
// cards), look-only scenes for the sheets (a format merge of glb files, the shared tiling bark laid
// on the tiling UVs) and the delivery list. No shape or texel is authored here.
//
// Output: C:\dev-overflow\claude-tmp\N6\final\ (kit\, sheets\, delivery.md), work files in work\.
import fs from "node:fs";
import path from "node:path";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
export const K3 = await import(new URL("../K3/lib.ts", import.meta.url).href);
const { buildCraft } = await import(S("soft/craft.ts"));
const { MeshKernel } = await import(S("kernel/mesh/index.ts"));
const { createDoc } = await import(S("doc/index.ts"));
const { refsOf } = await import(S("ref/refset.ts"));
const { writeGlb, readGlb } = await import(S("backends/gltf.ts"));
const { bakeSprayAtlas, SPRAY_KINDS } = await import(
  S("surface/tile/conifer-sprays.ts")
);
export const { columnUVs, uvTurn } = await import(S("surface/trunk-uv.ts"));

export type V3 = [number, number, number];
export const sharp = K3.sharp;
export const OUT = "C:\\dev-overflow\\claude-tmp\\N6";
export const FINAL = path.join(OUT, "final");
export const KIT = path.join(FINAL, "kit");
export const SHEETS = path.join(FINAL, "sheets");
export const WORK = path.join(OUT, "work");
export const PRIV = path.join(OUT, "private");
export const TARGETS = "C:\\dev-overflow\\claude-tmp\\forest-target\\private";
const LOCAL = new URL("../../../../../evidence/N6/", import.meta.url);
for (const d of [KIT, SHEETS, WORK, PRIV, path.join(KIT, "mat")])
  fs.mkdirSync(d, { recursive: true });
fs.mkdirSync(LOCAL, { recursive: true });

export const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "n6" }).doc);

const lines: string[] = [];
export const say = (s: string) => {
  lines.push(s);
  console.log(s);
};
export const saveLog = (name: string) =>
  fs.writeFileSync(path.join(WORK, `${name}.log`), lines.join("\n") + "\n");

/** One craft call; its reply lines go to the log. */
export function craft(op: string, bodies: object[]) {
  const t0 = performance.now();
  const r = buildCraft(
    op,
    { bodies, join: false, compare: "none", walls: false } as never,
    { refs, kernel },
  );
  say(`craft ${op} ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  for (const l of r.report as string[]) if (l.trim()) say(`  ${l.slice(0, 700)}`);
  return r;
}

/** The spray atlas, baked once and kept in kit\mat (conifer_sprays_c.png with alpha, _n.png). */
export const ATLAS_KINDS = [...SPRAY_KINDS] as string[];
export function atlas() {
  const c = path.join(KIT, "mat", "conifer_sprays_c.png");
  const n = path.join(KIT, "mat", "conifer_sprays_n.png");
  if (!fs.existsSync(c) || process.env.REBAKE) {
    const r = bakeSprayAtlas({ resolution: 4096 });
    for (const l of r.lines) say(`  ${l}`);
    fs.writeFileSync(c, r.png.base);
    fs.writeFileSync(n, r.png.normal);
    fs.writeFileSync(
      path.join(WORK, "atlas.json"),
      JSON.stringify({ lines: r.lines, cells: r.cells, tpm: r.texelsPerMetre, mipCover: r.mipCover }),
    );
  }
  return { base: new Uint8Array(fs.readFileSync(c)), normal: new Uint8Array(fs.readFileSync(n)) };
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
        P.push(m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]);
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

const St = await import(S("surface/statements.ts"));
/** The surface pass on the wood (one material slot): unwrap with a small margin (many thin twigs), bake, layers. */
export function surface(name: string, o: { mesh: any; materials: object; assign: object[]; layers: object[]; size: number; rays?: number; margin?: number }) {
  let doc: any = createDoc({ name, solids: [{ name: "w", kind: "exact" }] }).doc;
  const rays = o.rays ?? 8;
  doc = St.setUnwrap(doc, { size: o.size, maxSize: o.size, margin: o.margin ?? 2 }, { occlusion: rays ? { rays } : false }).doc;
  doc = St.assign(doc, o.assign as never, o.materials as never).doc;
  doc = St.addLayers(doc, o.layers as never).doc;
  const t0 = performance.now();
  const r = St.evaluateSurface(doc, o.mesh as never, {} as never, new St.SurfaceCache());
  say(`surface ${name} ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  for (const l of r.reply.split("\n").slice(0, 10)) say(`  ${l.slice(0, 300)}`);
  return { mesh: o.mesh, ...r };
}

/** Writes kit/<file>.glb: the wood set (with its tiling UVs) and the cards; returns size and triangles. */
export function exportTree(
  file: string,
  o: {
    wood: any;
    material: string;
    lines: { path: V3[]; radius: number[] }[] | null;
    cards?: any;
    atlas?: { base: Uint8Array; normal: Uint8Array };
    tileMetres: number;
    sway?: object;
  },
) {
  const out = writeGlb(
    { ...o.wood, material: o.material, set: "wood" },
    {
      name: path.basename(file, ".glb"),
      axes: { forward: "-Z", up: "+Y" },
      origin: [0, 0, 0],
      maps: { base: "jpeg", orm: "jpeg", quality: 85 },
      densityClass: "large_nature",
      material: o.material,
      tiling: o.lines
        ? {
            metres: o.tileMetres,
            uvOf: (m: any) =>
              columnUVs(m, {
                metres: o.tileMetres,
                lines: o.lines!,
                trunk: (n: string) => /:trunk/.test(n),
              }),
          }
        : { metres: o.tileMetres },
      ...(o.cards && o.atlas
        ? {
            cards: [
              {
                name: "conifer_sprays",
                mesh: o.cards.mesh,
                uv: o.cards.uv,
                normals: o.cards.normals,
                colours: o.cards.colours,
                sway: o.cards.sway,
                base: o.atlas.base,
                normal: o.atlas.normal,
                cutoff: 0.5,
              },
            ],
          }
        : {}),
    } as never,
  );
  for (const l of out.reply.split("\n")) say(`  ${l.slice(0, 400)}`);
  fs.writeFileSync(file, out.glb);
  const back = readGlb(new Uint8Array(fs.readFileSync(file)));
  say(`  read back: ${back.reply.split("\n")[0]}; problems ${back.problems.length}${back.problems.length ? ": " + back.problems.join("; ") : ""}`);
  return { mb: out.glb.length / 1e6, tris: out.facts.triangles as number };
}

export const M4MAT = "C:\\dev-overflow\\claude-tmp\\M4\\final\\kit\\mat";

/** A tile of a look-only scene file, from a stated camera. */
export async function view(file: string, v: { name: string; camera?: object; az?: number; el?: number }, tile = 900, look: object = {}) {
  const st = K3.getStudio();
  const m = await st.readMesh(file);
  const s = await st.sheet(m, {
    mode: "textured",
    views: [v],
    tile,
    ...K3.LOOK,
    ...look,
  } as never);
  const ti = s.tiles[0];
  const png = await sharp(Buffer.from(s.png)).extract({ left: ti.x, top: ti.y, width: ti.w, height: ti.h }).png().toBuffer();
  return K3.label(png, v.name);
}

/** A picture beside another (a target or an earlier delivery), labelled, same height. */
export async function beside(a: Buffer, file: string, label: string, h: number) {
  const k = await sharp(file).resize({ height: h - 34 }).png().toBuffer();
  return K3.label(k, label);
}

/** Tiles in rows, written to `out`; private sheets (with a target) go to PRIV only. */
export async function sheetOut(tiles: Buffer[], cols: number, name: string, priv: boolean) {
  const out = path.join(priv ? PRIV : SHEETS, `${name}.png`);
  await K3.grid(tiles, cols, out);
  if (!priv) {
    fs.copyFileSync(out, new URL(path.basename(out), LOCAL));
    fs.mkdirSync(path.join(OUT, "evidence"), { recursive: true });
    fs.copyFileSync(out, path.join(OUT, "evidence", path.basename(out)));
  }
  say(`sheet ${out}`);
  return out;
}

export const closeStudio = K3.closeStudio;

/** The delivery list: one row per file in delivery.json, written out as delivery.md. */
const DJ = path.join(FINAL, "delivery.json");
export function deliver(slot: string, row: Record<string, unknown>) {
  const all = fs.existsSync(DJ) ? JSON.parse(fs.readFileSync(DJ, "utf8")) : {};
  all[slot] = { ...all[slot], ...row };
  fs.writeFileSync(DJ, JSON.stringify(all, null, 1));
  const head = fs.existsSync(path.join(WORK, "delivery-head.md"))
    ? fs.readFileSync(path.join(WORK, "delivery-head.md"), "utf8")
    : "# N6 conifers: delivery list\n";
  const rows = Object.entries(all).map(
    ([k, r]: [string, any]) =>
      `| \`${k}\` | ${r.what ?? "-"} | ${r.size ?? "-"} | ${r.nodes ?? "-"} | ${r.collision ?? "-"} | ${r.tris ?? "-"} | ${r.where ?? "-"} | ${r.look ?? "-"} |`,
  );
  fs.writeFileSync(
    path.join(FINAL, "delivery.md"),
    [
      head,
      "",
      "| slot | what | size w x h x d (m) | nodes | collision | tris (LOD) | how many, where | look |",
      "|---|---|---|---|---|---|---|---|",
      ...rows,
      "",
    ].join("\n"),
  );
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

