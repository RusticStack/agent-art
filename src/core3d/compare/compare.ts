// Compare service: the model against its reference views. Per view the silhouette, then every
// ledger part with a traced outline: centre, size per axis and the outline gap left after both,
// in metres and plain words, largest first; and what changed since the last run, stored beside
// the tracing state. Numbers first; the picture (see `picture.ts`) is for what numbers cannot say.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { AssetDoc } from "../doc/index.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { RefOutline, RefPicture } from "../ref/refset.ts";
import {
  fillPolygon,
  fillTriangles,
  gridOver,
  orthoProjector,
  overlap,
  perspectiveProjector,
  piecesOutside,
  sampleSegments,
  viewAngles,
  type CameraIn,
  type P2,
  type Piece,
  type Projector,
  type V3,
} from "./project.ts";

export type CompareOptions = {
  /** The tracing service's state file; its document holds the reference set and the ledger. */
  state: string;
  /**
   * Ledger part name -> model names (region names or operation ids). Default: the same name, and
   * when nothing has it, regions whose part role is that name (`u1:grip.left` for "grip").
   * `{ hole_of: "<part>" }` says the outline is a hole in that part: the part is compared with its
   * holes, the hole against the model's opening in it.
   */
  map?: Record<string, MapEntry>;
  /** Name of the whole-silhouette outline (default "silhouette"); it is not a part. */
  silhouette?: string;
  /** Below this a part counts as on the reference, metres. Default: two picture pixels. */
  tolerance?: number;
  /** Picture pixel where the world origin lies, per picture name or view name. Default: found from the parts. */
  place?: Record<string, P2>;
  /** Perspective cameras per picture name or view name (look service form). */
  cameras?: Record<string, CameraIn>;
  /** Store this run for the next one (default true). */
  remember?: boolean;
};

/** Model names for a ledger part, or the part it is a hole of. */
export type MapEntry = string | string[] | { hole_of: string };

export type StretchOff = {
  /** "outside": the model sticks out of the outline; "inside": the model falls short of it. */
  side: "outside" | "inside";
  /** Largest gap, metres (pixels for a perspective view). */
  gap: number;
  /** Centre of the stretch in the view's axes, metres from the world origin: [right, up]. */
  at: [number, number];
  /** Length of the stretch, metres. */
  length: number;
  /** Picture pixels: the bounds and the point of the largest gap (for the picture). */
  boxPx: [number, number, number, number];
  atPx: P2;
  text: string;
};

export type PartResult = {
  view: string;
  picture: string;
  part: string;
  state: "on" | "off" | "missing";
  /** Model centre minus traced centre along the view's right and up axes, metres. */
  centre?: [number, number];
  /** Model size minus traced size along right and up, metres. */
  size?: [number, number];
  /** Outline gap after centre and size are removed, metres (closed outlines only). */
  shape?: number;
  /** The largest of the above, metres; for a missing part the traced size. */
  error: number;
  text: string;
  /** Change since the last run. */
  change?: { was: number; now: number; verdict: "better" | "worse" | "same" };
};

export type ViewResult = {
  view: string;
  picture: string;
  skipped?: string;
  kind?: "ortho" | "perspective";
  mpp?: number;
  /** How the model was placed on the picture. */
  placedBy?: string;
  /** Picture pixel of the world origin (orthographic). */
  origin?: P2;
  silhouette?: {
    outline: string;
    overlap: number;
    stretches: StretchOff[];
    error: number;
  } | null;
  parts: PartResult[];
  projector?: Projector;
};

export type CompareResult = {
  views: ViewResult[];
  /** Every part of every view, largest error first. */
  parts: PartResult[];
  off: number;
  total: number;
  tolerance: number;
  unmatched: { ledger: string[]; model: string[] };
  warnings: string[];
  run: number;
  historyFile: string;
  lines: string[];
};

type State = { doc?: string };
type Stored = {
  run: number;
  parts: Record<string, { error: number; on: boolean }>;
};

const mm = (m: number): string => {
  const v = Math.abs(m) * 1000;
  return v < 10 ? `${Math.round(v * 10) / 10} mm` : `${Math.round(v)} mm`;
};
const r5 = (v: number) => Math.round(v * 1e5) / 1e5;

