// Renderer backend: the only file that starts the headless browser and talks to the renderer
// library (three.js, loaded by the studio page in src/core3d/look/page/).
// One browser per process, launched on first use and shared: each Renderer takes a page (a warm one
// left by an earlier Renderer when there is one) and gives it back on close. The browser closes when
// the last Renderer closes, unless a hold (holdRenderer) keeps it warm for a long-lived host.
// Transport: binary fields (Uint8Array) go to the page as bytes the route serves at /blob/<id>, which
// the page fetches as ArrayBuffers; pictures come back as bytes.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";
import { kernels, kernelStatus } from "./kernels.ts";
import type { RasterKernels, RasterScene } from "./kernels.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LOOK_DIR = path.join(HERE, "..", "look", "page");
const ORIGIN = "http://studio.local";
export const INSTALL_HINT = "agent-art setup 3d";
/** For a source checkout (developers). */
export const DEV_INSTALL_HINT = "npm run test:e2e:install";

/** Binary data on the wire: bytes (sent through the route), or base64 text from older callers. */
export type Bytes = Uint8Array | string;
/** Transport shapes exchanged with the studio page. */
export type WireMesh = {
  positions: Bytes;
  indices: Bytes;
  faceColors: Bytes | null;
};
/** A perspective camera in metres (world = the mesh's own coordinates). */
export type WireCamera = {
  fov?: number;
  position?: number[];
  target?: number[];
  az?: number;
  el?: number;
  distance?: number;
  /** Camera to world, 16 numbers, column-major. */
  matrix?: number[];
  /** Projection, 16 numbers, column-major (replaces fov). */
  projection?: number[];
};
export type WireView = {
  name: string;
  az?: number;
  el?: number;
  camera?: WireCamera;
};
export type WireMarks = {
  regions?: { n: number; region: number }[];
  landmarks?: { n: number; at: number[] }[];
  edges?: { n: number; points: number[][] }[];
};
export type WireSheetRequest = WireMesh & {
  useColors: boolean;
  clay?: string;
  edges?: "feature" | "hard" | "both" | "none";
  hardEdges?: Bytes | null;
  regions?: Bytes | null;
  marks?: WireMarks;
  faults?: { n: number; tris: number[] }[];
  light?: { key?: number[]; ratio?: number };
  scale?: { mode: "fit" | "shared" | "fixed"; mpp?: number };
  focus?: { min: number[]; max: number[] } | null;
  glb?: Bytes;
  textured?: boolean;
  views: WireView[];
  /** Set by the cpu backend: the page takes its id and mask passes and their numbers from Node. */
  measure?: "cpu" | "compare";
  tile: number;
  band: number;
  gap: number;
  columns: number;
  reference?: {
    data: Bytes;
    mime: string;
    crop?: number[];
    flip?: boolean;
    height?: number;
    view: WireView;
    mpp?: number;
    at?: number[];
  };
};
export type TileRect = {
  name: string;
  az?: number;
  el?: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Metres per pixel (orthographic tiles), null in perspective. */
  mpp?: number | null;
  /** Marks drawn in this tile: number and tile pixel. */
  marks?: { n: number; x: number; y: number }[];
};
export type WireSheet = {
  png: Uint8Array;
  width: number;
  height: number;
  tiles: TileRect[];
  backdrop: string;
  /** With a reference at a known scale: the largest outline gap, in reference pixels. */
  overlay?: { gapPx: number; at: number[]; on: "model" | "reference" } | null;
};

/** <home>/setup3d, where `agent-art setup 3d` installs the libraries and the browser. */
function setupHome(): string | null {
  const h = process.env.AGENT_ART_HOME;
  return h ? path.join(path.resolve(h), "setup3d") : null;
}

/** require() from <home>/setup3d (null without a home or a set-up folder). */
function setupRequire(): NodeJS.Require | null {
  const dir = setupHome();
  if (!dir || !fs.existsSync(path.join(dir, "node_modules"))) return null;
  return createRequire(path.join(dir, "package.json"));
}

function threeDir(): string {
  // three's package entry resolves to build/three.module.js (or .cjs); the package root is two levels up.
  let entry: string;
  try {
    entry = fileURLToPath(import.meta.resolve("three"));
  } catch (e) {
    const req = setupRequire();
    if (!req) throw e;
    entry = req.resolve("three");
  }
  return path.resolve(path.dirname(entry), "..");
}

