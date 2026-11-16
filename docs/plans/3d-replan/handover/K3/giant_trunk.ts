// K3: giant_trunk (four variants) and its _lod1. Two rails bodies stated as sections in metres
// (the flared foot with its buttress fins: node `roots`; the column: node `trunk`) and surface
// roots as tubes gripping the soil (node `roots`). Sections are numbers of the design (radius per
// angle and height); the toolset builds every face.
//   node docs/plans/3d-replan/handover/K3/giant_trunk.ts [variant 1..4|all] [RAYS] [MAP]
import path from "node:path";
import * as L from "./lib.ts";

type Design = {
  seed: number;
  height: number;
  R0: number; // trunk radius at breast height, m
  top: number; // radius ratio at the top
  lean: [number, number]; // top offset, m (build frame x, y)
  fins: { at: number; reach: number; h: number; w: number }[];
  roots: { fin: number; turn: number; len: number; r: number }[];
};

export function design(variant: number): Design {
  const rnd = L.rng(1000 + variant * 77);
  const K = [6, 5, 7, 6][variant - 1]!;
  const fins = [];
  for (let k = 0; k < K; k++)
    fins.push({
      at: ((k + 0.5 * (rnd() - 0.5)) / K) * Math.PI * 2,
      reach: 2.0 + 1.5 * rnd(), // m beyond the flared base at the soil
      h: 3.5 + 3.5 * rnd(), // m: height scale of the fin's fall
      w: 0.32 + 0.14 * rnd(), // rad: half width at the soil
    });
  const roots = [];
  for (let k = 0; k < K; k++)
    if (rnd() < 0.7)
      roots.push({
        fin: k,
        turn: (rnd() - 0.5) * 0.5,
        len: 1.0 + 1.2 * rnd(),
        r: 0.36 + 0.18 * rnd(),
      });
  const la = rnd() * Math.PI * 2;
  const lm = 0.8 + 1.4 * rnd();
  return {
    seed: variant,
    height: [72, 66, 78, 70][variant - 1]!,
    R0: [2.3, 2.0, 2.6, 2.2][variant - 1]!,
    top: 0.42,
    lean: [lm * Math.cos(la), lm * Math.sin(la)],
    fins,
    roots,
  };
}

/** Fluting of the column: a few slow ridges round it (large form), same function for both bodies. */
let GROOVES = 1;
const flute = (d: Design, th: number, z: number) =>
  1 -
  GROOVES *
    0.1 *
    Math.pow(
      0.5 + 0.5 * Math.cos(26 * th + 0.6 * Math.sin(z * 0.11 + d.seed)),
      3,
    ) +
  0.035 * Math.sin(5 * th + d.seed + z * 0.04) +
  0.02 * Math.sin(9 * th + 2 * d.seed - z * 0.03);

const radius = (d: Design, z: number) => {
  const t = Math.max(0, z) / d.height;
  return d.R0 * (1 - (1 - d.top) * Math.pow(t, 1.15));
};
const centre = (d: Design, z: number): L.V2 => {
  const t = Math.pow(Math.max(0, z) / d.height, 1.6);
  return [d.lean[0] * t, d.lean[1] * t];
};
/** The flared foot: the column widened near the soil, plus each buttress fin. */
const footR = (d: Design, z: number, th: number) => {
  let r =
    radius(d, z) *
    flute(d, th, z) *
    (1.03 + 0.16 * Math.exp(-Math.max(z, -0.2) / 2.2));
  for (const f of d.fins) {
    let dd = Math.abs(th - f.at) % (Math.PI * 2);
    if (dd > Math.PI) dd = Math.PI * 2 - dd;
    // the fin narrows as it rises: a thin wall, not a lobe
    const w = f.w;
    const g = Math.max(0, 1 - dd / w);
    r +=
      f.reach *
      Math.exp(-Math.max(z, -0.3) / f.h) *
      0.5 *
      (1 - Math.cos(Math.PI * g));
  }
  return r;
};

