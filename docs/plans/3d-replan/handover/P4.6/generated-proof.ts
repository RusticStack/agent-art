// P4.6 proof 5, generated: a solid of five materials rendered once by the studio as a "look
// picture" under a light the values call does not know (a red mat, the key from the right and
// lower, more ambient, less from above and fill); the statements start with colours by eye and a
// metal deck; values from the look picture; the model beside the picture before and after; 8 views
// after; the values per material and direction group, picture against ours, before and after (ours
// measured on our own render through the picture's camera).
//
//   AGENT_ART_HOME=<home> node docs/plans/3d-replan/handover/P4.6/generated-proof.ts <out dir>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodePNG, encodePNG } from "../../../../../src/base/png.js";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { texturedMesh } from "../../../../../src/core3d/surface/look.ts";
import {
  assign,
  evaluateSurface,
  setUnwrap,
  SurfaceCache,
} from "../../../../../src/core3d/surface/statements.ts";
import {
  lookOfSurface,
  valuesFromLook,
} from "../../../../../src/core3d/surface/values.ts";
import type { ValuesResult } from "../../../../../src/core3d/surface/values.ts";
import { aim, five } from "../../../../../test/3d/surface/lookpic.ts";

type V3 = [number, number, number];
const out = process.argv[2] ?? "evidence/P4.6";
mkdirSync(out, { recursive: true });
const t0 = performance.now();
const { mesh, doc: d0 } = await five();
const studio = new Studio();

const TRUE: Record<string, string> = {
  deck: "#5c6268",
  tower: "#b04030",
  crate: "#346e46",
  pipe: "#b4b6ba",
  fin: "#28292d",
};
const HIDDEN = {
  preset: "flat_studio" as const,
  dir: [0.6, 0.62, 0.42] as V3,
  key: 1.7,
  top: 0.35,
  ambient: 0.95,
  fill: 0.08,
  ground: "#7a2c34",
};
const CAM = {
  position: [0.16, 0.15, 0.2] as V3,
  target: [0, 0.015, 0] as V3,
  fov: 34,
};
const TILE = 900;

// ---- the look picture: the true surface, rendered once by the studio under the hidden light
let truth = setUnwrap(d0, { density: 2500 }, { occlusion: { rays: 16 } }).doc;
truth = assign(
  truth,
  Object.entries(TRUE).map(([b, c]) => ({
    id: `t_${b}`,
    material: { colour: c, roughness: 0.8 },
    body: b,
  })),
).doc;
const cache = new SurfaceCache();
const rt = evaluateSurface(truth, mesh, {}, cache);
const tmTruth = texturedMesh(mesh, rt.layout, rt.maps, { occlusion: 0.6 });
const shot = await studio.sheet(tmTruth, {
  mode: "textured",
  tile: TILE,
  edges: false,
  views: [{ name: "look", camera: CAM }],
  look: HIDDEN,
});
const tileRgba = (
  png: Uint8Array,
  t: { x: number; y: number; w: number; h: number },
) => {
  const d = decodePNG(Buffer.from(png));
  const o = new Uint8ClampedArray(t.w * t.h * 4);
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++)
      for (let c = 0; c < 4; c++)
        o[(y * t.w + x) * 4 + c] =
          d.data[((t.y + y) * d.width + t.x + x) * 4 + c];
  return { width: t.w, height: t.h, data: o };
};
const look = tileRgba(shot.png, shot.tiles[0]);
const lookFile = join(out, "look-picture.png");
writeFileSync(lookFile, encodePNG(look.width, look.height, look.data));
// its camera as a basis (the studio's perspective camera: up +y, square tile)
const F = TILE / 2 / Math.tan((CAM.fov * Math.PI) / 360);
const basis = aim(CAM.position, CAM.target, F, TILE, TILE);