const POS_WORDS: [string, string][] = [
  ["too far left", "too far right"],
  ["too high", "too low"],
  ["too far forward", "too far back"],
];
const SIZE_WORDS: [string, string][] = [
  ["too wide", "too narrow"],
  ["too tall", "not tall enough"],
  ["too long", "too short"],
];
const AXIS = ["x", "y", "z"];

function dominant(w: V3): number {
  const a = w.map(Math.abs);
  return a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2;
}
function posWord(w: V3, d: number): string {
  const i = dominant(w);
  return POS_WORDS[i][Math.sign(d) * Math.sign(w[i]) > 0 ? 0 : 1];
}
function sizeWord(w: V3, d: number): string {
  return SIZE_WORDS[dominant(w)][d > 0 ? 0 : 1];
}

/** "z 0.100 m, y 0.030 m" for a point in the view's axes. */
function placeText(pr: Projector, at: [number, number]): string {
  if (!pr.right || !pr.up) return "";
  const parts: string[] = [];
  for (const [w, v] of [
    [pr.right, at[0]],
    [pr.up, at[1]],
  ] as [V3, number][]) {
    const i = dominant(w);
    parts.push(`${AXIS[i]} ${(v * Math.sign(w[i])).toFixed(3)} m`);
  }
  return parts.join(", ");
}

/** The tracing state's document. */
export function loadReferenceDoc(stateFile: string): {
  doc: AssetDoc;
  docFile: string;
} {
  if (!existsSync(stateFile))
    throw new Error(
      `compare: no tracing state at ${stateFile}; trace the references first (ref service "open", "start", "accept")`,
    );
  const st = JSON.parse(readFileSync(stateFile, "utf8")) as State;
  const docFile =
    st.doc ??
    join(dirname(stateFile), `${basename(stateFile, ".json")}.asset.json`);
  if (!existsSync(docFile))
    throw new Error(
      `compare: the state names a document that is missing: ${docFile}`,
    );
  return {
    doc: JSON.parse(readFileSync(docFile, "utf8")) as AssetDoc,
    docFile,
  };
}

/** Where the run is remembered: beside the tracing state. */
export const historyFileOf = (stateFile: string): string =>
  join(dirname(stateFile), `${basename(stateFile, ".json")}.compare.json`);

type Box = [number, number, number, number];
function boxOf(pts: Iterable<P2>): Box | null {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p[0]);
    y0 = Math.min(y0, p[1]);
    x1 = Math.max(x1, p[0]);
    y1 = Math.max(y1, p[1]);
  }
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
}
const unionBox = (a: Box, b: Box): Box => [
  Math.min(a[0], b[0]),
  Math.min(a[1], b[1]),
  Math.max(a[2], b[2]),
  Math.max(a[3], b[3]),
];
const centreOf = (b: Box): P2 => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

/** Triangles (vertex index triples) of the regions a list of model names covers. */
function trianglesOf(mesh: RegionMesh, names: string[]): number[] {
  const want = new Set<number>();
  mesh.regions.forEach((r, i) => {
    if (names.includes(r.name) || names.includes(r.op)) want.add(i);
  });
  const out: number[] = [];
  for (let t = 0; t < mesh.region.length; t++)
    if (want.has(mesh.region[t])) out.push(t);
  return out;
}

function outlinePolygon(o: RefOutline): P2[] {
  return sampleSegments(o.segments_px, 0.5);
}

