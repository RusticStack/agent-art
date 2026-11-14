// P4.9 proof 5, generated: the P4.8 spot-lit solid of five materials (one low spot, long hard
// shadows, glossy highlights, a red mat that bounces). Camera from 6 pairs with 15 px of noise;
// values by the colours route with the key stated roughly and contrast "fit": as P4.8 left it
// (hard_key: false, the flat studio at its best contrast) and now (the hard key look proposed and
// used). Sheets beside and over the picture: before values, P4.8, now; eight views under the hard
// key and under the flat studio; numbers.
//
//   AGENT_ART_HOME=<home> node docs/plans/3d-replan/handover/P4.9/generated-proof.ts <out dir>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodePNG } from "../../../../../src/base/png.js";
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
} from "../../../../../src/core3d/ref/lookcam.ts";
import { aim, five } from "../../../../../test/3d/surface/lookpic.ts";
import { spotPicture } from "../../../../../test/3d/surface/spotpic.ts";

type V3 = [number, number, number];
const out = process.argv[2] ?? "evidence/P4.9";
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
const cache = new SurfaceCache();
const lines: string[] = [];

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
const p48 = valuesFromLook(doc, mesh, before, {
  picture: look,
  camera: { basis: fit.basis },
  mask: fit.mask,
  solve: "colours",
  look: { dir: [0.12, 0.09, 0.08] },
  contrast: "fit",
  hard_key: false,
  apply: true,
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
const mid = evaluateSurface(p48.doc ?? doc, mesh, {}, cache);
const tmMid = texturedMesh(mesh, mid.layout, mid.maps, { occlusion: 0.6 });
await sheet(tmBefore, { preset: "flat_studio" }, "beside-before.png");
const look48 = p48.doc ? lookOfSurface(p48.doc) : { preset: "flat_studio" };
await sheet(tmMid, look48, "beside-p48.png");
const lookAfter = v.doc ? lookOfSurface(v.doc) : { preset: "flat_studio" };
await sheet(tmAfter, lookAfter, "beside-after.png");
await sheet(tmAfter, lookAfter, "over-after.png", 0.5);
for (const [name, lk] of [
  ["eight-hard-key.png", lookAfter],
  ["eight-flat-studio.png", { preset: "flat_studio" }],
] as const)
  writeFileSync(
    join(out, name),
    (
      await studio.sheet(tmAfter, {
        mode: "textured",
        tile: 700,
        edges: false,
        look: lk as never,
      })
    ).png,
  );
const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const rgb = (h: string) =>
  [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
lines.push(
  `spot picture camera: ${viewOff(fit.basis.P).toFixed(2)} degrees off the hidden view, fov ${fit.fov.toFixed(2)}, outline median ${fit.errors.medianPx} px, worst ${fit.errors.worstPx} px, edges ${Math.round(fit.errors.edgeAgree * 100)} %; ${(tCam / 1000).toFixed(1)} s`,
  `P4.8 (flat studio, best contrast ${p48.colours!.contrast}): steps ${p48.colours!.stepError.now} -> ${p48.colours!.stepError.used} levels rms; ${p48.materials.map((m) => `${m.ids[0].slice(2)} ${m.base} value ${lum(rgb(m.base)).toFixed(0)}`).join("; ")}`,
  `now (hard key ${JSON.stringify(v.colours!.hardKey?.look)}): steps ${v.colours!.stepError.now} -> ${v.colours!.stepError.used} levels rms; ${v.materials.map((m) => `${m.ids[0].slice(2)} ${m.base} value ${lum(rgb(m.base)).toFixed(0)} (truth ${hex(TRUE[m.ids[0].slice(2)])} value ${lum(TRUE[m.ids[0].slice(2)]).toFixed(0)})`).join("; ")}`,
  `values calls ${(tValues / 1000).toFixed(1)} s; proof ${((performance.now() - t0) / 1000).toFixed(1)} s`,
);
console.log(lines.join("\n"));
writeFileSync(
  join(out, "numbers.txt"),
  `${lines.join("\n")}\n\n${fit.text}\n\n${p48.text}\n\n${v.text}\n`,
);
await studio.close();
process.exit(0);
