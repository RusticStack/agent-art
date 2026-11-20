// Shared layer of the beta-2 tools (art_solid, art_surface, art_look): the asset store per project,
// the history for undo, the build (hard builder, one mesh by default) and the surface pass. Thin:
// every step is a core3d call that already works end to end; nothing is computed here.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { folderStore } from "../base/store.js";
import type { Store } from "../base/store.js";
import type { Cad } from "../core3d/backends/cad.ts";
import { addOps, createDoc, loadDoc, saveDoc } from "../core3d/doc/index.ts";
import type {
  AssetDoc,
  EditResult,
  History,
  JsonObject,
  OpSpec,
} from "../core3d/doc/index.ts";
import {
  record,
  startHistory,
  undo as undoHistory,
} from "../core3d/doc/index.ts";
import type { BuildReport, HardBuilder } from "../core3d/hard/build.ts";
import type { RegionMesh } from "../core3d/kernel/mesh/types.ts";
import type { Part as PartT } from "../core3d/kernel/exact/part.ts";
import type {
  SurfaceCache,
  SurfaceResult,
} from "../core3d/surface/statements.ts";

/** The solid every recipe op belongs to (one exact solid per asset). */
export const SOLID = "main";
/** The tool-made union of every top-level body. */
export const ONE_MESH = "one_mesh";
const HISTORY_MAX = 40;

type Load3d = (name: string) => Promise<any>;
type Backend =
  { home?: string; project?: unknown; load3d?: Load3d } | undefined;

// The 3D libraries come through the server (`backend.load3d`: the plain import, else the set-up
// folder of `agent-art setup 3d`), so the installed package finds them; without it, the plain import.
let load3d: Load3d | null = null;
export const importer = (): { importer?: Load3d } =>
  load3d ? { importer: load3d } : {};

/** `<home>/projects3d/<project or _>`: the asset store of the bound project. */
export function storeDir(backend: Backend): string {
  const home =
    backend?.home ??
    process.env.AGENT_ART_HOME ??
    path.join(os.homedir(), ".agent-art");
  const p = backend?.project;
  const name =
    typeof p === "string" ? p : ((p as { name?: string } | null)?.name ?? "_");
  return path.join(home, "projects3d", name.replace(/[^A-Za-z0-9_-]/g, "_"));
}

export interface Asset {
  store: Store;
  dir: string;
  /** The asset's output folder (maps, sheets, exports). */
  out: string;
  doc: AssetDoc;
  meta: Meta;
}

interface Meta {
  one_mesh: boolean;
  /** Mesh tolerance, metres (default 0.0002): curved and twisted faces are split until they lie this near. */
  chord?: number;
  history: History;
}

const metaKey = (name: string) => `assets3d-meta/${name}.json`;

export function openAsset(backend: Backend, name: unknown): Asset {
  if (typeof name !== "string" || !name)
    throw new Error('asset: give the asset\'s name, e.g. { asset: "crate" }');
  if (backend?.load3d) load3d ??= backend.load3d.bind(backend);
  const dir = storeDir(backend);
  const store = folderStore(dir);
  const doc = loadDoc(store, name);
  const meta = (store.readJSON(metaKey(name)) as Meta | null) ?? {
    one_mesh: true,
    history: startHistory({
      doc,
      change: { edit: "load", ids: [], text: "loaded" },
    }),
  };
  return { store, dir, out: outDir(dir, name), doc, meta };
}

