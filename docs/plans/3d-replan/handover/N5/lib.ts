// N5 ground-cover kit run (not product code): orchestration only. Craft calls with the nature
// bodies (branches, sheet, displace), the surface pass with a ground catcher so the occlusion bake
// darkens each piece where it meets the soil, the game export (one map set per variant, a node per
// variant, sway weight on the plants), sheets, and the delivery list. No shape or texel is authored.
//
// Output: C:\dev-overflow\claude-tmp\N5\final\ (kit\, sheets\, delivery.md), work logs in work\.
import fs from "node:fs";
import path from "node:path";

const N3 = await import(new URL("../N3/lib.ts", import.meta.url).href);
const K3 = await import(new URL("../K3/lib.ts", import.meta.url).href);
const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { writeGlb, readGlb } = await import(S("backends/gltf.ts"));

export type V3 = [number, number, number];
export const sharp = K3.sharp;
export const rng = K3.rng as (s: number) => () => number;
export const OUT = "C:\\dev-overflow\\claude-tmp\\N5";
export const FINAL = path.join(OUT, "final");
export const KIT = path.join(FINAL, "kit");
export const SHEETS = path.join(FINAL, "sheets");
export const WORK = path.join(OUT, "work");
export const PRIVATE = path.join(OUT, "private");
export const N3KIT = "C:\\dev-overflow\\claude-tmp\\N3\\final\\kit";
const LOCAL = new URL("../../../../../evidence/N5/", import.meta.url);
for (const d of [KIT, SHEETS, WORK, PRIVATE, path.join(OUT, "evidence")])
  fs.mkdirSync(d, { recursive: true });
fs.mkdirSync(LOCAL, { recursive: true });

const lines: string[] = [];
export const say = (s: string) => {
  lines.push(s);
  console.log(s);
};
export const saveLog = (name: string) =>
  fs.writeFileSync(path.join(WORK, `${name}.log`), lines.join("\n") + "\n");

/** One craft call (N3's: buildCraft with the kernel); reply lines logged. */
export function craft(op: string, bodies: object[]) {
  const t0 = performance.now();
  const r = N3.craft(op, bodies);
  say(
    `craft ${op} ${((performance.now() - t0) / 1000).toFixed(1)} s, ${N3.tris(r.mesh)} triangles`,
  );
  return r;
}
/** K3's rounded-mass statement (a rails body, build frame z up). */
export const blobBody = K3.blob as (o: object) => object;
/** A craft call in the build frame (z up), turned to y up (K3's). */
export function craftZ(op: string, bodies: object[]) {
  const t0 = performance.now();
  const r = K3.craft(op, bodies);
  say(
    `craft ${op} (z up) ${((performance.now() - t0) / 1000).toFixed(1)} s, ${N3.tris(r.mesh)} triangles`,
  );
  for (const l of r.report.slice(0, 4)) say(`  ${l.slice(0, 260)}`);
  return r;
}
export const pick = N3.pick;
export const concat = N3.concat;
export const box = N3.box;
export const tris = N3.tris as (m: any) => number;
export const mergeGlb = N3.mergeGlb as (
  parts: { file: string; at: V3; turn?: number }[],
  out: string,
) => string;

/** The ground catcher body: a thin flat disc just under y 0, for the occlusion bake only (dropped before export). */
// (a flat oval sheet 3 mm under the soil line: exactly flat, unlike a thin field body whose grid
// is coarser than its thickness)
export const catcher = (
  name: string,
  radius: number,
  at: [number, number] = [0, 0],
) => ({
  name,
  kind: "sheet",
  spec: {
    base: [at[0] - radius, -0.003, at[1]],
    direction: [1, 0, 0],
    length: radius * 2,
    width: radius * 2,
    shape: "oval",
    stations: 8,
    material: "catcher",
  },
});

/**
 * The surface pass (K3's) on one variant: materials by body, the stated layers, occlusion rays that
 * see the ground catcher (its charts packed at a fiftieth of the density), then the catcher's
 * triangles left out of the result (a split of the result by region, no texel changed).
 */
