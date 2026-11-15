// P4.11 use run (not product code): the compact weapon's foregrip, grooves stated once as
// geometry (the G build) and baked onto the build without them (the T build). Sheets: picture
// crop | G | T with the baked maps, from the side picture's view and through the two oblique
// pictures' solved cameras, drawn with the look's materials (satin body, rubber strip, bare
// metal) and the baked normal map and occlusion (`detail`).
//
//   node docs/plans/3d-replan/handover/P4.11/private-proof.ts <list.json> [density texels/m]
//
// list.json (private, outside the repository): { "G": dir, "T": dir (each with weapon.json and
// recipe.json), "out": dir, "store": dir, "side": file, "ob1": file, "ob2": file,
// "crops": { "side": [x, y, w, h], "ob1": [...], "ob2": [...] } }. Picture paths only come from
// that file. The point pairs and the side scale are P2.30's (handover/P2.30/surface.ts).
import fs from "node:fs";
import path from "node:path";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { Studio, sheetLine } = await import(S("look/sheet.ts"));
const { decode } = await import(S("backends/picture.ts"));
const D = await import(S("ref/depth.ts"));
const { texturedMesh } = await import(S("surface/look.ts"));
const { lookCameraOf } = await import(S("surface/guide.ts"));
const St = await import(S("surface/statements.ts"));
const { hardDoc } = await import(
  new URL("test/3d/surface/solids.ts", root).href
);
const { encodePNG } = await import(new URL("src/base/png.js", root).href);
const { createRequire } = await import("node:module");
const sharp = createRequire(import.meta.url)("sharp");

const [listFile, densArg] = process.argv.slice(2);
const list = JSON.parse(fs.readFileSync(listFile!, "utf8"));
const density = Number(densArg ?? 4000);
const out = path.join(list.out, `d${density}`);
fs.mkdirSync(out, { recursive: true });
const now = () => performance.now();
const secs = (t0: number) => +((now() - t0) / 1000).toFixed(1);
const log: string[] = [];
const say = (s: string) => {
  console.log(s);
  log.push(s);
};

// the side picture's scale and origin (P2.30)
const mpp = 0.0003259452411994785;
const O: [number, number] = [778, 260];
const px = (x: number, y: number, X = 0): [number, number, number] => [
  X,
  -(y - O[1]) * mpp,
  -(x - O[0]) * mpp,
];

// P2.30's surface materials, assigned by body and name (the surface layer resolves finish strips)
const materials = {
  body: { colour: "#2a2f2f", roughness: 0.55, metallic: 0 },
  rubber: { colour: "#191c1c", roughness: 0.9, metallic: 0 },
  steel: { colour: "#b8bcc2", roughness: 0.25, metallic: 1 },
  socket: { colour: "#26282a", roughness: 0.5, metallic: 0.6 },
  lining: { colour: "#4e2c22", roughness: 0.9, metallic: 0 },
  brass: { colour: "#c0905a", roughness: 0.35, metallic: 1 },
};
const assign = [
  { id: "a_body", material: "body", body: ["foregrip", "fg_tab"] },
  { id: "a_strip", material: "rubber", body: ["fg_strip"] },
  { id: "a_base", material: "steel", body: ["fg_base"] },
  { id: "a_bolts", material: "steel", region: ["hw_fg_bolts"] },
  {
    id: "a_sock",
    material: "socket",
    name: ["hw_fg_bolts.*:socket_*", "hw_fg_bolts_seat.*"],
  },
  { id: "a_stud", material: "brass", region: ["brass_fg_stud"] },
  {
    id: "a_lining",
    material: "lining",
    name: ["fg_hole:rim*", "fg_hole_r:top*", "fg_hole_r:inner*"],
  },
];
// the look's materials for each: satin paint, rubber, bare metal
const LOOK = {
  body: { from: "satin", colour: "#2a2f2f" },
  // a named material cannot refine the preset of its own name ("rubber" from "rubber" is refused
  // as defined from itself), so the rubbers are stated in numbers
  rubber: { colour: "#191c1c", roughness: 0.9, metallic: 0 },
  steel: { from: "bare_metal" },
  socket: { from: "satin", colour: "#26282a" },
  lining: { colour: "#4e2c22", roughness: 0.9, metallic: 0 },
  brass: { from: "bare_metal", colour: "#c0905a" },
};

