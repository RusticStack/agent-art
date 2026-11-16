// K3 use run (not product code): the forest kit's nature props built through the 3D toolset.
// This file only orchestrates toolset calls: a craft built from statements (rails bodies, tubes,
// plates), turned from the build frame (z up) into the toolset's frame (y up), the surface pass
// (materials, layers, unwrap, bake, stated shading), the game export (`writeGlb`) and the studio's
// close-up sheets of the file as read back. No shape or texel is made here.
//
// Build frame: x across, y across, z up (a rails body grows along z). Turned to the toolset's frame
// (x, z, -y): y up, front +Z; the export writes front -Z, up +Y, origin on the ground at the centre.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { buildCraft } = await import(S("soft/craft.ts"));
const { MeshKernel } = await import(S("kernel/mesh/index.ts"));
const { createDoc } = await import(S("doc/index.ts"));
const { refsOf } = await import(S("ref/refset.ts"));
const St = await import(S("surface/statements.ts"));
const { setShading } = await import(S("look/shading.ts"));
const { writeGlb, readGlb } = await import(S("backends/gltf.ts"));
const { Studio } = await import(S("look/sheet.ts"));
export const sharp = createRequire(import.meta.url)("sharp");

export type V3 = [number, number, number];
export type V2 = [number, number];
export type RM = {
  positions: Float64Array;
  triangles: Uint32Array;
  region: Uint32Array;
  regions: { name: string; op: string }[];
  hardEdges: Uint32Array;
  check?: { ok: boolean; message: string; pieces?: number };
};

export const OUT = "C:\\dev-overflow\\claude-tmp\\K3";
export const KIT = path.join(OUT, "final", "kit");
export const SHEETS = path.join(OUT, "final", "sheets");
for (const d of [KIT, SHEETS, path.join(OUT, "work")])
  fs.mkdirSync(d, { recursive: true });

const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "k3" }).doc);

/** A seeded random stream (same input, same output). */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/** One craft call (bodies side by side, or joined), its mesh turned to y up, and its reply. */
export function craft(
  op: string,
  bodies: object[],
  o: {
    join?: boolean;
    facets?: object;
    materials?: object;
    turn?: boolean;
  } = {},
): { mesh: RM; report: string[] } {
  const r = buildCraft(
    op,
    {
      bodies,
      join: !!o.join,
      compare: "none",
      walls: false,
      ...(o.facets ? { facets: o.facets } : {}),
      ...(o.materials ? { materials: o.materials } : {}),
    } as never,
    { refs, kernel },
  );
  const m = r.mesh as RM;
  const report = (r.report as string[]).filter((l) => !/^\s*$/.test(l));
  return { mesh: o.turn === false ? m : yUp(m), report };
}

/** The build frame (z up) turned to the toolset's (y up): (x, y, z) -> (x, z, -y), a rotation. */
export function yUp(m: RM): RM {
  const P = new Float64Array(m.positions.length);
  for (let i = 0; i < P.length; i += 3) {
    P[i] = m.positions[i]!;
    P[i + 1] = m.positions[i + 2]!;
    P[i + 2] = -m.positions[i + 1]!;
  }
  return { ...m, positions: P };
}

/** A built body turned about the vertical (y) by `a` rad and moved by `d` (toolset frame), a placement. */
export function turnY(m: RM, a: number, d: V3 = [0, 0, 0]): RM {
  const P = new Float64Array(m.positions.length);
  const c = Math.cos(a),
    s = Math.sin(a);
  for (let i = 0; i < P.length; i += 3) {
    const x = m.positions[i]!,
      z = m.positions[i + 2]!;
    P[i] = x * c + z * s + d[0];
    P[i + 1] = m.positions[i + 1]! + d[1];
    P[i + 2] = -x * s + z * c + d[2];
  }
  return { ...m, positions: P };
}

/** Bodies of separate craft calls side by side (no welding, no change to any vertex). */
export function concat(ms: RM[]): RM {
  const pos: number[] = [],
    tri: number[] = [],
    reg: number[] = [],
    regions: { name: string; op: string }[] = [],
    he: number[] = [];
  for (const m of ms) {
    const v0 = pos.length / 3,
      r0 = regions.length;
    for (const p of m.positions) pos.push(p);
    for (const t of m.triangles) tri.push(t + v0);
    for (const r of m.region) reg.push(r + r0);
    for (const h of m.hardEdges ?? []) he.push(h + v0);
    regions.push(...m.regions);
  }
  return {
    positions: new Float64Array(pos),
    triangles: new Uint32Array(tri),
    region: new Uint32Array(reg),
    regions,
    hardEdges: new Uint32Array(he),
  };
}

