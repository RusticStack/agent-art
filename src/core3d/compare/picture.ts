// The compare picture, per view: the traced outlines drawn on the reference picture (parts off the
// reference in orange, missing parts dashed magenta, silhouette stretches off it ringed red), then
// the look service puts the model beside it at the picture's scale and its outline over it.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodePng, renderCrop } from "../backends/picture.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { fromRegionMesh } from "../look/mesh.ts";
import { Studio, type ViewInput } from "../look/sheet.ts";
import type { RefOutline, RefPicture } from "../ref/refset.ts";
import { loadReferenceDoc, type CompareResult } from "./compare.ts";
import {
  sampleSegments,
  viewAngles,
  type CameraIn,
  type V3,
} from "./project.ts";

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);

function pathOf(o: RefOutline): string {
  const pts = sampleSegments(o.segments_px, 1);
  return (
    pts
      .map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`)
      .join(" ") + (o.closed ? " Z" : "")
  );
}

/** One picture per compared view; returns the files written, in view order. */
export async function comparePictures(
  mesh: RegionMesh,
  result: CompareResult,
  opts: {
    state: string;
    out: string;
    cameras?: Record<string, CameraIn>;
    silhouette?: string;
    studio?: Studio;
  },
): Promise<string[]> {
  const { doc } = loadReferenceDoc(opts.state);
  const refs = doc.references as unknown as {
    pictures: RefPicture[];
    outlines: RefOutline[];
  };
  const silName = opts.silhouette ?? "silhouette";
  mkdirSync(opts.out, { recursive: true });
  const studio = opts.studio ?? new Studio();
  const files: string[] = [];
  const V = mesh.positions.length / 3;
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < V; i++)
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], mesh.positions[i * 3 + a]);
      hi[a] = Math.max(hi[a], mesh.positions[i * 3 + a]);
    }
  const centre: V3 = [0, 1, 2].map((a) => (lo[a] + hi[a]) / 2) as V3;
  try {
    for (const v of result.views) {
      if (v.skipped || !v.projector) continue;
      const pic = refs.pictures.find((p) => p.name === v.picture) as RefPicture;
      const W = pic.size_px[0];
      const H = pic.size_px[1];
      const stroke = Math.max(1.5, Math.min(W, H) / 400);
      const font = Math.max(12, Math.round(Math.min(W, H) / 30));
      const parts: string[] = [];
      let n = 0;
      for (const o of refs.outlines.filter((x) => x.picture === pic.name)) {
        const pr = v.parts.find((p) => p.part === o.name);
        if (o.name === silName) {
          parts.push(
            `<path d="${pathOf(o)}" fill="rgba(90,170,255,0.18)" stroke="#ffffff" stroke-width="${stroke * 1.4}"/>`,
          );
          continue;
        }
        n++;
        const colour = !pr
          ? "#7fd0ff"
          : pr.state === "on"
            ? "#39d98a"
            : pr.state === "missing"
              ? "#ff4fd8"
              : "#ff9a1f";
        const dash =
          pr?.state === "missing"
            ? ` stroke-dasharray="${stroke * 4},${stroke * 3}"`
            : "";
        parts.push(
          `<path d="${pathOf(o)}" fill="none" stroke="${colour}" stroke-width="${stroke}"${dash}/>`,
        );
        const b = o.bounds_px;
        parts.push(
          `<text x="${(b[0] + b[2] + 3).toFixed(1)}" y="${(b[1] + font).toFixed(1)}" font-family="sans-serif" font-size="${font}" fill="${colour}" stroke="#000" stroke-width="0.6">${n} ${esc(o.name)}</text>`,
        );
      }
      for (const s of v.silhouette?.stretches ?? []) {
        const [x0, y0, x1, y1] = s.boxPx;
        parts.push(
          `<rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${(x1 - x0).toFixed(1)}" height="${(y1 - y0).toFixed(1)}" fill="rgba(255,40,40,0.25)" stroke="#ff2a2a" stroke-width="${stroke}"/>`,
          `<circle cx="${s.atPx[0].toFixed(1)}" cy="${s.atPx[1].toFixed(1)}" r="${(font * 0.8).toFixed(1)}" fill="none" stroke="#ff2a2a" stroke-width="${stroke * 1.5}"/>`,
        );
      }
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join("")}</svg>`;
      let base: string | Uint8Array = pic.file;
      if (!existsSync(pic.file)) {
        const data = new Uint8Array(W * H * 3).fill(46);
        base = await encodePng({ width: W, height: H, channels: 3, data });
      }
      const drawn = join(
        opts.out,
        `compare-${result.run}-${pic.name}-outlines.png`,
      );
      await renderCrop(
        base,
        { x: 0, y: 0, w: W, h: H },
        1,
        { left: 0, top: 0 },
        svg,
        drawn,
        true,
      );

      const angles = viewAngles(pic.view);
      const cam = opts.cameras?.[pic.name] ?? opts.cameras?.[pic.view];
      const view: ViewInput = angles
        ? { az: angles[0], el: angles[1], name: pic.view }
        : { camera: cam as never, name: pic.view };
      const at = v.projector.px(centre);
      const sheet = await studio.sheet(fromRegionMesh(mesh, "region"), {
        views: [view],
        mode: "colors",
        scale: v.kind === "ortho" ? (v.mpp as number) : "fit",
        reference: {
          file: drawn,
          crop: pic.crop,
          view,
          mpp: v.kind === "ortho" ? v.mpp : undefined,
          at: [at[0], at[1]],
          flip: pic.mirrored,
        },
      });
      const file = join(opts.out, `compare-${result.run}-${pic.name}.png`);
      writeFileSync(file, sheet.png);
      files.push(file);
    }
  } finally {
    if (!opts.studio) await studio.close();
  }
  return files;
}