type Chromium = (typeof import("playwright"))["chromium"];

const notFound = (e: unknown) => {
  const code = (e as { code?: string })?.code;
  return code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND";
};

/** playwright: the normal import first, then <home>/setup3d. */
async function loadChromium(): Promise<Chromium> {
  try {
    return (await import("playwright")).chromium;
  } catch (e) {
    if (!notFound(e)) throw e;
  }
  const req = setupRequire();
  if (req) {
    try {
      return (req("playwright") as typeof import("playwright")).chromium;
    } catch (e) {
      if (!notFound(e)) throw e;
    }
  }
  throw new Error(
    `renderer: the playwright package is missing. Install it with: ${INSTALL_HINT} (in a source checkout: npm ci, then ${DEV_INSTALL_HINT}).`,
  );
}

const MIME: Record<string, string> = {
  ".js": "text/javascript",
  ".html": "text/html",
  ".json": "application/json",
};

/** Bytes waiting for the page to fetch them at /blob/<id>; removed when the call ends. */
const BLOBS = new Map<string, Uint8Array>();
let blobSeq = 0;

/** A copy of `v` with every Uint8Array replaced by { $blob: url }; the ids are pushed to `ids`. */
function toWire(v: unknown, ids: string[]): unknown {
  if (v instanceof Uint8Array) {
    const id = String(++blobSeq);
    BLOBS.set(id, v);
    ids.push(id);
    return { $blob: `${ORIGIN}/blob/${id}` };
  }
  if (Array.isArray(v)) return v.map((x) => toWire(x, ids));
  if (
    v &&
    typeof v === "object" &&
    Object.getPrototypeOf(v) === Object.prototype
  ) {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = toWire(x, ids);
    return o;
  }
  return v;
}

/** Bytes from the page: a Uint8Array, or base64 text. */
export function bytesOf(b: Bytes): Uint8Array {
  return typeof b === "string" ? new Uint8Array(Buffer.from(b, "base64")) : b;
}

// ---- the shared browser
let browserP: Promise<Browser> | null = null;
let users = 0;
let holds = 0;
/** Warm pages given back by closed Renderers, for the next one. */
const idle: Page[] = [];

async function launch(): Promise<Browser> {
  if (
    !process.env.PLAYWRIGHT_BROWSERS_PATH &&
    fs.existsSync("C:\\dev-overflow\\playwright")
  ) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = "C:\\dev-overflow\\playwright";
  }
  // the browser `agent-art setup 3d` installed
  const set = setupHome();
  const own = set ? path.join(set, "browsers") : null;
  if (!process.env.PLAYWRIGHT_BROWSERS_PATH && own && fs.existsSync(own))
    process.env.PLAYWRIGHT_BROWSERS_PATH = own;
  const chromium = await loadChromium();
  try {
    // headless with no channel: Playwright runs chrome-headless-shell
    return await chromium.launch({
      headless: true,
      args: [
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--ignore-gpu-blocklist",
      ],
    });
  } catch (e) {
    const msg = String((e as Error).message || e);
    if (
      /Executable doesn't exist|browserType\.launch/.test(msg) &&
      /exist|install/i.test(msg)
    ) {
      throw new Error(
        `renderer: headless Chromium is not installed. Install it with: ${INSTALL_HINT} (in a source checkout: ${DEV_INSTALL_HINT})`,
      );
    }
    throw new Error(
      `renderer: could not start headless Chromium: ${msg.split("\n")[0]}`,
    );
  }
}

async function sharedBrowser(): Promise<Browser> {
  if (!browserP) {
    const p = launch();
    browserP = p;
    p.catch(() => {
      if (browserP === p) browserP = null;
    });
  }
  const b = await browserP;
  if (!b.isConnected()) {
    browserP = null;
    idle.length = 0;
    return sharedBrowser();
  }
  return b;
}

/** Closes the browser when nothing uses or holds it. */
async function release(): Promise<void> {
  if (users > 0 || holds > 0 || !browserP) return;
  const p = browserP;
  browserP = null;
  idle.length = 0;
  try {
    await (await p).close();
  } catch {
    /* it never started, or is gone already */
  }
}

