// P4.2 proof 7, generated: a twelve-body solid is given its colours from rendered "pictures" of its
// coloured truth, the way an agent would: guides through the pictures' cameras, the palette read
// and assigned whole, and a panel drawn from points read off a top-view picture. The sampled
// palette is compared with the true colours and the panel's texels with the true panel.
//
//   node docs/plans/3d-replan/handover/P4.2/generated-proof.ts <out dir>
//
// Writes the pictures, the textured 8-view sheet, the model beside each picture through its
// camera with the fitted light, the UV sheet and a palette comparison; prints the numbers.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodePNG } from "../../../../../src/base/png.js";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { Rebuilder } from "../../../../../src/core3d/doc/index.ts";
import type { AssetDoc } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { partMesh } from "../../../../../src/core3d/place/geometry.ts";
import { lookCameraOf } from "../../../../../src/core3d/surface/guide.ts";
import type { Basis } from "../../../../../src/core3d/surface/guide.ts";
import { texturedMesh } from "../../../../../src/core3d/surface/look.ts";
import {
  bodyOf,
  bodyOwners,
} from "../../../../../src/core3d/surface/select.ts";
import { uvSheet } from "../../../../../src/core3d/surface/sheet.ts";
import {
  addLayers,
  assignPalette,
  evaluateSurface,
  guide,
  readGuides,
  setUnwrap,
  SurfaceCache,
} from "../../../../../src/core3d/surface/statements.ts";
import { hardDoc } from "../../../../../test/3d/surface/solids.ts";
import {
  lookAt,
  truthPicture,
} from "../../../../../test/3d/surface/truthpic.ts";

type V3 = [number, number, number];
const out = process.argv[2] ?? "evidence/P4.2";
mkdirSync(out, { recursive: true });
const t0 = performance.now();

// ---------------------------------------------------------------- the twelve bodies
const box = (
  id: string,
  w: number,
  d: number,
  x: number,
  z: number,
  y0: number,
  h: number,
) =>
  [
    id,
    "stack",
    "form",
    {
      blocks: [
        {
          name: "b",
          outline: { rect: [w, d], centre: [x, -z] },
          plane: "top",
          at: y0 + h / 2,
          depth: h,
        },
      ],
    },
    [],
  ] as [string, string, string, unknown, string[]];
const rod = (
  id: string,
  r: number,
  x: number,
  y: number,
  z0: number,
  z1: number,
) =>
  [
    id,
    "body",
    "form",
    {
      along: "z",
      stations: [
        {
          at: z0,
          name: "a",
          section: { circle: { center: [x, y], radius: r } },
        },
        {
          at: z1,
          name: "b",
          section: { circle: { center: [x, y], radius: r } },
        },
      ],
    },
    [],
  ] as [string, string, string, unknown, string[]];
const steps = [
  box("deck", 0.16, 0.09, 0, 0, 0, 0.01),
  box("tower", 0.03, 0.03, -0.05, -0.02, 0.01, 0.04),
  box("crate", 0.035, 0.025, 0.045, 0.025, 0.01, 0.018),
  box("lid", 0.035, 0.025, 0.045, 0.025, 0.028, 0.004),
  box("step", 0.03, 0.02, 0.005, 0.03, 0.01, 0.008),
  box("fin", 0.004, 0.04, 0.07, -0.02, 0.01, 0.025),
  box("cap", 0.03, 0.03, -0.05, -0.02, 0.05, 0.005),
  box("foot", 0.02, 0.02, -0.06, 0.055, -0.012, 0.012),
  rod("pipe", 0.006, 0.0, 0.017, -0.04, 0.04),
  rod("axle", 0.004, 0.03, 0.0145, -0.042, -0.01),
  rod("post", 0.008, -0.025, 0.018, 0.01, 0.04),
  rod("knob", 0.005, 0.045, 0.037, 0.02, 0.03),
  [
    "chf",
    "finish",
    "finish",
    { clamp: true, rules: [{ chamfer: 0.0015, edges: "outer" }] },
    ["tower"],
  ],
] as [string, string, string, unknown, string[]][];
const TRUE: Record<string, V3> = {
  deck: [92, 98, 104],
  tower: [176, 64, 48],
  crate: [52, 110, 70],
  lid: [210, 180, 60],
  step: [60, 72, 140],
  fin: [30, 32, 36],
  cap: [220, 220, 214],
  foot: [120, 80, 50],
  pipe: [180, 182, 186],
  axle: [190, 120, 60],
  post: [70, 140, 160],
  knob: [140, 60, 140],
};
const FINISH: Record<string, "metal" | "gloss"> = {
  pipe: "metal",
  axle: "metal",
  cap: "gloss",
};
// the panel on the deck's top: x 10 to 60 mm, z -35 to -5 mm
const PANEL = {
  x: [0.01, 0.06],
  z: [-0.035, -0.005],
  colour: [230, 200, 40] as V3,
};

