// The compare picture, per view, made by the look service: the reference picture and the model at
// its scale side by side, the traced outlines drawn over both (on the reference green, off orange,
// missing dashed magenta, silhouette white, silhouette stretches off it red boxes) with labels
// inside or beside each outline. The third tile, the model over the picture, comes only when the
// world origin is known (given), not estimated from the parts.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodePng } from "../backends/picture.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { fromRegionMesh } from "../look/mesh.ts";
import { Studio, type OutlineDraw, type ViewInput } from "../look/sheet.ts";
import type { RefOutline, RefPicture } from "../ref/refset.ts";
import { loadReferenceDoc, type CompareResult } from "./compare.ts";
import {
  sampleSegments,
  viewAngles,
  type CameraIn,
  type V3,
} from "./project.ts";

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
      const draws: OutlineDraw[] = [];
      let sil: OutlineDraw | null = null;
      for (const o of refs.outlines.filter((x) => x.picture === pic.name)) {
        const pts = sampleSegments(o.segments_px, 2);
        if (o.name === silName) {
          sil = {
            name: o.name,
            points: pts,
            closed: o.closed,
            colour: "#ffffff",
            label: "",
          };
          continue;
        }
        const pr = v.parts.find((p) => p.part === o.name);
        const colour = !pr
          ? "#7fd0ff"
          : pr.state === "on"
            ? "#39d98a"
            : pr.state === "missing"
              ? "#ff4fd8"
              : "#ff9a1f";
        draws.push({
          name: o.name,
          points: pts,
          closed: o.closed,
          colour,
          dashed: pr?.state === "missing",
        });
      }
      if (sil) draws.unshift(sil); // under the parts
      for (const s of v.silhouette?.stretches ?? []) {
        const [x0, y0, x1, y1] = s.boxPx;
        draws.push({
          name: "off",
          label: "",
          colour: "#ff2a2a",
          points: [
            [x0, y0],
            [x1, y0],
            [x1, y1],
            [x0, y1],
          ],
        });
      }
      let base = pic.file;
      if (!existsSync(pic.file)) {
        const data = new Uint8Array(W * H * 3).fill(46);
        base = join(opts.out, `compare-${result.run}-${pic.name}-blank.png`);
        writeFileSync(
          base,
          await encodePng({ width: W, height: H, channels: 3, data }),
        );
      }
      const angles = viewAngles(pic.view);
      const cam = opts.cameras?.[pic.name] ?? opts.cameras?.[pic.view];
      const view: ViewInput = angles
        ? { az: angles[0], el: angles[1], name: pic.view }
        : { camera: cam as never, name: pic.view };
      const at = v.projector.px(centre);
      // two tiles (picture, model at its scale, both with the traced outlines); the third, the
      // model over the picture, only when the origin is known rather than estimated from parts
      const sheet = await studio.sheet(fromRegionMesh(mesh, "region"), {
        views: [],
        mode: "colors",
        scale: v.kind === "ortho" ? (v.mpp as number) : "fit",
        reference: {
          file: base,
          crop: pic.crop,
          view,
          mpp: v.kind === "ortho" ? v.mpp : undefined,
          at: [at[0], at[1]],
          flip: pic.mirrored,
          outlines: draws,
          gap: false,
          overlay: v.kind === "perspective" || v.placedBy === "given",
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
