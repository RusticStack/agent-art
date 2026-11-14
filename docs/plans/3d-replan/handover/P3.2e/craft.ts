// Proof helper for P3.2e (not product code; from P3.2b's craft.ts): a craft as bodies through lifted lines,
// compared part by part over a perspective picture through a fitted camera, then joined, faceted
// and shown on look sheets.
//   node docs/plans/3d-replan/handover/P3.2e/craft.ts <config.json> [build] [compare] [facet] [sheets]
// Config (all paths absolute; the picture and its masks come from a tracing state):
//   { "out": "<dir>",
//     "bodies": [{ "name": "hull", "skin": <SkinSpec>, "mirror"?: "<name of the copy at -x>" }],
//     "landmarks"?: [{ "name": "nose_tip", "at": [x, y, z] }],
//     "state"?: "<tracing state.json>",          // picture, masks, and the fitted camera of its document
//     "parts"?: [{ "name": "pod", "picture": "<mask>" | { "rest_of": "<mask>", "minus": ["<mask>", ...] },
//                  "model": "<region, op id or role>" | ["...", ...] }],
//     "facet"?: { "size": 0.6, ... },             // facetBody options
//     "close"?: ["<region or op id>", ...],         // close-ups on the sheets
//     "light"?: { "key": "upper_front_left" | [x, y, z], "space": "world" | "camera", "ratio": 4 } }
// Writes in <out>: parts.json (the bodies side by side, kernel form with landmarks: the mesh for the
// camera op), compare.txt and compare.png (picture parts cyan, model parts as seen orange),
// faceted.json, sheet-*.png.
import fs from "node:fs";
import path from "node:path";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { buildSkin, type SkinSpec } from "../../../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../../../src/core3d/soft/join.ts";
import type { SoftBody } from "../../../../../src/core3d/soft/types.ts";
import {
  basisFromLook,
  trianglesNamed,
} from "../../../../../src/core3d/ref/campairs.ts";
import { comparePerspectiveParts } from "../../../../../src/core3d/compare/perspective.ts";
import { maskLoops } from "../../../../../src/core3d/ref/maskborder.ts";
import { decode, renderCrop } from "../../../../../src/core3d/backends/picture.ts";

type V3 = [number, number, number];
type Config = {
  out: string;
  /** Mesh spacing for every skin that states none, metres. */
  detail?: number;
  bodies: { name: string; skin: SkinSpec; mirror?: string }[];
  landmarks?: { name: string; at: V3 }[];
  state?: string;
  parts?: {
    name: string;
    picture: string | { rest_of: string; minus: string[] };
    model: string | string[];
  }[];
  facet?: Record<string, unknown>;
  close?: string[];
  light?: { key?: string | V3; space?: "world" | "camera"; ratio?: number };
};

const [cfgFile, ...steps] = process.argv.slice(2);
const cfg = JSON.parse(fs.readFileSync(cfgFile, "utf8")) as Config;
const want = new Set(steps.length ? steps : ["build", "compare"]);
fs.mkdirSync(cfg.out, { recursive: true });
const k = await MeshKernel.load();

// ---------------------------------------------------------------- section profiles
// "profiles": { "<name>": [[u, v, "corner name"?], ...] } in units of the section's w and h; a section
// { "profile": "<name>", "w": .., "h": .. } becomes a polygon of those corners.
const profiles = (cfg as unknown as { profiles?: Record<string, [number, number, string?][]> }).profiles ?? {};
// "lifted": "<state>-lifted.json" (trace op lift): its lines are given to every body; "lines" in the
// config add lines stated by hand; "prism": { "<line>": { "from": [x,y,z], "by": [dx,dy,dz] } } a
// straight line from a point along a vector.
const extra = cfg as unknown as {
  lifted?: string;
  lines?: Record<string, V3[]>;
  prism?: Record<string, { from: V3 | string; by: V3 }>;
};
const liftedFile = extra.lifted
  ? (JSON.parse(fs.readFileSync(extra.lifted, "utf8")) as { points: Record<string, V3>; lines: Record<string, V3[]> })
  : { points: {}, lines: {} };
