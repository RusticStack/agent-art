// T1b use run (not product code): the NK-9's look, from P2.34's look.ts. One set of materials
// assigned by body and face, layers (edge wear, edge lines, patterns, decals with invented text),
// the detailed build baked onto the plain one, one unwrap in one map. Sheets: target | textured |
// clay with the normal map through the target's four views (side, top, front, three-quarter) at the
// target's own scale (2 px per mm); eight turntable views; a hero; close-ups; the .glb.
//
//   node docs/plans/3d-replan/handover/T1b/look.ts <build dir> <out dir> clay|pass
//
// <build dir> holds high/ (and plain/). The target views are read from DESIGN (default
// C:/dev-overflow/claude-tmp/T1b/design). Env: MAP (default 2048), RAYS, EXPO, ENV (surround for the
// hero, default dark-room), PLAIN (detail statements baked), CAGE, FINAL=1 (hero, turntable,
// close-ups, glb), MATS / ASSIGN (JSON overrides).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { Studio } = await import(S("look/sheet.ts"));
const { texturedMesh } = await import(S("surface/look.ts"));
const { bodyOf } = await import(S("surface/select.ts"));
const St = await import(S("surface/statements.ts"));
const { fromRegionMesh } = await import(S("look/mesh.ts"));
const { hardDoc } = await import(
  new URL("test/3d/surface/solids.ts", root).href
);
const { writeGLB } = await import(new URL("src/glb.js", root).href);
const { validateGLB } = await import(new URL("src/gltfvalidate.js", root).href);
const sharp = createRequire(import.meta.url)("sharp");

const [buildDir, outDir, stage = "pass"] = process.argv.slice(2);
const env = process.env;
const DESIGN = env.DESIGN ?? "C:/dev-overflow/claude-tmp/T1b/design";
fs.mkdirSync(outDir!, { recursive: true });
const now = () => performance.now();
const secs = (t0: number) => +((now() - t0) / 1000).toFixed(1);
const times: Record<string, number> = {};
const T0 = now();

// ---------------------------------------------------------------- materials (one set)
const materials: Record<string, any> = {
  bone: { colour: "#d6cfbd", roughness: 0.55, metallic: 0 },
  graphite: { colour: "#3a3e45", roughness: 0.38, metallic: 0.7 },
  polymer: { colour: "#1d2024", roughness: 0.62, metallic: 0 },
  orange: { colour: "#ff5418", roughness: 0.45, metallic: 0 },
  steel: { colour: "#b3b8bd", roughness: 0.22, metallic: 1 },
  steel_dark: { colour: "#5a5f65", roughness: 0.3, metallic: 1 },
  rubber: { colour: "#141516", roughness: 0.9, metallic: 0 },
  cyan: {
    colour: "#16d6c8",
    roughness: 0.3,
    metallic: 0,
    emissive: "#16e0d0",
    emissiveStrength: 1.5,
  },
  glass: {
    colour: "#9fe8ee",
    roughness: 0.05,
    metallic: 0,
    glass: { transmission: 0.85, ior: 1.5, thickness: 0.0015, tint: "#8fe0e8" },
  },
  socket: { colour: "#0c0d0e", roughness: 0.6, metallic: 0.4 },
  ...JSON.parse(env.MATS ?? "{}"),
};
const assign: any[] = [
  { id: "a_all", material: "polymer", name: ["*"] },
  {
    id: "a_bone",
    material: "bone",
    body: ["handguard", "plate", "sight_rear", "cheek"],
  },
  {
    id: "a_graphite",
    material: "graphite",
    body: [
      "receiver",
      "rail",
      "sup",
      "drum",
      "feed",
      "hinge",
      "sight_base",
      "sight_spine",
      "sight_frame",
    ],
  },
  {
    id: "a_steel",
    material: "steel",
    body: ["barrel", "bolt", "drum_hub", "bolt_lugs"],
  },
  {
    id: "a_orange",
    material: "orange",
    body: [
      "trigger",
      "charging",
      "selector",
      "magrel",
      "drum_bezel",
      "drum_key",
      "hinge_pin",
    ],
  },
  { id: "a_sup_ring", material: "orange", name: ["sup:seg3.*"] },
  { id: "a_sup_collar", material: "steel", name: ["sup:seg0.*", "sup:seg1.*"] },
  {
    id: "a_sup_grooves",
    material: "steel_dark",
    name: [
      "sup:seg5.*",
      "sup:seg7.*",
      "sup:seg9.*",
      "sup:seg11.*",
      "sup:seg13.*",
      "sup:seg15.*",
    ],
  },
  { id: "a_rubber", material: "rubber", body: ["buttpad", "grip_panel"] },
  { id: "a_grip_panel", material: "rubber", name: ["grip:panel_*"] },
  { id: "a_cyan", material: "cyan", body: ["sight_led", "drum_win"] },
  { id: "a_glass", material: "glass", name: ["sight_glass:*"] },
  {
    id: "a_sock",
    material: "socket",
    name: ["*_win:*", "*_win_p:*", "*:groove*", "*_seat.*", "drum_face:*"],
  },
  ...JSON.parse(env.ASSIGN ?? "[]"),
];