const load = (dir: string) => {
  const j = JSON.parse(fs.readFileSync(path.join(dir, "weapon.json"), "utf8"));
  const mesh = {
    positions: new Float64Array(j.positions),
    triangles: new Uint32Array(j.triangles),
    region: new Uint32Array(j.region),
    regions: j.regions,
    hardEdges: new Uint32Array(j.hardEdges ?? []),
  };
  const ops = JSON.parse(
    fs.readFileSync(path.join(dir, "recipe.json"), "utf8"),
  );
  const doc = hardDoc(
    "foregrip",
    ops.map((o: any) => [o.id, o.kind, o.stage, o.params, o.inputs]),
  );
  return { mesh, doc };
};
const cache = new St.SurfaceCache({ disk: path.join(list.store, "surface") });
const G = load(list.G);
const T = load(list.T);
const gParts = St.surfaceParts(G.doc, G.mesh);
const statements = (doc: any, baked: boolean) => {
  doc = St.setUnwrap(
    doc,
    { density, maxSize: 2048 },
    { occlusion: { rays: 12 } },
  ).doc;
  doc = St.assign(doc, assign as any, materials).doc;
  if (baked) {
    doc = St.setDetail(doc, {
      features: ["fg_strip.ridges"],
      cage_mm: 3,
      occlusion: { rays: 16 },
    }).doc;
    doc = St.addLayers(doc, [{ id: "detail", kind: "baked" }] as any).doc;
  }
  return doc;
};
let t0 = now();
const gr = St.evaluateSurface(statements(G.doc, false), G.mesh, {}, cache);
say(`G: ${G.mesh.triangles.length / 3} triangles, evaluate ${secs(t0)} s`);
t0 = now();
let tDoc: any;
try {
  tDoc = statements(T.doc, true);
} catch (e) {
  // the T recipe may not carry the strip's ridges at all (they were left out of it): the detail
  // statement then names nothing to drop, and the detailed mesh comes from the G build as is
  say(`detail statement on T: ${(e as Error).message}`);
  // the statement is checked on the detailed document (whose strip carries the ridges) and the
  // spec rides on the plain document, which is the separate plain build
  const spec = {
    features: ["fg_strip.ridges"],
    cage_mm: 4.5,
    occlusion: { rays: 16 },
  };
  const checked = St.setDetail(G.doc, spec);
  say(`detail statement on G: ${checked.text ?? checked.reply ?? "checked"}`);
  tDoc = statements(T.doc, false);
  tDoc = { ...tDoc, surface: { ...St.surfaceOf(tDoc), detail: spec } };
  tDoc = St.addLayers(tDoc, [{ id: "detail", kind: "baked" }] as any).doc;
}
const tr = St.evaluateSurface(
  tDoc,
  T.mesh,
  { high: G.mesh, highOwners: gParts.strips.owners },
  cache,
);
say(
  `T: ${T.mesh.triangles.length / 3} triangles, evaluate with the bake ${secs(t0)} s`,
);
say(
  tr.reply
    .split("\n")
    .filter((l: string) =>
      /^(bake detail|pairs|keep|WARNING|maps|baked|[0-9]+ texels|surface:|unwrap)/.test(
        l,
      ),
    )
    .join("\n"),
);
say(tr.maps.effects.filter((e: string) => e.startsWith("baked")).join("\n"));
fs.writeFileSync(
  path.join(out, "T-normal.png"),
  encodePNG(tr.maps.size, tr.maps.size, tr.maps.normal),
);

// region materials for the look, from what the surface assigned
const lookMesh = (r: any, mesh: any, tm: any) => {
  const rm: Record<string, string> = {};
  r.maps.materialOfRegion.forEach((k: number, i: number) => {
    if (k >= 0) rm[mesh.regions[i].name] = r.maps.materials[k].name;
  });
  return { ...tm, regionMaterials: rm };
};
const gm = lookMesh(gr, G.mesh, texturedMesh(G.mesh, gr.layout, gr.maps));
const tm = lookMesh(tr, T.mesh, texturedMesh(T.mesh, tr.layout, tr.maps));