const allLines: Record<string, V3[]> = { ...liftedFile.lines, ...(extra.lines ?? {}) };
// "extend": { "<line>": [[x,y,z], ...] } adds stated points to a lifted line (kept in z order)
for (const [n, pts] of Object.entries((cfg as unknown as { extend?: Record<string, V3[]> }).extend ?? {})) {
  if (!allLines[n]) throw new Error(`extend ${n}: no such line`);
  allLines[n] = [...allLines[n], ...pts].sort((a, b) => a[2] - b[2]);
}
for (const [n, p] of Object.entries(extra.prism ?? {})) {
  const a = typeof p.from === "string" ? liftedFile.points[p.from] : p.from;
  if (!a) throw new Error(`prism ${n}: no lifted point ${String(p.from)}`);
  allLines[n] = [[a[0] + p.by[0], a[1] + p.by[1], a[2] + p.by[2]], a];
}
for (const b of cfg.bodies) {
  const sk = b.skin as unknown as { through?: unknown; lines?: unknown; plate?: { outline: unknown } };
  if (sk.through) sk.lines = allLines;
  if (sk.plate && typeof sk.plate.outline === "string") {
    const l = allLines[sk.plate.outline];
    if (!l) throw new Error(`plate outline ${sk.plate.outline}: no such line`);
    sk.plate.outline = l;
  }
}
for (const b of cfg.bodies)
  for (const s of (b.skin.sections ?? []) as unknown as Record<string, unknown>[]) {
    const pr = typeof s.profile === "string" ? profiles[s.profile] : undefined;
    if (!pr) continue;
    const w = s.w as number;
    const h = s.h as number;
    s.shape = "polygon";
    s.points = pr.map(([u, v, n]) => (n ? { at: [u * w, v * h], name: n } : [u * w, v * h]));
    delete s.profile;
    delete s.w;
    delete s.h;
  }

// ---------------------------------------------------------------- bodies side by side
const built: { name: string; body: SoftBody; mirror?: string }[] = [];
for (const b of cfg.bodies) {
  const t = Date.now();
  const body = buildSkin(b.name, cfg.detail ? { detail: cfg.detail, ...b.skin } : b.skin);
  built.push({ name: b.name, body, mirror: b.mirror });
  console.log(
    `${b.name}: ${body.mesh.triangles.length / 3} triangles (${Date.now() - t} ms)${body.report.length ? `; ${body.report[0]}` : ""}`,
  );
}

/** The bodies as one mesh (not joined): mirrored copies flipped in x with their own op id. */
function sideBySide(): {
  positions: number[];
  triangles: number[];
  region: number[];
  regions: { name: string; op: string }[];
} {
  const positions: number[] = [];
  const triangles: number[] = [];
  const region: number[] = [];
  const regions: { name: string; op: string }[] = [];
  const add = (m: RegionMesh, op: string, rename: string | null) => {
    const o = positions.length / 3;
    const r0 = regions.length;
    for (const r of m.regions) {
      const name = rename ? r.name.replace(/^[^:]*:/, `${rename}:`) : r.name;
      regions.push({ name, op: rename ?? op });
    }
    for (let i = 0; i < m.positions.length; i += 3)
      positions.push(
        rename ? -m.positions[i] : m.positions[i],
        m.positions[i + 1],
        m.positions[i + 2],
      );
    for (let t = 0; t < m.triangles.length; t += 3) {
      const a = m.triangles[t] + o;
      const b = m.triangles[t + 1] + o;
      const c = m.triangles[t + 2] + o;
      if (rename) triangles.push(a, c, b);
      else triangles.push(a, b, c);
      region.push(m.region[t / 3] + r0);
    }
  };
  for (const b of built) {
    add(b.body.mesh, b.name, null);
    if (b.mirror) add(b.body.mesh, b.name, b.mirror);
  }
  return { positions, triangles, region, regions };
}