// ---------------------------------------------------------------- meshes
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
const high = load(path.join(buildDir!, "high"));
const plainDir = path.join(buildDir!, "plain");
const plain = fs.existsSync(path.join(plainDir, "weapon.json"))
  ? load(plainDir)
  : null;
const low = plain ?? high;
const docLow = docOf(low.ops);
const owners = St.surfaceParts(docLow, low.mesh as never).strips.owners;
times.load = secs(T0);
console.log(
  `plain ${low.mesh.region.length} triangles, detailed ${high.mesh.region.length}`,
);

// ---------------------------------------------------------------- views and sheets
const studio = new Studio();
const MPP = 0.0005; // the target's 2 px per mm
const VIEWS = [
  { key: "side", view: "left" },
  { key: "top", view: { az: 90, el: 90, name: "top" } },
  { key: "front", view: "front" },
  { key: "ob", view: { az: 57, el: 24, name: "ob" } },
] as const;
const look = { exposure: Number(env.EXPO ?? 1.2) };
const BG = "#5c6066";
/** One orthographic view at the target's scale, trimmed to the model. */
const shot = async (m: any, v: any, opts: object) => {
  const s = await studio.sheet(m, {
    tile: 1700,
    edges: false,
    views: [v],
    scale: MPP,
    light: { key: [0.45, 0.8, 0.4], space: "world" },
    ...look,
    ...opts,
  } as never);
  const line = String((s as any).line ?? "");
  if (env.DEBUG) {
    fs.writeFileSync(
      path.join(outDir!, `raw-${(v as any).name ?? v}.png`),
      Buffer.from(s.png),
    );
    console.log(JSON.stringify((s as any).tiles), line.slice(0, 300));
  }
  const ti = (s as any).tiles[0];
  const cut = await sharp(Buffer.from(s.png))
    .extract({ left: ti.x, top: ti.y, width: ti.w, height: ti.h })
    .png()
    .toBuffer();
  const png = await sharp(cut)
    .trim({ threshold: 10 })
    .extend({ top: 10, bottom: 10, left: 10, right: 10, background: "#4c6a88" })
    .png()
    .toBuffer();
  return { png, line };
};
const H = 520;
const row = async (panels: Buffer[], h: number) => {
  // native size (every panel at the target's 2 px per mm); h is the least row height
  const rs = panels;
  h = Math.max(
    h,
    ...(await Promise.all(
      rs.map(async (b) => (await sharp(b).metadata()).height as number),
    )),
  );
  const ws = await Promise.all(
    rs.map(async (b) => (await sharp(b).metadata()).width as number),
  );
  let x = 0;
  const comp = rs.map((b, i) => {
    const e = { input: b, left: x, top: 0 };
    x += ws[i]! + 8;
    return e;
  });
  return sharp({ create: { width: x, height: h, channels: 3, background: BG } })
    .composite(comp)
    .png()
    .toBuffer();
};
const stack = async (rows: Buffer[], file: string) => {
  const ms = await Promise.all(rows.map((b) => sharp(b).metadata()));
  const Wd = Math.max(...ms.map((m: any) => m.width));
  let y = 0;
  const comp = rows.map((b, i) => {
    const e = { input: b, left: 0, top: y };
    y += (ms[i] as any).height + 8;
    return e;
  });
  await sharp({
    create: { width: Wd, height: y, channels: 3, background: "#202226" },
  })
    .composite(comp)
    .png()
    .toFile(file);
};
const target = async (k: string) =>
  sharp(path.join(DESIGN, `target-${k}.png`))
    .trim({ threshold: 12 })
    .png()
    .toBuffer();

