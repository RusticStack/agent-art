// P2.36b (from P2.33g's part.ts): an environment per camera (ENVS, JSON { side, ob1, ob2 }, the
// sheet's `environment`), fit numbers (FITS, JSON { side|ob1|ob2: [{ name, region, box }] }, printed
// and written beside the sheet), and a "before" column cut from BEFORE (a sheet of the same boxes,
// its textured column), so a row is picture | before | textured | clay with detail.
// P2.33g (from P2.33a's part.ts; BOX=<key> picks the crop boxes, default the part, and OUT=<name>
// the sheet folder): one part of the compact weapon built alone, textured and
// drawn through the three pictures' cameras, round after round. The part's own bodies are soft
// craft bodies (rails, tubes) stated in metres in their own frames and moved into the weapon's
// frame at the mesh level (as P2.32's grip.ts); the neighbours it touches are cut from P2.32's
// whole build as plain context (their own group, unwrapped and baked once, kept in the store).
//
//   node docs/plans/3d-replan/handover/P2.33g/part.ts <list.json> <part> <round>
//
// part: "grip" or "frame" (the statements are in grip.ts and frame.ts beside this file).
// list.json (private, outside the repository): { store, out, side, ob1, ob2, whole, context_<part>,
// box: { <part>: { side, ob1, ob2 } } } (picture px boxes [x, y, w, h]).
// Writes <out>/<part>/<round>.png: a row per camera (side, first and second oblique), picture |
// textured | clay with the normal map.
// Env: MAP (the part's map, default 2048), RAYS (occlusion rays, default 12), EXPO (default 1.5),
// CROPH (crop height drawn, default 600), NOCTX (no context), DETAIL (bake the detailed build of
// the part onto its plain one).
import fs from "node:fs";
import path from "node:path";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { Studio } = await import(S("look/sheet.ts"));
const { decode } = await import(S("backends/picture.ts"));
const D = await import(S("ref/depth.ts"));
const { texturedMesh } = await import(S("surface/look.ts"));
const { lookCameraOf } = await import(S("surface/guide.ts"));
const { bodyOf } = await import(S("surface/select.ts"));
const St = await import(S("surface/statements.ts"));
const { hardDoc } = await import(
  new URL("test/3d/surface/solids.ts", root).href
);
const { encodePNG } = await import(new URL("src/base/png.js", root).href);
const { createRequire } = await import("node:module");
const sharp = createRequire(import.meta.url)("sharp");

const [listFile, partName = "grip", round = "r1"] = process.argv.slice(2);
const list = JSON.parse(fs.readFileSync(listFile!, "utf8"));
const env = process.env;
const now = () => performance.now();
const secs = (t0: number) => +((now() - t0) / 1000).toFixed(1);
const T0 = now();

export type RM = {
  positions: Float64Array;
  triangles: Uint32Array;
  region: Uint32Array;
  regions: { name: string }[];
  hardEdges: Uint32Array;
};

// the side picture's scale and origin (the tracing state's)
const mpp = 0.0003259452411994785;
const O: [number, number] = [778, 260];
const px = (x: number, y: number, X = 0): [number, number, number] => [
  X,
  -(y - O[1]) * mpp,
  -(x - O[0]) * mpp,
];

const P = await import(new URL(`./${partName}.ts`, import.meta.url).href);
const spec = P.statements(round);

