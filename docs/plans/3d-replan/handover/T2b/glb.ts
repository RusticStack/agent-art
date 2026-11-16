// T2b use run (not product code): the NK-9's game .glb. Own writer, because the toolset's `writeGlb`
// (P5.1) writes flat facet normals only, its node origins at each body's box centre and its front
// along +Z: the game needs the origin at the grip, -Z forward along the barrel, +Y up, metres,
// pivots for the parts that move, empty nodes for the muzzle and the ejection port, and smooth
// normals on round bodies. Tangents are the bake's own UV frame (`uvAxes` + `tangentFrame`, as
// P5.1 writes them) built round the smooth corner normal, so the baked normal map is read relative to
// the smoothed surface.
const root = new URL("../../../../../", import.meta.url);
const { uvAxes, tangentFrame } = await import(
  new URL("src/core3d/surface/normalmap.ts", root).href
);
const { readGlb } = await import(
  new URL("src/core3d/backends/gltf.ts", root).href
);

type V3 = [number, number, number];
/** Gun frame (u toward the butt, v up, x across; mm) to the build's world metres. */
const Wp = (u: number, v: number, x = 0): V3 => [x / 1000, v / 1000, -u / 1000];
/** The grip point the hand holds (the web of the hand under the beavertail): the file's origin. */
export const GRIP_ORIGIN = Wp(190, -47, 0);
/** Build world (x the gun's left, z toward the muzzle) to the game frame: origin at the grip, -Z forward, +X the gun's right. */
const toGame = (p: ArrayLike<number>, o = 0): V3 => [
  -(p[o]! - GRIP_ORIGIN[0]),
  p[o + 1]! - GRIP_ORIGIN[1],
  -(p[o + 2]! - GRIP_ORIGIN[2]),
];
const dirGame = (n: ArrayLike<number>, o = 0): V3 => [
  -n[o]!,
  n[o + 1]!,
  -n[o + 2]!,
];

/** Moving parts: node name, bodies, pivot (gun frame mm). */
export const MOVING: { name: string; bodies: string[]; pivot: V3 }[] = [
  {
    name: "drum",
    // r4: the moulded drum's second face, ribs, lugs and pin too
    bodies: [
      "drum",
      "drum_face",
      "drum_face_r",
      "drum_bezel",
      "drum_hub",
      "drum_pin",
      "drum_key",
      ...Array.from({ length: 8 }, (_, i) => `drum_rib${i}`),
      ...Array.from({ length: 8 }, (_, i) => `drum_lug${i}`),
    ],
    pivot: Wp(69, -93, 0),
  },
  { name: "bolt", bodies: ["bolt", "bolt_lugs"], pivot: Wp(186, 5, 0) },
  { name: "trigger", bodies: ["trigger"], pivot: Wp(136, -30, 0) },
  // r4: at the compact sight's pane centre (the reticle's point)
  { name: "sight_glass", bodies: ["sight_glass"], pivot: Wp(162, 49.7, 0) },
];
export const EMPTIES: { name: string; at: V3; why: string }[] = [
  {
    name: "muzzle",
    at: Wp(-184, 0, 0),
    why: "the bore's front (the suppressor cap)",
  },
  {
    name: "eject",
    at: Wp(186, 4, -17),
    why: "the ejection window on the right side",
  },
];