if (stage === "clay") {
  const clay = fromRegionMesh(low.mesh as never, "clay");
  const rows: Buffer[] = [];
  for (const { key, view } of VIEWS) {
    const r = await shot(clay, view, { mode: "clay" });
    rows.push(await row([await target(key), r.png], 0));
  }
  const f = path.join(outDir!, "clay.png");
  await stack(rows, f);
  console.log(
    `${f}: rows side / top / front / three-quarter: target | clay; ${secs(T0)} s`,
  );
  await studio.close();
  process.exit(0);
}

// ---------------------------------------------------------------- the surface (one map)
const tEval = now();
let doc: any = docOf((plain ? high : low).ops);
doc = St.setUnwrap(
  doc,
  { size: Number(env.MAP ?? 2048), maxSize: Number(env.MAP ?? 2048) },
  { occlusion: { rays: Number(env.RAYS ?? 12) } },
).doc;
const present = new Set<string>();
for (const r of low.mesh.regions) {
  present.add(bodyOf(r.name, owners));
}
const hasName = (pat: string) => {
  const re = new RegExp(
    `^${pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`,
  );
  return low.mesh.regions.some((r) => re.test(r.name));
};
const groupAssign = assign
  .map((a: any) => {
    const b = { ...a };
    if (b.body) {
      b.body = b.body.filter((x: string) => present.has(x));
      if (!b.body.length) return null;
    }
    if (b.name) {
      b.name = b.name.filter((p: string) => p === "*" || hasName(p));
      if (!b.name.length) return null;
    }
    return b;
  })
  .filter(Boolean);