/** The model against its reference views (see the module comment). */
export function compare(mesh: RegionMesh, opts: CompareOptions): CompareResult {
  const { doc } = loadReferenceDoc(opts.state);
  const refs = (doc.references ?? {
    pictures: [],
    outlines: [],
  }) as unknown as {
    pictures: RefPicture[];
    outlines: RefOutline[];
  };
  const silName = opts.silhouette ?? "silhouette";
  const namesOf = (part: string): string[] => {
    const v = opts.map?.[part];
    return v === undefined || (typeof v === "object" && !Array.isArray(v))
      ? [part]
      : Array.isArray(v)
        ? v
        : [v];
  };
  const holeOf = (e: {
    name: string;
    hole_of?: string;
  }): string | undefined => {
    const v = opts.map?.[e.name];
    if (v && typeof v === "object" && !Array.isArray(v)) return v.hole_of;
    return e.hole_of;
  };
  const byRole = new Set<string>();
  const V = mesh.positions.length / 3;
  const vert = (i: number): V3 => [
    mesh.positions[i * 3],
    mesh.positions[i * 3 + 1],
    mesh.positions[i * 3 + 2],
  ];
  let lo: V3 = [Infinity, Infinity, Infinity];
  let hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < V; i++) {
    const p = vert(i);
    lo = lo.map((v, a) => Math.min(v, p[a])) as V3;
    hi = hi.map((v, a) => Math.max(v, p[a])) as V3;
  }
  const centre3: V3 = [0, 1, 2].map((a) => (lo[a] + hi[a]) / 2) as V3;
  const allTris = Array.from({ length: mesh.region.length }, (_, t) => t);
  const usedRegions = new Set<number>();
  const ledgerMissing = new Set<string>();
  const views: ViewResult[] = [];
  let tolerance = opts.tolerance ?? 0;

  for (const pic of refs.pictures) {
    const outlines = refs.outlines.filter((o) => o.picture === pic.name);
    const entries = (doc.ledger?.[pic.view] ?? []).filter((e) =>
      outlines.some((o) => o.name === (e.outline ?? e.name)),
    );
    const silOutline = outlines.find((o) => o.name === silName && o.closed);
    const partEntries = entries.filter(
      (e) => (e.outline ?? e.name) !== silName,
    );
    const vr: ViewResult = { view: pic.view, picture: pic.name, parts: [] };
    views.push(vr);
    if (!outlines.length) {
      vr.skipped = "no accepted outlines on this picture";
      continue;
    }
    const angles = viewAngles(pic.view);
    const camera = opts.cameras?.[pic.name] ?? opts.cameras?.[pic.view];
    const H = pic.crop ? pic.crop[3] : pic.size_px[1];
    const C: P2 = pic.crop
      ? [pic.crop[0] + pic.crop[2] / 2, pic.crop[1] + pic.crop[3] / 2]
      : [pic.size_px[0] / 2, pic.size_px[1] / 2];

    if (!angles) {
      if (!camera) {
        vr.skipped =
          'perspective view without a camera; give cameras:{"' +
          pic.name +
          '":{fov, position, target}} (look service form) to compare its silhouette';
        continue;
      }
      if (!silOutline) {
        vr.skipped = `perspective view: only the silhouette is compared, and no closed outline "${silName}" is traced on it`;
        continue;
      }
      const pr = perspectiveProjector(camera, centre3, H, C, pic.mirrored);
      vr.kind = "perspective";
      vr.projector = pr;
      vr.placedBy = "camera";
      vr.silhouette = silhouetteOf(mesh, allTris, pr, silOutline, 1, null, 2);
      continue;
    }
    if (!pic.scale) {
      vr.skipped =
        'the picture has no scale; set one with the tracing service ({"op":"scale", from, to, metres})';
      continue;
    }
    const mpp = pic.scale.metres_per_px;
    if (!opts.tolerance) tolerance = Math.max(tolerance, 2 * mpp);
    const tolPx = (opts.tolerance ?? 2 * mpp) / mpp;
    vr.kind = "ortho";
    vr.mpp = mpp;
    const base = orthoProjector(
      angles[0],
      angles[1],
      mpp,
      [0, 0],
      pic.mirrored,
    );
    const pts0: P2[] = new Array(V);
    for (let i = 0; i < V; i++) pts0[i] = base.px(vert(i));
    const triPts = (tris: number[], off: P2): P2[][] =>
      tris.map((t) => {
        const out: P2[] = [];
        for (let k = 0; k < 3; k++) {
          const p = pts0[mesh.triangles[t * 3 + k]];
          out.push([p[0] + off[0], p[1] + off[1]]);
        }
        return out;
      });
    const boxOfTris = (tris: number[]): Box | null => {
      const pts: P2[] = [];
      for (const t of tris)
        for (let k = 0; k < 3; k++) pts.push(pts0[mesh.triangles[t * 3 + k]]);
      return boxOf(pts);
    };

    // the parts as they stand, unplaced
    const holeEntries = partEntries.filter((e) => holeOf(e) !== undefined);
    const holesOfPart = new Map<string, RefOutline[]>();
    for (const e of holeEntries) {
      const o = outlines.find((x) => x.name === (e.outline ?? e.name));
      if (!o) continue;
      const host = holeOf(e) as string;
      holesOfPart.set(host, [...(holesOfPart.get(host) ?? []), o]);
    }
    const parts = partEntries
      .filter((e) => holeOf(e) === undefined)
      .map((e) => {
        const outline = outlines.find(
          (o) => o.name === (e.outline ?? e.name),
        ) as RefOutline;
        let tris = trianglesOf(mesh, namesOf(e.name));
        if (!tris.length && opts.map?.[e.name] === undefined) {
          tris = trianglesByRole(mesh, e.name);
          if (tris.length) byRole.add(e.name);
        }
        for (const t of tris) usedRegions.add(mesh.region[t]);
        return {
          name: e.name,
          outline,
          tris,
          box: tris.length ? boxOfTris(tris) : null,
        };
      });

    // placement: given, else the median offset of the parts, else the silhouette, else all parts
    let origin: P2;
    const given = opts.place?.[pic.name] ?? opts.place?.[pic.view];
    const offsets = parts
      .filter((p) => p.box)
      .map((p) => {
        const tb = p.outline.bounds_px;
        const tc: P2 = [tb[0] + tb[2] / 2, tb[1] + tb[3] / 2];
        const mc = centreOf(p.box as Box);
        return [tc[0] - mc[0], tc[1] - mc[1]] as P2;
      });
    const whole = boxOfTris(allTris) as Box;
    if (given) {
      origin = given;
      vr.placedBy = "given";
    } else if (offsets.length >= 3) {
      origin = [
        median(offsets.map((o) => o[0])),
        median(offsets.map((o) => o[1])),
      ];
      vr.placedBy = `the median offset of ${offsets.length} parts`;
    } else if (silOutline) {
      const sb = silOutline.bounds_px;
      const mc = centreOf(whole);
      origin = [sb[0] + sb[2] / 2 - mc[0], sb[1] + sb[3] / 2 - mc[1]];
      vr.placedBy = "the silhouette's centre";
    } else if (offsets.length) {
      origin = [
        median(offsets.map((o) => o[0])),
        median(offsets.map((o) => o[1])),
      ];
      vr.placedBy = `${offsets.length} part${offsets.length > 1 ? "s" : ""} (few; give place for a sure result)`;
    } else {
      vr.skipped =
        "no model part matches a traced part and there is no silhouette outline to place the model by";
      continue;
    }
    vr.origin = origin;
    const pr = orthoProjector(angles[0], angles[1], mpp, origin, pic.mirrored);
    vr.projector = pr;

    if (silOutline)
      vr.silhouette = silhouetteOf(
        mesh,
        allTris,
        pr,
        silOutline,
        mpp,
        origin,
        tolPx,
      );

    for (const p of parts) {
      const tb = p.outline.bounds_px;
      const traced: Box = [tb[0], tb[1], tb[0] + tb[2], tb[1] + tb[3]];
      if (!p.box) {
        ledgerMissing.add(p.name);
        const err = Math.max(tb[2], tb[3]) * mpp;
        vr.parts.push({
          view: pic.view,
          picture: pic.name,
          part: p.name,
          state: "missing",
          error: err,
          text: `${p.name} (${pic.view}): missing in the model (traced ${mm(tb[2] * mpp)} x ${mm(tb[3] * mpp)}; model names looked for: ${namesOf(p.name).join(", ")})`,
        });
        continue;
      }
      const mb: Box = [
        p.box[0] + origin[0],
        p.box[1] + origin[1],
        p.box[2] + origin[0],
        p.box[3] + origin[1],
      ];
      const tc = centreOf(traced);
      const mc = centreOf(mb);
      const tw = Math.max(1e-6, traced[2] - traced[0]);
      const th = Math.max(1e-6, traced[3] - traced[1]);
      const mw = Math.max(1e-6, mb[2] - mb[0]);
      const mh = Math.max(1e-6, mb[3] - mb[1]);
      const centre: [number, number] = [
        (mc[0] - tc[0]) * mpp,
        -(mc[1] - tc[1]) * mpp,
      ];
      const size: [number, number] = [(mw - tw) * mpp, (mh - th) * mpp];
      let shape: number | undefined;
      let noOverlap = false;
      const holes = holesOfPart.get(p.name) ?? [];
      if (p.outline.closed) {
        // model part scaled and moved onto the traced bounds, then the gap both ways
        const sx = tw / mw;
        const sy = th / mh;
        const norm = triPts(p.tris, origin).map((t) =>
          t.map(
            (q) =>
              [tc[0] + (q[0] - mc[0]) * sx, tc[1] + (q[1] - mc[1]) * sy] as P2,
          ),
        );
        const g = gridOver(traced, 3, 600);
        const a = fillTriangles(g, norm);
        const b = fillPolygon(g, outlinePolygon(p.outline));
        // the part's own holes are not part of it
        for (const h of holes) {
          const hm = fillPolygon(g, outlinePolygon(h));
          for (let i = 0; i < b.length; i++) if (hm[i]) b[i] = 0;
        }
        const p1 = piecesOutside(g, a, b, 0)[0];
        const p2 = piecesOutside(g, b, a, 0)[0];
        noOverlap = !!(p1?.noOverlap || p2?.noOverlap);
        shape = noOverlap
          ? undefined
          : Math.max(p1?.gapPx ?? 0, p2?.gapPx ?? 0) * mpp;
      }
      const error = Math.max(
        Math.abs(centre[0]),
        Math.abs(centre[1]),
        Math.abs(size[0]),
        Math.abs(size[1]),
        shape ?? 0,
      );
      const tol = tolPx * mpp;
      const on = error <= tol && !noOverlap;
      const said: string[] = [];
      const R = pr.right as V3;
      const U = pr.up as V3;
      if (Math.abs(centre[0]) > tol)
        said.push(`${mm(centre[0])} ${posWord(R, centre[0])}`);
      if (Math.abs(centre[1]) > tol)
        said.push(`${mm(centre[1])} ${posWord(U, centre[1])}`);
      if (Math.abs(size[0]) > tol)
        said.push(`${mm(size[0])} ${sizeWord(R, size[0])}`);
      if (Math.abs(size[1]) > tol)
        said.push(`${mm(size[1])} ${sizeWord(U, size[1])}`);
      let text: string;
      if (on)
        text = `${p.name} (${pic.view}): on the reference (within ${mm(Math.max(error, 0.0001))})`;
      else {
        const rest = noOverlap
          ? "no overlap with the traced outline once moved and scaled onto it, shape not compared"
          : shape === undefined
            ? "open outline, shape not compared"
            : shape > tol
              ? `outline differs by up to ${mm(shape)} after that`
              : `outline otherwise within ${mm(Math.max(shape, 0.0001))}`;
        text = `${p.name} (${pic.view}): ${said.length ? `${said.join(", ")}, ` : ""}${rest}`;
      }
      if (holes.length)
        text += ` (compared with its hole${holes.length > 1 ? "s" : ""} ${holes.map((h) => h.name).join(", ")})`;
      vr.parts.push({
        view: pic.view,
        picture: pic.name,
        part: p.name,
        state: on ? "on" : "off",
        centre: [r5(centre[0]), r5(centre[1])],
        size: [r5(size[0]), r5(size[1])],
        shape: shape === undefined ? undefined : r5(shape),
        error: r5(error),
        text,
      });
    }

    // holes: each traced hole against the opening the model leaves in its host part
    for (const e of holeEntries) {
      const outline = outlines.find((o) => o.name === (e.outline ?? e.name));
      if (!outline) continue;
      const hostName = holeOf(e) as string;
      const host = parts.find((p) => p.name === hostName);
      const res = holeResult(
        e.name,
        hostName,
        host ? host.tris : [],
        outline,
        (tris) => triPts(tris, origin),
        mpp,
        tolPx,
        pr,
      );
      vr.parts.push({ view: pic.view, picture: pic.name, ...res });
      if (res.state === "missing") ledgerMissing.add(e.name);
    }
  }

  // the model's names that no ledger part covers
  const unmatchedModel = new Set<string>();
  mesh.regions.forEach((r, i) => {
    if (!usedRegions.has(i)) unmatchedModel.add(r.op);
  });
  for (const i of usedRegions) unmatchedModel.delete(mesh.regions[i].op);

  const all = views.flatMap((v) => v.parts).sort((a, b) => b.error - a.error);
  const off = all.filter((p) => p.state !== "on");

  // change since the last run
  const historyFile = historyFileOf(opts.state);
  const prev: Stored | null = existsSync(historyFile)
    ? (JSON.parse(readFileSync(historyFile, "utf8")) as Stored)
    : null;
  const warnings: string[] = [];
  const changeLines: string[] = [];
  const tol = tolerance || 0.001;
  for (const p of all) {
    const key = `${p.view}/${p.part}`;
    const was = prev?.parts[key];
    if (!was) continue;
    const d = p.error - was.error;
    const verdict = Math.abs(d) < tol / 2 ? "same" : d < 0 ? "better" : "worse";
    p.change = { was: was.error, now: p.error, verdict };
    if (verdict !== "same")
      changeLines.push(
        `${p.part} (${p.view}): ${verdict}, ${mm(was.error)} -> ${mm(p.error)}${p.state === "on" && !was.on ? ", now on the reference" : ""}`,
      );
    if (was.on && p.state !== "on")
      warnings.push(
        `${p.part} (${p.view}) left the reference: ${mm(was.error)} -> ${mm(p.error)}`,
      );
  }
  const sameCount = all.filter((p) => p.change?.verdict === "same").length;
  const run = (prev?.run ?? 0) + 1;
  if (opts.remember !== false) {
    const parts: Stored["parts"] = {};
    for (const p of all)
      parts[`${p.view}/${p.part}`] = { error: p.error, on: p.state === "on" };
    writeFileSync(historyFile, JSON.stringify({ run, parts }, null, 1));
  }

  // the reply
  const lines: string[] = [];
  const top = off.slice(0, 3).map((p) => p.text);
  lines.push(
    `${off.length} of ${all.length} parts off the reference (tolerance ${mm(tol)}).${top.length ? ` Largest: ${top.join("; ")}.` : ""}`,
  );
  for (const w of warnings) lines.push(`WARNING: ${w}.`);
  for (const v of views) {
    if (v.skipped) {
      lines.push(`${v.view} (${v.picture}): skipped, ${v.skipped}.`);
      continue;
    }
    const scale = v.mpp ? `${Math.round(v.mpp * 1e5) / 100} mm/px, ` : "";
    let s = `${v.view} (${v.picture}): ${scale}placed by ${v.placedBy}`;
    if (v.silhouette) {
      s += `; silhouette overlap ${(v.silhouette.overlap * 100).toFixed(1)}%`;
      s += v.silhouette.stretches.length
        ? `, ${v.silhouette.stretches.map((x) => x.text).join("; ")}`
        : ", no stretch off by more than the tolerance";
    } else if (v.kind === "ortho")
      s += `; no closed outline "${silName}", silhouette not compared`;
    lines.push(`${s}.`);
  }
  if (off.length) {
    lines.push("Off, largest first:");
    for (const p of off) lines.push(`- ${p.text}`);
  }
  const onCount = all.length - off.length;
  if (onCount)
    lines.push(
      `On the reference: ${all
        .filter((p) => p.state === "on")
        .map((p) => `${p.part} (${p.view})`)
        .join(", ")}.`,
    );
  if (prev) {
    lines.push(
      `Since run ${prev.run}: ${changeLines.length ? changeLines.join("; ") : "no part changed by more than half the tolerance"}${sameCount ? ` (${sameCount} the same)` : ""}.`,
    );
  }
  const unLedger = [...ledgerMissing];
  const unModel = [...unmatchedModel];
  if (byRole.size)
    lines.push(
      `Matched by part role (name differs by a prefix or op id): ${[...byRole].join(", ")}.`,
    );
  if (unModel.length)
    lines.push(
      `In the model, not in the ledger: ${unModel.slice(0, 8).join(", ")}${unModel.length > 8 ? ` (+${unModel.length - 8} more)` : ""}; map:{"<ledger part>":"<model name>"} or trace them.`,
    );
  lines.push(
    off.length
      ? `Next: fix ${off[0].part} first (largest), then compare again.`
      : "Next: every traced part is on the reference; trace more parts or a further view.",
  );
  return {
    views,
    parts: all,
    off: off.length,
    total: all.length,
    tolerance: tol,
    unmatched: { ledger: unLedger, model: unModel },
    warnings,
    run,
    historyFile,
    lines,
  };
}