// ---------------------------------------------------------------- cameras (P2.30's point pairs)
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
const rgbaPng = async (file: string, name: string) => {
  const p = await decode(file);
  const d = new Uint8ClampedArray(p.width * p.height * 4);
  for (let i = 0; i < p.width * p.height; i++) {
    for (let c = 0; c < 3; c++)
      d[i * 4 + c] = p.data[i * p.channels + Math.min(c, p.channels - 1)];
    d[i * 4 + 3] = 255;
  }
  const f = path.join(list.out, `${name}-rgba.png`);
  if (!fs.existsSync(f)) fs.writeFileSync(f, encodePNG(p.width, p.height, d));
  return { file: f, W: p.width, H: p.height };
};
const cameraOf = async (k: "ob1" | "ob2") => {
  const ref = await rgbaPng(list[k], k);
  const pairs = k === "ob1" ? ob1Pairs : ob2Pairs;
  const c = D.solvePointCamera(
    pairs.map(([name, s, g, grp, x]) => ({
      name,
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

// ---------------------------------------------------------------- sheets
const keys: Record<string, [number, number, number]> = {
  side: [0.45, 0.75, 0.45],
  ob1: [-0.2, 0.9, 0.35],
  ob2: [0.35, 0.8, 0.5],
};
const studio = new Studio();
const H = 520;
const t1 = now();
const lines: string[] = [];
for (const k of ["side", "ob1", "ob2"] as const) {
  const cam = k === "side" ? null : await cameraOf(k);
  const reference = cam
    ? { file: cam.file, view: cam.view, overlay: false }
    : {
        file: list.side,
        view: "left",
        mpp,
        origin: O,
        crop: list.crops.side,
        overlay: false,
      };
  const panels: Buffer[] = [];
  for (const w of ["G", "T"] as const) {
    const s = await studio.sheet(w === "G" ? gm : tm, {
      tile: cam ? 2400 : 700,
      edges: false,
      light: { key: keys[k], space: "world" },
      views: [],
      reference,
      materials: LOOK,
      // the strip's faces are named by the strip body; give them rubber by name in the look too
      assign: [{ region: "fg_strip", material: "rubber" }],
      ...(w === "T" ? { detail: { occlusion: 0.6 } } : {}),
      exposure: 1,
    } as never);
    if (w === "T") lines.push(`${k}: ${(s as any).detail}`);
    lines.push(`${k} ${w}: ${sheetLine(s as any, `${k}-${w}`)}`);
    const tiles = (s as any).tiles as {
      name: string;
      x: number;
      y: number;
      w: number;
      h: number;
    }[];
    const pick = (i: number) => {
      const t = tiles[i]!;
      let box = { left: t.x, top: t.y, width: t.w, height: t.h };
      if (cam) {
        const f = t.w / cam.W;
        const c = list.crops[k] as number[];
        box = {
          left: t.x + Math.round(c[0]! * f),
          top: t.y + Math.round(c[1]! * f),
          width: Math.round(c[2]! * f),
          height: Math.round(c[3]! * f),
        };
      }
      return sharp(Buffer.from(s.png))
        .extract(box)
        .resize({ height: H })
        .png()
        .toBuffer();
    };
    if (w === "G") panels.push(await pick(0));
    panels.push(await pick(tiles.length > 1 ? 1 : 0));
  }
  const ws = await Promise.all(
    panels.map(async (b) => (await sharp(b).metadata()).width as number),
  );
  let x = 0;
  const comp = panels.map((b, i) => {
    const e = { input: b, left: x, top: 0 };
    x += ws[i]! + 6;
    return e;
  });
  const f = path.join(out, `${k}.png`);
  await sharp({
    create: { width: x, height: H, channels: 3, background: "#101010" },
  })
    .composite(comp)
    .png()
    .toFile(f);
  say(`${f}: picture crop | G (geometry grooves) | T with baked maps, ${k}`);
}
say(lines.join("\n"));
say(`sheets ${secs(t1)} s; T maps ${tr.maps.size} px at ${density} texels/m`);
fs.writeFileSync(path.join(out, "log.txt"), log.join("\n") + "\n");
await studio.close();
process.exit(0);
