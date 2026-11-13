// Studio sheet command:
//   node src/core3d/look/cli.ts <mesh.obj|.glb|.stl|.json> <out.png> [options]
// Options:
//   --views front_left,front,30:15   named views or azimuth:elevation in degrees (default: 8 views)
//   --tile 760                       tile side in pixels (at least 700)
//   --columns 4
//   --colors                         per-face colours instead of clay
//   --no-edges                       no feature-edge lines
//   --ref picture.png --crop x,y,w,h --ref-view 0:0 [--ref-flip]
// Prints one line of facts; exits 1 with a message on failure.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Studio, sheetLine } from "./sheet.ts";
import type { SheetOptions } from "./sheet.ts";

export function parseArgs(argv: string[]): {
  mesh: string;
  out: string;
  opts: SheetOptions;
} {
  const pos: string[] = [];
  const opts: SheetOptions = {};
  let ref: string | undefined,
    crop: number[] | undefined,
    refView: string | undefined,
    refFlip = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--views") opts.views = val().split(",").filter(Boolean);
    else if (a === "--tile") opts.tile = Number(val());
    else if (a === "--columns") opts.columns = Number(val());
    else if (a === "--colors") opts.colors = true;
    else if (a === "--no-edges") opts.edges = false;
    else if (a === "--ref") ref = val();
    else if (a === "--crop") crop = val().split(",").map(Number);
    else if (a === "--ref-view") refView = val();
    else if (a === "--ref-flip") refFlip = true;
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else pos.push(a);
  }
  if (pos.length !== 2)
    throw new Error("give a mesh file and an output .png path");
  if (crop && (crop.length !== 4 || crop.some((v) => !Number.isFinite(v))))
    throw new Error("--crop needs x,y,w,h in pixels");
  if (ref)
    opts.reference = {
      file: ref,
      crop: crop as [number, number, number, number] | undefined,
      view: refView ?? "front",
      flip: refFlip,
    };
  else if (crop || refView)
    throw new Error("--crop and --ref-view need --ref <picture>");
  return { mesh: pos[0], out: pos[1], opts };
}

const USAGE =
  "usage: node src/core3d/look/cli.ts <mesh.obj|.glb|.stl|.json> <out.png> [--views a,b] [--tile 760] [--colors] [--ref pic --crop x,y,w,h --ref-view az:el]";

export async function main(argv: string[]): Promise<number> {
  let studio: Studio | null = null;
  try {
    const { mesh, out, opts } = parseArgs(argv);
    if (path.extname(out).toLowerCase() !== ".png")
      throw new Error(`output must end in .png, got ${out}`);
    studio = new Studio();
    const m = await studio.readMesh(mesh);
    const sheet = await studio.sheet(m, opts);
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, sheet.png);
    console.log(sheetLine(sheet, out));
    return 0;
  } catch (e) {
    console.error(`look failed: ${(e as Error).message}\n${USAGE}`);
    return 1;
  } finally {
    if (studio) await studio.close();
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exitCode = await main(process.argv.slice(2));
}
