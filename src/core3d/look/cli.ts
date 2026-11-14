// Studio sheet command:
//   node src/core3d/look/cli.ts <mesh.obj|.glb|.stl|.json> <out.png> [options]
// Options:
//   --views front_left,front,30:15   named views or azimuth:elevation in degrees (default: 8 views)
//   --tile 760                       tile side in pixels (at least 700)
//   --columns 4
//   --mode clay|colors|textured      (--colors is short for --mode colors)
//   --edges feature|hard|both|none   (--no-edges is short for --edges none)
//   --scale fit|shared|<m per px>    one scale for every tile with shared or a number
//   --key upper_front_left|x,y,z     key light direction, picture terms of each view's camera
//   --key-world upper_front_left|x,y,z   key fixed in world axes (as seen in the front view);
//                                    the fill stays with each view's camera, so back views show form
//   --ratio 3.45                     key against fill strength
//   --camera fov=35,az=30,el=15,distance=2   or fov=35,pos=x;y;z,target=x;y;z  (perspective, all views)
//                                    roll=15 turns the camera about its view axis (model turns clockwise)
//   --close-region name[,name]       close-up of regions (kernel .json meshes)
//   --close-box x0,y0,z0,x1,y1,z1    close-up of a box in metres (with --camera fov=..,az=..,el=..
//                                    the camera is aimed at the box; a camera by pos is refused)
//   --close-margin 0.1               share of the tile left round the close-up box (default 0.1)
//   --marks regions                  number every region
//   --faults report.json             the kernel's validity report: faulty triangles marked
//   --ref picture.png --crop x,y,w,h --ref-view 0:0 [--ref-flip] [--ref-mpp 0.0005 | --ref-length ax,ay,bx,by,metres] [--ref-origin x,y | --ref-at x,y]
//   --ref-origin x,y: the picture pixel of the world origin (what a tracing state knows)
//   --ref-at x,y: the picture pixel of the model's bounding-box centre (not of the origin)
//   --ref-state doc.asset.json [--ref-picture name] [--crop x,y,w,h]: a perspective picture of a
//                                    tracing document; the model is drawn beside and over it through
//                                    the picture's own camera, the gap in the picture's pixels
//   --hidden faint|off|full          far-side edges in the overlay (default faint)
// Prints the picture path first and the facts; exits 1 with a message on failure.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Studio, sheetLine } from "./sheet.ts";
import type { Camera, SheetOptions } from "./sheet.ts";
import { perspectiveReference, subjectGap } from "../ref/persp-sheet.ts";
import type { AssetDoc } from "../doc/index.ts";

const nums = (s: string, n: number, what: string): number[] => {
  const v = s.split(",").map(Number);
  if (v.length !== n || v.some((x) => !Number.isFinite(x)))
    throw new Error(`${what} needs ${n} numbers separated by commas`);
  return v;
};

function parseCamera(s: string): Camera {
  const c: Camera = {};
  for (const part of s.split(",")) {
    const [k, v] = part.split("=");
    if (v === undefined) throw new Error(`--camera: "${part}" needs key=value`);
    const vec = () => {
      const p = v.split(";").map(Number);
      if (p.length !== 3 || p.some((x) => !Number.isFinite(x)))
        throw new Error(`--camera ${k} needs x;y;z`);
      return p as [number, number, number];
    };
    if (k === "fov") c.fov = Number(v);
    else if (k === "az") c.az = Number(v);
    else if (k === "el") c.el = Number(v);
    else if (k === "distance") c.distance = Number(v);
    else if (k === "roll") c.roll = Number(v);
    else if (k === "pos" || k === "position") c.position = vec();
    else if (k === "target") c.target = vec();
    else throw new Error(`--camera: unknown key "${k}"`);
  }
  return c;
}

