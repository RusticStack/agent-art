// Renderer backend: the only file that starts the headless browser and talks to the renderer
// library (three.js, loaded by the studio page in src/core3d/look/page/). One browser per instance.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LOOK_DIR = path.join(HERE, "..", "look", "page");
const ORIGIN = "http://studio.local";
export const INSTALL_HINT = "agent-art setup 3d";
/** For a source checkout (developers). */
export const DEV_INSTALL_HINT = "npm run test:e2e:install";

/** Base64 transport shapes exchanged with the studio page. */
export type WireMesh = {
  positions: string;
  indices: string;
  faceColors: string | null;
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
  hardEdges?: string | null;
  regions?: string | null;
  marks?: WireMarks;
  faults?: { n: number; tris: number[] }[];
  light?: { key?: number[]; ratio?: number };
  scale?: { mode: "fit" | "shared" | "fixed"; mpp?: number };
  focus?: { min: number[]; max: number[] } | null;
  glb?: string;
  textured?: boolean;
  views: WireView[];
  tile: number;
  band: number;
  gap: number;
  columns: number;
  reference?: {
    data: string;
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
  png: string;
  width: number;
  height: number;
  tiles: TileRect[];
  backdrop: string;
  /** With a reference at a known scale: the largest outline gap, in reference pixels. */
  overlay?: { gapPx: number; at: number[]; on: "model" | "reference" } | null;
};

function threeDir(): string {
  // three's package entry resolves to build/three.module.js (or .cjs); the package root is two levels up.
  const entry = fileURLToPath(import.meta.resolve("three"));
  return path.resolve(path.dirname(entry), "..");
}

const MIME: Record<string, string> = {
  ".js": "text/javascript",
  ".html": "text/html",
  ".json": "application/json",
};

export class Renderer {
  #browser: Browser | null = null;
  #page: Page | null = null;

  async start(): Promise<void> {
    if (this.#page) return;
    if (
      !process.env.PLAYWRIGHT_BROWSERS_PATH &&
      fs.existsSync("C:\\dev-overflow\\playwright")
    ) {
      process.env.PLAYWRIGHT_BROWSERS_PATH = "C:\\dev-overflow\\playwright";
    }
    let chromium;
    try {
      ({ chromium } = await import("playwright"));
    } catch {
      throw new Error(
        `renderer: the playwright package is missing. Install it with: ${INSTALL_HINT} (in a source checkout: npm ci, then ${DEV_INSTALL_HINT}).`,
      );
    }
    try {
      this.#browser = await chromium.launch({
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
    const page = await this.#browser.newPage();
    const three = threeDir();
    await page.route(`${ORIGIN}/**`, async (route) => {
      const url = new URL(route.request().url());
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
    await page.goto(`${ORIGIN}/`);
    try {
      await page.waitForFunction("window.studio && window.studio.ready", null, {
        timeout: 20000,
      });
    } catch {
      throw new Error(
        `renderer: the studio page did not load${errors.length ? `: ${errors[0]}` : ""}`,
      );
    }
    this.#page = page;
  }

  #need(): Page {
    if (!this.#page)
      throw new Error("renderer: not started; call start() first");
    return this.#page;
  }

  async sheet(req: WireSheetRequest): Promise<WireSheet> {
    return (await this.#need().evaluate(
      (r) => (window as any).studio.sheet(r),
      req,
    )) as WireSheet;
  }

  async loadGlb(b64: string): Promise<WireMesh & { textured?: boolean }> {
    return (await this.#need().evaluate(
      (b) => (window as any).studio.loadGlb(b),
      b64,
    )) as WireMesh & { textured?: boolean };
  }

  async decode(
    b64: string,
    mime = "image/png",
  ): Promise<{ width: number; height: number; rgba: string }> {
    return await this.#need().evaluate(
      ([b, m]) => (window as any).studio.decode(b, m),
      [b64, mime] as const,
    );
  }

  async encode(width: number, height: number, rgba: string): Promise<string> {
    return await this.#need().evaluate(
      ([w, h, d]) => (window as any).studio.encode(w, h, d),
      [width, height, rgba] as const,
    );
  }

  async close(): Promise<void> {
    const b = this.#browser;
    this.#browser = null;
    this.#page = null;
    if (b) await b.close();
  }
}
