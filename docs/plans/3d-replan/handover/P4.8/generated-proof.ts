// P4.8 proof 4, generated: the P4.7 proof's solid of five materials, now lit by one low spot with
// glossy highlights, long shadows and a red mat that bounces (a light our studio cannot give).
// 1. Why the inner edges agreed only 26 % in P4.7: the P4.7 studio picture is rendered again and
//    its hidden camera measured beside the fitted one (measureLookCamera).
// 2. The spot picture: camera from 6 pairs with 15 px of noise; values by the colours route with
//    the key's direction stated roughly and the contrast fitted; sheets beside and over the
//    picture before and after, eight views after; numbers.
//
//   AGENT_ART_HOME=<home> node docs/plans/3d-replan/handover/P4.8/generated-proof.ts <out dir>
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
  measureLookCamera,
  projectBasis,
  triRender,
} from "../../../../../src/core3d/ref/lookcam.ts";
import { aim, five } from "../../../../../test/3d/surface/lookpic.ts";
import { spotPicture } from "../../../../../test/3d/surface/spotpic.ts";

type V3 = [number, number, number];
const out = process.argv[2] ?? "evidence/P4.8";
mkdirSync(out, { recursive: true });
const t0 = performance.now();
const { mesh, doc: d0 } = await five();
const studio = new Studio();
const TRUE: Record<string, V3> = {
  deck: [0x5c, 0x62, 0x68],
  tower: [0xb0, 0x40, 0x30],
  crate: [0x34, 0x6e, 0x46],
  pipe: [0xb4, 0xb6, 0xba],
  fin: [0x28, 0x29, 0x2d],
};
const hex = (c: V3) =>
  `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const CAM = {
  position: [0.13, 0.19, 0.17] as V3,
  target: [0.005, 0.012, -0.004] as V3,
  fov: 31,
};
const TILE = 900;
const F = TILE / 2 / Math.tan((CAM.fov * Math.PI) / 360);
const hidden = aim(CAM.position, CAM.target, F, TILE, TILE);
const fm = { positions: mesh.positions, indices: mesh.triangles };
const R = triRender(fm, hidden, TILE, TILE);
const truthMask = new Uint8Array(TILE * TILE);
for (let i = 0; i < TILE * TILE; i++) truthMask[i] = R.tri[i] >= 0 ? 255 : 0;
const cache = new SurfaceCache();
const lines: string[] = [];

// ---- 1. the P4.7 studio picture: hidden camera against the fitted one
{
  let truth = setUnwrap(d0, { density: 2500 }, { occlusion: { rays: 16 } }).doc;
  truth = assign(
    truth,
    Object.entries(TRUE).map(([b, c]) => ({
      id: `t_${b}`,
      material: { colour: hex(c), roughness: 0.8 },
      body: b,
    })),
  ).doc;
  const rt = evaluateSurface(truth, mesh, {}, cache);
  const shot = await studio.sheet(
    texturedMesh(mesh, rt.layout, rt.maps, { occlusion: 0.6 }),
    {
      mode: "textured",
      tile: TILE,
      edges: false,
      views: [{ name: "look", camera: CAM }],
      look: {
        preset: "flat_studio",
        dir: [0.6, 0.62, 0.42],
        key: 1.7,
        top: 0.35,
        ambient: 0.95,
        fill: 0.08,
        ground: "#7a2c34",
      },
    },
  );
  const d = decodePNG(Buffer.from(shot.png));
  const t = shot.tiles[0];
  const pic = new Uint8ClampedArray(TILE * TILE * 4);
  for (let y = 0; y < TILE; y++)
    for (let x = 0; x < TILE; x++)
      for (let c = 0; c < 4; c++)
        pic[(y * TILE + x) * 4 + c] =
          d.data[((t.y + y) * d.width + t.x + x) * 4 + c];
  const studioPic = { width: TILE, height: TILE, data: pic };
  writeFileSync(join(out, "studio-picture.png"), encodePNG(TILE, TILE, pic));
  const atHidden = measureLookCamera(mesh, studioPic, hidden, truthMask);
  lines.push(
    `studio picture, hidden camera: outline median ${atHidden.medianPx} px, worst ${atHidden.worstPx} px; inner edges ${Math.round(atHidden.edgeAgree * 100)} % within 2 px (mean ${atHidden.edgeMeanPx} px) over ${atHidden.seen} of ${atHidden.folds} fold samples seen`,
  );
  const fitS = cameraFromLook(mesh, studioPic, { pairs: pairsFor(11) });
  const atFit = measureLookCamera(mesh, studioPic, fitS.basis, truthMask);
  lines.push(
    `studio picture, fitted camera (6 pairs, 15 px noise): ${viewOff(fitS.basis.P).toFixed(2)} degrees off the hidden view, fov ${fitS.fov.toFixed(2)} (hidden ${CAM.fov}); outline median ${atFit.medianPx} px, worst ${atFit.worstPx} px; inner edges ${Math.round(atFit.edgeAgree * 100)} % within 2 px (mean ${atFit.edgeMeanPx} px)`,
  );
  lines.push(fitS.text);
}

function pairsFor(seed0: number) {
  let seed = seed0;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  const spec: [string, V3][] = [
    ["deck", [0, 1, 0]],
    ["deck", [1, 1, 0]],
    ["deck", [1, 1, 1]],
    ["deck", [0, 1, 1]],
    ["tower", [0.5, 1, 0.5]],
    ["crate", [1, 1, 1]],
  ];
  return spec.map(([name, at], i) => {
    const lo: V3 = [Infinity, Infinity, Infinity];
    const hi: V3 = [-Infinity, -Infinity, -Infinity];
    for (let t = 0; t < mesh.region.length; t++) {
      if (!mesh.regions[mesh.region[t]].name.startsWith(`${name}:`)) continue;
      for (let c = 0; c < 3; c++) {
        const v = mesh.triangles[3 * t + c];
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], mesh.positions[3 * v + k]);
          hi[k] = Math.max(hi[k], mesh.positions[3 * v + k]);
        }
      }
    }
    const X = [0, 1, 2].map((k) => lo[k] + at[k] * (hi[k] - lo[k])) as V3;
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
}
function viewOff(P: V3) {
  const dirOf = (Q: V3) => {
    const d = [
      Q[0] - CAM.target[0],
      Q[1] - CAM.target[1],
      Q[2] - CAM.target[2],
    ];
    const l = Math.hypot(...d);
    return d.map((v) => v / l);
  };
  const a = dirOf(P);
  const b = dirOf(hidden.P);
  return (
    (Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180) /
    Math.PI
  );
}

// ---- 2. the spot picture
const SPOT = { spot: [0.3, 0.2, 0.16] as V3, at: [0, 0.01, 0] as V3, cone: 30 };
const look = spotPicture(mesh, { colour: TRUE, ...SPOT }, hidden, TILE, TILE);
const lookFile = join(out, "spot-picture.png");
writeFileSync(lookFile, encodePNG(TILE, TILE, look.data));
const tc = performance.now();
const fit = cameraFromLook(mesh, look, { pairs: pairsFor(11) });
const tCam = performance.now() - tc;
console.log(fit.text);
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
const light = valuesFromLook(doc, mesh, before, {
  picture: look,
  camera: { basis: fit.basis },
  mask: fit.mask,
  fallback: false,
});
const v = valuesFromLook(doc, mesh, before, {
  picture: look,
  camera: { basis: fit.basis },
  mask: fit.mask,
  solve: "colours",
  look: { dir: [0.12, 0.09, 0.08] },
  contrast: "fit",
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
const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const rgb = (h: string) =>
  [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
lines.push(
  `spot picture camera: ${viewOff(fit.basis.P).toFixed(2)} degrees off the hidden view, fov ${fit.fov.toFixed(2)}, outline median ${fit.errors.medianPx} px, worst ${fit.errors.worstPx} px, edges ${Math.round(fit.errors.edgeAgree * 100)} %; ${(tCam / 1000).toFixed(1)} s`,
  `light route on the spot picture: explains ${Math.round(light.explained * 100)} % (route ${light.route})`,
  `colours route: ${v.materials.map((m) => `${m.ids[0].slice(2)} ${m.base} value ${lum(rgb(m.base)).toFixed(0)} (truth ${hex(TRUE[m.ids[0].slice(2)])} value ${lum(TRUE[m.ids[0].slice(2)]).toFixed(0)})`).join("; ")}`,
  `contrast ${v.colours!.contrast} (steps ${v.colours!.stepError.now} -> ${v.colours!.stepError.used} levels rms); values calls ${(tValues / 1000).toFixed(1)} s; proof ${((performance.now() - t0) / 1000).toFixed(1)} s`,
);
console.log(lines.join("\n"));
writeFileSync(
  join(out, "numbers.txt"),
  `${lines.join("\n")}\n\n${fit.text}\n\n${light.text}\n\n${v.text}\n`,
);
await studio.close();
process.exit(0);