const cad = await loadCad();
let doc: AssetDoc = hardDoc("twelve", steps as never);
const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
const r = await rb.rebuild(doc);
if (!r.ok) throw new Error(r.error?.message);
const parts: RegionMesh[] = [
  "deck",
  "chf",
  "crate",
  "lid",
  "step",
  "fin",
  "cap",
  "foot",
  "pipe",
  "axle",
  "post",
  "knob",
].map((id) => partMesh(cad, r.results.get(id) as Part, 0.0002));
rb.dispose();
const mesh = merge(parts);
const owners = bodyOwners(doc.ops);
const bodies = [
  ...new Set(mesh.regions.map((g) => bodyOf(g.name, owners))),
].sort();
console.log(
  `solid: ${bodies.length} bodies (${bodies.join(", ")}), ${mesh.triangles.length / 3} triangles, ${((performance.now() - t0) / 1000).toFixed(1)} s`,
);

// ---------------------------------------------------------------- the pictures of the truth
const W = 640,
  H = 480;
const LIGHT: V3 = [-0.35, 1, 0.5];
const inPanel = (X: V3, name: string) =>
  name.startsWith("deck:") &&
  X[1] > 0.0099 &&
  X[0] > PANEL.x[0] &&
  X[0] < PANEL.x[1] &&
  X[2] > PANEL.z[0] &&
  X[2] < PANEL.z[1];
const truth = {
  colour: TRUE,
  finish: FINISH,
  paint: (X: V3, name: string) => (inPanel(X, name) ? PANEL.colour : undefined),
};
const cams: [string, Basis][] = [
  ["a", lookAt([0.17, 0.15, 0.17], [0, 0.015, 0], 700, W, H)],
  ["b", lookAt([-0.19, 0.13, 0.12], [0, 0.015, 0], 700, W, H)],
  ["c", lookAt([0.05, 0.14, -0.2], [0, 0.015, 0], 700, W, H)],
];
const files: Record<string, string> = {};
for (const [n, cam] of cams) {
  const pic = truthPicture(mesh, truth, cam, W, H, LIGHT, owners);
  files[n] = join(out, `gen-picture-${n}.png`);
  writeFileSync(files[n], encodePNG(W, H, pic.data));
}
// the top view, 0.25 mm a pixel, the origin at pixel (400, 250)
const MPP = 0.00025,
  O: [number, number] = [400, 250];
const top = truthPicture(
  mesh,
  truth,
  { view: "top", mpp: MPP, origin_px: O },
  800,
  500,
  LIGHT,
  owners,
);
files.top = join(out, "gen-picture-top.png");
writeFileSync(files.top, encodePNG(800, 500, top.data));

// ---------------------------------------------------------------- the statements, as an agent makes them
let statements = 0;
doc = setUnwrap(doc, { density: 3000 }, { occlusion: { rays: 16 } }).doc;
statements++;
doc = guide(
  doc,
  cams.map(([n, cam]) => ({
    id: n,
    picture: files[n],
    camera: { basis: cam },
    strength: 0.5,
  })),
).doc;
statements++;
const cache = new SurfaceCache();
const t1 = performance.now();
const r1 = evaluateSurface(doc, mesh, {}, cache);
const guideMs = performance.now() - t1;
const read = readGuides(r1, doc, mesh);
console.log(read.text);
doc = assignPalette(doc, read.rows).doc; // the table taken whole
statements++;
// the panel: its corners read off the top picture. The agent points at one pixel of the panel;
// the region round it of the same hue (shadows keep the hue) is taken, and its box drawn.
const pi =
  Math.round((PANEL.z[0] + PANEL.z[1]) / 2 / MPP + O[1]) * 800 +
  Math.round((PANEL.x[0] + PANEL.x[1]) / 2 / MPP + O[0]);