let side = sideBySide();
fs.writeFileSync(
  path.join(cfg.out, "parts.json"),
  JSON.stringify({ ...side, hardEdges: [], landmarks: cfg.landmarks ?? [] }),
);
console.log(
  `parts.json: ${side.triangles.length / 3} triangles, ${side.regions.length} regions`,
);

// ---------------------------------------------------------------- compare over the picture
type St = {
  picture: string;
  width: number;
  height: number;
  doc: string;
  masks: { name: string; png: string }[];
  outlines?: { name: string; accepted?: boolean; closed?: boolean; segments?: unknown[] }[];
};
let look: Record<string, unknown> | null = null;
let st: St | null = null;
if (cfg.state) {
  st = JSON.parse(fs.readFileSync(cfg.state, "utf8")) as St;
  const doc = JSON.parse(fs.readFileSync(st.doc, "utf8"));
  look = doc.references.pictures[0].camera ?? null;
}

async function maskOf(name: string): Promise<Uint8Array> {
  const m = st!.masks.find((x) => x.name === name);
  const o = st!.outlines?.find((x) => x.name === name && x.accepted && x.closed);
  if (!m && o) {
    const { maskFromPolygon } = await import("../../../../../src/core3d/ref/mask.ts");
    const { sampleSegments } = await import("../../../../../src/core3d/ref/fit.ts");
    const cov = maskFromPolygon(sampleSegments(o.segments as never, 1), st!.width, st!.height);
    return Uint8Array.from(cov.a, (v) => (v >= 0.5 ? 255 : 0));
  }
  if (!m) throw new Error(`no mask or accepted outline ${name} in the state`);
  const r = await decode(m.png);
  const out = new Uint8Array(st!.width * st!.height);
  for (let i = 0; i < out.length; i++) out[i] = r.data[i * r.channels];
  return out;
}

type PartIn = { name: string; mask: Uint8Array; models: string[] };
async function pictureParts(): Promise<PartIn[]> {
  const out: PartIn[] = [];
  for (const p of cfg.parts ?? []) {
    let mask: Uint8Array;
    if (typeof p.picture === "string") mask = await maskOf(p.picture);
    else {
      mask = await maskOf(p.picture.rest_of);
      for (const n of p.picture.minus) {
        const o = await maskOf(n);
        for (let i = 0; i < mask.length; i++) if (o[i] >= 128) mask[i] = 0;
      }
    }
    out.push({ name: p.name, mask, models: Array.isArray(p.model) ? p.model : [p.model] });
  }
  return out;
}
function withTris(ps: PartIn[]) {
  const names = side.regions.map((r) => r.name);
  return ps.map((p) => {
    const tris = [...new Set(p.models.flatMap((m) => trianglesNamed(side.region, names, m)))];
    if (!tris.length) console.log(`(${p.name}: no model triangles for ${p.models.join(", ")})`);
    return { name: p.name, mask: p.mask, tris };
  });
}