/**
 * Keeps the shared browser and a warm page open between Renderers until the hold is released
 * (`await using h = holdRenderer()`). For a long-lived host; one-shot callers need none.
 */
export function holdRenderer(): AsyncDisposable & {
  release(): Promise<void>;
} {
  holds++;
  let done = false;
  const off = async () => {
    if (done) return;
    done = true;
    holds--;
    await release();
  };
  return { release: off, [Symbol.asyncDispose]: off };
}

/** Browser state for tests: launched or not, pages in use and warm. */
export function rendererState(): {
  launched: boolean;
  users: number;
  holds: number;
  warm: number;
} {
  return { launched: !!browserP, users, holds, warm: idle.length };
}

async function openPage(b: Browser): Promise<Page> {
  const page = await b.newPage();
  const three = threeDir();
  await page.route(`${ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith("/blob/")) {
      const bytes = BLOBS.get(url.pathname.slice("/blob/".length));
      if (!bytes) await route.fulfill({ status: 404, body: "not found" });
      else
        await route.fulfill({
          status: 200,
          contentType: "application/octet-stream",
          body: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        });
      return;
    }
    let file: string | null = null;
    if (url.pathname.startsWith("/three/"))
      file = path.join(three, url.pathname.slice("/three/".length));
    else if (url.pathname.startsWith("/look/"))
      file = path.join(LOOK_DIR, url.pathname.slice("/look/".length));
    else if (url.pathname === "/") file = path.join(LOOK_DIR, "studio.html");
    const root = file && (file.startsWith(three) ? three : LOOK_DIR);
    if (
      !file ||
      !root ||
      !path.resolve(file).startsWith(root) ||
      !fs.existsSync(file)
    ) {
      await route.fulfill({ status: 404, body: "not found" });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: MIME[path.extname(file)] || "application/octet-stream",
      body: fs.readFileSync(file),
    });
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  ERRORS.set(page, errors);
  await loadStudio(page);
  return page;
}

/** Page errors seen since the studio last loaded, per page. */
const ERRORS = new WeakMap<Page, string[]>();

/** (Re)loads the studio: a reused page starts from the same state as a new one. */
async function loadStudio(page: Page): Promise<void> {
  const errors = ERRORS.get(page)!;
  errors.length = 0;
  await page.goto(`${ORIGIN}/`);
  try {
    await page.waitForFunction("window.studio && window.studio.ready", null, {
      timeout: 20000,
    });
  } catch {
    await page.close().catch(() => {});
    throw new Error(
      `renderer: the studio page did not load${errors.length ? `: ${errors[0]}` : ""}`,
    );
  }
}

/**
 * The renderer backends by name. "cpu" (the default, package B5): the Rust CPU renderer
 * (native/render, OPT18 plan section B) draws clay, colour, textured and materials sheets and the
 * look's probes, and runs the id and mask passes and their numbers; a sheet it cannot draw
 * (`cpuUnsupported`) still opens the browser. "browser": headless Chromium drawing with three.js.
 */
export const RENDERER_BACKENDS = ["browser", "cpu"] as const;
export type RendererBackend = (typeof RENDERER_BACKENDS)[number];

/**
 * The backend named by AGENT_ART_RENDERER; unset or empty: "cpu" when the native renderer (or its
 * WASM file) loads, else "browser". An unknown name throws.
 */
export function rendererBackend(
  env: Record<string, string | undefined> = process.env,
): RendererBackend {
  const v = (env.AGENT_ART_RENDERER ?? "").trim().toLowerCase();
  if (!v) return kernels()?.raster ? "cpu" : "browser";
  const known = RENDERER_BACKENDS.find((b) => b === v);
  if (!known)
    throw new Error(
      `renderer: unknown backend "${v}" in AGENT_ART_RENDERER; known: ${RENDERER_BACKENDS.join(", ")}`,
    );
  return known;
}

/** Browser against CPU pass differences of the sheets drawn with AGENT_ART_RASTER_COMPARE=1. */
export const rasterCompare: unknown[] = [];

/** The CPU renderer, or an error naming how to build it. */
function rasterOrThrow(): RasterKernels {
  const r = kernels()?.raster;
  if (!r)
    throw new Error(
      `renderer: the cpu backend needs the native renderer, and ${kernelStatus().note}. Build it with: node scripts/build-native.mjs`,
    );
  return r;
}

type HostDraw = {
  key: string;
  matrix: number[];
  pos?: string;
  tri?: string;
  ids?: string;
};
type HostGeometry = {
  pos: Float64Array;
  tri: Uint32Array | null;
  ids: Uint32Array | null;
};
/** Per page: geometry sent during the current sheet, by the page's geometry id. */
const HOSTS = new WeakMap<Page, { geometry: Map<string, HostGeometry> }>();

const b64 = (a: ArrayBufferView) =>
  Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString("base64");
function view<T>(
  s: string,
  C: {
    new (b: ArrayBuffer, o: number, n: number): T;
    BYTES_PER_ELEMENT: number;
  },
): T {
  const b = Buffer.from(s, "base64");
  const copy = new ArrayBuffer(b.byteLength);
  new Uint8Array(copy).set(b);
  return new C(copy, 0, b.byteLength / C.BYTES_PER_ELEMENT);
}

/** One scene from the page's draws: geometry joined, triangle ids offset by vertex base. */
export function hostScene(
  geometry: Map<string, HostGeometry>,
  draws: HostDraw[],
  viewProj: number[],
  withIds: boolean,
): RasterScene {
  const geos = draws.map((d) => {
    if (d.pos)
      geometry.set(d.key, {
        pos: view(d.pos, Float64Array),
        tri: d.tri ? view(d.tri, Uint32Array) : null,
        ids: d.ids ? view(d.ids, Uint32Array) : null,
      });
    const g = geometry.get(d.key);
    if (!g) throw new Error(`renderer: geometry ${d.key} was not sent`);
    return g;
  });
  let nv = 0,
    nt = 0;
  for (const g of geos) {
    nv += g.pos.length / 3;
    nt += g.tri ? g.tri.length / 3 : g.pos.length / 9;
  }
  const pos = new Float64Array(nv * 3);
  const tri = new Uint32Array(nt * 3);
  const ids = withIds ? new Uint32Array(nt) : null;
  const mats = new Float64Array(draws.length * 16);
  const dr = new Uint32Array(draws.length * 2);
  let v0 = 0,
    t0 = 0;
  geos.forEach((g, k) => {
    pos.set(g.pos, v0 * 3);
    const n = g.tri ? g.tri.length / 3 : g.pos.length / 9;
    for (let i = 0; i < n * 3; i++)
      tri[t0 * 3 + i] = v0 + (g.tri ? g.tri[i] : i);
    if (ids) ids.set(g.ids ?? new Uint32Array(n).fill(1), t0);
    mats.set(draws[k].matrix, k * 16);
    dr[k * 2] = t0;
    dr[k * 2 + 1] = n;
    v0 += g.pos.length / 3;
    t0 += n;
  });
  return {
    pos,
    tri,
    ids,
    mats,
    draws: dr,
    viewProj: Float64Array.from(viewProj),
    cull: 0,
  };
}

/** Gives the page `window.__agentArtRaster(op, payload)`: the CPU renderer's passes, once per page. */
async function exposeRaster(page: Page): Promise<void> {
  if (HOSTS.has(page)) return;
  const host = { geometry: new Map<string, HostGeometry>() };
  HOSTS.set(page, host);
  await page.exposeFunction(
    "__agentArtRaster",
    (op: string, p: Record<string, any>) => {
      const r = rasterOrThrow();
      const { w, h } = p as { w: number; h: number };
      if (op === "ids" || op === "mask") {
        const s = hostScene(host.geometry, p.draws, p.viewProj, op === "ids");
        const { ids } = r.ids(s, w, h);
        return op === "ids"
          ? b64(ids)
          : b64(Uint8Array.from(ids, (v) => (v ? 1 : 0)));
      }
      const a = new Uint8Array(Buffer.from(p.a, "base64"));
      if (op === "outline") return b64(r.outline(a, w, h));
      if (op === "gap") {
        const g = r.gap(a, new Uint8Array(Buffer.from(p.b, "base64")), w, h);
        if (!g.gap) return null;
        return {
          px: g.gap.px,
          at: [g.gap.x, g.gap.y],
          side: g.gap.onModel ? "model" : "reference",
          outline: b64(g.outline),
        };
      }
      throw new Error(`renderer: no raster operation ${op}`);
    },
  );
}

export class Renderer {
  #page: Page | null = null;
  #counted = false;
  /** Started on the cpu backend, the page not opened yet. */
  #lazy = false;
  /** The backend this renderer draws with, fixed when it starts. */
  backend: RendererBackend | null = null;

  async start(): Promise<void> {
    if (this.#page) return;
    this.backend = rendererBackend();
    // the cpu backend opens the browser only when a call needs it (a sheet it cannot draw)
    if (this.backend === "cpu") {
      rasterOrThrow();
      this.#lazy = true;
      return;
    }
    await this.#open();
  }

  /** The CPU renderer of the cpu backend (null on the browser backend). */
  get cpu(): RasterKernels | null {
    return this.backend === "cpu" ? rasterOrThrow() : null;
  }

  async #open(): Promise<void> {
    if (this.#page) return;
    if (!this.#counted) {
      users++;
      this.#counted = true;
    }
    try {
      const b = await sharedBrowser();
      let page: Page | undefined;
      while ((page = idle.pop()) && page.isClosed());
      // a warm page is used as it is: each sheet builds its own scene, and a sheet on a reused page
      // is byte-equal to one on a new page (test/3d/look/renderer-warm.test.ts). Reloading it
      // (loadStudio) cost about 100 ms and freed no memory in the look-three case.
      this.#page = page ?? (await openPage(b));
      if (this.backend === "cpu") await exposeRaster(this.#page);
    } catch (e) {
      this.#counted = false;
      users--;
      await release();
      throw e;
    }
  }

  #need(): Page {
    if (!this.#page)
      throw new Error("renderer: not started; call start() first");
    return this.#page;
  }

  /** One studio function; its binary arguments go through the route. */
  async #call<T>(name: string, args: unknown[]): Promise<T> {
    if (this.#lazy && !this.#page) await this.#open();
    const ids: string[] = [];
    try {
      const wire = toWire(args, ids);
      return (await this.#need().evaluate(
        ([n, a]) => (window as any).studio.call(n, a),
        [name, wire] as const,
      )) as T;
    } finally {
      for (const id of ids) BLOBS.delete(id);
    }
  }

  async sheet(req: WireSheetRequest): Promise<WireSheet> {
    if (this.backend !== "cpu")
      return await this.#call<WireSheet>("sheet", [req]);
    if (this.#lazy && !this.#page) await this.#open();
    const host = HOSTS.get(this.#need())!;
    host.geometry.clear();
    // AGENT_ART_RASTER_COMPARE=1 (perf scripts): the browser's passes are used and each is also
    // run on the CPU renderer; the differences are kept in rasterCompare
    const compare = process.env.AGENT_ART_RASTER_COMPARE === "1";
    try {
      const s = await this.#call<WireSheet & { measureCompare?: unknown[] }>(
        "sheet",
        [{ ...req, measure: compare ? "compare" : "cpu" }],
      );
      if (s.measureCompare) {
        rasterCompare.push(...s.measureCompare);
        delete s.measureCompare;
      }
      return s;
    } finally {
      host.geometry.clear();
    }
  }

  async loadGlb(glb: Bytes): Promise<WireMesh & { textured?: boolean }> {
    return await this.#call("loadGlb", [glb]);
  }

  async decode(
    png: Bytes,
    mime = "image/png",
  ): Promise<{ width: number; height: number; rgba: Uint8Array }> {
    return await this.#call("decode", [png, mime]);
  }

  async encode(
    width: number,
    height: number,
    rgba: Bytes,
  ): Promise<Uint8Array> {
    return await this.#call("encode", [width, height, rgba]);
  }

  /** Gives the page back warm and closes the browser when nothing else uses or holds it. */
  async close(): Promise<void> {
    this.#lazy = false;
    const p = this.#page;
    this.#page = null;
    if (p && !p.isClosed()) idle.push(p);
    if (this.#counted) {
      this.#counted = false;
      users--;
      await release();
    }
  }
}