export function parseArgs(argv: string[]): {
  mesh: string;
  out: string;
  opts: SheetOptions;
  faultsFile?: string;
  /** A tracing document and its perspective picture: the gap measured inside the subject. */
  subject?: { doc: AssetDoc; name: string };
} {
  const pos: string[] = [];
  const opts: SheetOptions = {};
  let ref: string | undefined,
    crop: number[] | undefined,
    refView: string | undefined,
    refFlip = false,
    refMpp: number | undefined,
    refLength: number[] | undefined,
    refAt: number[] | undefined,
    refOrigin: number[] | undefined,
    refState: string | undefined,
    refPicture: string | undefined,
    hidden: "faint" | "off" | "full" | undefined,
    camera: Camera | undefined,
    faultsFile: string | undefined;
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
    else if (a === "--colors") opts.mode = "colors";
    else if (a === "--mode") opts.mode = val() as SheetOptions["mode"];
    else if (a === "--no-edges") opts.edges = false;
    else if (a === "--edges") {
      const e = val();
      opts.edges = e === "none" ? false : (e as "feature" | "hard" | "both");
    } else if (a === "--scale") {
      const s = val();
      if (s !== "fit" && s !== "shared" && !(Number(s) > 0))
        throw new Error(
          `--scale "${s}" is not allowed: use fit, shared, or metres per pixel above 0 (e.g. --scale 0.0005)`,
        );
      opts.scale = s === "fit" || s === "shared" ? s : Number(s);
    } else if (a === "--key" || a === "--key-world") {
      const k = val();
      opts.light = {
        ...opts.light,
        key: /^[-\d.,\s]+$/.test(k)
          ? (nums(k, 3, "--key") as [number, number, number])
          : k,
        space: a === "--key-world" ? "world" : "camera",
      };
    } else if (a === "--ratio")
      opts.light = { ...opts.light, ratio: Number(val()) };
    else if (a === "--camera") camera = parseCamera(val());
    else if (a === "--close-region")
      opts.close = { region: val().split(",").filter(Boolean) };
    else if (a === "--close-box") {
      const b = nums(val(), 6, "--close-box");
      opts.close = {
        box: [
          [b[0], b[1], b[2]],
          [b[3], b[4], b[5]],
        ],
      };
    } else if (a === "--close-margin") {
      const m = Number(val());
      if (!opts.close)
        throw new Error(
          "--close-margin goes after --close-box or --close-region",
        );
      opts.close.margin = m;
    } else if (a === "--marks") {
      const m = val();
      if (m !== "regions") throw new Error('--marks takes "regions"');
      opts.marks = { regions: true };
    } else if (a === "--faults") faultsFile = val();
    else if (a === "--ref") ref = val();
    else if (a === "--crop") crop = val().split(",").map(Number);
    else if (a === "--ref-view") refView = val();
    else if (a === "--ref-flip") refFlip = true;
    else if (a === "--ref-mpp") refMpp = Number(val());
    else if (a === "--ref-length") refLength = nums(val(), 5, "--ref-length");
    else if (a === "--ref-at") refAt = nums(val(), 2, "--ref-at");
    else if (a === "--ref-origin") refOrigin = nums(val(), 2, "--ref-origin");
    else if (a === "--ref-state") refState = val();
    else if (a === "--ref-picture") refPicture = val();
    else if (a === "--hidden") {
      const h = val();
      if (h !== "faint" && h !== "off" && h !== "full")
        throw new Error("--hidden takes faint, off or full");
      hidden = h;
    } else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else pos.push(a);
  }
  if (pos.length !== 2)
    throw new Error("give a mesh file and an output .png path");
  if (crop && (crop.length !== 4 || crop.some((v) => !Number.isFinite(v))))
    throw new Error("--crop needs x,y,w,h in pixels");
  if (camera) opts.views = [{ name: "camera", camera }];
  if (refState) {
    // a perspective picture of a tracing document: the sheet drawn through its camera
    if (ref || refMpp || refLength || refAt || refOrigin || refView)
      throw new Error(
        "--ref-state takes the picture and its camera from the document: leave out --ref, --ref-view, --ref-mpp, --ref-length, --ref-at and --ref-origin",
      );
    const doc = JSON.parse(fs.readFileSync(refState, "utf8"));
    const names = (doc.references?.pictures ?? [])
      .filter((p: { perspective?: unknown }) => p.perspective)
      .map((p: { name: string }) => p.name);
    const name = refPicture ?? names[0];
    if (!name)
      throw new Error(
        `${refState} has no picture with a perspective camera; solve one with the trace op perspective`,
      );
    const r = perspectiveReference(
      doc,
      name,
      crop as [number, number, number, number] | undefined,
    );
    opts.reference = {
      file: r.file,
      ...(r.crop ? { crop: r.crop } : {}),
      view: { name: "picture camera", camera: r.camera },
      ...(hidden ? { hidden } : {}),
    };
    return {
      mesh: pos[0],
      out: pos[1],
      opts,
      faultsFile,
      subject: { doc, name },
    };
  }
  if (ref) {
    opts.reference = {
      file: ref,
      crop: crop as [number, number, number, number] | undefined,
      view: camera ? { name: "camera", camera } : (refView ?? "front"),
      flip: refFlip,
      ...(hidden ? { hidden } : {}),
    };
    if (refMpp !== undefined) opts.reference.mpp = refMpp;
    if (refLength)
      opts.reference.length = {
        a: [refLength[0], refLength[1]],
        b: [refLength[2], refLength[3]],
        metres: refLength[4],
      };
    if (refAt && refOrigin)
      throw new Error(
        "give --ref-origin (picture pixel of the world origin) or --ref-at (of the model's box centre), not both",
      );
    if (refAt) opts.reference.at = refAt as [number, number];
    if (refOrigin) opts.reference.origin = refOrigin as [number, number];
  } else if (crop || refView || refMpp || refLength || refAt || refOrigin)
    throw new Error(
      "--crop, --ref-view, --ref-mpp, --ref-length, --ref-at and --ref-origin need --ref <picture>",
    );
  return { mesh: pos[0], out: pos[1], opts, faultsFile };
}