// ---------------------------------------------------------------- the context (cut once, kept)
/** Only the given triangles; vertices compacted (so a group's cache key holds only its own). */
const compact = (m: RM, keep: (t: number) => boolean): RM => {
  const map = new Map<number, number>();
  const pos: number[] = [],
    tris: number[] = [],
    reg: number[] = [];
  for (let t = 0; t < m.region.length; t++) {
    if (!keep(t)) continue;
    for (let k = 0; k < 3; k++) {
      const v = m.triangles[t * 3 + k]!;
      let n = map.get(v);
      if (n === undefined) {
        n = pos.length / 3;
        map.set(v, n);
        pos.push(
          m.positions[v * 3]!,
          m.positions[v * 3 + 1]!,
          m.positions[v * 3 + 2]!,
        );
      }
      tris.push(n);
    }
    reg.push(m.region[t]!);
  }
  const he: number[] = [];
  for (let i = 0; i < m.hardEdges.length; i += 2) {
    const a = map.get(m.hardEdges[i]!),
      b = map.get(m.hardEdges[i + 1]!);
    if (a !== undefined && b !== undefined) he.push(a, b);
  }
  return {
    positions: new Float64Array(pos),
    triangles: new Uint32Array(tris),
    region: new Uint32Array(reg),
    regions: m.regions,
    hardEdges: new Uint32Array(he),
  };
};
const inPoly = (p: [number, number], poly: [number, number][]) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!,
      [xj, yj] = poly[j]!;
    if (
      yi > p[1] !== yj > p[1] &&
      p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi
    )
      c = !c;
  }
  return c;
};
const ctxFile = list[`context_${partName}`] as string;
let context: RM | null = null;
if (!env.NOCTX) {
  if (!fs.existsSync(ctxFile)) {
    const t = now();
    const j = JSON.parse(
      fs.readFileSync(path.join(list.whole, "weapon.json"), "utf8"),
    );
    const ops = JSON.parse(
      fs.readFileSync(path.join(list.whole, "recipe.json"), "utf8"),
    );
    const w: RM = {
      positions: new Float64Array(j.positions),
      triangles: new Uint32Array(j.triangles),
      region: new Uint32Array(j.region),
      regions: j.regions,
      hardEdges: new Uint32Array(j.hardEdges ?? []),
    };
    const doc = hardDoc(
      "weapon",
      ops.map((o: any) => [o.id, o.kind, o.stage, o.params, o.inputs]),
    );
    const own = St.surfaceParts(doc, w as never).strips.owners;
    const C = P.context as {
      bodies: string[];
      dropOps: string[];
      box: [number, number, number, number];
      cut: { bodies: string[]; poly: [number, number][] }[];
    };
    const bodies = new Set(C.bodies);
    const dropOps = new Set(C.dropOps);
    const [bx, by, bw, bh] = C.box;
    const keep = (t: number) => {
      const name = w.regions[w.region[t]!]!.name;
      const b = bodyOf(name, own);
      if (!bodies.has(b)) return false;
      if (dropOps.has(name.split(":")[0]!.replace(/\.\d+$/, ""))) return false;
      let cx = 0,
        cy = 0;
      for (let k = 0; k < 3; k++) {
        const v = w.triangles[t * 3 + k]! * 3;
        cx += w.positions[v + 2]!;
        cy += w.positions[v + 1]!;
      }
      const p: [number, number] = [O[0] - cx / 3 / mpp, O[1] - cy / 3 / mpp];
      if (p[0] < bx || p[0] > bx + bw || p[1] < by || p[1] > by + bh)
        return false;
      // ALLIN=1: every corner inside the box (a long triangle reaching out of the picture makes
      // the sheet frame the model to its bounds, off the picture's framing)
      if (env.ALLIN)
        for (let k = 0; k < 3; k++) {
          const v = w.triangles[t * 3 + k]! * 3;
          const q = [
            O[0] - w.positions[v + 2]! / mpp,
            O[1] - w.positions[v + 1]! / mpp,
          ];
          if (q[0]! < bx || q[0]! > bx + bw || q[1]! < by || q[1]! > by + bh)
            return false;
        }
      for (const c of C.cut)
        if (c.bodies.includes(b) && inPoly(p, c.poly)) return false;
      return true;
    };
    const c = compact(w, keep);
    fs.writeFileSync(
      ctxFile,
      JSON.stringify({
        positions: [...c.positions],
        triangles: [...c.triangles],
        region: [...c.region],
        regions: c.regions,
        hardEdges: [...c.hardEdges],
      }),
    );
    console.log(`context cut: ${c.region.length} triangles, ${secs(t)} s`);
  }
  const j = JSON.parse(fs.readFileSync(ctxFile, "utf8"));
  context = {
    positions: new Float64Array(j.positions),
    triangles: new Uint32Array(j.triangles),
    region: new Uint32Array(j.region),
    regions: j.regions,
    hardEdges: new Uint32Array(j.hardEdges),
  };
}