// ---------------------------------------------------------------- fit bodies over the picture
// "fit": [{ "body": "pod", "parts": ["pod_near"], "what": ["size", "position"], "only"?: [handle names] }]
// Nelder-Mead over the body's skin handles (fit/handles.ts) on the mean gap of the named parts.
const fits = (cfg as unknown as { fit?: { body: string; parts: string[]; what?: string[]; only?: string[]; iters?: number }[] }).fit ?? [];
if (want.has("fit") && st && look && fits.length) {
  const { partHandles } = await import("../../../../../src/core3d/fit/handles.ts");
  const { nelderMead } = await import("../../../../../src/core3d/ref/camera.ts");
  const W = st.width;
  const H = st.height;
  const B = basisFromLook(look as never, W, H);
  const all = await pictureParts();
  for (const f of fits) {
    const bi = cfg.bodies.findIndex((b) => b.name === f.body);
    const op = { id: f.body, kind: "skin", params: cfg.bodies[bi].skin } as never;
    let hs = partHandles(op, f.body, (f.what ?? ["size", "position"]) as never);
    if (f.only) hs = hs.filter((h) => f.only!.includes(h.name));
    const sel = all.filter((p) => f.parts.includes(p.name));
    const p0 = cfg.bodies[bi].skin as unknown as Record<string, unknown>;
    const x0 = hs.map((h) => h.get(p0 as never));
    const apply = (x: number[]) => {
      let p = p0;
      hs.forEach((h, i) => {
        p = h.set(p as never, x[i]) as never;
      });
      return p;
    };
    let evals = 0;
    const cost = (x: number[]): number => {
      evals++;
      try {
        const spec = apply(x) as unknown as SkinSpec;
        built[bi] = { ...built[bi], body: buildSkin(f.body, cfg.detail ? { detail: cfg.detail, ...spec } : spec) };
      } catch {
        return 1e6;
      }
      side = sideBySide();
      const r = comparePerspectiveParts({ positions: side.positions, indices: side.triangles }, B, W, H, withTris(sel));
      return r.parts.reduce((a, q) => a + (Number.isFinite(q.meanPx) ? q.meanPx + 30 * (1 - q.overlap) : 1e4), 0);
    };
    const t = Date.now();
    const c0 = cost(x0);
    const steps = x0.map((v) => Math.max(0.05, Math.abs(v) * 0.08));
    const best = nelderMead(cost, x0, steps, f.iters ?? 60);
    const c1 = cost(best);
    const keep = c1 < c0 ? best : x0;
    cfg.bodies[bi].skin = apply(keep) as unknown as SkinSpec;
    built[bi] = { ...built[bi], body: buildSkin(f.body, cfg.detail ? { detail: cfg.detail, ...cfg.bodies[bi].skin } : cfg.bodies[bi].skin) };
    side = sideBySide();
    console.log(
      `fit ${f.body} on ${f.parts.join(", ")}: cost ${c0.toFixed(1)} -> ${Math.min(c0, c1).toFixed(1)} (${evals} rebuilds, ${Date.now() - t} ms)\n  ${hs.map((h, i) => `${h.name} ${x0[i].toFixed(3)} -> ${keep[i].toFixed(3)}`).join("\n  ")}`,
    );
  }
  fs.writeFileSync(path.join(cfg.out, "fitted.config.json"), JSON.stringify(cfg, null, 1));
  fs.writeFileSync(path.join(cfg.out, "parts.json"), JSON.stringify({ ...side, hardEdges: [], landmarks: cfg.landmarks ?? [] }));
}

if (want.has("compare") && st && look) {
  const W = st.width;
  const H = st.height;
  const B = basisFromLook(look as never, W, H);
  const parts = withTris(await pictureParts());
  const t = Date.now();
  const res = comparePerspectiveParts(
    { positions: side.positions, indices: side.triangles },
    B,
    W,
    H,
    parts,
  );
  const text = [`compare over the picture (${Date.now() - t} ms):`, ...res.lines].join("\n");
  console.log(text);
  fs.writeFileSync(path.join(cfg.out, "compare.txt"), text);
  // picture parts cyan, model parts as seen orange
  const svg: string[] = [];
  const { groupRenderBasis } = await import("../../../../../src/core3d/ref/campairs.ts");
  const nt = side.triangles.length / 3;
  const top = 26;
  const pathOf = (pts: [number, number][]) =>
    `M${pts.map((q) => `${q[0].toFixed(1)},${(q[1] + top).toFixed(1)}`).join("L")}Z`;
  parts.forEach((p, i) => {
    for (const l of maskLoops({ width: W, height: H, a: p.mask }))
      svg.push(`<path d="${pathOf(l.pts)}" fill="none" stroke="#36e0ff" stroke-width="1.6"/>`);
    const g = new Int32Array(nt).fill(-1);
    for (const t2 of p.tris) g[t2] = 0;
    const ids = groupRenderBasis(
      { positions: side.positions, indices: side.triangles },
      g,
      B,
      W,
      H,
    ).ids;
    const a = new Uint8Array(W * H);
    for (let j = 0; j < a.length; j++) a[j] = ids[j] === 0 ? 255 : 0;
    for (const l of maskLoops({ width: W, height: H, a }))
      svg.push(`<path d="${pathOf(l.pts)}" fill="none" stroke="#ff8c1a" stroke-width="1.6"/>`);
    const r = res.parts[i];
    if (r.worstAt)
      svg.push(
        `<circle cx="${r.worstAt[0]}" cy="${r.worstAt[1] + top}" r="12" fill="none" stroke="#ff2a2a" stroke-width="2.5"/>`,
        `<text x="${r.worstAt[0] + 15}" y="${r.worstAt[1] + top}" font-family="sans-serif" font-size="14" fill="#ff2a2a" stroke="#000" stroke-width="3" paint-order="stroke">${p.name} ${r.worstPx} px</text>`,
      );
  });
  svg.push(
    `<text x="6" y="18" font-family="sans-serif" font-size="15" fill="#eee">cyan: picture parts; orange: model parts as seen through the fitted camera; red: worst gap per part</text>`,
  );
  await renderCrop(
    st.picture,
    { x: 0, y: 0, w: W, h: H },
    1,
    { left: 0, top },
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H + top}">${svg.join("")}</svg>`,
    path.join(cfg.out, "compare.png"),
    true,
  );
}