const USAGE =
  "usage: node src/core3d/look/cli.ts <mesh.obj|.glb|.stl|.json> <out.png> [--views a,b] [--tile 760] [--scale shared] [--key upper_front_left --ratio 6] [--camera fov=35,az=30,el=15,distance=2] [--close-region name | --close-box x0,y0,z0,x1,y1,z1 [--close-margin 0.1]] [--key-world x,y,z] [--marks regions] [--faults report.json] [--ref pic --crop x,y,w,h --ref-view az:el --ref-mpp m [--ref-origin x,y (world origin) | --ref-at x,y (model box centre)]] [--ref-state <tracing doc .asset.json> [--ref-picture name] [--crop x,y,w,h]: a perspective picture, the model drawn through its camera]";

export async function main(argv: string[]): Promise<number> {
  let studio: Studio | null = null;
  try {
    const { mesh, out, opts, faultsFile, subject } = parseArgs(argv);
    if (path.extname(out).toLowerCase() !== ".png")
      throw new Error(`output must end in .png, got ${out}`);
    if (faultsFile) {
      const j = JSON.parse(fs.readFileSync(faultsFile, "utf8"));
      opts.faults = Array.isArray(j) ? j : (j.check ?? j);
    }
    studio = new Studio();
    const m = await studio.readMesh(mesh);
    const sheet = await studio.sheet(m, opts);
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, sheet.png);
    console.log(sheetLine(sheet, out));
    // with a tracing document: the gap measured inside the subject (its traced outlines) only
    if (subject) {
      const g = subjectGap(subject.doc, subject.name, m);
      console.log(
        g
          ? `subject gap (the ${g.outlines} traced outlines to the nearest model edge): largest ${g.gapPx.toFixed(1)} px at picture (${g.at[0]}, ${g.at[1]}), ${g.on === "model" ? "model outline away from the subject" : "subject outline away from the model"}`
          : "subject gap: the picture has no closed traced outlines to mask the subject",
      );
    }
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