const hsv = (i: number) => {
  const r = top.data[i * 4],
    g = top.data[i * 4 + 1],
    b = top.data[i * 4 + 2];
  const mx = Math.max(r, g, b),
    mn = Math.min(r, g, b),
    d = mx - mn || 1;
  const h =
    mx === r
      ? ((g - b) / d + 6) % 6
      : mx === g
        ? (b - r) / d + 2
        : (r - g) / d + 4;
  return [h * 60, mx ? (mx - mn) / mx : 0];
};
const [h0] = hsv(pi);
const yellow: [number, number][] = [];
const seen = new Uint8Array(800 * 500);
const queue = [pi];
seen[pi] = 1;
while (queue.length) {
  const i = queue.pop()!;
  yellow.push([i % 800, Math.floor(i / 800)]);
  for (const j of [i - 1, i + 1, i - 800, i + 800]) {
    if (j < 0 || j >= 800 * 500 || seen[j]) continue;
    const [h, sa] = hsv(j);
    if (Math.abs(h - h0) < 8 && sa > 0.6) {
      seen[j] = 1;
      queue.push(j);
    }
  }
}
const xs = yellow.map((p) => p[0]),
  ys = yellow.map((p) => p[1]);
const corners: [number, number][] = [
  [Math.min(...xs), Math.min(...ys)],
  [Math.max(...xs) + 1, Math.min(...ys)],
  [Math.max(...xs) + 1, Math.max(...ys) + 1],
  [Math.min(...xs), Math.max(...ys) + 1],
];
doc = {
  ...doc,
  references: {
    pictures: [
      {
        name: "top",
        file: files.top,
        view: "top",
        mirrored: false,
        kind: "drawn",
        size_px: [800, 500],
        scale: {
          from: [0, 0],
          to: [100, 0],
          metres: 100 * MPP,
          metres_per_px: MPP,
        },
        origin_px: O,
      },
    ],
    outlines: [],
  },
} as AssetDoc;
doc = addLayers(doc, [
  {
    id: "panel",
    kind: "fill",
    on: { body: "deck" },
    colour: `#${PANEL.colour.map((v) => v.toString(16).padStart(2, "0")).join("")}`,
    // through: also under the parts that stand over the deck (the axle crosses the panel)
    mask: {
      outline: {
        points_px: corners,
        picture: "top",
        view: "top",
        through: true,
      },
    },
  },
]).doc;
statements++;
const r2 = evaluateSurface(doc, mesh, { origin_px: { top: O } }, cache);
console.log(r2.reply);

