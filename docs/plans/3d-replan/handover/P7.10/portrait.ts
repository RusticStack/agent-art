// P7.10 proof (development time): close head portraits, about 700 px head height.
// Usage: node portrait.ts <out png> <row>... where a row is JSON
//   { "sex": "female"|"male", "spec": {...SkinSpec}, "mode": "paint"|"clay"|"wire"|"paintwire",
//     "face": {...face params} | "seed": n, "views": ["front","3/4","profile","back"], "label": "..." }
import { sheet, viewAt } from "../P7.1/render.ts";
import type { V3, Tile } from "../P7.1/render.ts";
import { renderTex } from "./render.ts";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { paintSkin } from "../../../../../src/core3d/human/skin.ts";
import type { SkinSpec } from "../../../../../src/core3d/human/skin.ts";
import * as M from "../../../../../src/core3d/human/morphs.ts";
import { landmarkAt, posed } from "../../../../../src/core3d/soft/fixed/index.ts";

const args = process.argv.slice(2);
const out = args.shift()!;
const sizeArg = args.indexOf("--px");
const px = sizeArg >= 0 ? Number(args.splice(sizeArg, 2)[1]) : 700;
const VIEWS: Record<string, [number, number]> = { front: [0, 0], "3/4": [35, 6], profile: [90, 0], back: [180, 0], "3/4r": [-35, 6], top: [0, 89], under: [0, -89], side: [90, 0] };
const rows: Tile[][] = [];
const labels: string[][] = [];
const cache = new Map<string, ReturnType<typeof M.withHumanMorphs>["fixed"]>();
for (const js of args) {
  const row = JSON.parse(js) as {
    sex: "female" | "male";
    spec?: SkinSpec;
    mode?: string;
    weights?: Record<string, number>;
    seed?: number;
    views?: string[];
    label?: string;
    span?: number;
    at?: "head" | "body" | "hand";
  };
  let f = cache.get(row.sex);
  if (!f) {
    f = M.withHumanMorphs(loadBase(row.sex)).fixed;
    cache.set(row.sex, f);
  }
  let w = row.weights ?? {};
  let spec = row.spec ?? {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gen = (M as any).generatePerson;
  if (row.seed !== undefined && gen) {
    const p = gen(row.sex, row.seed);
    w = { ...p.weights, ...w };
    spec = { ...p.skin, ...spec };
  }
  const P = posed(f, w) as Float64Array;
  const mode = row.mode ?? "paint";
  const tex = mode.startsWith("paint") ? paintSkin(f, { size: 2048, uv: f.carried.uv! }, spec, P) : null;
  if (tex) console.log(tex.lines.join("\n"));
  const nose = landmarkAt(f, "nose_tip", P) as V3;
  const at = row.at ?? "head";
  const span = row.span ?? (at === "body" ? 1.95 : at === "hand" ? 0.26 : 0.3);
  const kn = landmarkAt(f, "left_knuckle_middle", P) as V3;
  const c: V3 = at === "body" ? [0, 0.9, 0] : at === "hand" ? [kn[0] - 0.02, kn[1], kn[2]] : [0, nose[1] + 0.01, nose[2] - 0.09];
  const tile = at === "head" ? Math.round((px * span) / 0.25) : 640;
  const views = row.views ?? ["front", "3/4", "profile"];
  rows.push(
    views.map((v) => {
      const [a, e] = VIEWS[v];
      const cc: V3 = v === "back" ? [0, c[1], c[2]] : c;
      return renderTex(P, f!.triangles, f!.carried.uv!, tex ? { size: tex.size, rgba: tex.baseColor } : null, viewAt(a, e), tile, tile, cc, tile / span, {
        wire: mode.endsWith("wire"),
      });
    }),
  );
  labels.push(views.map((v) => `${row.label ?? row.sex} ${v}`));
}
await sheet(out, rows, labels, "P7.10 head portraits (about 700 px head height)");
console.log(out);