/** Model silhouette against a closed outline: overlap and the stretches off by more than tolerance. */
function silhouetteOf(
  mesh: RegionMesh,
  tris: number[],
  pr: Projector,
  outline: RefOutline,
  mpp: number,
  origin: P2 | null,
  tolPx: number,
): NonNullable<ViewResult["silhouette"]> {
  const proj: P2[][] = tris.map((t) => {
    const out: P2[] = [];
    for (let k = 0; k < 3; k++) {
      const v = mesh.triangles[t * 3 + k];
      out.push(
        pr.px([
          mesh.positions[v * 3],
          mesh.positions[v * 3 + 1],
          mesh.positions[v * 3 + 2],
        ]),
      );
    }
    return out;
  });
  const poly = outlinePolygon(outline);
  const mb = boxOf(proj.flat()) as Box;
  const tb = boxOf(poly) as Box;
  const g = gridOver(unionBox(mb, tb), 4, 900);
  const model = fillTriangles(g, proj);
  const traced = fillPolygon(g, poly);
  const unit = (px: number) => px * mpp;
  const stretches: StretchOff[] = [];
  for (const [side, a, b] of [
    ["outside", model, traced],
    ["inside", traced, model],
  ] as ["outside" | "inside", Uint8Array, Uint8Array][]) {
    for (const piece of piecesOutside(g, a, b, tolPx).slice(0, 4))
      stretches.push(stretchOf(side, piece, pr, mpp, origin, unit));
  }
  stretches.sort((a, b) => b.gap - a.gap);
  return {
    outline: outline.name,
    overlap: Math.round(overlap(model, traced) * 1e4) / 1e4,
    stretches,
    error: stretches[0]?.gap ?? 0,
  };
}

