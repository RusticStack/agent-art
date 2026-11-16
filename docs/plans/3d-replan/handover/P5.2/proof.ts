// P5.2 proof (not product code): the generated kit (a round drum on its pivot, a sliding block, a
// flat plate with a boss kept as baked detail, a glass pane with a lit ring, two empties) through
// the surface pass, flat and with the drum stated smooth; each exported, loaded back and rendered
// beside the toolset's own sheet from the same camera; the drum turned 40 degrees about its pivot
// in the loaded file; the game-frame file (-Z forward, origin at the grip) seen from its front.
//
//   node docs/plans/3d-replan/handover/P5.2/proof.ts <out dir>
//
// Env: MAP (1024), RAYS (32), TILE (900).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { Studio } = await import(S("look/sheet.ts"));
const { texturedMesh } = await import(S("surface/look.ts"));
const { writeGlb, readGlb } = await import(S("backends/gltf.ts"));
const K = await import(
  new URL("test/3d/export/shadedshapes.ts", root).href
);
const sharp = createRequire(import.meta.url)("sharp");

const [outDir = "evidence/P5.2"] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const env = process.env;
const MAP = Number(env.MAP ?? 1024);
const RAYS = Number(env.RAYS ?? 32);
const TILE = Number(env.TILE ?? 900);
const log: string[] = [];
const say = (s: string) => {
  log.push(s);
  console.log(s);
};
type V3 = [number, number, number];

// ---------------------------------------------------------------- the kit, flat and smooth
const flat = K.shadedSurface({ size: MAP, rays: RAYS });
const smooth = K.shadedSurface({ size: MAP, rays: RAYS, shading: K.SMOOTH_DRUM });
say(`flat surface:\n${flat.r.reply}`);
say(`smooth surface:\n${smooth.r.reply}`);

const NODES = [
  { name: "drum", bodies: ["drum"], pivot: K.DRUM.centre, axis: [1, 0, 0], motion: "turn" },
  { name: "slider", bodies: ["block"], pivot: [K.BLOCK.min[0], 0, 0], axis: [0, 0, 1], motion: "slide" },
];
const EMPTIES = [
  { name: "grip", at: [0, 0, -0.03] as V3 },
  { name: "muzzle", at: [0, 0.032, 0.05] as V3, axis: [0, 0, 1] as V3 },
];
/** In the toolset's own frame (front +Z, origin where the build has it): the same camera fits both. */
const SAME = { name: "kit", nodes: NODES, empties: EMPTIES };
/** As a game takes it: -Z forward, +Y up, origin at the grip. */
const GAME = { ...SAME, axes: { forward: "-Z", up: "+Y" }, origin: "grip" };

const files: Record<string, string> = {};
const exportOne = (key: string, s: typeof flat, opts: object) => {
  const out = writeGlb({ mesh: s.low, ...s.r }, opts as never);
  const f = path.join(outDir, `${key}.glb`);
  fs.writeFileSync(f, out.glb);
  files[key] = f;
  say(`\n${key}.glb written:\n${out.reply}`);
  const back = readGlb(new Uint8Array(fs.readFileSync(f)));
  say(`${key}.glb read back:\n${back.reply}`);
  return out;
};
exportOne("kit-flat", flat, SAME);
const sm = exportOne("kit-smooth", smooth, SAME);
exportOne("kit-game", smooth, GAME);

// ---------------------------------------------------------------- the drum turned in the file
/** The glb with a node's rotation set (a quaternion), the json chunk re-padded. */
const withRotation = (glb: Uint8Array, node: string, q: number[]) => {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jl = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jl)));
  const n = json.nodes.find((x: { name: string }) => x.name === node);
  n.rotation = q;
  const bin = glb.subarray(20 + jl);
  const js = new TextEncoder().encode(JSON.stringify(json));
  const pl = js.length + ((4 - (js.length % 4)) % 4);
  const out = new Uint8Array(20 + pl + bin.length);
  const o = new DataView(out.buffer);
  o.setUint32(0, 0x46546c67, true);
  o.setUint32(4, 2, true);
  o.setUint32(8, out.length, true);
  o.setUint32(12, pl, true);
  o.setUint32(16, 0x4e4f534a, true);
  out.set(js, 20);
  out.fill(0x20, 20 + js.length, 20 + pl);
  out.set(bin, 20 + pl);
  return out;
};
const drumNode = sm.facts.nodes.find((n: { name: string }) => n.name === "drum")!;
const ax = drumNode.axis as V3;
const half = (40 * Math.PI) / 360;
const turned = withRotation(
  new Uint8Array(fs.readFileSync(files["kit-smooth"]!)),
  "drum",
  [ax[0] * Math.sin(half), ax[1] * Math.sin(half), ax[2] * Math.sin(half), Math.cos(half)],
);
files["kit-drum-40"] = path.join(outDir, "kit-drum-40.glb");
fs.writeFileSync(files["kit-drum-40"], turned);
say(`\nkit-drum-40.glb: the drum node turned 40 deg about its stated axis [${ax}] at its pivot [${drumNode.translation.map((v: number) => +v.toFixed(4))}]`);
const tb = readGlb(turned);
say(`kit-drum-40.glb read back: ${tb.reply.split("\n")[0]}; problems ${tb.problems.length}`);

