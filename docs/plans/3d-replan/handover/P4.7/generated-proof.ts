// P4.7 proof 5, generated: a thin solid of five materials rendered once by the studio as a look
// picture through a hidden camera and a hidden light, its mat repainted with a pattern (red with
// white stripes, the studio's shadows kept). The camera is found from 6 point pairs with 15 px of
// noise (cameraFromLook), kept in the document with the picture (addPicture, setCamera); then the
// values from the look picture through that camera and its subject mask; the sheets beside and over
// the picture by `camera: "look"`; numbers.
//
//   AGENT_ART_HOME=<home> node docs/plans/3d-replan/handover/P4.7/generated-proof.ts <out dir>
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
import {
  addPicture,
  refsOf,
  setCamera,
} from "../../../../../src/core3d/ref/refset.ts";
import {
  cameraFromLook,
  projectBasis,
  triRender,
} from "../../../../../src/core3d/ref/lookcam.ts";
import { aim, five } from "../../../../../test/3d/surface/lookpic.ts";

type V3 = [number, number, number];
const out = process.argv[2] ?? "evidence/P4.7";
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
  position: [0.13, 0.19, 0.17] as V3,
  target: [0.005, 0.012, -0.004] as V3,
  fov: 31,
};
const TILE = 900;

// ---- the look picture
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
const shot = await studio.sheet(
  texturedMesh(mesh, rt.layout, rt.maps, { occlusion: 0.6 }),
  {
    mode: "textured",
    tile: TILE,
    edges: false,
    views: [{ name: "look", camera: CAM }],
    look: HIDDEN,
  },
);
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
const F = TILE / 2 / Math.tan((CAM.fov * Math.PI) / 360);
const hidden = aim(CAM.position, CAM.target, F, TILE, TILE);
// the mat repainted with a pattern, the shading kept (pattern x the mat's own value there)
const R = triRender(
  { positions: mesh.positions, indices: mesh.triangles },
  hidden,
  TILE,
  TILE,
);
const mat = [0x7a, 0x2c, 0x34];
for (let y = 0; y < TILE; y++)
  for (let x = 0; x < TILE; x++) {
    const i = y * TILE + x;
    if (R.tri[i] >= 0) continue;
    const shade =
      (look.data[4 * i] + look.data[4 * i + 1] + look.data[4 * i + 2]) /
      (mat[0] + mat[1] + mat[2]);
    const white = (x + 0.6 * y) % 110 < 16 || (x % 300 < 80 && y % 230 < 55);
    const c = white ? [226, 220, 214] : [138, 42, 53];
    for (let k = 0; k < 3; k++)
      look.data[4 * i + k] = Math.min(255, c[k] * Math.min(1.2, shade));
  }
const lookFile = join(out, "look-picture.png");
writeFileSync(lookFile, encodePNG(look.width, look.height, look.data));

// ---- the camera from 6 pairs with 15 px of noise
let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
const spec: [string, V3][] = [
  ["deck", [0, 1, 0]],
  ["deck", [1, 1, 0]],
  ["deck", [1, 1, 1]],
  ["deck", [0, 1, 1]],
  ["tower", [0.5, 1, 0.5]],
  ["crate", [1, 1, 1]],
];
const boxOf = (body: string) => {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < mesh.region.length; t++) {
    if (!mesh.regions[mesh.region[t]].name.startsWith(`${body}:`)) continue;
    for (let c = 0; c < 3; c++) {
      const v = mesh.triangles[3 * t + c];
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], mesh.positions[3 * v + k]);
        hi[k] = Math.max(hi[k], mesh.positions[3 * v + k]);
      }
    }
  }
  return { lo, hi };
};
const pairs = spec.map(([name, at], i) => {
  const b = boxOf(name);
  const X = [0, 1, 2].map((k) => b.lo[k] + at[k] * (b.hi[k] - b.lo[k])) as V3;
  const p = projectBasis(hidden, X)!;
  const a = rnd() * 2 * Math.PI;
  return {
    name: `${name}${i}`,
    model: { name, at },
    picture: [p[0] + 15 * Math.cos(a), p[1] + 15 * Math.sin(a)] as [
      number,
      number,
    ],
  };
});
const tc = performance.now();
const fit = cameraFromLook(mesh, look, { pairs });
const tCam = performance.now() - tc;
console.log(fit.text);
const dirOf = (P: V3) => {
  const d = [P[0] - CAM.target[0], P[1] - CAM.target[1], P[2] - CAM.target[2]];
  const l = Math.hypot(...d);
  return d.map((v) => v / l);
};
const a1 = dirOf(fit.basis.P);
const a2 = dirOf(hidden.P);
const viewOff =
  (Math.acos(Math.min(1, a1[0] * a2[0] + a1[1] * a2[1] + a1[2] * a2[2])) *
    180) /
  Math.PI;