type Group = { m: any; maps: any; uv: Float32Array };
export async function writeGameGlb(o: {
  file: string;
  groups: Group[];
  bodyOf: (region: string) => string;
  normalsOf: (m: any) => { normals: Float32Array; lines: string[] };
  sharp: any;
  encodePNG: (w: number, h: number, d: Uint8ClampedArray) => Uint8Array;
}): Promise<{ lines: string[]; bytes: number }> {
  const fs = await import("node:fs");
  const lines: string[] = [];
  const bin: Buffer[] = [];
  let binLen = 0;
  const json: any = {
    asset: { version: "2.0", generator: "Agent Art T2b use run" },
    scene: 0,
    scenes: [{ name: "nk9_smg", nodes: [0] }],
    nodes: [{ name: "nk9_smg", children: [] as number[] }],
    meshes: [],
    materials: [],
    textures: [],
    images: [],
    samplers: [
      { magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 },
    ],
    accessors: [],
    bufferViews: [],
    buffers: [],
    extensionsUsed: [] as string[],
  };
  const view = (buf: Buffer, target?: number) => {
    const pad = (4 - (binLen % 4)) % 4;
    if (pad) {
      bin.push(Buffer.alloc(pad));
      binLen += pad;
    }
    json.bufferViews.push({
      buffer: 0,
      byteOffset: binLen,
      byteLength: buf.length,
      ...(target ? { target } : {}),
    });
    bin.push(buf);
    binLen += buf.length;
    return json.bufferViews.length - 1;
  };
  const acc = (
    data: Float32Array | Uint32Array,
    type: string,
    n: number,
    target: number,
    minmax = false,
  ) => {
    const bv = view(
      Buffer.from(data.buffer, data.byteOffset, data.byteLength),
      target,
    );
    const a: any = {
      bufferView: bv,
      componentType: data instanceof Uint32Array ? 5125 : 5126,
      count: n,
      type,
    };
    if (minmax) {
      const w = 3;
      const mn = [Infinity, Infinity, Infinity],
        mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < n; i++)
        for (let k = 0; k < w; k++) {
          mn[k] = Math.min(mn[k]!, data[i * w + k]!);
          mx[k] = Math.max(mx[k]!, data[i * w + k]!);
        }
      a.min = mn;
      a.max = mx;
    }
    json.accessors.push(a);
    return json.accessors.length - 1;
  };
  const image = (png: Uint8Array, name: string) => {
    const bv = view(Buffer.from(png));
    json.images.push({ name, mimeType: "image/png", bufferView: bv });
    json.textures.push({ sampler: 0, source: json.images.length - 1 });
    return json.textures.length - 1;
  };
  const ext = (e: string) => {
    if (!json.extensionsUsed.includes(e)) json.extensionsUsed.push(e);
  };

  // r4: the glass gets its own small map, with an alpha channel. A blended material's alpha also
  // fades its emissive, so r3's glass (alpha 0.28 for the whole pane) showed the lit reticle at a
  // quarter strength. The pane is flat across the bore, so its map is a straight front projection
  // (x across, y up) of the pane, resampled from the baked maps through the pane's rear face (the
  // face the eye sees): the plain pane alpha 0.2, the reticle texels opaque and lit (alpha from the
  // emissive map), so the reticle glows at full strength through clear glass. A crop of the atlas
  // was tried first: the pane's edge strips lie far apart there (a 1864 x 385 crop).
  const glassOf = (g: Group) =>
    g.m.regions.map((_r: any, ri: number) => {
      const k = g.maps.materialOfRegion[ri];
      return k >= 0 && !!g.maps.materials[k].material.glass;
    }) as boolean[];
  type Plane = { x0: number; y0: number; x1: number; y1: number };
  const planes: (Plane | null)[] = o.groups.map((g) => {
    const gr = glassOf(g);
    const P = g.m.positions;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    const nT = g.m.triangles.length / 3;
    for (let t = 0; t < nT; t++) {
      if (!gr[g.m.region[t]]) continue;
      for (let c = 0; c < 3; c++) {
        const v = g.m.triangles[t * 3 + c] * 3;
        x0 = Math.min(x0, P[v]);
        x1 = Math.max(x1, P[v]);
        y0 = Math.min(y0, P[v + 1]);
        y1 = Math.max(y1, P[v + 1]);
      }
    }
    return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
  });
  /** Glass corner UV: the front projection (image row 0 at the top). */
  const planeUV = (pl: Plane, x: number, y: number): [number, number] => [
    (x - pl.x0) / (pl.x1 - pl.x0),
    (pl.y1 - y) / (pl.y1 - pl.y0),
  ];
  const GW = 512;
  const glassImages = async (g: Group, pl: Plane) => {
    const M = g.maps;
    const S = M.size;
    const GH = Math.round((GW * (pl.y1 - pl.y0)) / (pl.x1 - pl.x0));
    const gr = glassOf(g);
    const P = g.m.positions;
    // the pane's large faces looking back at the eye (normal toward -z in the build: the butt)
    const src: number[] = [];
    const nT = g.m.triangles.length / 3;
    for (let t = 0; t < nT; t++) {
      if (!gr[g.m.region[t]]) continue;
      const [a, b, c] = [0, 1, 2].map((k) => g.m.triangles[t * 3 + k] * 3);
      const nz =
        (P[b] - P[a]) * (P[c + 1] - P[a + 1]) -
        (P[b + 1] - P[a + 1]) * (P[c] - P[a]);
      const area = Math.abs(nz);
      const zs = [P[a + 2], P[b + 2], P[c + 2]];
      if (area > 1e-9 && Math.max(...zs) - Math.min(...zs) < 1e-5) src.push(t);
    }
    // both large faces are sampled and the brighter emissive wins (the reticle decal lands on the
    // face its point is on: the final run's first glass map took the rear face only and lost it)
    const back = src;
    const bc = Buffer.alloc(GW * GH * 4);
    const em = Buffer.alloc(GW * GH * 4);
    let hit = 0;
    for (let py = 0; py < GH; py++)
      for (let px = 0; px < GW; px++) {
        const x = pl.x0 + ((px + 0.5) / GW) * (pl.x1 - pl.x0);
        const y = pl.y1 - ((py + 0.5) / GH) * (pl.y1 - pl.y0);
        let s = -1;
        let sE = -1;
        for (const t of back) {
          const [a, b, c] = [0, 1, 2].map((k) => g.m.triangles[t * 3 + k] * 3);
          const d =
            (P[b + 1] - P[c + 1]) * (P[a] - P[c]) +
            (P[c] - P[b]) * (P[a + 1] - P[c + 1]);
          const l1 =
            ((P[b + 1] - P[c + 1]) * (x - P[c]) +
              (P[c] - P[b]) * (y - P[c + 1])) /
            d;
          const l2 =
            ((P[c + 1] - P[a + 1]) * (x - P[c]) +
              (P[a] - P[c]) * (y - P[c + 1])) /
            d;
          const l3 = 1 - l1 - l2;
          if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
          const u =
            l1 * g.uv[t * 6]! + l2 * g.uv[t * 6 + 2]! + l3 * g.uv[t * 6 + 4]!;
          const v =
            l1 * g.uv[t * 6 + 1]! +
            l2 * g.uv[t * 6 + 3]! +
            l3 * g.uv[t * 6 + 5]!;
          const tx = Math.min(S - 1, Math.max(0, Math.floor(u * S)));
          const ty = Math.min(S - 1, Math.max(0, Math.floor(v * S)));
          const si = (ty * S + tx) * 4;
          const ei = M.emissive[si] + M.emissive[si + 1] + M.emissive[si + 2];
          if (ei > sE) {
            sE = ei;
            s = si;
          }
        }
        const d = (py * GW + px) * 4;
        if (s < 0) {
          // outside the rear face (the edge strips map here): the plain tint
          bc.set([185, 238, 240, 51], d);
          em.set([0, 0, 0, 255], d);
          continue;
        }
        hit++;
        const e =
          Math.max(M.emissive[s], M.emissive[s + 1], M.emissive[s + 2]) / 255;
        const lit = Math.min(1, e * 1.6);
        for (let k = 0; k < 3; k++) {
          bc[d + k] = Math.round(
            M.baseColor[s + k] * (1 - lit) + M.emissive[s + k] * lit,
          );
          em[d + k] = M.emissive[s + k];
        }
        bc[d + 3] = Math.round(255 * (0.2 + 0.8 * lit));
        em[d + 3] = 255;
      }
    lines.push(
      `glass map: ${GW} x ${GH} px front projection of the pane (${back.length} face triangles, ${((100 * hit) / (GW * GH)).toFixed(0)} % of the pixels on them), ${(GW / ((pl.x1 - pl.x0) * 1000)).toFixed(1)} px per mm`,
    );
    const enc = async (b: Buffer, alpha: boolean) => {
      let p = o.sharp(b, { raw: { width: GW, height: GH, channels: 4 } });
      if (!alpha) p = p.removeAlpha();
      return new Uint8Array(await p.png({ compressionLevel: 9 }).toBuffer());
    };
    return { bc: await enc(bc, true), em: await enc(em, false) };
  };
  // materials: per map set an opaque one; the glass (map set A) blended
  const matIndex: { opaque: number; glass: number }[] = [];
  let texBytes = 0;
  // PNGs through sharp at the highest deflate level without alpha, every map a 256-colour palette
  // (the normal map undithered; side by side with the full-colour map no difference shows). r1's
  // plain encoder gave 13.6 MB of maps (a 17 MB file); r2 with the normal maps full colour 12.45 MB.
  const PAL = new Set(
    (
      process.env.GLB_PALETTE ??
      "basecolor,occlusion_roughness_metallic,emissive,normal"
    ).split(","),
  );
  const pngOf = async (S: number, d: Uint8ClampedArray, k: string) =>
    new Uint8Array(
      await o
        .sharp(Buffer.from(d.buffer, d.byteOffset, d.byteLength), {
          raw: { width: S, height: S, channels: 4 },
        })
        .removeAlpha()
        .png({
          compressionLevel: 9,
          adaptiveFiltering: true,
          ...(PAL.has(k)
            ? { palette: true, colours: 256, dither: k === "normal" ? 0 : 0.6 }
            : {}),
        })
        .toBuffer(),
    );
  const encoded: Map<string, Uint8Array>[] = [];
  for (const g of o.groups) {
    const M = g.maps;
    const e = new Map<string, Uint8Array>();
    e.set("basecolor", await pngOf(M.size, M.baseColor, "basecolor"));
    e.set(
      "occlusion_roughness_metallic",
      await pngOf(M.size, M.metallicRoughness, "occlusion_roughness_metallic"),
    );
    if (M.normal) e.set("normal", await pngOf(M.size, M.normal, "normal"));
    e.set("emissive", await pngOf(M.size, M.emissive, "emissive"));
    encoded.push(e);
  }
  const glassPng = await Promise.all(
    o.groups.map((g, gi) => (planes[gi] ? glassImages(g, planes[gi]!) : null)),
  );
  o.groups.forEach((g, gi) => {
    const M = g.maps;
    const set = gi === 0 ? "a" : "b";
    const enc = (_d: Uint8ClampedArray, k: string) => {
      const png = encoded[gi]!.get(k)!;
      texBytes += png.length;
      return image(png, `nk9_${set}_${k}`);
    };
    const bc = enc(M.baseColor, "basecolor");
    const mr = enc(M.metallicRoughness, "occlusion_roughness_metallic");
    const nrm = M.normal ? enc(M.normal, "normal") : null;
    const hasE = M.emissive.some(
      (v: number, i: number) => i % 4 !== 3 && v > 0,
    );
    const em = hasE ? enc(M.emissive, "emissive") : null;
    const base = {
      pbrMetallicRoughness: {
        baseColorTexture: { index: bc },
        metallicRoughnessTexture: { index: mr },
        metallicFactor: 1,
        roughnessFactor: 1,
      },
      occlusionTexture: { index: mr, strength: 0.8 },
      ...(nrm !== null ? { normalTexture: { index: nrm } } : {}),
      ...(em !== null
        ? {
            emissiveTexture: { index: em },
            emissiveFactor: [1, 1, 1],
            extensions: {
              KHR_materials_emissive_strength: { emissiveStrength: 2 },
            },
          }
        : {}),
    };
    if (em !== null) ext("KHR_materials_emissive_strength");
    json.materials.push({ name: `nk9_${set}`, ...base });
    const opaque = json.materials.length - 1;
    const gp = glassPng[gi];
    if (gp) {
      texBytes += gp.bc.length + gp.em.length;
      const gbc = image(gp.bc, `nk9_${set}_glass_basecolor_alpha`);
      const gem = image(gp.em, `nk9_${set}_glass_emissive`);
      ext("KHR_materials_emissive_strength");
      json.materials.push({
        name: `nk9_${set}_glass`,
        pbrMetallicRoughness: {
          baseColorTexture: { index: gbc },
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 0,
          roughnessFactor: 0.08,
        },
        emissiveTexture: { index: gem },
        emissiveFactor: [1, 1, 1],
        extensions: {
          KHR_materials_emissive_strength: { emissiveStrength: 3 },
        },
        alphaMode: "BLEND",
        doubleSided: true,
      });
    } else
      json.materials.push({
        name: `nk9_${set}_glass`,
        ...base,
        pbrMetallicRoughness: {
          ...base.pbrMetallicRoughness,
          baseColorFactor: [0.78, 0.96, 0.98, 0.28],
          metallicFactor: 0,
          roughnessFactor: 0.15,
        },
        alphaMode: "BLEND",
        doubleSided: true,
      });
    matIndex.push({ opaque, glass: json.materials.length - 1 });
  });

  // corners into node / material buckets
  const nodeNames = ["body", ...MOVING.map((x) => x.name)];
  const nodeOfBody = new Map<string, number>();
  MOVING.forEach((x, i) => x.bodies.forEach((b) => nodeOfBody.set(b, i + 1)));
  const pivots: V3[] = [[0, 0, 0], ...MOVING.map((x) => toGame(x.pivot))];
  type Bucket = {
    pos: number[];
    nrm: number[];
    tan: number[];
    uv: number[];
    idx: number[];
    key: Map<string, number>;
  };
  const buckets = new Map<string, Bucket>();
  const bucket = (node: number, mat: number) => {
    const k = `${node}/${mat}`;
    let b = buckets.get(k);
    if (!b) {
      b = { pos: [], nrm: [], tan: [], uv: [], idx: [], key: new Map() };
      buckets.set(k, b);
    }
    return b;
  };
  let triCount = 0;
  o.groups.forEach((g, gi) => {
    const m = g.m;
    const M = g.maps;
    const { normals, lines: nl } = o.normalsOf(m);
    lines.push(...nl.map((l) => `map set ${gi === 0 ? "A" : "B"}: ${l}`));
    const axes = uvAxes(m, { uv: g.uv, size: M.size } as never, M.size);
    const glassRegion = m.regions.map((_r: any, ri: number) => {
      const k = M.materialOfRegion[ri];
      return k >= 0 && !!M.materials[k].material.glass;
    });
    const nT = m.triangles.length / 3;
    for (let t = 0; t < nT; t++) {
      const rname = m.regions[m.region[t]].name as string;
      const body = o.bodyOf(rname);
      const glass = glassRegion[m.region[t]];
      const node = glass
        ? nodeNames.indexOf("sight_glass")
        : (nodeOfBody.get(body) ?? 0);
      const mat = glass ? matIndex[gi]!.glass : matIndex[gi]!.opaque;
      const b = bucket(node, mat);
      const piv = pivots[node]!;
      const A = axes.subarray(t * 9, t * 9 + 9);
      for (let c = 0; c < 3; c++) {
        const vi = m.triangles[t * 3 + c];
        const p = toGame(m.positions, vi * 3);
        const nB = [
          normals[t * 9 + c * 3]!,
          normals[t * 9 + c * 3 + 1]!,
          normals[t * 9 + c * 3 + 2]!,
        ];
        const fr = A[6] === 0 && A[8] === 0 ? null : tangentFrame(A, nB);
        let tg: number[];
        if (fr) {
          const c3 = [
            nB[1]! * fr.tg[2] - nB[2]! * fr.tg[1],
            nB[2]! * fr.tg[0] - nB[0]! * fr.tg[2],
            nB[0]! * fr.tg[1] - nB[1]! * fr.tg[0],
          ];
          const w =
            c3[0]! * fr.bt[0] + c3[1]! * fr.bt[1] + c3[2]! * fr.bt[2] >= 0
              ? 1
              : -1;
          tg = [...dirGame(fr.tg), w];
        } else {
          const q = Math.abs(nB[0]!) < 0.9 ? [1, 0, 0] : [0, 1, 0];
          const d = q[0]! * nB[0]! + q[1]! * nB[1]! + q[2]! * nB[2]!;
          const v = [0, 1, 2].map((k) => q[k]! - d * nB[k]!);
          const l = Math.hypot(v[0]!, v[1]!, v[2]!);
          tg = [...dirGame([v[0]! / l, v[1]! / l, v[2]! / l]), 1];
        }
        const n = dirGame(nB);
        let uv = [g.uv[t * 6 + c * 2]!, g.uv[t * 6 + c * 2 + 1]!];
        if (glass && planes[gi])
          uv = planeUV(
            planes[gi]!,
            m.positions[vi * 3],
            m.positions[vi * 3 + 1],
          );
        const P = [p[0] - piv[0], p[1] - piv[1], p[2] - piv[2]];
        const key = [...P, ...n, ...tg, ...uv]
          .map((x) => Math.fround(x))
          .join(",");
        let ix = b.key.get(key);
        if (ix === undefined) {
          ix = b.pos.length / 3;
          b.key.set(key, ix);
          b.pos.push(...P);
          b.nrm.push(...n);
          b.tan.push(...tg);
          b.uv.push(...uv);
        }
        b.idx.push(ix);
      }
      triCount++;
    }
  });

  // nodes: the root (the grip at the origin), one child per part, the empties
  const perNode: string[] = [];
  nodeNames.forEach((name, ni) => {
    const prims: any[] = [];
    let tris = 0,
      verts = 0;
    for (const [k, b] of buckets) {
      const [nn, mm] = k.split("/").map(Number);
      if (nn !== ni || !b.idx.length) continue;
      const nv = b.pos.length / 3;
      prims.push({
        attributes: {
          POSITION: acc(new Float32Array(b.pos), "VEC3", nv, 34962, true),
          NORMAL: acc(new Float32Array(b.nrm), "VEC3", nv, 34962),
          TANGENT: acc(new Float32Array(b.tan), "VEC4", nv, 34962),
          TEXCOORD_0: acc(new Float32Array(b.uv), "VEC2", nv, 34962),
        },
        indices: acc(new Uint32Array(b.idx), "SCALAR", b.idx.length, 34963),
        material: mm,
      });
      tris += b.idx.length / 3;
      verts += nv;
    }
    if (!prims.length) return;
    json.meshes.push({ name, primitives: prims });
    json.nodes.push({
      name,
      mesh: json.meshes.length - 1,
      ...(ni ? { translation: pivots[ni] } : {}),
    });
    json.nodes[0].children.push(json.nodes.length - 1);
    perNode.push(
      `${name} ${tris} triangles ${verts} vertices${ni ? ` at [${pivots[ni]!.map((q) => q.toFixed(4)).join(", ")}] m` : ""}`,
    );
  });
  for (const e of EMPTIES) {
    json.nodes.push({ name: e.name, translation: toGame(e.at) });
    json.nodes[0].children.push(json.nodes.length - 1);
    perNode.push(
      `${e.name} (empty, ${e.why}) at [${toGame(e.at)
        .map((q) => q.toFixed(4))
        .join(", ")}] m`,
    );
  }
  if (!json.extensionsUsed.length) delete json.extensionsUsed;
  const B = Buffer.concat(bin);
  const binPad = Buffer.concat([B, Buffer.alloc((4 - (B.length % 4)) % 4)]);
  json.buffers.push({ byteLength: binPad.length });
  let js = Buffer.from(JSON.stringify(json), "utf8");
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + js.length + 8 + binPad.length, 8);
  const c1 = Buffer.alloc(8);
  c1.writeUInt32LE(js.length, 0);
  c1.writeUInt32LE(0x4e4f534a, 4);
  const c2 = Buffer.alloc(8);
  c2.writeUInt32LE(binPad.length, 0);
  c2.writeUInt32LE(0x004e4942, 4);
  const out = Buffer.concat([head, c1, js, c2, binPad]);
  fs.writeFileSync(o.file, out);
  lines.unshift(
    `glb ${o.file}: ${(out.length / 1e6).toFixed(2)} MB (textures ${(texBytes / 1e6).toFixed(2)} MB), ${triCount} triangles, ${json.materials.length} materials, ${json.images.length} images; origin at the grip (gun frame u 190, v -47 mm), -Z forward, +Y up, +X the gun's right, metres`,
    `nodes: ${perNode.join("; ")}`,
  );
  return { lines, bytes: out.length };
}