export function surface(
  name: string,
  o: {
    mesh: any;
    materials: Record<string, object>;
    assign: object[];
    layers: object[];
    size: number;
    rays?: number;
    distance?: number;
    catcher?: string;
  },
) {
  const regs = o.catcher ? [{ body: o.catcher, factor: 0.02 }] : undefined;
  const mats = o.catcher
    ? {
        ...o.materials,
        catcher: { colour: "#000000", roughness: 1, metallic: 0 },
      }
    : o.materials;
  const assign = o.catcher
    ? [...o.assign, { id: "catch", material: "catcher", body: [o.catcher] }]
    : o.assign;
  const s = K3.surface(name, {
    mesh: o.mesh,
    materials: mats,
    assign,
    layers: o.layers,
    size: o.size,
    rays: o.rays ?? 24,
    ...(regs ? { regions: regs } : {}),
  });
  say(`surface ${name} ${s.secs.toFixed(1)} s`);
  for (const l of s.r.reply.split("\n").slice(0, 10))
    say(`  ${l.slice(0, 260)}`);
  let res = { mesh: o.mesh, ...s.r };
  if (o.catcher) res = dropBody(res, o.catcher);
  return res;
}

/** The result without one body's triangles: mesh, unwrap corners and charts per triangle kept in step. */
export function dropBody(r: any, body: string) {
  const m = r.mesh;
  const keepR = m.regions.map((g: any) => g.op !== body);
  const T: number[] = [],
    R: number[] = [],
    C: number[] = [],
    UV: number[] = [];
  const lay = r.layout;
  for (let t = 0; t < m.triangles.length / 3; t++) {
    if (!keepR[m.region[t]]) continue;
    T.push(m.triangles[t * 3], m.triangles[t * 3 + 1], m.triangles[t * 3 + 2]);
    R.push(m.region[t]);
    C.push(lay.chartOf[t]);
    for (let k = 0; k < 6; k++) UV.push(lay.uv[t * 6 + k]);
  }
  const mesh = {
    ...m,
    triangles: Uint32Array.from(T),
    region: Uint32Array.from(R),
  };
  let shading = r.shading;
  if (shading?.normals) {
    // corner normals and tangents are per triangle corner too
    const keepT: number[] = [];
    for (let t = 0; t < m.triangles.length / 3; t++)
      if (keepR[m.region[t]]) keepT.push(t);
    const N = new Float32Array(keepT.length * 9);
    keepT.forEach((t, i) =>
      N.set(shading.normals.subarray(t * 9, t * 9 + 9), i * 9),
    );
    let Tg: Float32Array | undefined;
    if (shading.tangents) {
      Tg = new Float32Array(keepT.length * 12);
      keepT.forEach((t, i) =>
        Tg!.set(shading.tangents.subarray(t * 12, t * 12 + 12), i * 12),
      );
    }
    shading = { ...shading, normals: N, ...(Tg ? { tangents: Tg } : {}) };
  }
  return {
    ...r,
    mesh,
    shading,
    layout: { ...lay, uv: Float32Array.from(UV), chartOf: Uint32Array.from(C) },
  };
}

export interface Set {
  s: any;
  material: string;
  set: string;
}

/** Writes kit/<name>.glb from map sets (one or more per variant), nodes per variant. */
export function exportKit(
  name: string,
  sets: Set[],
  o: {
    nodes?: object[];
    colour?: object;
    sway?: string[];
  } = {},
) {
  const inputs = sets.map((x) => ({
    ...x.s,
    material: x.material,
    set: x.set,
  }));
  const out = writeGlb(inputs.length === 1 ? inputs[0] : inputs, {
    name,
    axes: { forward: "-Z", up: "+Y" },
    origin: [0, 0, 0],
    maps: { base: "jpeg", orm: "jpeg", quality: 85 },
    densityClass: "prop",
    ...(o.nodes ? { nodes: o.nodes } : {}),
    ...(o.colour ? { colour: o.colour } : {}),
  });
  for (const l of out.reply.split("\n").slice(0, 12))
    say(`  ${l.slice(0, 260)}`);
  let bytes: Uint8Array = out.glb;
  if (o.colour) {
    const c = N3.swayColour(bytes, o.sway ?? []);
    bytes = c.glb;
    say(`  ${c.words}`);
  }
  const file = path.join(KIT, `${name}.glb`);
  fs.writeFileSync(file, bytes);
  const back = readGlb(new Uint8Array(fs.readFileSync(file)));
  say(
    `  read back: ${back.reply.split("\n")[0]}; problems ${back.problems.length}${back.problems.length ? ": " + back.problems.join("; ") : ""}`,
  );
  const mb = bytes.length / 1e6;
  say(`${name}: ${mb.toFixed(2)} MB, ${out.facts.triangles} triangles`);
  return { file, mb, tris: out.facts.triangles as number };
}