// ---------------------------------------------------------------- compared with the truth
const rows = read.rows;
const hexRgb = (h: string) =>
  [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
let worst = 0;
const lines: string[] = [];
for (const b of bodies) {
  const row = rows.find((x) => x.name === b);
  const t = TRUE[b];
  if (!row) {
    lines.push(`${b}: NOT SEEN`);
    continue;
  }
  const c = hexRgb(row.colour);
  const d = Math.max(...c.map((v, k) => Math.abs(v - t[k])));
  worst = Math.max(worst, FINISH[b] === "metal" ? 0 : d);
  const want = FINISH[b] ?? "matte";
  lines.push(
    `${b}: true #${t.map((v) => v.toString(16).padStart(2, "0")).join("")} ${want}, read ${row.colour} ${row.class}, largest channel error ${d}${row.class === want ? "" : " CLASS DIFFERS"}`,
  );
}
console.log(lines.join("\n"));
console.log(`worst channel error over the non-metal bodies: ${worst}`);
// the panel: texels inside the true panel and those coloured as the panel
const S = r2.bake.size;
let tp = 0,
  fp = 0,
  fn = 0,
  edge = 0;
const fpFaces = new Map<string, number>();
for (let i = 0; i < S * S; i++) {
  if (!r2.bake.covered[i]) continue;
  const name = r2.bake.faceNames[r2.bake.face[i]];
  const X: V3 = [
    r2.bake.position[i * 3],
    r2.bake.position[i * 3 + 1],
    r2.bake.position[i * 3 + 2],
  ];
  const want = inPanel(X, name);
  const c = [
    r2.maps.baseColor[i * 4],
    r2.maps.baseColor[i * 4 + 1],
    r2.maps.baseColor[i * 4 + 2],
  ];
  const got = Math.max(...c.map((v, k) => Math.abs(v - PANEL.colour[k]))) < 12;
  if (want && got) tp++;
  else if (got) {
    fp++;
    fpFaces.set(name, (fpFaces.get(name) ?? 0) + 1);
    const dx = Math.max(PANEL.x[0] - X[0], X[0] - PANEL.x[1], 0),
      dz = Math.max(PANEL.z[0] - X[2], X[2] - PANEL.z[1], 0);
    edge = Math.max(edge, Math.hypot(dx, dz));
  } else if (want) {
    fn++;
    const dx = Math.min(X[0] - PANEL.x[0], PANEL.x[1] - X[0]),
      dz = Math.min(X[2] - PANEL.z[0], PANEL.z[1] - X[2]);
    edge = Math.max(edge, Math.min(dx, dz));
  }
}
console.log(
  `panel: ${tp} texels right, ${fp} outside the true panel (${[...fpFaces].map(([n, c]) => `${n} ${c}`).join(", ")}), ${fn} missed; IoU ${(tp / (tp + fp + fn)).toFixed(3)}; worst outline error ${(edge * 1000).toFixed(3)} mm (picture pixel ${MPP * 1000} mm, texel ${(1000 / r2.layout.density).toFixed(2)} mm)`,
);
console.log(
  `statements: ${statements} (unwrap, guide, assign the palette, panel); guides projected in ${(guideMs / 1000).toFixed(1)} s with the bake`,
);

// ---------------------------------------------------------------- sheets
const studio = new Studio();
const light = read.light
  ? { key: read.light.key, space: "world" as const }
  : undefined;
const tm = texturedMesh(mesh, r2.layout, r2.maps, { occlusion: 0.6 });
const s8 = await studio.sheet(tm, {
  mode: "textured",
  tile: 700,
  edges: false,
  light,
});
writeFileSync(join(out, "gen-textured-8.png"), s8.png);
const withGuides = texturedMesh(mesh, r2.layout, r2.maps, {
  occlusion: 0.6,
  baseColor: r2.sheetColor,
});
const sg = await studio.sheet(withGuides, {
  mode: "textured",
  tile: 700,
  edges: false,
  light,
  views: ["front_left", "back_right", "top"],
});
writeFileSync(join(out, "gen-guides-on-sheet.png"), sg.png);
for (const [n, cam] of cams) {
  const c = lookCameraOf(cam, W, H, 0.25);
  const s = await studio.sheet(tm, {
    mode: "textured",
    tile: 700,
    edges: false,
    light,
    views: [],
    reference: {
      file: files[n],
      view: {
        camera: {
          fov: c.fov,
          matrix: c.matrix,
          projection: c.projection,
          aspect: c.aspect,
        },
        name: `picture ${n}`,
      },
      overlay: false,
    },
  });
  writeFileSync(join(out, `gen-beside-${n}.png`), s.png);
}
writeFileSync(
  join(out, "gen-uv.png"),
  uvSheet(r2.layout, {
    image: r2.maps.baseColor,
    bodyOf: (n) => bodyOf(n, owners),
  }),
);
await studio.close();
// the pictures for the shared evidence folder too
const shared = "C:/dev-overflow/claude-tmp/P4.2/evidence";
mkdirSync(shared, { recursive: true });
for (const f of [
  "gen-textured-8.png",
  "gen-guides-on-sheet.png",
  "gen-beside-a.png",
  "gen-beside-b.png",
  "gen-beside-c.png",
  "gen-uv.png",
  "gen-picture-a.png",
  "gen-picture-top.png",
])
  copyFileSync(join(out, f), join(shared, f));
console.log(`done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
process.exit(0);

function merge(ms: RegionMesh[]): RegionMesh {
  const names: { name: string; op: string }[] = [];
  const idx = new Map<string, number>();
  let nv = 0;
  const P: number[] = [],
    T: number[] = [],
    R: number[] = [],
    E: number[] = [];
  for (const m of ms) {
    const map = m.regions.map((g) => {
      if (!idx.has(g.name)) {
        idx.set(g.name, names.length);
        names.push(g as { name: string; op: string });
      }
      return idx.get(g.name)!;
    });
    P.push(...m.positions);
    for (const v of m.triangles) T.push(v + nv);
    for (const g of m.region) R.push(map[g]);
    for (const v of m.hardEdges) E.push(v + nv);
    nv += m.positions.length / 3;
  }
  return {
    positions: Float64Array.from(P),
    triangles: Uint32Array.from(T),
    region: Uint32Array.from(R),
    regions: names as RegionMesh["regions"],
    hardEdges: Uint32Array.from(E),
  };
}