// ---------------------------------------------------------------- the part (soft bodies, placed)
const tB = now();
const built = await P.build(spec, { mpp, O, px });
const part: RM = built.mesh;
console.log(
  `part ${partName} ${round}: ${part.region.length} triangles, ${built.plain ? `plain ${built.plain.region.length}, ` : ""}build ${secs(tB)} s`,
);
for (const l of built.report as string[]) console.log(`  ${l.slice(0, 400)}`);

// ---------------------------------------------------------------- evaluate per group
const sidePic = await decode(list.side);
const groups: {
  mesh: RM;
  high: RM | null;
  assign: any[];
  layers: any[];
  size: number;
}[] = [
  {
    mesh: built.plain ?? part,
    high: built.plain ? part : null,
    assign: spec.assign,
    layers: spec.layers,
    size: Number(env.MAP ?? 2048),
  },
];
if (context)
  groups.push({
    mesh: context,
    high: null,
    assign: P.contextAssign,
    layers: P.contextLayers,
    size: Number(env.MAP ?? 2048),
  });
const res: any[] = [];
const tE = now();
for (const [g, G] of groups.entries()) {
  // P2.33g: the part group carries the hard statements its detail names (setDetail checks them)
  const ops = g === 0 && built.ops ? built.ops : [];
  let doc: any = {
    ...hardDoc(
      `${partName}_${g}`,
      ops.map((o: any) => [o.id, o.kind, o.stage, o.params, o.inputs]),
    ),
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
    { size: G.size, maxSize: G.size },
    { occlusion: { rays: Number(env.RAYS ?? 12) } },
  ).doc;
  doc = St.assign(doc, G.assign as never, P.materials).doc;
  if (G.high) {
    doc = St.setDetail(doc, {
      features: built.detail ?? [],
      cage_mm: Number(env.CAGE ?? 2),
      occlusion: { rays: Number(env.RAYS ?? 12) },
    }).doc;
    doc = St.addLayers(doc, [
      { id: "detail", kind: "baked", baked: { normal: true, occlusion: 1 } },
    ] as never).doc;
  }
  if (G.layers.length) doc = St.addLayers(doc, G.layers as never).doc;
  const cache = new St.SurfaceCache({ disk: path.join(list.store, "surface") });
  const t = now();
  const r = St.evaluateSurface(
    doc,
    G.mesh as never,
    {
      origin_px: { side: O },
      ...(G.high ? { high: G.high as never } : {}),
    } as never,
    cache,
  );
  console.log(
    `group ${g}: ${G.mesh.region.length} triangles${G.high ? `, detailed ${G.high.region.length}` : ""}; map ${r.maps.size} px at ${(r.layout.density / 1000).toFixed(2)} per mm; evaluate ${secs(t)} s`,
  );
  console.log(
    r.reply
      .split("\n")
      .slice(0, Number(env.REPLY ?? 10))
      .map((l: string) => `  ${l.slice(0, 500)}`)
      .join("\n"),
  );
  res.push({ r, mesh: G.mesh });
}
console.log(`evaluate ${secs(tE)} s`);

// ---------------------------------------------------------------- one texture (maps side by side in a square)
const cells = res.length <= 1 ? 1 : 2;
const MS = Math.max(...res.map((x) => x.r.maps.size as number));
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
  regions: { name: string }[] = [],
  mats: any[] = [];
const morL: number[] = [];
res.forEach(({ r, mesh }, g) => {
  const v0 = allPos.length / 3,
    r0 = regions.length;
  for (const p of mesh.positions) allPos.push(p);
  for (const t of mesh.triangles) allTris.push(t + v0);
  for (const x of mesh.region) allReg.push(x + r0);
  regions.push(...mesh.regions);
  const ms = r.maps.size as number;
  const uv = r.layout.uv as Float32Array;
  for (let i = 0; i < uv.length; i += 2)
    allUV.push(
      ((uv[i]! * ms) / MS + g) / cells,
      (uv[i + 1]! * ms) / MS / cells,
    );
  const off = mats.length;
  mats.push(...r.maps.materials);
  for (let ri = 0; ri < mesh.regions.length; ri++) {
    const k = r.maps.materialOfRegion[ri];
    morL[r0 + ri] = k >= 0 ? k + off : -1;
  }
});
const whole: RM = {
  positions: new Float64Array(allPos),
  triangles: new Uint32Array(allTris),
  region: new Uint32Array(allReg),
  regions,
  hardEdges: new Uint32Array(),
};
const tm = texturedMesh(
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
);