function stretchOf(
  side: "outside" | "inside",
  p: Piece,
  pr: Projector,
  mpp: number,
  origin: P2 | null,
  unit: (px: number) => number,
): StretchOff {
  const c = centreOf(p.box);
  const length = unit(Math.max(p.box[2] - p.box[0], p.box[3] - p.box[1]));
  const gap = unit(p.gapPx);
  const at: [number, number] = origin
    ? [r5((c[0] - origin[0]) * mpp), r5(-(c[1] - origin[1]) * mpp)]
    : [c[0], c[1]];
  const where = origin
    ? `at ${placeText(pr, at)}`
    : `at picture (${Math.round(c[0])}, ${Math.round(c[1])})`;
  const amount = origin ? mm(gap) : `${gap.toFixed(1)} px`;
  const len = origin ? mm(length) : `${length.toFixed(0)} px`;
  return {
    side,
    gap: r5(gap),
    at,
    length: r5(length),
    boxPx: p.box,
    atPx: p.at,
    text:
      side === "outside"
        ? `model sticks out by up to ${amount} ${where} over ${len}`
        : `model falls short by up to ${amount} ${where} over ${len}`,
  };
}

/** Regions whose part role is `part`: `<op>:<part>` or `<op>:<part>.<side>`, or an op id that is `part` behind a prefix. */
function trianglesByRole(mesh: RegionMesh, part: string): number[] {
  const want = new Set<number>();
  const esc = part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const opRe = new RegExp(`(^|[_.:-])${esc}([_.-]\\d+)?$`);
  mesh.regions.forEach((r, i) => {
    const role = r.name.slice(r.name.indexOf(":") + 1).split(/[.|]/)[0];
    if (role === part || opRe.test(r.op)) want.add(i);
  });
  const out: number[] = [];
  for (let t = 0; t < mesh.region.length; t++)
    if (want.has(mesh.region[t])) out.push(t);
  return out;
}