const maskPng = new Uint8ClampedArray(TILE * TILE * 4);
for (let i = 0; i < TILE * TILE; i++) {
  maskPng[4 * i] = maskPng[4 * i + 1] = maskPng[4 * i + 2] = fit.mask[i];
  maskPng[4 * i + 3] = 255;
}
writeFileSync(join(out, "subject-mask.png"), encodePNG(TILE, TILE, maskPng));

// ---- statements as an agent starts them; the picture and its camera kept in the document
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
doc = addPicture(doc, {
  name: "look",
  file: lookFile,
  view: "perspective",
  size_px: [TILE, TILE],
}).doc;
doc = setCamera(doc, "look", fit.look as never).doc;
const before = evaluateSurface(doc, mesh, {}, cache);
const t1 = performance.now();
const v = valuesFromLook(doc, mesh, before, {
  picture: look,
  camera: { basis: fit.basis },
  mask: fit.mask,
  apply: true,
});
const tValues = performance.now() - t1;
console.log(v.text);
const after = evaluateSurface(v.doc ?? doc, mesh, {}, cache);
const references = refsOf(v.doc ?? doc);
const tmBefore = texturedMesh(mesh, before.layout, before.maps, {
  occlusion: 0.6,
});
const tmAfter = texturedMesh(mesh, after.layout, after.maps, {
  occlusion: 0.6,
});
const sheet = async (
  tm: typeof tmAfter,
  lk: unknown,
  name: string,
  opacity?: number,
) => {
  const s = await studio.sheet(tm, {
    mode: "textured",
    tile: TILE,
    edges: false,
    views: [],
    references,
    reference: {
      camera: "look",
      gap: false,
      ...(opacity !== undefined ? { opacity } : { overlay: false }),
    },
    look: lk as never,
  });
  writeFileSync(join(out, name), s.png);
  return s;
};
await sheet(tmBefore, { preset: "flat_studio" }, "beside-before.png");
const lookAfter = v.doc ? lookOfSurface(v.doc) : { preset: "flat_studio" };
await sheet(tmAfter, lookAfter, "beside-after.png");
await sheet(tmAfter, lookAfter, "over-after.png", 0.5);
writeFileSync(
  join(out, "values-8.png"),
  (
    await studio.sheet(tmAfter, {
      mode: "textured",
      tile: 700,
      edges: false,
      look: lookAfter as never,
    })
  ).png,
);
const fovTrue = CAM.fov;
const table = [
  `camera: view ${viewOff.toFixed(2)} degrees off the hidden one, fov ${fit.fov.toFixed(2)} (hidden ${fovTrue}), outline median ${fit.errors.medianPx} px, worst ${fit.errors.worstPx} px, edges ${Math.round(fit.errors.edgeAgree * 100)} % within 2 px; ${(tCam / 1000).toFixed(1)} s`,
  `values: ${v.materials.map((m) => `${m.ids[0].slice(2)} ${m.base} (truth ${TRUE[m.ids[0].slice(2)]}, ${m.used} used, ${m.rejected} left out)`).join("; ")}`,
  `key toward [${v.look.dir}] (hidden [${HIDDEN.dir}]); values call ${(tValues / 1000).toFixed(1)} s; proof ${((performance.now() - t0) / 1000).toFixed(1)} s`,
].join("\n");
console.log(table);
writeFileSync(
  join(out, "numbers.txt"),
  `${fit.text}\n\n${v.text}\n\n${table}\n`,
);
await studio.close();
process.exit(0);