// ---- the statements as an agent starts them: colours by eye, the deck as bare metal
let doc = setUnwrap(d0, { density: 2500 }, { occlusion: { rays: 16 } }).doc;
doc = assign(doc, [
  {
    id: "m_deck",
    material: { colour: "#4c5158", roughness: 0.42, metallic: 0.8 },
    body: "deck",
  },
  {
    id: "m_tower",
    material: { colour: "#802020", roughness: 0.6 },
    body: "tower",
  },
  {
    id: "m_crate",
    material: { colour: "#204028", roughness: 0.7 },
    body: "crate",
  },
  {
    id: "m_pipe",
    material: { colour: "#707070", roughness: 0.5, metallic: 1 },
    body: "pipe",
  },
  { id: "m_fin", material: "polymer_matte", body: "fin" },
] as never).doc;
const before = evaluateSurface(doc, mesh, {}, cache);
const t1 = performance.now();
const v = valuesFromLook(doc, mesh, before, {
  picture: look,
  camera: { basis },
  apply: true,
});
const tValues = performance.now() - t1;
console.log(v.text);
const after = evaluateSurface(v.doc!, mesh, {}, cache);

// ---- our renders through the picture's camera, before (the flat studio) and after (the solved look)
const ref = (name: string) => ({
  file: lookFile,
  view: { name, camera: CAM },
  overlay: false,
});
const tmBefore = texturedMesh(mesh, before.layout, before.maps, {
  occlusion: 0.6,
});
const tmAfter = texturedMesh(mesh, after.layout, after.maps, {
  occlusion: 0.6,
});
const besideBefore = await studio.sheet(tmBefore, {
  mode: "textured",
  tile: TILE,
  edges: false,
  views: [],
  reference: ref("before"),
  look: { preset: "flat_studio" },
});
writeFileSync(join(out, "beside-before.png"), besideBefore.png);
const lookAfter = lookOfSurface(v.doc!);
const besideAfter = await studio.sheet(tmAfter, {
  mode: "textured",
  tile: TILE,
  edges: false,
  views: [],
  reference: ref("after"),
  look: lookAfter,
});
writeFileSync(join(out, "beside-after.png"), besideAfter.png);
const eight = await studio.sheet(tmAfter, {
  mode: "textured",
  tile: 700,
  edges: false,
  look: lookAfter,
});
writeFileSync(join(out, "values-8.png"), eight.png);
// the same 8 views before, for the eye
const eightBefore = await studio.sheet(tmBefore, {
  mode: "textured",
  tile: 700,
  edges: false,
  look: "flat_studio",
});
writeFileSync(join(out, "values-8-before.png"), eightBefore.png);

// ---- ours measured on our own renders through the picture's camera (the same sampler, no solve)
const oursOf = (s: typeof besideAfter, res: typeof before, d: typeof doc) => {
  const t = s.tiles.find(
    (x) => x.name !== "reference" && x.name !== "overlay",
  )!;
  const pic = tileRgba(s.png, t);
  // the tile is the picture at its own size (square), so the basis holds
  const b2 = aim(
    CAM.position,
    CAM.target,
    t.h / 2 / Math.tan((CAM.fov * Math.PI) / 360),
    t.w,
    t.h,
  );
  return valuesFromLook(d, mesh, res, {
    picture: pic,
    camera: { basis: b2 },
    solve: [],
  });
};
const mBefore = oursOf(besideBefore, before, doc);
const mAfter = oursOf(besideAfter, after, v.doc!);
const row = (
  m: ValuesResult["materials"][number],
  b?: ValuesResult["materials"][number],
  a?: ValuesResult["materials"][number],
) =>
  `${m.name} | ${m.colour} -> ${m.base} | ${m.groups
    .map((g) => {
      const gb = b?.groups.find((x) => x.group === g.group);
      const ga = a?.groups.find((x) => x.group === g.group);
      return `${g.group}: picture ${g.picture}, ours before ${gb?.picture ?? "-"}, after ${ga?.picture ?? "-"}`;
    })
    .join("; ")}`;
const table = [
  "material | colour stated -> solved | per group: picture, ours before (measured), ours after (measured), luminance 0..255",
  ...v.materials.map((m) =>
    row(
      m,
      mBefore.materials.find((x) => x.ids[0] === m.ids[0]),
      mAfter.materials.find((x) => x.ids[0] === m.ids[0]),
    ),
  ),
  `truth: ${Object.entries(TRUE)
    .map(([b, c]) => `${b} ${c}`)
    .join(", ")}; hidden light ${JSON.stringify(HIDDEN)}`,
  `values call ${(tValues / 1000).toFixed(1)} s; proof ${((performance.now() - t0) / 1000).toFixed(1)} s`,
].join("\n");
console.log(table);
writeFileSync(join(out, "values.txt"), `${v.text}\n\n${table}\n`);
await studio.close();
process.exit(0);