// ---------------------------------------------------------------- sheets
const studio = new Studio();
const VIEW = { az: 35, el: 28, name: "three-quarter" };
const look = {
  tile: TILE,
  edges: false,
  environment: "bench",
  exposure: 1.2,
  light: { key: [0.45, 0.8, 0.4], space: "world" },
};
const shot = async (m: unknown, opts: object, view: object = VIEW) => {
  const s = await studio.sheet(m, { mode: "textured", views: [view], ...look, ...opts } as never);
  const ti = s.tiles[0];
  return sharp(Buffer.from(s.png))
    .extract({ left: ti.x, top: ti.y, width: ti.w, height: ti.h })
    .png()
    .toBuffer();
};
const label = async (png: Buffer, text: string) => {
  const m = await sharp(png).metadata();
  const svg = Buffer.from(
    `<svg width="${m.width}" height="44"><rect width="100%" height="100%" fill="#202226"/><text x="12" y="29" font-family="Segoe UI, Arial" font-size="22" fill="#e8e8e8">${text}</text></svg>`,
  );
  return sharp({ create: { width: m.width, height: m.height + 44, channels: 3, background: "#202226" } })
    .composite([
      { input: svg, left: 0, top: 0 },
      { input: png, left: 0, top: 44 },
    ])
    .png()
    .toBuffer();
};
const row = async (panels: Buffer[]) => {
  const ms = await Promise.all(panels.map((b) => sharp(b).metadata()));
  const h = Math.max(...ms.map((m: { height: number }) => m.height));
  let x = 0;
  const comp = panels.map((b, i) => {
    const e = { input: b, left: x, top: 0 };
    x += ms[i].width + 10;
    return e;
  });
  return sharp({ create: { width: x - 10, height: h, channels: 3, background: "#202226" } })
    .composite(comp)
    .png()
    .toBuffer();
};
const stack = async (rows: Buffer[], file: string) => {
  const ms = await Promise.all(rows.map((b) => sharp(b).metadata()));
  const w = Math.max(...ms.map((m: { width: number }) => m.width));
  let y = 0;
  const comp = rows.map((b, i) => {
    const e = { input: b, left: 0, top: y };
    y += ms[i].height + 10;
    return e;
  });
  await sharp({ create: { width: w, height: y - 10, channels: 3, background: "#202226" } })
    .composite(comp)
    .png()
    .toFile(file);
  say(`${file} written`);
};

const tool = (s: typeof flat, stated: boolean) =>
  texturedMesh(s.low, s.r.layout, s.r.maps, {
    occlusion: 1,
    ...(stated ? { shading: s.r.shading } : {}),
  });
const toolFlat = tool(flat, false),
  toolSmooth = tool(smooth, true);
const glbFlat = await studio.readMesh(files["kit-flat"]),
  glbSmooth = await studio.readMesh(files["kit-smooth"]),
  glbTurned = await studio.readMesh(files["kit-drum-40"]),
  glbGame = await studio.readMesh(files["kit-game"]);

// 1. the toolset's sheet beside the loaded file, same camera: flat, then smooth
await stack(
  [
    await row([
      await label(await shot(toolFlat, {}), "flat: toolset sheet"),
      await label(await shot(glbFlat, {}), "flat: kit-flat.glb loaded back"),
    ]),
    await row([
      await label(await shot(toolSmooth, { shading: "document" }), "drum stated smooth: toolset sheet"),
      await label(await shot(glbSmooth, {}), "drum stated smooth: kit-smooth.glb loaded back"),
    ]),
  ],
  path.join(outDir, "sheet-vs-file.png"),
);

// 2. flat and smooth side by side, the drum close (the loaded files)
const closeDrum = {
  close: { box: [[-0.014, 0.01, -0.024], [0.014, 0.054, 0.024]], pad: 0.004 },
};
const side = { az: 20, el: 12, name: "drum" };
await stack(
  [
    await row([
      await label(await shot(glbFlat, closeDrum, side), "flat (the default)"),
      await label(await shot(glbSmooth, closeDrum, side), "drum stated smooth, ends hard"),
    ]),
  ],
  path.join(outDir, "flat-vs-smooth.png"),
);

// 3. the drum turned 40 degrees about its pivot in the loaded file; the rest still
const front = { az: 90, el: 10, name: "along the axle" };
await stack(
  [
    await row([
      await label(await shot(glbSmooth, {}, front), "kit-smooth.glb as written"),
      await label(await shot(glbTurned, {}, front), "drum node turned 40 deg about its pivot"),
    ]),
  ],
  path.join(outDir, "drum-turned-40.png"),
);

// 4. the game-frame file: forward is -Z, so the toolset's three-quarter view is az + 180
await stack(
  [
    await row([
      await label(await shot(glbSmooth, {}), "toolset frame (front +Z)"),
      await label(
        await shot(glbGame, {}, { ...VIEW, az: VIEW.az + 180, name: "game" }),
        "kit-game.glb: front -Z, origin at grip; camera turned 180",
      ),
    ]),
  ],
  path.join(outDir, "game-frame.png"),
);

// 5. the glass: lit ring opaque in the file
const glassBox = { close: { box: [[0.03, -0.002, 0.018], [0.075, 0.036, 0.03]], pad: 0.003 } };
await stack(
  [
    await row([
      await label(await shot(toolSmooth, { ...glassBox, shading: "document" }, { az: 10, el: 8, name: "glass" }), "glass: toolset sheet"),
      await label(await shot(glbSmooth, glassBox, { az: 10, el: 8, name: "glass" }), "glass: loaded file (own map, ring lit)"),
    ]),
  ],
  path.join(outDir, "glass.png"),
);

await studio.close();
fs.writeFileSync(path.join(outDir, "proof-log.txt"), log.join("\n") + "\n");
console.log(`${outDir}: done`);
process.exit(0);