/** A look-only file in work\: the sets moved apart along x (variants side by side). */
export function previewApart(
  file: string,
  sets: Set[],
  gap: number,
  perRow = 99,
) {
  const ins = sets.map((x, i) => {
    const m = x.s.mesh;
    const P = Float64Array.from(m.positions);
    const col = i % perRow,
      row = Math.floor(i / perRow);
    const n = Math.min(sets.length, perRow);
    for (let k = 0; k < P.length; k += 3) {
      P[k] += (col - (n - 1) / 2) * gap;
      P[k + 2] += row * gap;
    }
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

// ---------------------------------------------------------------- pictures
export const getStudio = K3.getStudio;
export const closeStudio = K3.closeStudio;
export const label = K3.label as (png: Buffer, text: string) => Promise<Buffer>;
export const grid = K3.grid as (
  t: Buffer[],
  cols: number,
  f: string,
) => Promise<string>;

/** The scene light: a low warm-side sun with shadows, sky ambient, a little fill. */
export const SUN: V3 = [0.78, 0.36, 0.5];
export const sceneLook = (o: { sun?: V3; ambient?: number } = {}) => ({
  edges: false,
  environment: "bench",
  exposure: 1.05,
  light: { key: o.sun ?? SUN, space: "world" },
  look: {
    shadows: true,
    ground: false,
    key: 2.6,
    top: 0,
    ambient: o.ambient ?? 0.42,
    underside: "#3a2418",
    fill: 0.12,
    rim: 0.1,
    soft_mm: 30,
  },
});

/** One tile through a perspective camera (world metres), or an az/el view, of a glb read back. */
export async function shotCam(
  m: unknown,
  view: object,
  o: { tile?: number; look?: object; close?: object } = {},
): Promise<Buffer> {
  const s = await getStudio().sheet(m, {
    mode: "textured",
    views: [view],
    tile: o.tile ?? 900,
    ...(o.look ?? sceneLook()),
    ...(o.close ? { close: o.close } : {}),
  } as never);
  const ti = s.tiles[0];
  return sharp(Buffer.from(s.png))
    .extract({ left: ti.x, top: ti.y, width: ti.w, height: ti.h })
    .png()
    .toBuffer();
}

/** A family sheet: variants side by side from a few angles and close-ups. */
export async function familySheet(
  name: string,
  round: string,
  file: string,
  views: { az: number; el: number; name: string }[],
  closes: { name: string; box: [V3, V3]; az: number; el: number }[] = [],
  cols = 2,
) {
  const studio = getStudio();
  const m = await studio.readMesh(file);
  const look = {
    ...sceneLook({ sun: [0.5, 0.6, 0.6], ambient: 0.9 }),
    exposure: 1.6,
  };
  const tiles: Buffer[] = [];
  for (const v of views)
    tiles.push(await label(await shotCam(m, v, { tile: 800, look }), v.name));
  for (const c of closes)
    tiles.push(
      await label(
        await shotCam(
          m,
          { az: c.az, el: c.el, name: c.name },
          {
            tile: 800,
            look,
            // boxes in the build frame; the file is turned (front -Z): x and z flip
            close: {
              box: [
                [-c.box[1][0], c.box[0][1], -c.box[1][2]],
                [-c.box[0][0], c.box[1][1], -c.box[0][2]],
              ],
              pad: 0.02,
            },
          },
        ),
        `close: ${c.name}`,
      ),
    );
  const out = path.join(SHEETS, `${name}-${round}.png`);
  await grid(tiles, cols, out);
  publish(out);
  say(`sheet ${out}`);
  return out;
}

/** Copies an own (no private content) picture to evidence folders. */
export function publish(f: string) {
  fs.copyFileSync(f, new URL(path.basename(f), LOCAL));
  fs.copyFileSync(f, path.join(OUT, "evidence", path.basename(f)));
}

// ---------------------------------------------------------------- delivery list
const DJ = path.join(FINAL, "delivery.json");
export function deliver(slot: string, row: Record<string, unknown>) {
  const all = fs.existsSync(DJ) ? JSON.parse(fs.readFileSync(DJ, "utf8")) : {};
  all[slot] = { ...all[slot], ...row };
  fs.writeFileSync(DJ, JSON.stringify(all, null, 1));
}