doc = St.assign(doc, groupAssign as never, materials).doc;
if (plain) {
  doc = St.setDetail(doc, {
    features: (env.PLAIN ?? "").split(",").filter(Boolean),
    cage_mm: Number(env.CAGE ?? 3),
    occlusion: { rays: Number(env.RAYS ?? 12) },
  }).doc;
  doc = St.addLayers(doc, [
    { id: "detail", kind: "baked", baked: { normal: true, occlusion: 1 } },
  ] as never).doc;
}
const soft = new Set(["buttpad", "grip_panel", "sight_glass"]);
const hardBodies = [...present].filter((b) => !soft.has(b));
const decals = JSON.parse(
  fs.readFileSync(new URL("./decals.json", import.meta.url), "utf8"),
).filter((d: any) => {
  const fs2 = d.decal.faces ?? [d.decal.face];
  return fs2.some((f: string) => hasName(f) || hasName(f + "#*"));
});
// a decal listed on several faces is placed once per face; take the one face its point lies on
// (the listed face whose triangle is nearest the point)
for (const d of decals) {
  const p = d.decal.at?.point;
  if (!d.decal.faces || !p) continue;
  const want = new Set<string>(d.decal.faces);
  const Pm = low.mesh.positions;
  let best = Infinity,
    name = "";
  for (let t = 0; t < low.mesh.region.length; t++) {
    const n = low.mesh.regions[low.mesh.region[t]!]!.name;
    if (!want.has(n)) continue;
    let dd = 0;
    for (let c = 0; c < 3; c++) {
      let q = 0;
      for (let k = 0; k < 3; k++)
        q += Pm[low.mesh.triangles[t * 3 + k]! * 3 + c]!;
      dd += (q / 3 - p[c]) ** 2;
    }
    if (dd < best) {
      best = dd;
      name = n;
    }
  }
  if (name) {
    delete d.decal.faces;
    d.decal.face = name;
  }
}
const layers: any[] = [
  // light edge wear: convex and open edges, bright bare metal through the paint
  {
    id: "edge_wear",
    kind: "fill",
    on: { body: hardBodies },
    mask: [
      { curvature: [0.78, 1], soft: 0.08 },
      { occlusion: [0.85, 1], soft: 0.1 },
    ],
    colour: "#a8adb2",
    roughness: 0.3,
    metallic: 0.85,
    opacity: Number(env.WEAR ?? 0.28),
  },
  {
    id: "lines",
    kind: "edges",
    edges: {
      convex: { width_mm: 0.5, strength: 0.12 },
      concave: { width_mm: 0.6, strength: 0.45 },
    },
  },
  {
    id: "worn",
    kind: "wear",
    on: { body: hardBodies },
    wear: {
      strength: 0.18,
      scuffs: { width_mm: 0.8, scale_mm: 3 },
      smudges: { scale_mm: 40 },
    },
  },
  // the grip's stipple and the butt pad's grain
  {
    id: "k_grip",
    kind: "pattern",
    on: {
      name: ["grip:panel_*", "grip:panel_floor*", "grip_panel:*"].filter(
        hasName,
      ),
    },
    colour: "#18191b",
    roughness: 0.92,
    pattern: {
      type: "knurl",
      scale_mm: 1.6,
      depth_mm: 0.3,
      colour2: "#0a0b0c",
      along: { direction: [0, 1, 0] },
    },
  },
  {
    id: "k_pad",
    kind: "pattern",
    on: { body: ["buttpad"].filter((b) => present.has(b)) },
    colour: "#161718",
    roughness: 0.92,
    pattern: {
      type: "knurl",
      scale_mm: 2.2,
      depth_mm: 0.4,
      colour2: "#0a0b0c",
      along: { direction: [0, 1, 0] },
    },
  },
  ...decals,
].filter(
  (l) => (!l.on?.name || l.on.name.length) && (!l.on?.body || l.on.body.length),
);
doc = St.addLayers(doc, layers as never).doc;
const cache = new St.SurfaceCache({
  disk: path.join(outDir!, "..", "surface-store"),
});
const r = St.evaluateSurface(
  doc,
  low.mesh as never,
  { ...(plain ? { high: high.mesh as never } : {}) } as never,
  cache,
);
times.surface = secs(tEval);
console.log(
  `surface: map ${r.maps.size} px at ${(r.layout.density / 1000).toFixed(2)} texels per mm; ${times.surface} s`,
);
console.log(
  r.reply
    .split("\n")
    .slice(0, Number(env.REPLY ?? 40))
    .map((l: string) => `  ${l.slice(0, 600)}`)
    .join("\n"),
);
const tm = texturedMesh(low.mesh as never, r.layout, r.maps, {
  occlusion: Number(env.OCC ?? 0.6),
});

