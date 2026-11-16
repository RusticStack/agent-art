// P4.14 proof (generated shapes only, not product code): the wear layers on four shapes, each as
// one sheet: under a sun (a hard key) and in shade (a soft overhead surround), the whole shape and
// a close-up, then the layers' own masks drawn as pictures beside them.
//
//   AGENT_ART_HOME=<home> node docs/plans/3d-replan/handover/P4.14/proof.ts <out dir> [box|tube|poly|grip ...]
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodePNG, encodePNG } from "../../../../../src/base/png.js";
import type { AssetDoc } from "../../../../../src/core3d/doc/index.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { bake } from "../../../../../src/core3d/surface/bake.ts";
import { compose } from "../../../../../src/core3d/surface/layers.ts";
import type {
  Flattened,
  LayerSpec,
} from "../../../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../../../src/core3d/surface/look.ts";
import { maskPicture } from "../../../../../src/core3d/surface/masks.ts";
import { bodyOwners } from "../../../../../src/core3d/surface/select.ts";
import { unwrap } from "../../../../../src/core3d/surface/unwrap.ts";
import * as shapes from "./shapes.ts";
import { STACKS } from "./stacks.ts";

type V3 = [number, number, number];
const out = process.argv[2] ?? "evidence/P4.14";
const only = process.argv.slice(3);
mkdirSync(out, { recursive: true });

const SUN = {
  mode: "textured" as const,
  shading: "document" as const,
  environment: { preset: "bench" as const, strength: 0.45 },
  look: { preset: "hard_key" as const, dir: [-0.55, 0.75, 0.45] as V3 },
};
const SHADE = {
  mode: "textured" as const,
  shading: "document" as const,
  environment: "bench" as const,
  look: { preset: "flat_studio" as const, key: 0.25, top: 0.5 },
};

const studio = new Studio();
const log: string[] = [];
for (const [name, st] of Object.entries(STACKS)) {
  if (only.length && !only.includes(name)) continue;
  const t0 = performance.now();
  const built = (await (
    shapes as Record<
      string,
      () => Promise<{ mesh: RegionMesh; doc?: AssetDoc }>
    >
  )[st.shape]()) as {
    mesh: RegionMesh;
    doc?: AssetDoc;
  };
  const mesh = built.mesh;
  const owners = built.doc ? bodyOwners(built.doc.ops) : undefined;
  const layout = unwrap(mesh, { size: st.size ?? 2048, owners });
  const b = bake(mesh, layout, { occlusion: { rays: 24 }, owners });
  const tBake = performance.now() - t0;
  const f: Flattened = compose(
    mesh,
    layout,
    b,
    st.layers as LayerSpec[],
    { owners, showMasks: true },
    { relief_edge_mm: st.relief_edge_mm ?? 0.12 },
    { assign: st.assign as never },
  );
  const reply = [
    `${name}: ${mesh.triangles.length / 3} triangles, ${layout.size} texels at ${Math.round(layout.density)} texels/m, unwrap and bake ${(tBake / 1000).toFixed(1)} s, layers ${(f.ms / 1000).toFixed(1)} s`,
    ...f.effects,
    `lost: ${f.lost.map((l) => `${l.id} (${l.why})`).join("; ") || "none"}`,
    `notes: ${f.notes.join("; ") || "none"}`,
  ].join("\n");
  console.log(reply);
  log.push(reply);
  const tm = texturedMesh(mesh, layout, f, { occlusion: 0.6 });
  const tiles: { png: Uint8Array; label: string }[] = [];
  for (const [light, opts] of [
    ["sun", SUN],
    ["shade", SHADE],
  ] as const) {
    tiles.push({
      png: (
        await studio.sheet(tm, {
          ...opts,
          tile: 700,
          views: [st.view],
          edges: false,
        } as never)
      ).png,
      label: `${light}`,
    });
    tiles.push({
      png: (
        await studio.sheet(tm, {
          ...opts,
          tile: 700,
          views: [st.closeView ?? st.view],
          close: st.close,
          edges: false,
        } as never)
      ).png,
      label: `${light} close`,
    });
  }
  // the masks as pictures on the same shape (matte, no relief), from the same view
  const flat = { ...f, normal: null, height: null };
  const mr = new Uint8ClampedArray(f.metallicRoughness.length);
  for (let i = 0; i < mr.length; i += 4) {
    mr[i] = 255;
    mr[i + 1] = 230;
    mr[i + 3] = 255;
  }
  flat.metallicRoughness = mr;
  const maskTiles: Uint8Array[] = [];
  for (const m of st.masks) {
    const v = f.masks?.[m];
    if (!v) {
      console.log(
        `no mask ${m}; masks: ${Object.keys(f.masks ?? {}).join(", ")}`,
      );
      continue;
    }
    const mm = texturedMesh(mesh, layout, flat as Flattened, {
      baseColor: maskPicture(b, v),
      environment: false,
    });
    maskTiles.push(
      (
        await studio.sheet(mm, {
          mode: "textured",
          tile: 700,
          views: [st.maskView ?? st.view],
          look: { preset: "flat_studio" },
          edges: false,
          ...(st.maskClose ? { close: st.maskClose } : {}),
        } as never)
      ).png,
    );
  }
  writeFileSync(
    join(out, `${name}.png`),
    stitch([tiles.map((t) => t.png), maskTiles]),
  );
  writeFileSync(
    join(out, `${name}-reply.txt`),
    reply + `\nmasks (second row, left to right): ${st.masks.join(", ")}\n`,
  );
}
writeFileSync(
  join(out, `replies${only.length ? "-" + only.join("-") : ""}.txt`),
  log.join("\n\n") + "\n",
);
await studio.close();
process.exit(0);

/** Rows of PNG tiles into one picture (each row left to right). */
function stitch(rows: Uint8Array[][]): Uint8Array {
  const dec = rows.map((r) =>
    r.map(
      (p) =>
        decodePNG(p) as { width: number; height: number; data: Uint8Array },
    ),
  );
  const W = Math.max(...dec.map((r) => r.reduce((s, t) => s + t.width, 0)));
  const H = dec.reduce((s, r) => s + Math.max(0, ...r.map((t) => t.height)), 0);
  const px = new Uint8ClampedArray(W * H * 4).fill(255);
  let y0 = 0;
  for (const r of dec) {
    let x0 = 0;
    for (const t of r) {
      for (let y = 0; y < t.height; y++)
        px.set(
          t.data.subarray(y * t.width * 4, (y + 1) * t.width * 4),
          ((y0 + y) * W + x0) * 4,
        );
      x0 += t.width;
    }
    y0 += Math.max(0, ...r.map((t) => t.height));
  }
  return encodePNG(W, H, px);
}