function outDir(dir: string, name: string): string {
  const d = path.join(dir, "out", name);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

/** A new asset (replacing one of that name). */
export function newAsset(
  backend: Backend,
  first: EditResult,
  oneMesh: boolean,
): Asset {
  if (backend?.load3d) load3d ??= backend.load3d.bind(backend);
  const dir = storeDir(backend);
  const store = folderStore(dir);
  const a: Asset = {
    store,
    dir,
    out: outDir(dir, first.doc.name),
    doc: first.doc,
    meta: { one_mesh: oneMesh, history: startHistory(first) },
  };
  save(a);
  return a;
}

/** Records an edit and saves. */
export function commit(a: Asset, r: EditResult): void {
  a.doc = r.doc;
  const h = record(a.meta.history, r);
  if (h.entries.length > HISTORY_MAX) {
    const cut = h.entries.length - HISTORY_MAX;
    h.entries = h.entries.slice(cut);
    h.at -= cut;
  }
  a.meta.history = h;
  save(a);
}

export function undoAsset(a: Asset, steps = 1): string {
  const h = undoHistory(a.meta.history, steps);
  a.meta.history = h;
  a.doc = h.entries[h.at]!.doc;
  save(a);
  return h.entries[h.at]!.change.text;
}

function save(a: Asset): void {
  saveDoc(a.store, a.doc);
  a.store.writeJSON(metaKey(a.doc.name), a.meta);
}

/** Recipe ops as given to the tools -> addOps specs on the one solid, with the default stage. */
export function opSpecs(ops: unknown): OpSpec[] {
  if (!Array.isArray(ops) || !ops.length)
    throw new Error(
      'recipe: give a list of ops, e.g. [{id:"box", kind:"stack", params:{blocks:[...]}}]',
    );
  return ops.map((o: Record<string, unknown>, i) => {
    if (!o || typeof o.id !== "string" || typeof o.kind !== "string")
      throw new Error(`recipe op ${i + 1}: needs id and kind`);
    if (o.kind === "place")
      throw new Error(
        `recipe op "${o.id}": kind place is not offered by art_solid`,
      );
    const inputs = Array.isArray(o.inputs) ? (o.inputs as string[]) : [];
    const stage =
      (o.stage as OpSpec["stage"]) ??
      (o.kind === "finish" ? "finish" : inputs.length ? "features" : "form");
    return {
      id: o.id,
      kind: o.kind,
      solid: SOLID,
      stage,
      params: (o.params ?? {}) as JsonObject,
      inputs,
      ...(typeof o.after === "string" ? { after: o.after } : {}),
      ...(typeof o.before === "string" ? { before: o.before } : {}),
    };
  });
}

export function createAsset(name: string, ops: unknown): EditResult {
  const first = createDoc({ name, solids: [{ name: SOLID, kind: "exact" }] });
  const r = addOps(first.doc, opSpecs(ops));
  return {
    doc: r.doc,
    change: {
      ...r.change,
      edit: "create",
      text: `created ${name}: ${r.change.text}`,
    },
  };
}

/** Ops no other op takes: the top-level bodies. */
export function topLevel(doc: AssetDoc): string[] {
  const used = new Set(doc.ops.flatMap((o) => o.inputs));
  return doc.ops.filter((o) => !used.has(o.id)).map((o) => o.id);
}

/** The document as built: with the one-mesh union of the top-level bodies when there are several. */
export function builtDoc(doc: AssetDoc, oneMesh: boolean): AssetDoc {
  const top = topLevel(doc);
  if (!oneMesh || top.length < 2) return doc;
  return addOps(doc, [
    {
      id: ONE_MESH,
      kind: "union",
      solid: SOLID,
      stage: "finish",
      params: {},
      inputs: top,
    },
  ]).doc;
}

// ---- libraries, loaded once per process ----

let cadP: Promise<Cad> | null = null;
export function cad(): Promise<Cad> {
  cadP ??= import("../core3d/backends/cad.ts").then((m) =>
    m.loadCad(importer()),
  );
  return cadP;
}

const builders = new Map<string, HardBuilder>();
async function builder(dir: string): Promise<HardBuilder> {
  let b = builders.get(dir);
  if (!b) {
    const { HardBuilder } = await import("../core3d/hard/build.ts");
    b = new HardBuilder(await cad(), {
      disk: path.join(dir, "cache", "hard-build"),
    });
    builders.set(dir, b);
  }
  return b;
}

export interface Built {
  report: BuildReport;
  mesh: RegionMesh | null;
  top: string[];
}

/** Builds the asset (check: refusals only). The mesh is the model's, or every top-level part joined. */
export async function build(
  a: Asset,
  o: { check?: boolean; doc?: AssetDoc } = {},
): Promise<Built> {
  const src = o.doc ?? a.doc;
  const doc = builtDoc(src, a.meta.one_mesh);
  const b = await builder(a.dir);
  const report = await b.build(doc, { check: !!o.check });
  const top = topLevel(doc);
  if (o.check || !report.ok) return { report, mesh: null, top };
  const { partMesh } = await import("../core3d/place/geometry.ts");
  const { Part } = await import("../core3d/kernel/exact/part.ts");
  const c = await cad();
  const meshes = top
    .map((id) => report.results.get(id))
    .filter((v) => v instanceof Part)
    .map((p) => partMesh(c, p as PartT, a.meta.chord ?? 0.0002));
  return { report, mesh: meshes.length ? join(meshes) : null, top };
}

function join(ms: RegionMesh[]): RegionMesh {
  if (ms.length === 1) return ms[0]!;
  let nv = 0,
    nt = 0,
    nh = 0;
  for (const m of ms)
    ((nv += m.positions.length),
      (nt += m.triangles.length),
      (nh += m.hardEdges.length));
  const out: RegionMesh = {
    positions: new Float64Array(nv),
    triangles: new Uint32Array(nt),
    region: new Uint32Array(nt / 3),
    regions: [],
    hardEdges: new Uint32Array(nh),
  };
  let v = 0,
    t = 0,
    h = 0;
  for (const m of ms) {
    out.positions.set(m.positions, v);
    const base = v / 3;
    m.triangles.forEach((x, i) => (out.triangles[t + i] = x + base));
    m.hardEdges.forEach((x, i) => (out.hardEdges[h + i] = x + base));
    const r0 = out.regions.length;
    m.region.forEach((x, i) => (out.region[t / 3 + i] = x + r0));
    out.regions.push(...m.regions);
    ((v += m.positions.length),
      (t += m.triangles.length),
      (h += m.hardEdges.length));
  }
  return out;
}

/** Bounds of a mesh, metres (rounded to 0.1 mm). */
export function bounds(m: RegionMesh): {
  min: number[];
  max: number[];
  size: number[];
} {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i++) {
    const k = i % 3,
      x = m.positions[i]!;
    if (x < min[k]!) min[k] = x;
    if (x > max[k]!) max[k] = x;
  }
  const r = (x: number) => Math.round(x * 1e4) / 1e4;
  return {
    min: min.map(r),
    max: max.map(r),
    size: max.map((x, k) => r(x - min[k]!)),
  };
}