/** Load the file back: the toolset's reader (structure, facts) and the game facts (names, axes). */
export function readBack(bytes: Uint8Array): { lines: string[]; ok: boolean } {
  const r = readGlb(bytes);
  const j = r.json as any;
  const names = (j.nodes ?? []).map((n: any) => n.name);
  const want = [
    "nk9_smg",
    "body",
    "drum",
    "bolt",
    "trigger",
    "sight_glass",
    "muzzle",
    "eject",
  ];
  const missing = want.filter((n) => !names.includes(n));
  const node = (n: string) => j.nodes.find((x: any) => x.name === n);
  const mz = node("muzzle")?.translation ?? [0, 0, 0];
  const ej = node("eject")?.translation ?? [0, 0, 0];
  // the root's box from the POSITION bounds plus node translations
  const mn = [Infinity, Infinity, Infinity],
    mx = [-Infinity, -Infinity, -Infinity];
  for (const n of j.nodes)
    if (n.mesh !== undefined)
      for (const p of j.meshes[n.mesh].primitives) {
        const a = j.accessors[p.attributes.POSITION];
        const t = n.translation ?? [0, 0, 0];
        for (let k = 0; k < 3; k++) {
          mn[k] = Math.min(mn[k]!, a.min[k] + t[k]);
          mx[k] = Math.max(mx[k]!, a.max[k] + t[k]);
        }
      }
  const blend = (j.materials ?? [])
    .filter((m: any) => m.alphaMode === "BLEND")
    .map((m: any) => m.name);
  const emis = (j.materials ?? [])
    .filter((m: any) => m.emissiveTexture)
    .map((m: any) => m.name);
  const ok = !missing.length && mz[2] < 0 && !r.problems.length;
  return {
    ok,
    lines: [
      `loaded back: ${r.problems.length ? `PROBLEMS ${r.problems.join("; ")}` : "no structural problems"}`,
      `  ${r.reply.split("\n").slice(0, 6).join("\n  ")}`,
      `  nodes: ${names.join(", ")}${missing.length ? `; MISSING ${missing.join(", ")}` : ""}`,
      `  box x ${mn[0]!.toFixed(3)} to ${mx[0]!.toFixed(3)}, y ${mn[1]!.toFixed(3)} to ${mx[1]!.toFixed(3)}, z ${mn[2]!.toFixed(3)} to ${mx[2]!.toFixed(3)} m; muzzle at z ${mz[2].toFixed(3)} (forward is -Z: ${mz[2] < 0 ? "yes" : "NO"}), eject at x ${ej[0].toFixed(3)} (the gun's right is +X: ${ej[0] > 0 ? "yes" : "NO"})`,
      `  blended materials: ${blend.join(", ") || "none"}; emissive maps on: ${emis.join(", ") || "none"}`,
    ],
  };
}