/**
 * Angles round a section: `n` even ones, plus each fin's crest and its two flanks (so a coarse
 * section still holds every fin as a wedge, not a sliver), those too close to another dropped.
 */
function angles(d: Design, n: number, _plain: boolean) {
  const step = (Math.PI * 2) / n;
  const keep: number[] = [];
  for (const f of d.fins) {
    const a = ((f.at % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    if (_plain) keep.push(a, a - f.w * 0.5, a + f.w * 0.5, a - f.w, a + f.w);
    else
      keep.push(
        a,
        a - f.w * 0.3,
        a + f.w * 0.3,
        a - f.w * 0.62,
        a + f.w * 0.62,
        a - f.w,
        a + f.w,
      );
  }
  const norm = (a: number) =>
    ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const fixed = keep.map(norm);
  const all = [...fixed];
  for (let i = 0; i < n; i++) {
    const a = i * step;
    const near = fixed.some((b) => {
      let dd = Math.abs(a - b);
      if (dd > Math.PI) dd = Math.PI * 2 - dd;
      return dd < step * 0.45;
    });
    if (!near) all.push(a);
  }
  return all.sort((a, b) => a - b);
}

function sections(
  pts: number,
  zs: number[],
  rOf: (z: number, th: number) => number,
  d: Design,
) {
  const ths = angles(d, pts, pts < 20);
  return zs.map((z) => {
    const c = centre(d, z);
    const points = [];
    for (let i = 0; i < ths.length; i++) {
      const th = ths[i]!;
      const r = rOf(z, th);
      points.push({
        name: `p${i}`,
        x: +(c[0] + r * Math.cos(th)).toFixed(4),
        y: +(c[1] + r * Math.sin(th)).toFixed(4),
      });
    }
    return { at: z, unit: "m", points };
  });
}

export function bodies(d: Design, lod = 0) {
  // one body from the soil to the top (the buttress fins flow into the column without a seam)
  const zs = lod
    ? [-0.6, 0.3, 1.2, 2.8, 5, 8, 12, 22, 38, 55, d.height]
    : [
        -0.6,
        -0.1,
        0.3,
        0.7,
        1.2,
        1.8,
        2.5,
        3.3,
        4.3,
        5.5,
        7,
        8.6,
        10.3,
        12,
        15,
        19,
        24,
        30,
        37,
        45,
        53,
        61,
        d.height - 4,
        d.height,
      ];
  GROOVES = lod ? 0 : 1;
  const secs = sections(lod ? 12 : 96, zs, (z, th) => footR(d, z, th), d);
  const last = secs[0]!.points.at(-1)!.name;
  const out: object[] = [
    {
      name: "column",
      kind: "rails",
      spec: {
        rails: [],
        mirror: false,
        sections: secs,
        material: "giant_bark",
        // bands up the column in their own region names, so the unwrap cuts its charts there
        // (a 70 m strip in one chart set the atlas density)
        paint: [10.3, 19, 30, 45].flatMap((z0, i, a) =>
          [
            ["p0", last],
            [last, "p0"],
          ].map(([from, to]) => ({
            material: `giant_bark_${i + 1}`,
            from,
            to,
            z: [z0, a[i + 1] ?? 200],
          })),
        ),
        materials: Object.fromEntries(
          [1, 2, 3, 4].map((i) => [
            `giant_bark_${i}`,
            { colour: "#6a3a26", roughness: 0.88, metallic: 0 },
          ]),
        ),
        split: "fold",
      },
    },
  ];
  // surface roots: from inside a fin's foot, out along the soil and down into it
  d.roots.forEach((rt, i) => {
    const f = d.fins[rt.fin]!;
    const r0 = footR(d, 0.9, f.at) - 0.9;
    const pts: L.V3[] = [];
    const n = lod ? 3 : 6;
    for (let s = 0; s <= n; s++) {
      const t = s / n;
      const a = f.at + rt.turn * t * t;
      const rr = r0 + (rt.len + 0.6) * t;
      const z = 0.8 - 1.4 * t + 0.08 * Math.sin(t * 5 + i) * t * (1 - t);
      pts.push([
        +(rr * Math.cos(a)).toFixed(4),
        +(rr * Math.sin(a)).toFixed(4),
        +z.toFixed(4),
      ]);
    }
    out.push({
      name: `root${i + 1}`,
      kind: "tube",
      spec: {
        path: pts,
        radius: pts.map((_, s) => +(rt.r * (1.15 - 0.55 * (s / n))).toFixed(4)),
        facets: lod ? 5 : 8,
        ends: "round",
        material: "giant_bark",
      },
    });
  });
  return out;
}

export const MATS = {
  giant_bark: { colour: "#6a3a26", roughness: 0.88, metallic: 0 },
  moss: { colour: "#4f6f2a", roughness: 0.95, metallic: 0 },
};

export function layers(bodyNames: string[]) {
  return [
    // deep vertical furrows: ribs running up the bark, pitch round the trunk
    {
      id: "furrows",
      kind: "pattern",
      on: { body: bodyNames },
      // only up the column: on the flare the pattern breaks into chevrons (a stop)
      mask: [{ height: { axis: "y", from: 5, to: 200 }, soft: 3 }],
      colour: "#74422b",
      roughness: 0.9,
      pattern: {
        type: "ribs",
        along: { direction: [0, 1, 0] },
        angle: 90,
        scale_mm: 90,
        depth_mm: 4, // asked 45: the pattern relief stops at 10 mm (a stop); kept low, it breaks at facet borders
        colour2: "#3b1f15",
      },
    },
    // large tone patches: grey weathered and redder fresh bark
    {
      id: "tone",
      kind: "pattern",
      on: { body: bodyNames },
      colour: "#6a3a26",
      opacity: 0.2,
      pattern: {
        type: "camo",
        scale_mm: 2600,
        colours: ["#5b4034", "#82472c", "#6e4a3a"],
        seed: 3,
        depth_mm: 0,
      },
    },
    // moss low on the foot and in the crotches between the fins
    {
      id: "moss_foot",
      kind: "fill",
      mask: [{ height: { axis: "y", from: -1, to: 0.1 }, soft: 0.4 }],
      colour: "#3d5a22",
      roughness: 0.95,
      opacity: 0.7,
    },
    {
      id: "moss_crotch",
      kind: "fill",
      mask: [
        { height: { axis: "y", from: -1, to: 5 }, soft: 1.5 },
        { occlusion: [0, 0.5], soft: 0.1 },
      ],
      colour: "#40602a",
      roughness: 0.95,
    },
    // moss on the shaded (back) side, low, fading upward
    {
      id: "moss_shade",
      kind: "fill",
      mask: [
        { height: { axis: "y", from: -1, to: 2.5 }, soft: 2 },
        {
          outline: {
            loop: [
              [-20, -2],
              [20, -2],
              [20, 12],
              [-20, 12],
            ],
            view: "back",
          },
        },
      ],
      colour: "#3a5624",
      roughness: 0.95,
      opacity: 0.5,
    },
  ];
}

const env = process.env;
const RAYS = Number(env.RAYS ?? 16);
const MAP = Number(env.MAP ?? 2048);
const ROUND = env.ROUND ?? "r1";

export async function build(variant: number) {
  const name = variant === 1 ? "giant_trunk" : `giant_trunk_${variant}`;
  const lg = L.log(path.join(L.OUT, "work", `${name}-${ROUND}.log`));
  const d = design(variant);
  const files: string[] = [];
  for (const lod of [0, 1]) {
    const t0 = performance.now();
    const c = L.craft(name, bodies(d, lod));
    const m = c.mesh;
    lg.say(
      `${name} lod${lod}: ${L.tris(m)} triangles, box ${L.box(m).size.join(" x ")} m, ${m.check?.ok ? "valid" : m.check?.message}`,
    );
    for (const l of c.report.slice(0, lod ? 4 : 12))
      lg.say(`  ${l.slice(0, 300)}`);
    const bodyNames = [...new Set(m.regions.map((r) => r.op))];
    const s = L.surface(name, {
      mesh: m,
      materials: MATS,
      assign: [{ id: "giant_bark", material: "giant_bark", body: bodyNames }],
      layers: layers(bodyNames),
      size: lod ? 1024 : MAP,
      rays: RAYS,
      shading: { crease_deg: 55, default: "smooth" },
    });
    lg.say(`  surface ${s.secs.toFixed(1)} s`);
    for (const l of s.r.reply.split("\n").slice(0, 30))
      lg.say(`  ${l.slice(0, 400)}`);
    const rootBodies = bodyNames.filter((b) => b !== "column");
    const file = path.join(L.KIT, `${name}${lod ? "_lod1" : ""}.glb`);
    const e = L.exportGlb(file, m, s.r, {
      name: "giant_bark",
      nodes: [
        { name: "trunk", bodies: ["column"], pivot: [0, 0, 0] },
        { name: "roots", bodies: rootBodies, pivot: [0, 0, 0] },
      ],
    });
    lg.say(`  ${e.out.reply.split("\n").join("\n  ")}`);
    lg.say(
      `  read back: ${e.back.reply.split("\n")[0]}; problems ${e.back.problems?.length ?? 0}`,
    );
    lg.say(
      `  ${name}${lod ? "_lod1" : ""}: ${e.mb.toFixed(2)} MB, ${((performance.now() - t0) / 1000).toFixed(0)} s`,
    );
    files.push(file);
    L.deliver(`${name}${lod ? "_lod1" : ""}`, {
      file: `kit/${name}${lod ? "_lod1" : ""}.glb`,
      mb: +e.mb.toFixed(2),
      tris: L.tris(m),
      size: L.box(m).size,
    });
  }
  // sheet: the file as read back, whole and close
  const h = d.height;
  await L.sheetOf(
    files[0]!,
    path.join(L.SHEETS, `${name}-${ROUND}.png`),
    [
      { az: 30, el: 8, name: "whole az30" },
      { az: 210, el: 8, name: "whole az210" },
    ],
    [
      {
        name: "foot az30",
        box: [
          [-7, -0.5, -7],
          [7, 6, 7],
        ],
        az: 30,
        el: 14,
      },
      {
        name: "foot az150",
        box: [
          [-7, -0.5, -7],
          [7, 6, 7],
        ],
        az: 150,
        el: 14,
      },
      {
        name: "foot az270 low",
        box: [
          [-7, -0.5, -7],
          [7, 6, 7],
        ],
        az: 270,
        el: 4,
      },
      {
        name: "foot from above",
        box: [
          [-7, -0.5, -7],
          [7, 4, 7],
        ],
        az: 0,
        el: 70,
      },
      {
        name: "fin crotch",
        box: [
          [-1, -0.3, -4],
          [4, 3, 1],
        ],
        az: 60,
        el: 10,
      },
      {
        name: "bark at 20 m",
        box: [
          [-3, 18, -3],
          [3, 24, 3],
        ],
        az: 0,
        el: 0,
      },
      {
        name: "top",
        box: [
          [-4, h - 8, -4],
          [4, h, 4],
        ],
        az: 45,
        el: 20,
      },
      {
        name: "lod1 foot",
        box: [
          [-7, -0.5, -7],
          [7, 6, 7],
        ],
        az: 30,
        el: 14,
      },
    ].slice(0, 7),
    3,
  );
  lg.save();
  return files;
}

const arg = process.argv[2] ?? "1";
const vs = arg === "all" ? [1, 2, 3, 4] : [Number(arg)];
for (const v of vs) await build(v);
await L.closeStudio();
process.exit(0);