export const tris = (m: RM) => m.triangles.length / 3;
export function box(m: RM) {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, m.positions[i + k]!);
      hi[k] = Math.max(hi[k]!, m.positions[i + k]!);
    }
  return { lo, hi, size: hi.map((h, k) => +(h - lo[k]!).toFixed(2)) };
}

export interface SurfaceIn {
  mesh: RM;
  high?: RM;
  materials: Record<string, object>;
  assign: object[];
  layers: object[];
  size: number;
  rays?: number;
  shading?: object;
  defaults?: object;
  regions?: object[];
}

/** The surface pass: materials by body, layers, unwrap and bake at `size`, stated shading. */
export function surface(name: string, s: SurfaceIn) {
  let doc: any = createDoc({
    name,
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  doc = St.setUnwrap(
    doc,
    {
      size: s.size,
      maxSize: s.size,
      ...(s.regions ? { regions: s.regions } : {}),
    },
    { occlusion: s.rays ? { rays: s.rays } : false },
    s.defaults,
  ).doc;
  doc = St.assign(doc, s.assign as never, s.materials as never).doc;
  if (s.high) {
    doc = St.setDetail(doc, {
      features: [],
      cage_mm: 30,
      occlusion: s.rays ? { rays: s.rays } : false,
    }).doc;
    doc = St.addLayers(doc, [
      { id: "detail", kind: "baked", baked: { normal: true, occlusion: 1 } },
    ] as never).doc;
  }
  doc = St.addLayers(doc, s.layers as never).doc;
  if (s.shading) doc = setShading(doc, s.shading).doc;
  const t0 = performance.now();
  const r = St.evaluateSurface(
    doc,
    s.mesh as never,
    (s.high ? { high: s.high } : {}) as never,
    new St.SurfaceCache(),
  );
  const secs = (performance.now() - t0) / 1000;
  return { r, doc, secs };
}

/** The game export through the toolset's writer; read back; reply lines. */
export function exportGlb(
  file: string,
  mesh: RM,
  r: any,
  opts: { name: string; nodes?: object[]; empties?: object[] },
) {
  const out = writeGlb({ mesh, ...r }, {
    name: opts.name,
    axes: { forward: "-Z", up: "+Y" },
    origin: [0, 0, 0],
    ...(opts.nodes ? { nodes: opts.nodes } : {}),
    ...(opts.empties ? { empties: opts.empties } : {}),
  } as never);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, out.glb);
  const back = readGlb(new Uint8Array(fs.readFileSync(file)));
  return { out, back, mb: out.glb.length / 1e6 };
}

let studio: any = null;
export const getStudio = () => (studio ??= new Studio());
export const closeStudio = async () => {
  if (studio) await studio.close();
  studio = null;
};

export const LOOK = {
  edges: false,
  environment: "bench",
  exposure: 1.1,
  light: { key: [0.45, 0.8, 0.4], space: "world" },
};

/** One textured tile of a mesh (a look mesh, or a glb read by the studio). */
export async function shot(
  m: unknown,
  view: object,
  o: { tile?: number; close?: object } = {},
): Promise<Buffer> {
  const s = await getStudio().sheet(m, {
    mode: "textured",
    views: [view],
    tile: o.tile ?? 700,
    ...LOOK,
    ...(o.close ? { close: o.close } : {}),
  } as never);
  const ti = s.tiles[0];
  return sharp(Buffer.from(s.png))
    .extract({ left: ti.x, top: ti.y, width: ti.w, height: ti.h })
    .png()
    .toBuffer();
}

export async function label(png: Buffer, text: string) {
  const m = await sharp(png).metadata();
  const safe = text.replace(/&/g, "and").replace(/</g, "(").replace(/>/g, ")");
  const svg = Buffer.from(
    `<svg width="${m.width}" height="34"><rect width="100%" height="100%" fill="#202226"/><text x="10" y="23" font-family="Segoe UI, Arial" font-size="18" fill="#e8e8e8">${safe}</text></svg>`,
  );
  return sharp({
    create: {
      width: m.width,
      height: m.height + 34,
      channels: 3,
      background: "#202226",
    },
  })
    .composite([
      { input: svg, left: 0, top: 0 },
      { input: png, left: 0, top: 34 },
    ])
    .png()
    .toBuffer();
}

/** Tiles in rows of `cols`, written to `file`. */
export async function grid(tiles: Buffer[], cols: number, file: string) {
  const ms = await Promise.all(tiles.map((b) => sharp(b).metadata()));
  const w = Math.max(...ms.map((m: any) => m.width));
  const h = Math.max(...ms.map((m: any) => m.height));
  const rows = Math.ceil(tiles.length / cols);
  const comp = tiles.map((b, i) => ({
    input: b,
    left: (i % cols) * (w + 8),
    top: Math.floor(i / cols) * (h + 8),
  }));
  await sharp({
    create: {
      width: cols * (w + 8) - 8,
      height: rows * (h + 8) - 8,
      channels: 3,
      background: "#202226",
    },
  })
    .composite(comp)
    .png()
    .toFile(file);
  return file;
}

/** A sheet of a glb as read back: whole views, then close-ups (box in the file's frame). */
export async function sheetOf(
  glbFile: string,
  file: string,
  views: { az: number; el: number; name: string }[],
  closes: { name: string; box: [V3, V3]; az: number; el: number }[],
  cols = 4,
) {
  const m = await getStudio().readMesh(glbFile);
  const tiles: Buffer[] = [];
  for (const v of views) tiles.push(await label(await shot(m, v), v.name));
  for (const c of closes)
    tiles.push(
      await label(
        await shot(
          m,
          { az: c.az, el: c.el, name: c.name },
          {
            // boxes are stated in the toolset's frame; the file is turned (front -Z): x and z flip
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
  return grid(tiles, cols, file);
}

/**
 * A rounded mass as a rails body (a closed ring of rails, sections in metres along z): `n` points
 * round, a section at each of `profile`'s heights (share of `h` from the centre) scaled by its
 * width share; each point's radius jittered by `jitter` (seeded), so the mass is faceted and
 * irregular. Its centre `c` (build frame), half widths `rx`, `ry`, height `h`, turned `rot` rad.
 */
export function blob(o: {
  name: string;
  c: V3;
  rx: number;
  ry: number;
  h: number;
  n?: number;
  profile?: [number, number][];
  jitter?: number;
  seed?: number;
  rot?: number;
  tilt?: V2;
  material: string;
}) {
  const rnd = rng(o.seed ?? 1);
  const n = o.n ?? 9;
  const prof = o.profile ?? [
    [-0.5, 0.45],
    [-0.2, 0.95],
    [0.15, 1],
    [0.4, 0.62],
    [0.5, 0.18],
  ];
  const jit = o.jitter ?? 0.18;
  // one jitter per point and section (a lumpy mass, still star-shaped round its axis)
  const J = prof.map(() =>
    Array.from({ length: n }, () => 1 + jit * (rnd() * 2 - 1)),
  );
  const ph = rnd() * Math.PI * 2;
  const rot = o.rot ?? 0;
  const tilt = o.tilt ?? [0, 0];
  return {
    name: o.name,
    kind: "rails",
    spec: {
      rails: [],
      mirror: false,
      sections: prof.map(([zs, ws], si) => {
        const z = o.c[2] + zs * o.h;
        return {
          at: +z.toFixed(4),
          unit: "m",
          points: Array.from({ length: n }, (_, i) => {
            const a = ph + (i / n) * Math.PI * 2;
            const r = ws * J[si]![i]!;
            const x = o.rx * r * Math.cos(a),
              y = o.ry * r * Math.sin(a);
            return {
              name: `q${i}`,
              x: +(
                o.c[0] +
                x * Math.cos(rot) -
                y * Math.sin(rot) +
                tilt[0] * zs * o.h
              ).toFixed(4),
              y: +(
                o.c[1] +
                x * Math.sin(rot) +
                y * Math.cos(rot) +
                tilt[1] * zs * o.h
              ).toFixed(4),
            };
          }),
        };
      }),
      material: o.material,
      split: "fold",
    },
  };
}

export interface PropSpec {
  name: string;
  /** Craft calls: each its bodies (build frame, z up) and options. */
  crafts: {
    op: string;
    bodies: object[];
    join?: boolean;
    facets?: object;
    turn?: boolean;
    after?: (m: RM) => RM;
  }[];
  materials: Record<string, object>;
  assign: (bodies: string[]) => object[];
  layers: (bodies: string[]) => object[];
  /** The exported material's name (a material slot). */
  material: string;
  nodes?: (bodies: string[]) => object[];
  size?: number;
  rays?: number;
  shading?: object;
  views?: { az: number; el: number; name: string }[];
  closes?: { name: string; box: [V3, V3]; az: number; el: number }[];
  round: string;
  cols?: number;
}

/** One prop: craft(s), surface, export, sheet, delivery row. */
export async function make(p: PropSpec) {
  const lg = log(path.join(OUT, "work", `${p.name}-${p.round}.log`));
  const t0 = performance.now();
  const parts = p.crafts.map((c) => {
    const r = craft(c.op, c.bodies, {
      join: c.join,
      facets: c.facets,
      turn: c.turn,
    });
    for (const l of r.report.slice(0, 3)) lg.say(`  ${l.slice(0, 300)}`);
    return c.after ? c.after(r.mesh) : r.mesh;
  });
  const m = parts.length === 1 ? parts[0]! : concat(parts);
  const ok = parts.every((q) => q.check?.ok);
  lg.say(
    `${p.name}: ${tris(m)} triangles, box ${box(m).size.join(" x ")} m, ${ok ? "valid" : parts.map((q) => q.check?.message).join("; ")}`,
  );
  const bodyNames = [...new Set(m.regions.map((r) => r.op))];
  const s = surface(p.name, {
    mesh: m,
    materials: p.materials,
    assign: p.assign(bodyNames),
    layers: p.layers(bodyNames),
    size: p.size ?? 1024,
    rays: p.rays ?? Number(process.env.RAYS ?? 16),
    shading: p.shading,
  });
  lg.say(`  surface ${s.secs.toFixed(1)} s`);
  for (const l of s.r.reply.split("\n").slice(0, 24))
    lg.say(`  ${l.slice(0, 300)}`);
  const file = path.join(KIT, `${p.name}.glb`);
  const e = exportGlb(file, m, s.r, {
    name: p.material,
    ...(p.nodes ? { nodes: p.nodes(bodyNames) } : {}),
  });
  lg.say(`  ${e.out.reply.split("\n").join("\n  ")}`);
  lg.say(
    `  read back: ${e.back.reply.split("\n")[0]}; problems ${e.back.problems?.length ?? 0}`,
  );
  const secs = (performance.now() - t0) / 1000;
  lg.say(`  ${p.name}: ${e.mb.toFixed(2)} MB, ${secs.toFixed(0)} s`);
  deliver(p.name, {
    file: `kit/${p.name}.glb`,
    mb: +e.mb.toFixed(2),
    tris: tris(m),
    size: box(m).size,
    secs: +secs.toFixed(0),
  });
  const sheet = await sheetOf(
    file,
    path.join(SHEETS, `${p.name}-${p.round}.png`),
    p.views ?? [
      { az: 30, el: 15, name: "az30" },
      { az: 150, el: 15, name: "az150" },
      { az: 260, el: 35, name: "az260 high" },
    ],
    p.closes ?? [],
    p.cols ?? 3,
  );
  lg.save();
  return { file, sheet, mesh: m, tris: tris(m) };
}

/** The delivery list: one row per slot, rewritten after every slot. */
const DELIV = path.join(OUT, "final", "delivery.json");
export function deliver(slot: string, row: Record<string, unknown>) {
  const all = fs.existsSync(DELIV)
    ? JSON.parse(fs.readFileSync(DELIV, "utf8"))
    : {};
  all[slot] = { ...all[slot], ...row };
  fs.writeFileSync(DELIV, JSON.stringify(all, null, 1));
}

export const log = (f: string) => {
  const lines: string[] = [];
  return {
    say: (s: string) => {
      lines.push(s);
      console.log(s);
    },
    save: () => fs.writeFileSync(f, lines.join("\n") + "\n"),
  };
};