export const refusalsOf = (r: BuildReport) =>
  r.refusals.map((x) => ({
    id: x.id,
    code: x.code,
    cause: x.cause,
    place: x.place,
    fix: x.fix,
  }));

/** The build failed or was refused: a reply that says why, with the fixes. */
export function buildFailure(r: BuildReport): Error {
  const lines = r.refusals.map(
    (x) =>
      `${x.id} (${x.code}): ${x.cause} ${x.place ? `at ${x.place}` : ""}; fix: ${x.fix}`,
  );
  return new Error(
    `build refused: ${lines.join(" | ") || r.notes.join(" | ") || "no model"}`,
  );
}

// ---- surface ----

const caches = new Map<string, SurfaceCache>();

export interface Surfaced {
  mesh: RegionMesh;
  surface: SurfaceResult;
  built: Built;
}

/** Builds and evaluates the surface (with `surface.detail`: the plain build, the detailed one baked onto it). */
export async function surfaced(a: Asset): Promise<Surfaced> {
  const S = await import("../core3d/surface/statements.ts");
  const spec = S.surfaceOf(a.doc);
  let built: Built, high: RegionMesh | undefined;
  if (spec.detail?.features?.length) {
    const { plainDoc } = await import("../core3d/surface/detail-doc.ts");
    const hi = await build(a);
    if (!hi.mesh) throw buildFailure(hi.report);
    high = hi.mesh;
    built = await build(a, { doc: plainDoc(a.doc, spec.detail.features).doc });
  } else built = await build(a);
  if (!built.mesh) throw buildFailure(built.report);
  const key = `${a.dir}|${a.doc.name}`;
  let cache = caches.get(key);
  if (!cache)
    caches.set(
      key,
      (cache = new S.SurfaceCache({
        disk: path.join(a.dir, "cache", "surface"),
      })),
    );
  const surface = S.evaluateSurface(
    a.doc,
    built.mesh,
    high ? { high } : {},
    cache,
  );
  return { mesh: built.mesh, surface, built };
}

export const hasSurface = (doc: AssetDoc): boolean =>
  !!doc.surface && Object.keys(doc.surface).length > 0;

/** Short relative-free path for replies (forward slashes). */
export const fwd = (p: string) => p.replace(/\\/g, "/");