// ---------------------------------------------------------------- cameras (P2.31's pairs)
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
  const f = path.join(list.store, `${nm}-rgba.png`);
  const p = await decode(file);
  if (!fs.existsSync(f)) {
    const d = new Uint8ClampedArray(p.width * p.height * 4);
    for (let i = 0; i < p.width * p.height; i++) {
      for (let c = 0; c < 3; c++)
        d[i * 4 + c] = p.data[i * p.channels + Math.min(c, p.channels - 1)];
      d[i * 4 + 3] = 255;
    }
    fs.writeFileSync(f, encodePNG(p.width, p.height, d));
  }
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
  ...(env.SURR ? { surround: env.SURR } : {}),
};
const ENVS = JSON.parse(env.ENVS ?? "{}");
const FITS = JSON.parse(env.FITS ?? "{}");
const envOf = (k: string) =>
  ENVS[k]
    ? {
        environment: ENVS[k],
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

// ---------------------------------------------------------------- the round sheet
const studio = new Studio();
const tS = now();
const CH = Number(env.CROPH ?? 600);
const boxes = list.box[env.BOX ?? partName] as Record<string, number[]>;
const rows: Buffer[][] = [];
const outDir = path.join(list.out, env.OUT ?? partName);
fs.mkdirSync(outDir, { recursive: true });
for (const k of ["side", "ob1", "ob2"] as const) {
  const cam = k === "side" ? null : cams[k];
  const reference = cam
    ? { file: cam.file, view: cam.view, overlay: false }
    : { file: list.side, view: "left", mpp, origin: O, overlay: false };
  const W = cam ? cam.W : sidePic.width;
  const c = boxes[k]!;
  const common = {
    tile: Number(env.TILE ?? 2400),
    edges: false,
    light: { key: keys[k], space: "world" },
    views: [],
    reference,
    ...look,
  };
  const s = await studio.sheet(tm, {
    mode: "textured",
    ...common,
    ...envOf(k),
  } as never);
  for (const f of ((s as any).fit ?? []) as any[])
    fitLog.push(`${k}: ${f.text}`);
  const cl = await studio.sheet(tm, {
    mode: "clay",
    detail: true,
    ...common,
  } as never);
  const cut = (png: Uint8Array, ti: any) => {
    const f = ti.w / W;
    return sharp(Buffer.from(png))
      .extract({
        left: ti.x + Math.round(c[0]! * f),
        top: ti.y + Math.round(c[1]! * f),
        width: Math.round(c[2]! * f),
        height: Math.round(c[3]! * f),
      })
      .resize({ height: CH })
      .png()
      .toBuffer();
  };
  const t1 = (s as any).tiles,
    t2 = (cl as any).tiles;
  // the before column: the same box's textured tile of an earlier sheet (column 1, row by camera)
  const before = env.BEFORE
    ? await (async () => {
        const r = ["side", "ob1", "ob2"].indexOf(k);
        const w = Math.round((c[2]! / c[3]!) * CH);
        return sharp(env.BEFORE!)
          .extract({ left: w + 6, top: r * (CH + 6), width: w, height: CH })
          .png()
          .toBuffer();
      })()
    : null;
  rows.push([
    await cut(s.png, t1[0]),
    ...(before ? [before] : []),
    await cut(s.png, t1[t1.length > 1 ? 1 : 0]),
    await cut(cl.png, t2[t2.length > 1 ? 1 : 0]),
  ]);
}
await studio.close();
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
  y += CH + 6;
}
const f = path.join(outDir, `${round}.png`);
for (const l of fitLog) console.log(`fit ${l.slice(0, 600)}`);
if (fitLog.length)
  fs.writeFileSync(
    path.join(outDir, `${round}-fit.txt`),
    fitLog.join("\n") + "\n",
  );
await sharp({
  create: { width: Wd, height: y, channels: 3, background: "#101010" },
})
  .composite(comp)
  .png()
  .toFile(f);
console.log(`sheets ${secs(tS)} s: ${f}`);
console.log(`round ${round}: ${secs(T0)} s`);
process.exit(0);