/**
 * A traced hole against the opening the model leaves in its host: the empty cells inside the
 * host's projection (not reaching the grid border) that meet the traced hole most.
 */
function holeResult(
  name: string,
  host: string,
  hostTris: number[],
  outline: RefOutline,
  project: (tris: number[]) => P2[][],
  mpp: number,
  tolPx: number,
  pr: Projector,
): Omit<PartResult, "view" | "picture"> {
  const tb = outline.bounds_px;
  const traced: Box = [tb[0], tb[1], tb[0] + tb[2], tb[1] + tb[3]];
  const label = `${name} (hole in ${host})`;
  if (!hostTris.length)
    return {
      part: name,
      state: "missing",
      error: Math.max(tb[2], tb[3]) * mpp,
      text: `${label}: the host part ${host} is not in the model, so its opening is not either`,
    };
  const tris = project(hostTris);
  const hb = boxOf(tris.flat()) as Box;
  const g = gridOver(unionBox(hb, traced), 4, 900);
  const model = fillTriangles(g, tris);
  const hole = fillPolygon(g, outlinePolygon(outline));
  // empty cells, flood-filled from the border: what is left are openings
  const outside = new Uint8Array(g.w * g.h);
  const stack: number[] = [];
  for (let x = 0; x < g.w; x++) stack.push(x, (g.h - 1) * g.w + x);
  for (let y = 0; y < g.h; y++) stack.push(y * g.w, y * g.w + g.w - 1);
  while (stack.length) {
    const c = stack.pop() as number;
    if (outside[c] || model[c]) continue;
    outside[c] = 1;
    const x = c % g.w;
    const y = (c - x) / g.w;
    if (x > 0) stack.push(c - 1);
    if (x < g.w - 1) stack.push(c + 1);
    if (y > 0) stack.push(c - g.w);
    if (y < g.h - 1) stack.push(c + g.w);
  }
  // the opening meeting the traced hole most
  const comp = new Int32Array(g.w * g.h).fill(-1);
  let best = -1;
  let bestHit = 0;
  let n = 0;
  for (let i = 0; i < comp.length; i++) {
    if (model[i] || outside[i] || comp[i] >= 0) continue;
    let hit = 0;
    stack.push(i);
    comp[i] = n;
    while (stack.length) {
      const c = stack.pop() as number;
      if (hole[c]) hit++;
      const x = c % g.w;
      const y = (c - x) / g.w;
      for (const d of [
        x > 0 ? c - 1 : -1,
        x < g.w - 1 ? c + 1 : -1,
        y > 0 ? c - g.w : -1,
        y < g.h - 1 ? c + g.w : -1,
      ])
        if (d >= 0 && !model[d] && !outside[d] && comp[d] < 0) {
          comp[d] = n;
          stack.push(d);
        }
    }
    if (hit > bestHit) {
      bestHit = hit;
      best = n;
    }
    n++;
  }
  if (best < 0)
    return {
      part: name,
      state: "missing",
      error: Math.max(tb[2], tb[3]) * mpp,
      text: `${label}: no opening in the model's ${host} where it is traced (traced ${mm(tb[2] * mpp)} x ${mm(tb[3] * mpp)})`,
    };
  const open = new Uint8Array(g.w * g.h);
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (let i = 0; i < comp.length; i++)
    if (comp[i] === best) {
      open[i] = 1;
      const x = i % g.w;
      const y = (i - x) / g.w;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x + 1);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y + 1);
    }
  const mb: Box = [
    g.x0 + x0 / g.k,
    g.y0 + y0 / g.k,
    g.x0 + x1 / g.k,
    g.y0 + y1 / g.k,
  ];
  const tc = centreOf(traced);
  const mc = centreOf(mb);
  const centre: [number, number] = [
    (mc[0] - tc[0]) * mpp,
    -(mc[1] - tc[1]) * mpp,
  ];
  const size: [number, number] = [
    (mb[2] - mb[0] - (traced[2] - traced[0])) * mpp,
    (mb[3] - mb[1] - (traced[3] - traced[1])) * mpp,
  ];
  const o1 = piecesOutside(g, open, hole, 0)[0]?.gapPx ?? 0;
  const o2 = piecesOutside(g, hole, open, 0)[0]?.gapPx ?? 0;
  const shape = Math.max(o1, o2) * mpp;
  const error = Math.max(
    Math.abs(centre[0]),
    Math.abs(centre[1]),
    Math.abs(size[0]),
    Math.abs(size[1]),
    shape,
  );
  const tol = tolPx * mpp;
  const on = error <= tol;
  const said: string[] = [];
  const R = pr.right as V3;
  const U = pr.up as V3;
  if (Math.abs(centre[0]) > tol)
    said.push(`${mm(centre[0])} ${posWord(R, centre[0])}`);
  if (Math.abs(centre[1]) > tol)
    said.push(`${mm(centre[1])} ${posWord(U, centre[1])}`);
  if (Math.abs(size[0]) > tol)
    said.push(`${mm(size[0])} ${sizeWord(R, size[0])}`);
  if (Math.abs(size[1]) > tol)
    said.push(`${mm(size[1])} ${sizeWord(U, size[1])}`);
  return {
    part: name,
    state: on ? "on" : "off",
    centre: [r5(centre[0]), r5(centre[1])],
    size: [r5(size[0]), r5(size[1])],
    shape: r5(shape),
    error: r5(error),
    text: on
      ? `${label}: on the reference (within ${mm(Math.max(error, 0.0001))})`
      : `${label}: opening ${said.length ? `${said.join(", ")}, ` : ""}outline differs by up to ${mm(shape)}`,
  };
}