// ---------------------------------------------------------------- join, facet, sheets
if (want.has("facet") || want.has("sheets")) {
  const t = Date.now();
  let m: RegionMesh;
  try {
    const joined = joinBodies(
      k,
      "craft",
      built.map((b) => ({ name: b.name, body: b.body, mirror: !!b.mirror })),
    );
    console.log(`joined (${Date.now() - t} ms): ${joined.report.slice(0, 3).join("; ")}`);
    const t2 = Date.now();
    const f = facetBody(k, joined, {
      size: 0.6,
      uneven: 0.6,
      seed: 3,
      symmetry: true,
      ...(cfg.facet ?? {}),
    });
    console.log(`faceted (${Date.now() - t2} ms):\n  ${f.report.join("\n  ")}`);
    m = f.mesh;
  } catch (e) {
    // a join fault is reported, and the bodies are shown side by side, not joined or faceted
    console.log(`JOIN FAULT: ${(e as Error).message.split("\n")[0]}`);
    m = {
      positions: Float64Array.from(side.positions),
      triangles: Uint32Array.from(side.triangles),
      region: Uint32Array.from(side.region),
      regions: side.regions,
      hardEdges: new Uint32Array(0),
    } as unknown as RegionMesh;
  }
  console.log(
    `faceted: ${m.triangles.length / 3} triangles, ${m.check?.ok ? "valid" : `NOT valid: ${m.check?.message}`}`,
  );
  fs.writeFileSync(path.join(cfg.out, "faceted.json"), JSON.stringify(meshToJSON(m)));
  if (want.has("sheets")) {
    const studio = new Studio();
    const lookMesh = fromRegionMesh(m, (m as { tone?: unknown }).tone ? "tone" : "clay");
    const light = cfg.light ?? { key: "upper_front_left", ratio: 4 };
    const hasTone = !!(m as { tone?: unknown }).tone;
    const base = { edges: "both" as const, ...(hasTone ? { mode: "colors" as const } : {}), light };
    const write = async (name: string, opts: Record<string, unknown>) => {
      const s = await studio.sheet(lookMesh, { ...base, ...opts });
      const file = path.join(cfg.out, `${name}.png`);
      fs.writeFileSync(file, s.png);
      console.log(
        `${file}: light ${s.light}${s.overlay ? `; overlay gap ${s.overlay.gapPx} px` : ""}${s.closeCamera ? `; ${s.closeCamera}` : ""}`,
      );
    };
    await write("sheet-views", {});
    if (st && look) {
      const view = { camera: look, name: "picture camera" };
      await write("sheet-picture", {
        views: [],
        tile: Math.max(700, Math.min(1000, st.height)),
        reference: { file: st.picture, view },
      });
    }
    for (const c of cfg.close ?? [])
      await write(`sheet-close-${c.replace(/[^a-z0-9_.-]/gi, "_")}`, {
        views: ["front_left", "left", "top", "front"],
        close: { region: c, pad: 0.3 },
      });
    await studio.close();
  }
}