// ---------------------------------------------------------------- the four views
const tS = now();
const rows: Buffer[] = [];
const singles: Record<string, Buffer> = {};
for (const { key, view } of VIEWS) {
  const a = await shot(tm, view, {
    mode: "textured",
    environment: env.SHEET_ENV ?? "bench",
  });
  const c = await shot(tm, view, { mode: "clay", detail: true });
  if (key === "side") console.log(`  sheet: ${a.line.slice(0, 700)}`);
  singles[key] = a.png;
  rows.push(await row([await target(key), a.png, c.png], 0));
}
const sheetFile = path.join(outDir!, "sheet.png");
await stack(rows, sheetFile);
times.sheets = secs(tS);
console.log(
  `${sheetFile}: rows side / top / front / three-quarter: target | textured | clay with detail`,
);

if (env.FINAL) {
  // eight turntable views
  const t = now();
  const views = [0, 45, 90, 135, 180, 225, 270, 315].map((az) => ({
    az,
    el: 18,
    name: `az${az}`,
  }));
  const s = await studio.sheet(tm, {
    mode: "textured",
    tile: 900,
    columns: 4,
    edges: false,
    views,
    environment: env.ENV ?? "bench",
    ...look,
  } as never);
  fs.writeFileSync(path.join(outDir!, "views.png"), Buffer.from(s.png));
  times.turntable = secs(t);
  const B = (
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    x0 = -0.03,
    x1 = 0.03,
  ) => [
    [x0, v0 / 1000, -u1 / 1000],
    [x1, v1 / 1000, -u0 / 1000],
  ];
  // the hero: one large three-quarter, perspective
  const th = now();
  const hero = await studio.sheet(tm, {
    mode: "textured",
    tile: 2200,
    edges: false,
    views: [{ name: "hero", camera: { fov: 30, az: 52, el: 16, distance: 1 } }],
    close: { box: B(-190, -142, 476, 80), pad: 0.01 },
    environment: env.ENV ?? "dark-room",
    ...look,
    look: { backdrop: "#17191c", ground: "#202226" },
    exposure: Number(env.HERO_EXPO ?? 1.4),
  } as never);
  fs.writeFileSync(path.join(outDir!, "hero.png"), Buffer.from(hero.png));
  console.log(`  hero: ${String((hero as any).line ?? "").slice(0, 400)}`);
  times.hero = secs(th);
  // close-ups: six boxes (world metres)
  const tc = now();
  const closes: [string, any, any][] = [
    ["holo sight", B(126, 26, 212, 82), { az: 50, el: 22 }],
    ["drum face", B(18, -142, 120, -44, 0, 0.032), { az: 75, el: 8 }],
    ["receiver window", B(112, -14, 250, 22, 0, 0.03), { az: 70, el: 15 }],
    ["suppressor rings", B(-186, -24, -100, 24), { az: 35, el: 15 }],
    ["grip and trigger", B(100, -128, 236, -24), { az: 60, el: -5 }],
    ["stock and pad", B(380, -90, 476, 28), { az: 120, el: 15 }],
  ];
  const tiles: Buffer[] = [];
  for (const [nm, box, v] of closes) {
    const s = await studio.sheet(tm, {
      mode: "textured",
      tile: 760,
      edges: false,
      views: [{ ...v, name: nm }],
      close: { box, pad: 0.004 },
      environment: env.ENV ?? "bench",
      ...look,
    } as never);
    tiles.push(Buffer.from(s.png));
  }
  const rw = [
    await row(tiles.slice(0, 3), 600),
    await row(tiles.slice(3), 600),
  ];
  await stack(rw, path.join(outDir!, "closeups.png"));
  times.closeups = secs(tc);
  // the glb: flat facets, one textured material, the glass panes a see-through one
  const tg = now();
  const M = r.maps;
  const uv = r.layout.uv as Float32Array;
  const P = low.mesh.positions;
  const glassRegions = new Set<number>();
  M.materialOfRegion.forEach((k: number, ri: number) => {
    if (k >= 0 && M.materials[k].material.glass) glassRegions.add(ri);
  });
  const prims = [false, true].map((glass) => {
    const pos: number[] = [],
      nrm: number[] = [],
      uvs: number[] = [],
      idx: number[] = [];
    for (let t = 0; t < low.mesh.region.length; t++) {
      if (glassRegions.has(low.mesh.region[t]!) !== glass) continue;
      const v = [0, 1, 2].map((k) => low.mesh.triangles[t * 3 + k]!);
      const p = v.map((i) => [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!]);
      const e1 = p[1]!.map((q, i) => q - p[0]![i]!),
        e2 = p[2]!.map((q, i) => q - p[0]![i]!);
      const n = [
        e1[1]! * e2[2]! - e1[2]! * e2[1]!,
        e1[2]! * e2[0]! - e1[0]! * e2[2]!,
        e1[0]! * e2[1]! - e1[1]! * e2[0]!,
      ];
      const l = Math.hypot(...n) || 1;
      for (let k = 0; k < 3; k++) {
        idx.push(pos.length / 3);
        pos.push(...p[k]!);
        nrm.push(n[0]! / l, n[1]! / l, n[2]! / l);
        uvs.push(uv[v[k]! * 2]!, uv[v[k]! * 2 + 1]!);
      }
    }
    const tex: any = {
      key: glass ? "nk9_glass" : "nk9",
      imageKey: "nk9",
      name: glass ? "nk9_glass" : "nk9",
      width: M.size,
      height: M.size,
      data: M.baseColor,
      mr: M.metallicRoughness,
      normal: M.normal ?? undefined,
      emissive: M.emissive.some((q: number, i: number) => i % 4 !== 3 && q > 0)
        ? M.emissive
        : undefined,
      mrKey: "nk9#mr",
      normalKey: "nk9#n",
      emissiveKey: "nk9#e",
      ...(glass
        ? {
            material: {
              blend: true,
              opacity: 0.35,
              glass: true,
              double_sided: true,
            },
          }
        : {}),
    };
    return {
      tex,
      pos: new Float32Array(pos),
      nrm: new Float32Array(nrm),
      uv: new Float32Array(uvs),
      idx: new Uint32Array(idx),
    };
  });
  const { glb, stats } = writeGLB(
    {
      meshes: [{ name: "nk9_smg", groups: prims.filter((p) => p.idx.length) }],
      nodes: [{ name: "nk9_smg", mesh: 0 }],
    },
    { scale: 1, name: "nk9_smg" },
  );
  // the writer's samplers are pixel-art NEAREST: set linear with mipmaps for a painted texture
  const jl = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + jl).toString("utf8"));
  json.samplers = [
    { magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 },
  ];
  let js = Buffer.from(JSON.stringify(json), "utf8");
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const binChunk = glb.subarray(20 + jl);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + js.length + binChunk.length, 8);
  const ch = Buffer.alloc(8);
  ch.writeUInt32LE(js.length, 0);
  ch.writeUInt32LE(0x4e4f534a, 4);
  const glbOut = Buffer.concat([head, ch, js, binChunk]);
  const gf = path.join(outDir!, "nk9_smg.glb");
  fs.writeFileSync(gf, glbOut);
  const val = validateGLB(glbOut);
  times.glb = secs(tg);
  console.log(
    `glb ${gf}: ${glbOut.length} bytes, ${stats.triangles} triangles, ${stats.textures} textures, ${stats.materials} materials; check: ${JSON.stringify(val).slice(0, 400)}`,
  );
  // the maps as files beside it
  const { encodePNG } = await import(new URL("src/base/png.js", root).href);
  for (const [k, d] of Object.entries({
    basecolor: M.baseColor,
    metallic_roughness: M.metallicRoughness,
    normal: M.normal,
    emissive: M.emissive,
  }))
    if (d)
      fs.writeFileSync(
        path.join(outDir!, `nk9_${k}.png`),
        encodePNG(M.size, M.size, d as never),
      );
}
times.total = secs(T0);
console.log(
  `seconds: ${Object.entries(times)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ")}`,
);
await studio.close();
process.exit(0);
