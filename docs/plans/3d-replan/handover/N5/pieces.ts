// N5 ground-cover statements (not product code): per slot its variants as craft bodies, the
// material slot, the surface layers and the sheet views. Placements are seeded; shapes come from
// the tools (branches, sheet, rails mounds through K3's `blob` statement).
import * as L from "./lib.ts";

type V3 = [number, number, number];
export interface Variant {
  name: string;
  /** Bodies in the toolset's frame (y up). */
  bodies: object[];
  /** Bodies in the build frame (z up), crafted apart and turned (rails mounds). */
  zbodies?: object[];
  /** Radius of the ground catcher under the piece, metres (0: none). */
  catcher?: number;
  size?: number;
}
export interface Family {
  family: string;
  what: string;
  material: string;
  def: object;
  layers: (v: Variant, bodies: string[]) => object[];
  variants: Variant[];
  budget: string;
  densityClass: string;
  size?: number;
  sway?: object;
  gap: number;
  perRow?: number;
  cols?: number;
  views: { az: number; el: number; name: string }[];
  closes?: { name: string; box: [V3, V3]; az: number; el: number }[];
  state?: string;
  fault?: string;
  /** One-sheet plants: contact shade by a height ramp this many metres tall (no ground catcher). */
  sheetContact?: number;
}

// ---------------------------------------------------------------- palette (target look: rust floor)
export const P = {
  rustLit: "#94472a",
  rust: "#76361c",
  rustDeep: "#5a2816",
  maroon: "#4a2116",
  tan: "#9a5e36",
  dun: "#7b5a3c",
  dark: "#2b150d",
  bark: "#5e4535",
  barkGrey: "#6e6258",
  wood: "#9a7652",
  earth: "#8e6c50",
  earthDark: "#5e4434",
  stone: "#8a857b",
  moss: "#4b6a22",
  mossLit: "#7d9a32",
  mossDeep: "#2e4618",
  fern: "#3f6e22",
  fernLit: "#6e9634",
  fernDeep: "#28471a",
  dead: "#8a4a24",
  leaf: "#4f7f2a",
  leafLit: "#9cbf4a",
};

const D = Math.PI / 180;

// ---------------------------------------------------------------- statement helpers
/**
 * A low faceted mound (K3's `blob` rails statement, build frame z up): footprint half widths rx, rz
 * (toolset x and z), height h, profile [height share, width share] from the soil up so the edge
 * runs out thin. Returns the body and the height of its top surface at a toolset (x, z).
 */
export function mound(o: {
  name: string;
  at?: [number, number];
  rx: number;
  rz: number;
  h: number;
  rot?: number;
  seed?: number;
  n?: number;
  jitter?: number;
  material: string;
  prof?: [number, number][];
  lean?: [number, number];
}) {
  const prof: [number, number][] = o.prof ?? [
    [-0.25, 1.04],
    [0.0, 1.0],
    [0.1, 0.88],
    [0.32, 0.68],
    [0.62, 0.44],
    [0.88, 0.2],
    [1.0, 0.05],
  ];
  const at = o.at ?? [0, 0];
  // the blob takes sections at c.z + zs * h with zs the share; here shares of h from the soil
  const body = L.blobBody({
    name: o.name,
    c: [at[0], -at[1], 0],
    rx: o.rx,
    ry: o.rz,
    h: o.h,
    n: o.n ?? 12,
    profile: prof,
    jitter: o.jitter ?? 0.12,
    seed: o.seed ?? 1,
    rot: -(o.rot ?? 0),
    tilt: o.lean ?? [0, 0],
    material: o.material,
  });
  const rot = o.rot ?? 0;
  const top = (x: number, z: number) => {
    const dx = x - at[0],
      dz = z - at[1];
    const u = (dx * Math.cos(rot) + dz * Math.sin(rot)) / o.rx;
    const w = (-dx * Math.sin(rot) + dz * Math.cos(rot)) / o.rz;
    const r = Math.hypot(u, w);
    // the profile read the other way: the height share where the width share is r
    for (let i = 1; i < prof.length; i++) {
      const [h0, w0] = prof[i - 1],
        [h1, w1] = prof[i];
      if (r <= w0 && r >= w1) {
        const f = (w0 - r) / Math.max(1e-6, w0 - w1);
        return Math.max(0, (h0 + (h1 - h0) * f) * o.h);
      }
    }
    return r < prof[prof.length - 1][1] ? o.h : 0;
  };
  return { body, top };
}

/** A leaf lying on a surface: a short sheet, its direction near level, cupped, tip curled. */
function leaf(
  name: string,
  p: V3,
  a: number,
  len: number,
  rnd: () => number,
  o: { shape?: string; width?: number; up?: number } = {},
) {
  const up = o.up ?? (rnd() * 2 - 1) * 0.25;
  return {
    name,
    kind: "sheet",
    spec: {
      base: p,
      direction: [Math.cos(a), up, Math.sin(a)],
      length: len,
      width: len * (o.width ?? 0.7),
      shape: o.shape ?? (rnd() < 0.75 ? "oval" : "heart"),
      droop: (rnd() * 2 - 1) * 35,
      fold: 15 + rnd() * 30,
      twist: (rnd() * 2 - 1) * 12,
      stations: 2,
      material: "leaf",
    },
  };
}

/** A needle spray: a short rib with needle leaflets, lying near level. */
function needles(
  name: string,
  p: V3,
  a: number,
  len: number,
  rnd: () => number,
) {
  return {
    name,
    kind: "sheet",
    spec: {
      base: p,
      direction: [Math.cos(a), (rnd() * 2 - 1) * 0.15, Math.sin(a)],
      length: len,
      width: 0.004,
      droop: (rnd() * 2 - 1) * 20,
      twist: (rnd() * 2 - 1) * 20,
      stations: 2,
      leaflets: {
        count: 6,
        length: [
          [0, len * 0.35],
          [0.6, len * 0.3],
          [1, len * 0.12],
        ],
        width: 0.12,
        shape: "lance",
        angle: 45 + rnd() * 20,
        droop: 6,
        stations: 2,
        from: 0.05,
        to: 1,
      },
      material: "needles",
    },
  };
}

/** A thin stick lying on the ground: a branches body sunk a little, with side twigs. */
function stick(
  name: string,
  from: V3,
  a: number,
  len: number,
  r: number,
  rnd: () => number,
  twigs = 0,
  lift = 0,
) {
  const c = Math.cos(a),
    s = Math.sin(a);
  const pts: V3[] = [0, 0.33, 0.66, 1].map((t) => [
    from[0] + c * len * t + -s * (rnd() * 2 - 1) * len * 0.05,
    from[1] + r * 0.7 + lift * Math.sin(t * Math.PI),
    from[2] + s * len * t + c * (rnd() * 2 - 1) * len * 0.05,
  ]);
  const side = Array.from({ length: twigs }, (_, i) => {
    const t = 0.25 + (0.6 * (i + rnd() * 0.5)) / Math.max(1, twigs);
    const b = pts[1];
    const q: V3 = [
      from[0] + c * len * t,
      from[1] + r * 0.8,
      from[2] + s * len * t,
    ];
    const sg = i % 2 ? 1 : -1;
    const ta = a + sg * (35 + rnd() * 30) * D;
    const tl = len * (0.12 + rnd() * 0.18);
    void b;
    return {
      name: `t${i}`,
      from: "stem",
      path: [
        q,
        [
          q[0] + Math.cos(ta) * tl * 0.5,
          q[1] + r * 0.4 + tl * 0.08,
          q[2] + Math.sin(ta) * tl * 0.5,
        ],
        [
          q[0] + Math.cos(ta) * tl,
          q[1] + r * 0.2 + tl * 0.1,
          q[2] + Math.sin(ta) * tl,
        ],
      ] as V3[],
      radius: [r * 0.45, r * 0.32, r * 0.18],
      blend: r * 0.3,
      end: "taper",
    };
  });
  return {
    name,
    kind: "branches",
    spec: {
      branches: [
        {
          name: "stem",
          path: pts,
          radius: [r, r * 0.9, r * 0.75, r * 0.55],
          start: rnd() < 0.5 ? "torn" : "cut",
          end: "taper",
        },
        ...side,
      ],
      ground: { y: 0, depth: r * 0.4 },
      resolution: Math.max(0.004, r * 0.3),
      facets: { size: Math.max(0.01, r * 1.6) },
      material: "bark",
    },
  };
}

// ---------------------------------------------------------------- layer sets
/** Contact shade from the occlusion bake (the ground catcher closes the base in). */
const contact = (strength = 0.85) => ({
  id: "contact",
  kind: "fill",
  colour: P.dark,
  opacity: strength,
  mask: { occlusion: [0, 0.55], soft: 0.12 },
});
const tones = (
  id: string,
  colour: string,
  scale: number,
  from: number,
  to: number,
  seed: number,
  opacity = 0.7,
  on?: object,
) => ({
  id,
  kind: "fill",
  colour,
  opacity,
  ...(on ? { on } : {}),
  mask: { noise: { scale_mm: scale, from, to, seed } },
});
const onBodies = (bodies: string[], re: RegExp) => ({
  body: bodies.filter((b) => re.test(b)),
});
const hasAny = (bodies: string[], re: RegExp) => bodies.some((b) => re.test(b));

/** Litter: rust mound in patches of maroon shade and lit rust, leaves in four tones, needles. */
const litterLayers = (_v: Variant, b: string[]) => [
  tones("shade", P.maroon, 140, 0.05, 0.4, 3, 0.75),
  tones("lit", P.rustLit, 220, 0.1, 0.45, 5, 0.6),
  tones("tan", P.tan, 70, 0.3, 0.55, 7, 0.35),
  ...(hasAny(b, /_la\d/)
    ? [{ id: "la", kind: "fill", colour: P.rustLit, on: onBodies(b, /_la\d/) }]
    : []),
  ...(hasAny(b, /_lb\d/)
    ? [{ id: "lb", kind: "fill", colour: P.rustDeep, on: onBodies(b, /_lb\d/) }]
    : []),
  ...(hasAny(b, /_lc\d/)
    ? [{ id: "lc", kind: "fill", colour: P.tan, on: onBodies(b, /_lc\d/) }]
    : []),
  ...(hasAny(b, /_ld\d/)
    ? [{ id: "ld", kind: "fill", colour: P.maroon, on: onBodies(b, /_ld\d/) }]
    : []),
  ...(hasAny(b, /_n\d/)
    ? [{ id: "nd", kind: "fill", colour: "#7a3b1c", on: onBodies(b, /_n\d/) }]
    : []),
  ...(hasAny(b, /_tw\d/)
    ? [{ id: "tw", kind: "fill", colour: P.bark, on: onBodies(b, /_tw\d/) }]
    : []),
  ...(hasAny(b, /_ms\d/)
    ? [
        { id: "ms", kind: "fill", colour: P.moss, on: onBodies(b, /_ms\d/) },
        tones("mslit", P.mossLit, 60, 0.2, 0.5, 9, 0.6, onBodies(b, /_ms\d/)),
      ]
    : []),
  tones("vein", P.dark, 30, 0.42, 0.5, 11, 0.35),
  contact(),
];

/** Leaves scattered on a litter mound: four tone groups, needles among them. */
function litterOn(
  v: string,
  m: { top: (x: number, z: number) => number },
  o: {
    rx: number;
    rz: number;
    count: number;
    len: [number, number];
    needles: number;
    seed: number;
    at?: [number, number];
    twigs?: number;
  },
) {
  const rnd = L.rng(o.seed);
  const out: object[] = [];
  const at = o.at ?? [0, 0];
  const g = ["la", "lb", "lc", "ld"];
  for (let i = 0; i < o.count; i++) {
    // denser toward the middle: a square root spread with a falloff
    const r = Math.pow(rnd(), 0.75) * 0.95;
    const a = rnd() * Math.PI * 2;
    const x = at[0] + Math.cos(a) * r * o.rx,
      z = at[1] + Math.sin(a) * r * o.rz;
    const len = o.len[0] + (o.len[1] - o.len[0]) * rnd();
    out.push(
      leaf(
        `${v}_${g[i % 4]}${i}`,
        [x, m.top(x, z) + 0.004 + rnd() * 0.01, z],
        rnd() * Math.PI * 2,
        len,
        rnd,
      ),
    );
  }
  for (let i = 0; i < o.needles; i++) {
    const r = Math.sqrt(rnd()) * 0.9;
    const a = rnd() * Math.PI * 2;
    const x = at[0] + Math.cos(a) * r * o.rx,
      z = at[1] + Math.sin(a) * r * o.rz;
    out.push(
      needles(
        `${v}_n${i}`,
        [x, m.top(x, z) + 0.006, z],
        rnd() * Math.PI * 2,
        0.08 + rnd() * 0.08,
        rnd,
      ),
    );
  }
  for (let i = 0; i < (o.twigs ?? 0); i++) {
    const r = Math.sqrt(rnd()) * 0.7;
    const a = rnd() * Math.PI * 2;
    const x = at[0] + Math.cos(a) * r * o.rx,
      z = at[1] + Math.sin(a) * r * o.rz;
    out.push(
      stick(
        `${v}_tw${i}`,
        [x, m.top(x, z) - 0.004, z],
        rnd() * Math.PI * 2,
        0.18 + rnd() * 0.3,
        0.006 + rnd() * 0.005,
        rnd,
        rnd() < 0.5 ? 1 : 0,
      ),
    );
  }
  return out;
}

function litterPatch(v: string, size: number, seed: number): Variant {
  const rnd = L.rng(seed * 7 + 1);
  const rx = (size / 2) * (0.9 + rnd() * 0.2),
    rz = (size / 2) * (0.6 + rnd() * 0.25);
  const h = 0.025 + size * 0.025;
  const m = mound({
    name: `${v}_bed`,
    rx,
    rz,
    h,
    seed,
    rot: rnd() * Math.PI,
    material: "forest_floor",
    n: size > 1.4 ? 16 : 12,
    jitter: 0.16,
  });
  const leaves = Math.round(32 * size * size + 12);
  return {
    name: v,
    bodies: litterOn(v, m, {
      rx,
      rz,
      count: leaves,
      len: [0.06, 0.12],
      needles: Math.round(4 * size),
      seed: seed * 13,
      twigs: size > 1 ? 2 : 0,
    }),
    zbodies: [m.body],
    catcher: size * 0.75,
    size: size > 1.4 ? 1024 : 512,
  };
}

const EYE = (az: number, name?: string) => ({
  az,
  el: 12,
  name: name ?? `az${az}`,
});

// ---------------------------------------------------------------- families
export const FAMILIES: Record<string, Family> = {};
const litterFamily = (
  slot: string,
  size: [number, number, number],
  what: string,
  budget: string,
) => {
  FAMILIES[slot] = {
    family: "litter",
    what,
    material: "forest_floor",
    def: { colour: P.rust, roughness: 0.9, metallic: 0 },
    layers: litterLayers,
    variants: size.map((s, i) =>
      litterPatch(`v${i + 1}`, s, i + 1 + size[0] * 10),
    ),
    budget,
    densityClass: "litter (scatter by the thousand)",
    gap: size[2] * 1.15,
    views: [EYE(20, "eye height az20"), { az: 20, el: 50, name: "from above" }],
    closes: [
      {
        name: "edge into the soil",
        box: [
          [-size[0] * 0.3 - size[0] * 1.15, 0, -size[0] * 0.3],
          [size[0] * 0.5 - size[0] * 1.15, 0.12, size[0] * 0.3],
        ],
        az: 20,
        el: 18,
      },
    ],
  };
};
litterFamily(
  "litter_patch_s",
  [0.5, 0.6, 0.7],
  "leaf-litter patch, small: low mound of overlapping leaves, thin edge",
  "300",
);
litterFamily(
  "litter_patch_m",
  [1.0, 1.15, 1.3],
  "leaf-litter patch, medium",
  "700",
);
litterFamily(
  "litter_patch_l",
  [1.6, 1.8, 2.0],
  "leaf-litter patch, large, with a twig or two",
  "1400",
);

// ---------------------------------------------------------------- more statement helpers
/** A small round body (stone, cone): a short branches body, sunk by `sink`, roughened. */
function lump(
  name: string,
  at: V3,
  r: number,
  o: {
    len?: number;
    a?: number;
    sink?: number;
    disp?: object;
    material: string;
    up?: number;
    facets?: number;
    radius?: number[];
  },
) {
  const a = o.a ?? 0;
  const len = o.len ?? r * 0.6;
  const c = Math.cos(a),
    s = Math.sin(a);
  const up = o.up ?? 0;
  return {
    name,
    kind: "branches",
    spec: {
      branches: [
        {
          name: "body",
          path: [
            [
              at[0] - (c * len) / 2,
              at[1] + r * 0.6 - (up * len) / 2,
              at[2] - (s * len) / 2,
            ],
            [
              at[0] + (c * len) / 2,
              at[1] + r * 0.6 + (up * len) / 2,
              at[2] + (s * len) / 2,
            ],
          ],
          radius: o.radius ?? [r, r * 0.85],
        },
      ],
      ground: { y: 0, depth: o.sink ?? r * 0.3 },
      ...(o.disp ? { displace: o.disp } : {}),
      resolution: Math.max(0.002, r / 4),
      facets: { size: o.facets ?? Math.max(0.006, r * 0.9) },
      material: o.material,
    },
  };
}

/** A blade tuft (sheet array of blades). */
function tuft(
  name: string,
  at: V3,
  o: {
    length: number;
    count: number;
    width?: number;
    tilt?: [number, number];
    droop?: number;
    shape?: string;
    seed: number;
    material?: string;
    stations?: number;
  },
) {
  return {
    name,
    kind: "sheet",
    spec: {
      base: at,
      length: o.length,
      width: o.width ?? 0.014,
      shape: o.shape ?? "blade",
      droop: o.droop ?? 35,
      twist: 20,
      fold: 25,
      stations: o.stations ?? 3,
      array: {
        count: o.count,
        seed: o.seed,
        tilt: o.tilt ?? [4, 38],
        length: [0.6, 1.1],
        droop: [-15, 25],
        jitter: 30,
      },
      material: o.material ?? "plant",
    },
  };
}

/** A sword-fern-like clump: narrow pinnae on arching ribs, young curls, a few dead rust fronds lying out. */
function fern(
  name: string,
  o: {
    length: number;
    count: number;
    pinnae: number;
    seed: number;
    dead: number;
    curls: number;
  },
) {
  const L0 = o.length;
  const frond = (
    n: string,
    count: number,
    tilt: [number, number],
    droop: number,
    seed: number,
    len: [number, number],
    crown: boolean,
  ) => ({
    name: n,
    kind: "sheet",
    spec: {
      length: L0,
      width: 0.012,
      droop,
      twist: 6,
      stations: 5,
      leaflets: {
        count: o.pinnae,
        length: [
          [0, L0 * 0.06],
          [0.25, L0 * 0.12],
          [0.65, L0 * 0.1],
          [1, L0 * 0.035],
        ],
        width: 0.3,
        angle: 72,
        droop: 16,
        fold: 22,
        // one triangle a pinna (broad base on the rib, pointed tip): the faceted look at 1 triangle
        shape: [
          [0, 1],
          [1, 0],
        ],
        base: "broad",
        alternate: true,
        stations: 1,
        from: 0.1,
        to: 0.98,
      },
      array: { count, seed, tilt, length: len, droop: [-15, 15], jitter: 18 },
      ...(crown
        ? {
            crown: {
              height: 0.02,
              radius: 0.035,
              sides: 6,
              fiddleheads: o.curls,
              curl_length: L0 * 0.25,
            },
          }
        : {}),
      material: "fern_fronds",
    },
  });
  return [
    frond(`${name}_live`, o.count, [14, 60], 85, o.seed, [0.7, 1.08], true),
    ...(o.dead
      ? [
          frond(
            `${name}_dead`,
            o.dead,
            [62, 80],
            95,
            o.seed + 50,
            [0.75, 1.0],
            false,
          ),
        ]
      : []),
  ];
}

const plantLayers =
  (lit: string, base: string, deep: string) => (_v: Variant, b: string[]) => [
    {
      id: "lit",
      kind: "fill",
      colour: lit,
      opacity: 0.45,
      mask: {
        facing: {
          direction: [0, 1, 0],
          from_deg: 10,
          to_deg: 60,
          noise: { degrees: 10, scale_mm: 150 },
        },
      },
    },
    tones("var", base, 120, 0.1, 0.4, 3, 0.5),
    {
      id: "under",
      kind: "fill",
      colour: deep,
      opacity: 0.7,
      mask: { facing: { direction: [0, -1, 0], from_deg: 10, to_deg: 70 } },
    },
    ...(hasAny(b, /_dead|_dry/)
      ? [
          {
            id: "dead",
            kind: "fill",
            colour: P.rust,
            on: onBodies(b, /_dead|_dry/),
          },
          tones(
            "deadv",
            P.rustDeep,
            60,
            0.2,
            0.5,
            5,
            0.5,
            onBodies(b, /_dead|_dry/),
          ),
        ]
      : []),
    ...(hasAny(b, /_stem/)
      ? [{ id: "stem", kind: "fill", colour: P.bark, on: onBodies(b, /_stem/) }]
      : []),
    contact(0.8),
  ];
const leafTones = (v: Variant, b: string[]) =>
  litterLayers(v, b).filter((l: any) => /^(l[a-d]|nd)$/.test(l.id));
const barkLayers =
  (moss = true) =>
  (v: Variant, b: string[]) => [
    {
      id: "furrows",
      kind: "pattern",
      colour: P.bark,
      pattern: {
        type: "ribs",
        frame: "body",
        axis: [1, 0, 0],
        origin: [0, 0, 0],
        scale_mm: 28,
        depth_mm: 2.5,
        colour2: "#2a1a10",
      },
    },
    tones("grey", P.barkGrey, 160, 0.25, 0.5, 2, 0.35),
    ...(moss
      ? [
          {
            id: "moss",
            kind: "fill",
            colour: P.moss,
            opacity: 0.85,
            mask: {
              all: [
                {
                  facing: {
                    direction: [0, 1, 0],
                    from_deg: 5,
                    to_deg: 40,
                    noise: { degrees: 12, scale_mm: 200, seed: 3 },
                  },
                },
                { noise: { scale_mm: 400, from: -0.1, to: 0.3, seed: 6 } },
              ],
            },
          },
        ]
      : []),
    ...leafTones(v, b),
    contact(0.85),
  ];
const mossLayers = (v: Variant, b: string[]) => [
  {
    id: "tips",
    kind: "fill",
    colour: P.mossLit,
    opacity: 0.7,
    mask: {
      all: [
        { facing: { direction: [0, 1, 0], from_deg: 0, to_deg: 45 } },
        { noise: { scale_mm: 90, from: 0, to: 0.4, seed: 3 } },
      ],
    },
  },
  tones("deep", P.mossDeep, 160, 0.05, 0.35, 5, 0.6),
  tones("cush", "#5d7f28", 50, 0.2, 0.5, 7, 0.5),
  ...leafTones(v, b),
  contact(0.85),
];
const stoneLayers = (_v: Variant, _b: string[]) => [
  tones("tone", "#6f6c64", 90, -0.2, 0.4, 2, 0.6),
  tones("warm", "#9a8a72", 60, 0.2, 0.5, 4, 0.4),
  {
    id: "lichen",
    kind: "fill",
    colour: "#8a9a5a",
    opacity: 0.6,
    mask: {
      all: [
        { facing: { direction: [0, 1, 0], from_deg: 0, to_deg: 35 } },
        { noise: { scale_mm: 50, from: 0.25, to: 0.5, seed: 8 } },
      ],
    },
  },
  contact(0.85),
];
const earthLayers =
  (base: string, dark: string) => (v: Variant, b: string[]) => [
    tones("dark", dark, 160, 0.05, 0.4, 2, 0.6),
    tones("grit", P.earthDark, 20, 0.3, 0.5, 3, 0.4),
    tones("pale", base, 300, 0.2, 0.5, 5, 0.4),
    ...(hasAny(b, /_st\d/)
      ? [
          { id: "st", kind: "fill", colour: P.stone, on: onBodies(b, /_st\d/) },
          tones("stv", "#6a665e", 30, 0.2, 0.5, 9, 0.5, onBodies(b, /_st\d/)),
        ]
      : []),
    ...leafTones(v, b),
    contact(0.85),
  ];
const moundLayers = (v: Variant, b: string[]) => [
  ...litterLayers(v, b).filter((l: any) => l.id !== "contact"),
  {
    id: "bank",
    kind: "fill",
    colour: P.earth,
    opacity: 0.85,
    on: onBodies(b, /_bed$/),
    mask: {
      facing: {
        direction: [0, 1, 0],
        from_deg: 32,
        to_deg: 50,
        noise: { degrees: 8, scale_mm: 200 },
      },
      invert: true,
    },
  },
  contact(0.85),
];

const fam = (
  slot: string,
  f: Omit<Family, "densityClass"> & { densityClass?: string },
) => {
  FAMILIES[slot] = { densityClass: "scatter", ...f } as Family;
};
const rndOf = (s: number) => L.rng(s);

// ---------------------------------------------------------------- litter: singles, needles, twigs, bark, cones, branches, logs
fam("leaf_scatter", {
  family: "litter",
  what: "single fallen leaves (3 shapes), needle sprays (2), a small leaf cluster: flat scatter pieces",
  material: "forest_floor",
  def: { colour: P.rust, roughness: 0.85, metallic: 0 },
  layers: litterLayers,
  variants: [
    {
      name: "leaf_oval",
      bodies: [
        leaf("leaf_oval_la0", [0, 0.004, 0], 0, 0.09, rndOf(1), {
          shape: "oval",
        }),
      ],
      catcher: 0.08,
      size: 128,
    },
    {
      name: "leaf_heart",
      bodies: [
        leaf("leaf_heart_lb0", [0, 0.004, 0], 0, 0.07, rndOf(2), {
          shape: "heart",
        }),
      ],
      catcher: 0.07,
      size: 128,
    },
    {
      name: "leaf_long",
      bodies: [
        leaf("leaf_long_lc0", [0, 0.004, 0], 0, 0.12, rndOf(3), {
          shape: "lance",
          width: 0.35,
        }),
      ],
      catcher: 0.08,
      size: 128,
    },
    {
      name: "needles_a",
      bodies: [needles("needles_a_n0", [0, 0.004, 0], 0, 0.14, rndOf(4))],
      catcher: 0.1,
      size: 128,
    },
    {
      name: "needles_b",
      bodies: [
        needles("needles_b_n0", [0, 0.004, 0], 0.5, 0.1, rndOf(5)),
        needles("needles_b_n1", [0.02, 0.006, 0.03], 2.4, 0.12, rndOf(6)),
      ],
      catcher: 0.1,
      size: 128,
    },
    {
      name: "cluster",
      bodies: Array.from({ length: 7 }, (_, i) => {
        const r = rndOf(20 + i);
        return leaf(
          `cluster_${["la", "lb", "lc", "ld"][i % 4]}${i}`,
          [(r() - 0.5) * 0.16, 0.004 + i * 0.003, (r() - 0.5) * 0.16],
          r() * 6.28,
          0.06 + r() * 0.04,
          r,
        );
      }),
      catcher: 0.15,
      size: 256,
    },
  ],
  budget: "40 a leaf, 120 a spray",
  sheetContact: 0.02,
  densityClass: "litter (scatter by the thousand)",
  gap: 0.3,
  views: [
    { az: 20, el: 25, name: "low az20" },
    { az: 20, el: 80, name: "from above" },
  ],
});

const sticks = (
  v: string,
  n: number,
  seed: number,
  len: [number, number],
  r: [number, number],
  spread: number,
) => {
  const rnd = rndOf(seed);
  return Array.from({ length: n }, (_, i) =>
    stick(
      `${v}_s${i}`,
      [(rnd() - 0.5) * spread, 0, (rnd() - 0.5) * spread],
      rnd() * Math.PI * 2,
      len[0] + (len[1] - len[0]) * rnd(),
      r[0] + (r[1] - r[0]) * rnd(),
      rnd,
      rnd() < 0.6 ? 1 : 0,
      0.01,
    ),
  );
};
fam("twig_scatter", {
  family: "litter",
  what: "twig and stick scatters: 3 to 6 thin sticks lying crossed, some with a side twig",
  material: "bark",
  def: { colour: P.bark, roughness: 0.9, metallic: 0 },
  layers: barkLayers(false),
  variants: [
    {
      name: "v1",
      bodies: sticks("v1", 3, 11, [0.2, 0.45], [0.006, 0.012], 0.3),
      catcher: 0.4,
      size: 256,
    },
    {
      name: "v2",
      bodies: sticks("v2", 5, 12, [0.25, 0.6], [0.006, 0.014], 0.45),
      catcher: 0.5,
      size: 256,
    },
    {
      name: "v3",
      bodies: sticks("v3", 6, 13, [0.15, 0.4], [0.005, 0.01], 0.35),
      catcher: 0.4,
      size: 256,
    },
  ],
  budget: "300",
  densityClass: "litter (scatter by the thousand)",
  gap: 0.9,
  views: [EYE(20, "eye az20"), { az: 20, el: 70, name: "from above" }],
});

fam("branch_piece", {
  family: "litter",
  what: "broken branch pieces 0.4, 1.2 and 2.8 m with side twigs, lying, sunk a little",
  material: "bark",
  def: { colour: P.bark, roughness: 0.9, metallic: 0 },
  layers: barkLayers(true),
  variants: [
    {
      name: "short",
      bodies: [
        stick("short_b", [-0.2, 0, 0], 0.1, 0.4, 0.022, rndOf(31), 1, 0.01),
      ],
      catcher: 0.35,
      size: 256,
    },
    {
      name: "mid",
      bodies: [
        stick("mid_b", [-0.6, 0, 0], -0.05, 1.2, 0.035, rndOf(32), 3, 0.03),
      ],
      catcher: 0.8,
      size: 512,
    },
    {
      name: "long",
      bodies: [
        stick("long_b", [-1.4, 0, 0], 0.08, 2.8, 0.06, rndOf(33), 5, 0.08),
      ],
      catcher: 1.7,
      size: 512,
    },
  ],
  budget: "250 / 600 / 1000",
  gap: 3.2,
  perRow: 1,
  views: [EYE(25, "eye az25"), { az: 25, el: 60, name: "from above" }],
});

const slab = (
  name: string,
  at: V3,
  a: number,
  len: number,
  wid: number,
  fold: number,
) => ({
  name,
  kind: "sheet",
  spec: {
    base: at,
    direction: [Math.cos(a), 0.02, Math.sin(a)],
    length: len,
    width: wid,
    shape: "strap",
    thickness: 0.014,
    fold,
    droop: 4,
    twist: 8,
    stations: 4,
    material: "bark",
  },
});
fam("bark_slab", {
  family: "litter",
  what: "fallen bark flakes and slabs, curved, lying hollow side up",
  material: "bark",
  def: { colour: P.bark, roughness: 0.9, metallic: 0 },
  layers: (v, b) => [
    tones("grey", P.barkGrey, 90, 0.1, 0.45, 2, 0.6),
    tones("dark", P.dark, 25, 0.35, 0.5, 4, 0.4),
    {
      id: "inner",
      kind: "fill",
      colour: P.wood,
      opacity: 0.85,
      mask: { facing: { direction: [0, 1, 0], from_deg: 0, to_deg: 50 } },
    },
    contact(0.85),
  ],
  variants: [
    {
      name: "flake",
      bodies: [
        slab("flake_b", [-0.15, 0.008, 0], 0, 0.3, 0.1, 25),
        slab("flake_c", [-0.05, 0.02, 0.08], 2.2, 0.18, 0.07, 30),
      ],
      catcher: 0.3,
      size: 256,
    },
    {
      name: "slab",
      bodies: [slab("slab_b", [-0.3, 0.01, 0], 0.1, 0.65, 0.2, 35)],
      catcher: 0.45,
      size: 256,
    },
    {
      name: "long",
      bodies: [slab("long_b", [-0.55, 0.012, 0], -0.05, 1.1, 0.28, 40)],
      catcher: 0.7,
      size: 512,
    },
  ],
  budget: "150",
  gap: 1.3,
  views: [EYE(25, "eye az25"), { az: 25, el: 60, name: "from above" }],
});

const cones = (v: string, n: number, seed: number) => {
  const rnd = rndOf(seed);
  return Array.from({ length: n }, (_, i) =>
    lump(
      `${v}_c${i}`,
      [(rnd() - 0.5) * 0.12, 0, (rnd() - 0.5) * 0.12],
      0.018 + rnd() * 0.008,
      {
        len: 0.05 + rnd() * 0.02,
        a: rnd() * 6.28,
        sink: 0.004,
        material: "bark",
        radius: [0.02, 0.012],
        disp: {
          kind: "lumps",
          depth: 0.005,
          wavelength: 0.012,
          seed: i + seed,
        },
        facets: 0.014,
      },
    ),
  );
};
fam("cone", {
  family: "litter",
  what: "cones: one, a pair and a small cluster",
  material: "bark",
  def: { colour: "#7a5236", roughness: 0.85, metallic: 0 },
  layers: barkLayers(false),
  variants: [
    { name: "one", bodies: cones("one", 1, 41), catcher: 0.06, size: 128 },
    { name: "pair", bodies: cones("pair", 2, 42), catcher: 0.1, size: 128 },
    {
      name: "cluster",
      bodies: cones("cluster", 4, 43),
      catcher: 0.12,
      size: 256,
    },
  ],
  budget: "120 a cone",
  gap: 0.3,
  views: [{ az: 20, el: 25, name: "low az20" }],
});

const chunk = (name: string, len: number, r: number, seed: number) => ({
  name,
  kind: "branches",
  spec: {
    branches: [
      {
        name: "log",
        path: [
          [-len / 2, r * 0.75, 0],
          [0, r * 0.78, 0],
          [len / 2, r * 0.72, 0],
        ],
        radius: [r, r * 0.97, r * 0.92],
        start: "torn",
        end: "torn",
        flutes: { count: 7, depth: r * 0.06 },
      },
    ],
    ground: { y: 0, depth: r * 0.3 },
    displace: {
      kind: "furrows",
      depth: r * 0.06,
      wavelength: r * 0.5,
      stretch: 5,
      seed,
    },
    facets: { size: r * 0.35 },
    seed,
    material: "bark",
  },
});
fam("log_chunk", {
  family: "litter",
  what: "rotting log chunks 0.5 to 0.9 m, torn ends, moss on top, sunk into the litter",
  material: "bark",
  def: { colour: "#4a3226", roughness: 0.92, metallic: 0 },
  layers: (v, b) => [
    ...barkLayers(true)(v, b).filter((l: any) => l.id !== "contact"),
    {
      id: "rot",
      kind: "fill",
      colour: "#7a4a2a",
      opacity: 0.7,
      mask: {
        any: [
          { facing: { direction: [1, 0, 0], from_deg: 0, to_deg: 25 } },
          { facing: { direction: [-1, 0, 0], from_deg: 0, to_deg: 25 } },
        ],
      },
    },
    contact(0.9),
  ],
  variants: [
    {
      name: "v1",
      bodies: [chunk("v1_log", 0.5, 0.16, 1)],
      catcher: 0.5,
      size: 512,
    },
    {
      name: "v2",
      bodies: [chunk("v2_log", 0.75, 0.22, 2)],
      catcher: 0.6,
      size: 512,
    },
    {
      name: "v3",
      bodies: [chunk("v3_log", 0.9, 0.3, 3)],
      catcher: 0.75,
      size: 512,
    },
  ],
  budget: "500",
  gap: 1.4,
  views: [EYE(25, "eye az25"), { az: 70, el: 30, name: "torn end" }],
});

// ---------------------------------------------------------------- low plants
const SWAY = (h: number) => ({ from: [0, 0, 0], radius: [0.02, h] });
fam("grass_tuft", {
  family: "plants",
  what: "grass tufts as faceted blades (no outlines): short, medium, tall, dry",
  material: "understory_leaves",
  def: { colour: "#4e7a2a", roughness: 0.7, metallic: 0 },
  layers: plantLayers("#9cbf4a", "#3f6a22", "#24401a"),
  variants: [
    {
      name: "short",
      bodies: [
        tuft("short_g", [0, 0, 0], {
          length: 0.13,
          count: 34,
          seed: 1,
          droop: 20,
        }),
      ],
      catcher: 0.12,
      size: 256,
    },
    {
      name: "medium",
      bodies: [
        tuft("medium_g", [0, 0, 0], { length: 0.3, count: 40, seed: 2 }),
      ],
      catcher: 0.2,
      size: 256,
    },
    {
      name: "tall",
      bodies: [
        tuft("tall_g", [0, 0, 0], {
          length: 0.55,
          count: 40,
          seed: 3,
          droop: 55,
          width: 0.016,
        }),
      ],
      catcher: 0.3,
      size: 256,
    },
    {
      name: "dry",
      bodies: [
        tuft("dry_dry", [0, 0, 0], {
          length: 0.35,
          count: 34,
          seed: 4,
          droop: 65,
        }),
      ],
      catcher: 0.22,
      size: 256,
    },
  ],
  budget: "200",
  sheetContact: 0.06,
  sway: SWAY(0.5),
  gap: 0.8,
  views: [EYE(20, "eye az20"), { az: 20, el: 45, name: "az20 high" }],
});
fam("sedge_clump", {
  family: "plants",
  what: "sedge clumps: arching straps from one base, for damp spots and stream banks",
  material: "understory_leaves",
  def: { colour: "#47702c", roughness: 0.6, metallic: 0 },
  layers: plantLayers("#8fb04a", "#3a6026", "#20381a"),
  variants: [
    {
      name: "v1",
      bodies: [
        tuft("v1_g", [0, 0, 0], {
          length: 0.5,
          count: 34,
          seed: 5,
          droop: 75,
          width: 0.012,
          shape: "strap",
          tilt: [5, 45],
        }),
      ],
      catcher: 0.3,
      size: 256,
    },
    {
      name: "v2",
      bodies: [
        tuft("v2_g", [0, 0, 0], {
          length: 0.75,
          count: 44,
          seed: 6,
          droop: 95,
          width: 0.014,
          shape: "strap",
          tilt: [3, 40],
        }),
        tuft("v2_dry", [0, 0, 0], {
          length: 0.6,
          count: 8,
          seed: 7,
          droop: 120,
          width: 0.012,
          shape: "strap",
          tilt: [40, 70],
        }),
      ],
      catcher: 0.45,
      size: 512,
    },
  ],
  budget: "500",
  sheetContact: 0.1,
  sway: SWAY(0.7),
  gap: 1.4,
  views: [EYE(20, "eye az20"), { az: 20, el: 45, name: "az20 high" }],
});

const trefoils = (v: string, rx: number, n: number, seed: number) => {
  const rnd = rndOf(seed);
  const out: object[] = [];
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt(rnd()) * rx,
      a = rnd() * 6.28;
    const x = Math.cos(a) * r,
      z = Math.sin(a) * r * 0.8;
    const h = 0.03 + rnd() * 0.05 * (1 - r / rx);
    out.push({
      name: `${v}_t${i}`,
      kind: "sheet",
      spec: {
        base: [x, h, z],
        length: 0.03 + rnd() * 0.016,
        width: 0.034,
        shape: "heart",
        fold: 20,
        droop: -10,
        stations: 2,
        array: {
          count: 3,
          seed: seed + i,
          tilt: [72, 88],
          length: [0.9, 1.1],
          droop: [-5, 10],
          jitter: 8,
        },
        material: "plant",
      },
    });
    out.push({
      name: `${v}_stem${i}`,
      kind: "sheet",
      spec: {
        base: [x, 0, z],
        direction: [0, 1, 0],
        length: h,
        width: 0.003,
        shape: "strap",
        stations: 1,
        material: "plant",
      },
    });
  }
  return out;
};
fam("clover_carpet", {
  family: "plants",
  what: "clover- or sorrel-like low carpet of trefoil leaves on stalks, for damp greener patches",
  material: "understory_leaves",
  def: { colour: "#4c8a2c", roughness: 0.6, metallic: 0 },
  layers: plantLayers("#9cc458", "#3f7a26", "#244a1a"),
  variants: [
    {
      name: "v1",
      bodies: trefoils("v1", 0.3, 70, 61),
      catcher: 0.4,
      size: 512,
    },
    {
      name: "v2",
      bodies: trefoils("v2", 0.5, 150, 62),
      catcher: 0.6,
      size: 512,
    },
    {
      name: "v3",
      bodies: trefoils("v3", 0.7, 240, 63),
      catcher: 0.8,
      size: 1024,
    },
  ],
  budget: "1000 / 2200 / 3500",
  sheetContact: 0.04,
  sway: SWAY(0.4),
  gap: 1.6,
  views: [EYE(20, "eye az20"), { az: 20, el: 50, name: "from above" }],
});

/** A seedling or sapling: a thin stem with side twigs and small leaves that catch light. */
function sapling(
  v: string,
  h: number,
  twigs: number,
  leaves: number,
  seed: number,
) {
  const rnd = rndOf(seed);
  const r = 0.004 + h * 0.008;
  const lean = [(rnd() - 0.5) * 0.08 * h, (rnd() - 0.5) * 0.08 * h];
  const stemPts: V3[] = [0, 0.3, 0.65, 1].map((t) => [
    lean[0] * t * t,
    -0.02 + (h + 0.02) * t,
    lean[1] * t * t,
  ]);
  const tips: { a: number; l: number; q: V3 }[] = [];
  const tw = Array.from({ length: twigs }, (_, i) => {
    const t = 0.35 + (0.55 * i) / Math.max(1, twigs);
    const a = i * 2.4 + rnd();
    const q: V3 = [lean[0] * t * t, h * t, lean[1] * t * t];
    const l = h * (0.18 + 0.15 * (1 - t));
    tips.push({ a, l, q });
    return {
      name: `t${i}`,
      from: "stem",
      path: [
        q,
        [q[0] + Math.cos(a) * l, q[1] + l * 0.45, q[2] + Math.sin(a) * l],
      ] as V3[],
      radius: [r * 0.45, r * 0.25],
      blend: r * 0.3,
      end: "taper",
    };
  });
  const body = {
    name: `${v}_stem`,
    kind: "branches",
    spec: {
      branches: [
        {
          name: "stem",
          path: stemPts,
          radius: [r, r * 0.8, r * 0.55, r * 0.25],
          end: "taper",
        },
        ...tw,
      ],
      ground: { y: 0, depth: 0.02 },
      resolution: Math.max(0.0015, r * 0.3),
      facets: { size: Math.max(0.004, r * 0.8) },
      material: "plant",
    },
  };
  const lv: object[] = [];
  for (let i = 0; i < leaves; i++) {
    const k = i % (twigs + 1);
    let p: V3, a: number;
    const s = 0.45 + rnd() * 0.6;
    if (k < twigs) {
      const { a: ta, l, q } = tips[k];
      p = [
        q[0] + Math.cos(ta) * l * s,
        q[1] + l * 0.45 * s,
        q[2] + Math.sin(ta) * l * s,
      ];
      a = ta + (rnd() - 0.5) * 1.6;
    } else {
      const t = 0.5 + rnd() * 0.5;
      p = [lean[0] * t * t, h * t, lean[1] * t * t];
      a = rnd() * 6.28;
    }
    const len = 0.035 + h * 0.035 + rnd() * 0.025;
    lv.push({
      name: `${v}_lf${i}`,
      kind: "sheet",
      spec: {
        base: p,
        direction: [Math.cos(a), 0.25 + rnd() * 0.3, Math.sin(a)],
        length: len,
        width: len * 0.55,
        shape: "oval",
        droop: 25,
        fold: 25,
        stations: 2,
        material: "plant",
      },
    });
  }
  return {
    name: v,
    bodies: [body, ...lv],
    catcher: Math.max(0.15, h * 0.3),
    size: 512,
  } as Variant;
}
fam("sapling", {
  family: "plants",
  what: "seedling 0.2 m, sapling 0.7 m and 1.5 m: thin stems, small leaves that catch light",
  material: "understory_leaves",
  def: { colour: "#5a8a2e", roughness: 0.55, metallic: 0 },
  layers: plantLayers("#a8c858", "#4a7a26", "#284a1a"),
  variants: [
    sapling("seedling", 0.2, 0, 10, 71),
    sapling("young", 0.7, 6, 80, 72),
    sapling("tall", 1.5, 11, 170, 73),
  ],
  budget: "150 / 900 / 2000",
  sheetContact: 0.08,
  sway: SWAY(1.5),
  gap: 1.2,
  views: [EYE(20, "eye az20"), EYE(140, "az140")],
});

fam("sword_fern", {
  family: "plants",
  what: "sword-fern-like clumps: young 0.5 m, grown 0.85 m, old 1.2 m with dead rust fronds lying out; for drifts of 5 to 20",
  material: "fern_fronds",
  def: { colour: P.fern, roughness: 0.65, metallic: 0 },
  layers: plantLayers(P.fernLit, "#356224", P.fernDeep),
  variants: [
    {
      name: "young",
      bodies: fern("young", {
        length: 0.55,
        count: 10,
        pinnae: 15,
        seed: 81,
        dead: 0,
        curls: 3,
      }),
      catcher: 0.4,
      size: 512,
    },
    {
      name: "grown",
      bodies: fern("grown", {
        length: 0.9,
        count: 15,
        pinnae: 20,
        seed: 82,
        dead: 3,
        curls: 2,
      }),
      catcher: 0.7,
      size: 1024,
    },
    {
      name: "old",
      bodies: fern("old", {
        length: 1.3,
        count: 19,
        pinnae: 24,
        seed: 83,
        dead: 5,
        curls: 0,
      }),
      catcher: 1.0,
      size: 1024,
    },
  ],
  budget: "600 / 1200 / 2000",
  sheetContact: 0.15,
  sway: SWAY(1.2),
  gap: 2.4,
  views: [EYE(20, "eye height az20"), { az: 20, el: 55, name: "from above" }],
  closes: [
    {
      name: "crown, curls and pinnae",
      box: [
        [-0.3, 0, -0.3],
        [0.3, 0.45, 0.3],
      ],
      az: 20,
      el: 20,
    },
  ],
});

const cushion = (
  name: string,
  at: [number, number],
  rx: number,
  rz: number,
  h: number,
  seed: number,
) =>
  mound({
    name,
    at,
    rx,
    rz,
    h,
    seed,
    material: "moss",
    n: 12,
    jitter: 0.22,
    prof: [
      [-0.3, 1.0],
      [0, 0.97],
      [0.35, 0.86],
      [0.7, 0.6],
      [0.92, 0.3],
      [1, 0.08],
    ],
  }).body;
fam("moss_cushion", {
  family: "plants",
  what: "moss cushions (3) and thin moss sheets (2) that run out flat at the edge, for roots, logs, rocks and banks",
  material: "moss",
  def: { colour: P.moss, roughness: 0.95, metallic: 0 },
  layers: mossLayers,
  variants: [
    {
      name: "cushion_s",
      bodies: [],
      zbodies: [cushion("cushion_s_m", [0, 0], 0.18, 0.15, 0.08, 1)],
      catcher: 0.25,
      size: 256,
    },
    {
      name: "cushion_m",
      bodies: [],
      zbodies: [
        cushion("cushion_m_m", [0, 0], 0.35, 0.28, 0.14, 2),
        cushion("cushion_m_m2", [0.25, 0.1], 0.18, 0.15, 0.09, 3),
      ],
      catcher: 0.5,
      size: 256,
    },
    {
      name: "cushion_l",
      bodies: [],
      zbodies: [0, 1, 2, 3].map((i) =>
        cushion(
          `cushion_l_m${i}`,
          [
            [0, 0],
            [0.4, 0.15],
            [-0.35, 0.2],
            [0.1, -0.35],
          ][i] as [number, number],
          [0.45, 0.3, 0.28, 0.25][i],
          [0.38, 0.26, 0.22, 0.2][i],
          [0.2, 0.14, 0.12, 0.1][i],
          4 + i,
        ),
      ),
      catcher: 0.8,
      size: 512,
    },
    {
      name: "sheet_m",
      bodies: [],
      zbodies: [
        mound({
          name: "sheet_m_m",
          rx: 0.6,
          rz: 0.4,
          h: 0.035,
          seed: 8,
          material: "moss",
          n: 16,
          jitter: 0.3,
        }).body,
      ],
      catcher: 0.7,
      size: 512,
    },
    {
      name: "sheet_l",
      bodies: [],
      zbodies: [
        mound({
          name: "sheet_l_m",
          rx: 1.1,
          rz: 0.6,
          h: 0.05,
          seed: 9,
          material: "moss",
          n: 18,
          jitter: 0.32,
        }).body,
      ],
      catcher: 1.2,
      size: 512,
    },
  ],
  budget: "300",
  gap: 2.2,
  views: [EYE(20, "eye az20"), { az: 20, el: 55, name: "from above" }],
});

const shroom = (name: string, at: V3, h: number, cap: number) => ({
  name,
  kind: "branches",
  spec: {
    branches: [
      {
        name: "stalk",
        path: [
          [at[0], -0.01, at[2]],
          [at[0], h * 0.6, at[2]],
          [at[0] + 0.004, h, at[2]],
        ],
        radius: [cap * 0.22, cap * 0.18, cap * 0.16],
      },
      {
        name: "cap",
        from: "stalk",
        path: [
          [at[0] + 0.004, h - cap * 0.15, at[2]],
          [at[0] + 0.004, h + cap * 0.25, at[2]],
        ],
        radius: [cap, cap * 0.35],
        end: "round",
        blend: cap * 0.1,
      },
    ],
    ground: { y: 0, depth: 0.01 },
    resolution: Math.max(0.0015, cap * 0.08),
    facets: { size: Math.max(0.006, cap * 0.45) },
    material: "fungus",
  },
});
const bracket = (name: string, y: number, w: number, a: number) => ({
  name,
  kind: "sheet",
  spec: {
    base: [0, y, 0],
    direction: [Math.cos(a), -0.05, Math.sin(a)],
    length: w * 0.7,
    width: w,
    shape: "oval",
    thickness: 0.018,
    fold: -12,
    droop: 15,
    stations: 3,
    material: "fungus",
  },
});
fam("mushroom", {
  family: "plants",
  what: "mushrooms: a single, a group of five, and bracket shelves for trunk and log sides (origin where they meet the bark, out along -Z)",
  material: "fungus",
  def: { colour: "#c9b08a", roughness: 0.7, metallic: 0 },
  layers: (_v, b) => [
    {
      id: "cap",
      kind: "fill",
      colour: "#9a5a32",
      opacity: 0.85,
      mask: { facing: { direction: [0, 1, 0], from_deg: 0, to_deg: 55 } },
    },
    tones("spots", "#e6d2a8", 25, 0.4, 0.5, 5, 0.5),
    ...(hasAny(b, /br/)
      ? [tones("rings", "#7a5232", 18, 0.2, 0.5, 3, 0.5, onBodies(b, /br/))]
      : []),
    contact(0.85),
  ],
  variants: [
    {
      name: "single",
      bodies: [shroom("single_s", [0, 0, 0], 0.09, 0.045)],
      catcher: 0.08,
      size: 128,
    },
    {
      name: "group",
      bodies: [0, 1, 2, 3, 4].map((i) =>
        shroom(
          `group_s${i}`,
          [
            [0, 0, 0],
            [0.06, 0, 0.03],
            [-0.05, 0, 0.05],
            [0.02, 0, -0.06],
            [-0.07, 0, -0.03],
          ][i] as V3,
          [0.08, 0.05, 0.06, 0.04, 0.035][i],
          [0.04, 0.028, 0.032, 0.022, 0.02][i],
        ),
      ),
      catcher: 0.15,
      size: 256,
    },
    {
      name: "brackets",
      bodies: [
        bracket("brackets_br0", 0.3, 0.16, -Math.PI / 2),
        bracket("brackets_br1", 0.22, 0.12, -Math.PI / 2 + 0.3),
        bracket("brackets_br2", 0.4, 0.1, -Math.PI / 2 - 0.25),
      ],
      size: 256,
    },
  ],
  budget: "250",
  gap: 0.4,
  views: [
    { az: 20, el: 15, name: "low az20" },
    { az: 160, el: 30, name: "az160" },
  ],
});

fam("dead_stem", {
  family: "plants",
  what: "dead standing stems: dry straps, some bent over",
  material: "forest_floor",
  def: { colour: P.tan, roughness: 0.85, metallic: 0 },
  layers: () => [
    tones("grey", "#8a7a66", 80, 0.1, 0.45, 2, 0.6),
    tones("rust", P.dead, 120, 0.2, 0.5, 4, 0.4),
    contact(0.8),
  ],
  variants: [
    {
      name: "v1",
      bodies: [
        tuft("v1_dry", [0, 0, 0], {
          length: 0.45,
          count: 5,
          seed: 91,
          droop: 20,
          width: 0.005,
          shape: "strap",
          tilt: [0, 20],
          stations: 2,
        }),
      ],
      catcher: 0.2,
      size: 128,
    },
    {
      name: "v2",
      bodies: [
        tuft("v2_dry", [0, 0, 0], {
          length: 0.7,
          count: 7,
          seed: 92,
          droop: 90,
          width: 0.006,
          shape: "strap",
          tilt: [0, 25],
          stations: 3,
        }),
      ],
      catcher: 0.3,
      size: 128,
    },
    {
      name: "v3",
      bodies: [
        tuft("v3_dry", [0, 0, 0], {
          length: 0.9,
          count: 4,
          seed: 93,
          droop: 140,
          width: 0.007,
          shape: "strap",
          tilt: [5, 30],
          stations: 3,
        }),
      ],
      catcher: 0.4,
      size: 128,
    },
  ],
  budget: "80",
  sheetContact: 0.08,
  sway: SWAY(0.8),
  gap: 0.9,
  views: [EYE(20, "eye az20")],
});

function runner(v: string, climb: boolean, seed: number) {
  const rnd = rndOf(seed);
  const pts: V3[] = climb
    ? [
        [1.0, 0.01, 0.1],
        [0.6, 0.01, -0.05],
        [0.2, 0.02, 0.05],
        [0.04, 0.25, 0],
        [0.03, 0.6, 0.05],
        [0.03, 0.95, -0.02],
      ]
    : [
        [-0.75, 0.01, 0],
        [-0.3, 0.012, 0.12],
        [0.1, 0.01, -0.08],
        [0.45, 0.012, 0.1],
        [0.8, 0.01, 0],
      ];
  const body = {
    name: `${v}_stem`,
    kind: "branches",
    spec: {
      branches: [
        { name: "stem", path: pts, radius: pts.map(() => 0.006), end: "taper" },
      ],
      ground: { y: 0, depth: 0.004 },
      resolution: 0.003,
      facets: { size: 0.014 },
      material: "plant",
    },
  };
  const lv: object[] = [];
  const n = climb ? 34 : 30;
  for (let i = 0; i < n; i++) {
    const t = (i + rnd() * 0.5) / n;
    const k = Math.min(pts.length - 2, Math.floor(t * (pts.length - 1)));
    const f = t * (pts.length - 1) - k;
    const p = [0, 1, 2].map(
      (j) => pts[k][j] + (pts[k + 1][j] - pts[k][j]) * f,
    ) as V3;
    const onWall = climb && p[1] > 0.15;
    const a = rnd() * 6.28;
    lv.push({
      name: `${v}_lf${i}`,
      kind: "sheet",
      spec: {
        base: [p[0] + (onWall ? 0.01 : 0), p[1] + 0.006, p[2]],
        direction: onWall
          ? [0.35, 0.6 + rnd() * 0.3, Math.cos(a) * 0.6]
          : [Math.cos(a), 0.35, Math.sin(a)],
        length: 0.045 + rnd() * 0.025,
        width: 0.05,
        shape: "heart",
        fold: 20,
        droop: 15,
        stations: 2,
        material: "plant",
      },
    });
  }
  return { name: v, bodies: [body, ...lv], catcher: 0.9, size: 512 } as Variant;
}
fam("ivy_runner", {
  family: "plants",
  what: "creeping ivy-like runners: one along the ground, one that climbs a trunk foot (the bark at x 0, climbing up +Y)",
  material: "understory_leaves",
  def: { colour: "#3f6a28", roughness: 0.45, metallic: 0 },
  layers: plantLayers("#86ad46", "#355a22", "#1e3818"),
  variants: [runner("ground", false, 101), runner("climb", true, 102)],
  budget: "400",
  sheetContact: 0.03,
  gap: 2.2,
  views: [EYE(20, "eye az20"), { az: 90, el: 25, name: "az90" }],
});

// ---------------------------------------------------------------- earth and root
function root(v: string, len: number, r: number, forks: number, seed: number) {
  const rnd = rndOf(seed);
  const n = 5;
  const pts: V3[] = Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    return [
      len * t,
      r * 0.5 * (1 - t) + 0.02 - (t > 0.7 ? (t - 0.7) * r * 5 : 0),
      (rnd() - 0.5) * len * 0.06,
    ];
  });
  pts[0][1] = r * 0.45;
  const fk = Array.from({ length: forks }, (_, i) => {
    const t = 0.3 + 0.4 * (i / Math.max(1, forks));
    const q: V3 = [len * t, r * 0.45 * (1 - t), 0];
    const sg = i % 2 ? 1 : -1;
    const fl = len * (0.3 + rnd() * 0.2);
    return {
      name: `f${i}`,
      from: "root",
      path: [
        q,
        [q[0] + fl * 0.5, q[1] * 0.6, sg * fl * 0.35],
        [q[0] + fl, -r * 0.4, sg * fl * 0.55],
      ] as V3[],
      radius: [r * 0.55, r * 0.4, r * 0.2],
      blend: r * 0.25,
      end: "taper",
      wander: { amplitude: fl * 0.05, wavelength: fl * 0.6, seed: seed + i },
    };
  });
  return {
    name: `${v}_root`,
    kind: "branches",
    spec: {
      branches: [
        {
          name: "root",
          path: pts,
          radius: [r, r * 0.8, r * 0.6, r * 0.4, r * 0.25],
          end: "taper",
          start: "cut",
          wander: { amplitude: len * 0.04, wavelength: len * 0.35, seed },
        },
        ...fk,
      ],
      ground: { y: 0, depth: r * 0.6 },
      displace: {
        kind: "furrows",
        depth: r * 0.06,
        wavelength: r * 0.8,
        stretch: 6,
        seed,
      },
      resolution: Math.max(0.01, r * 0.18),
      facets: { size: Math.max(0.04, r * 0.7) },
      seed,
      material: "bark",
    },
  };
}
fam("surface_root", {
  family: "earth",
  what: "surface roots 2, 4 and 8 m: snaking, forking, half buried, diving at the far end (start at the origin, run along +X: put the start under a trunk foot)",
  material: "bark",
  def: { colour: "#6a4632", roughness: 0.9, metallic: 0 },
  layers: barkLayers(true),
  variants: [
    {
      name: "short",
      bodies: [root("short", 2, 0.1, 1, 111)],
      catcher: 1.3,
      size: 512,
    },
    {
      name: "mid",
      bodies: [root("mid", 4, 0.16, 2, 112)],
      catcher: 2.4,
      size: 512,
    },
    {
      name: "long",
      bodies: [root("long", 8, 0.26, 3, 113)],
      catcher: 4.6,
      size: 1024,
    },
  ],
  budget: "400 / 700 / 1200",
  gap: 3.2,
  perRow: 1,
  views: [EYE(30, "eye az30"), { az: 30, el: 60, name: "from above" }],
});
fam("root_tangle", {
  family: "earth",
  what: "root tangle: four roots crossing over 3 m, half buried",
  material: "bark",
  def: { colour: "#6a4632", roughness: 0.9, metallic: 0 },
  layers: barkLayers(true),
  variants: [
    {
      name: "v1",
      bodies: [0, 1, 2, 3].map((i) => {
        const b: any = root(
          `v1_${i}`,
          2.2 + i * 0.3,
          0.09 + i * 0.02,
          1,
          120 + i,
        );
        const a = [0.2, 1.4, 2.7, 4.1][i];
        const c = Math.cos(a),
          s = Math.sin(a);
        for (const br of b.spec.branches)
          br.path = br.path.map((p: V3) => [
            p[0] * c - p[2] * s - c * 1.0,
            p[1],
            p[0] * s + p[2] * c - s * 1.0,
          ]);
        return b;
      }),
      catcher: 2,
      size: 1024,
    },
  ],
  budget: "2000",
  gap: 4,
  views: [EYE(30, "eye az30"), { az: 30, el: 60, name: "from above" }],
});

const hump = (
  v: string,
  rx: number,
  rz: number,
  h: number,
  seed: number,
  leaves: number,
  lean: [number, number] = [0, 0],
  prof?: [number, number][],
) => {
  const m = mound({
    name: `${v}_bed`,
    rx,
    rz,
    h,
    seed,
    material: "forest_floor",
    n: 16,
    jitter: 0.14,
    lean,
    prof,
  });
  return {
    name: v,
    bodies: litterOn(v, m, {
      rx,
      rz,
      count: leaves,
      len: [0.06, 0.11],
      needles: Math.round(leaves / 8),
      seed: seed * 3,
      twigs: 2,
    }),
    zbodies: [m.body],
    catcher: Math.max(rx, rz) * 1.3,
    size: 1024,
  } as Variant;
};
fam("dirt_mound", {
  family: "earth",
  what: "ground relief: a hummock 1.5 m, a mound 2.5 m and a bank 4 m long, litter on top, pale earth where steep",
  material: "forest_floor",
  def: { colour: P.rust, roughness: 0.9, metallic: 0 },
  layers: moundLayers,
  variants: [
    hump("hummock", 0.75, 0.6, 0.35, 131, 90),
    hump("mound", 1.25, 1.0, 0.5, 132, 180),
    hump(
      "bank",
      2.0,
      0.8,
      0.7,
      133,
      220,
      [0, -0.5],
      [
        [-0.2, 1.03],
        [0, 1],
        [0.3, 0.86],
        [0.6, 0.66],
        [0.85, 0.4],
        [1, 0.12],
      ],
    ),
  ],
  budget: "800 / 1500 / 1800",
  gap: 4.5,
  perRow: 1,
  views: [EYE(30, "eye az30"), EYE(210, "az210")],
});

const pebbles = (
  v: string,
  n: number,
  spread: number,
  seed: number,
  rmax = 0.05,
) => {
  const rnd = rndOf(seed);
  return Array.from({ length: n }, (_, i) => {
    const r = 0.012 + rnd() * (rmax - 0.012);
    return lump(
      `${v}_st${i}`,
      [(rnd() - 0.5) * spread * 2, 0, (rnd() - 0.5) * spread * 1.6],
      r,
      {
        len: r * (0.4 + rnd()),
        a: rnd() * 6.28,
        sink: r * 0.35,
        material: "stone",
        disp: {
          kind: "noise",
          depth: r * 0.2,
          wavelength: r * 1.2,
          seed: i + seed,
        },
        facets: r * 0.9,
      },
    );
  });
};
fam("earth_patch", {
  family: "earth",
  what: "exposed pale compacted earth patches with pebbles (gully edges, trodden spots)",
  material: "trail_dirt",
  def: { colour: P.earth, roughness: 0.92, metallic: 0 },
  layers: earthLayers("#b9a184", "#7e6650"),
  variants: [
    {
      name: "v1",
      bodies: pebbles("v1", 9, 0.45, 141),
      zbodies: [
        mound({
          name: "v1_bed",
          rx: 0.6,
          rz: 0.45,
          h: 0.03,
          seed: 5,
          material: "trail_dirt",
          n: 14,
          jitter: 0.3,
        }).body,
      ],
      catcher: 0.8,
      size: 512,
    },
    {
      name: "v2",
      bodies: pebbles("v2", 16, 0.9, 142, 0.08),
      zbodies: [
        mound({
          name: "v2_bed",
          rx: 1.1,
          rz: 0.7,
          h: 0.04,
          seed: 6,
          material: "trail_dirt",
          n: 16,
          jitter: 0.32,
        }).body,
      ],
      catcher: 1.3,
      size: 1024,
    },
  ],
  budget: "600 / 1000",
  gap: 2.6,
  views: [EYE(30, "eye az30"), { az: 30, el: 60, name: "from above" }],
});
fam("stone_scatter", {
  family: "earth",
  what: "small stones in scatter sets (5 to 8 stones, 2 to 20 cm), half sunk",
  material: "stone",
  def: { colour: P.stone, roughness: 0.85, metallic: 0 },
  layers: stoneLayers,
  variants: [
    {
      name: "v1",
      bodies: pebbles("v1", 5, 0.3, 151, 0.06),
      catcher: 0.4,
      size: 256,
    },
    {
      name: "v2",
      bodies: pebbles("v2", 7, 0.45, 152, 0.1),
      catcher: 0.6,
      size: 256,
    },
    {
      name: "v3",
      bodies: pebbles("v3", 8, 0.6, 153, 0.18),
      catcher: 0.8,
      size: 512,
    },
  ],
  budget: "500",
  gap: 1.6,
  views: [EYE(30, "eye az30")],
});
const ring = (
  name: string,
  rx: number,
  rz: number,
  tube: number,
  material: string,
  seed: number,
  y = -tube * 0.35,
) => {
  const rnd = rndOf(seed);
  const n = 14;
  const pts: V3[] = Array.from({ length: n + 1 }, (_, i) => {
    const a = (i % n) * ((2 * Math.PI) / n);
    const j = i % n === 0 ? 1 : 1 + (rnd() - 0.5) * 0.12;
    return [Math.cos(a) * rx * j, y, Math.sin(a) * rz * j];
  });
  return {
    name,
    kind: "branches",
    spec: {
      branches: [
        {
          name: "rim",
          path: pts,
          radius: pts.map((_, i) => tube * (0.75 + (0.5 * ((i * 7) % 5)) / 4)),
        },
      ],
      ground: { y: 0, depth: tube * 0.5 },
      displace: {
        kind: "lumps",
        depth: tube * 0.25,
        wavelength: tube * 2.5,
        seed,
      },
      resolution: Math.max(0.006, tube * 0.18),
      facets: { size: Math.max(0.03, tube * 1.0) },
      material,
    },
  };
};
fam("mud_rim", {
  family: "earth",
  what: "mud rims for puddle edges: a low churned lip round the water (centre-line radii stated per variant)",
  material: "mud",
  def: { colour: "#4a3626", roughness: 0.35, metallic: 0 },
  layers: earthLayers("#5e4632", "#2e2018"),
  variants: [
    {
      name: "small",
      bodies: [ring("small_rim", 1.0, 0.65, 0.12, "mud", 161)],
      catcher: 1.3,
      size: 512,
    },
    {
      name: "large",
      bodies: [ring("large_rim", 1.6, 1.05, 0.16, "mud", 162)],
      catcher: 2,
      size: 512,
    },
  ],
  budget: "600",
  gap: 4,
  views: [EYE(30, "eye az30"), { az: 30, el: 60, name: "from above" }],
});

// ---------------------------------------------------------------- grounding pieces
function skirt(v: string, R: number, seed: number): Variant {
  // the earth swells from R in to the trunk (radius 2.75 m at the soil): its top lies inside the trunk
  const m = mound({
    name: `${v}_bed`,
    rx: R,
    rz: R * 0.95,
    h: 0.75,
    seed,
    material: "forest_floor",
    n: 22,
    jitter: 0.12,
    prof: [
      [-0.1, 1.02],
      [0, 1],
      [0.18, 0.86],
      [0.42, 0.72],
      [0.68, 0.62],
      [0.9, 0.5],
      [1, 0.42],
    ],
  });
  const rnd = rndOf(seed * 5);
  const bodies: object[] = [];
  const g = ["la", "lb", "lc", "ld"];
  for (let i = 0; i < 300; i++) {
    const r = 2.8 + Math.pow(rnd(), 1.3) * (R * 0.92 - 2.8);
    const a = rnd() * 6.28;
    const x = Math.cos(a) * r,
      z = Math.sin(a) * r * 0.95;
    bodies.push(
      leaf(
        `${v}_${g[i % 4]}${i}`,
        [x, m.top(x, z) + 0.005, z],
        rnd() * 6.28,
        0.06 + rnd() * 0.05,
        rnd,
      ),
    );
  }
  for (let i = 0; i < 40; i++) {
    const r = 2.9 + rnd() * (R * 0.85 - 2.9),
      a = rnd() * 6.28;
    const x = Math.cos(a) * r,
      z = Math.sin(a) * r * 0.95;
    bodies.push(
      needles(
        `${v}_n${i}`,
        [x, m.top(x, z) + 0.006, z],
        rnd() * 6.28,
        0.1 + rnd() * 0.08,
        rnd,
      ),
    );
  }
  for (let i = 0; i < 6; i++) {
    const r = 3.2 + rnd() * (R * 0.8 - 3.2),
      a = rnd() * 6.28;
    const x = Math.cos(a) * r,
      z = Math.sin(a) * r * 0.95;
    bodies.push(
      stick(
        `${v}_tw${i}`,
        [x, m.top(x, z) - 0.01, z],
        a + 1.2 + rnd(),
        0.4 + rnd() * 0.6,
        0.012 + rnd() * 0.01,
        rnd,
        1,
      ),
    );
  }
  const moss: object[] = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * 6.28 + rnd() * 0.5;
    const r = 2.7 + rnd() * 0.4;
    const x = Math.cos(a) * r,
      z = Math.sin(a) * r * 0.95;
    moss.push(
      mound({
        name: `${v}_ms${i}`,
        at: [x, z],
        rx: 0.5 + rnd() * 0.3,
        rz: 0.35 + rnd() * 0.2,
        h: m.top(x, z) + 0.12 + rnd() * 0.08,
        rot: a,
        seed: seed + i,
        material: "forest_floor",
        n: 10,
        jitter: 0.22,
        prof: [
          [-0.6, 1.0],
          [0, 0.95],
          [0.5, 0.8],
          [0.8, 0.5],
          [1, 0.12],
        ],
      }).body,
    );
  }
  return {
    name: v,
    bodies,
    zbodies: [m.body, ...moss],
    catcher: R * 1.1,
    size: 2048,
  };
}
fam("trunk_skirt", {
  family: "grounding",
  what: "trunk-foot skirt: built-up earth swelling into a giant's foot (fits a trunk radius of 2.75 m at the soil, the N3 giant; the top runs inside the trunk), litter drift, needles, twigs, moss cushions against the bark; buttress flanges pass through it and are buried at their feet",
  material: "forest_floor",
  def: { colour: P.rust, roughness: 0.9, metallic: 0 },
  layers: litterLayers,
  variants: [
    skirt("v1", 5.2, 171),
    skirt("v2", 5.8, 172),
    skirt("v3", 6.4, 173),
  ],
  budget: "3500",
  gap: 13.5,
  perRow: 1,
  views: [EYE(30, "eye az30"), { az: 30, el: 50, name: "az30 high" }],
});
const WEDGE: [number, number][] = [
  [-0.2, 1.02],
  [0, 1],
  [0.35, 0.75],
  [0.7, 0.45],
  [1, 0.15],
];
fam("drift_wedge", {
  family: "grounding",
  what: "litter drift wedges banked against a post, rock or log: the high side at -Z (file +Z after the turn) meets the object",
  material: "forest_floor",
  def: { colour: P.rust, roughness: 0.9, metallic: 0 },
  layers: litterLayers,
  variants: [
    hump("post", 0.45, 0.3, 0.16, 181, 50, [0, 0.9], WEDGE),
    hump("rock", 0.9, 0.45, 0.25, 182, 110, [0, 0.9], WEDGE),
    hump("log", 1.8, 0.5, 0.3, 183, 200, [0, 0.9], WEDGE),
  ],
  budget: "500 / 900 / 1600",
  gap: 4,
  perRow: 1,
  views: [
    EYE(200, "eye from the open side"),
    { az: 120, el: 30, name: "side" },
  ],
});
fam("moss_collar", {
  family: "grounding",
  what: "moss collars: a lumpy moss ring for a post (centre-line radius 0.17 m), a pole or stump (0.38 m) and a rock foot (0.8 x 0.6 m)",
  material: "moss",
  def: { colour: P.moss, roughness: 0.95, metallic: 0 },
  layers: mossLayers,
  variants: [
    {
      name: "post",
      bodies: [ring("post_c", 0.17, 0.17, 0.07, "moss", 191, 0)],
      catcher: 0.35,
      size: 256,
    },
    {
      name: "pole",
      bodies: [ring("pole_c", 0.38, 0.38, 0.1, "moss", 192, 0)],
      catcher: 0.6,
      size: 256,
    },
    {
      name: "rock",
      bodies: [ring("rock_c", 0.8, 0.6, 0.14, "moss", 193, 0)],
      catcher: 1.1,
      size: 512,
    },
  ],
  budget: "400",
  gap: 2.2,
  views: [EYE(30, "eye az30"), { az: 30, el: 60, name: "from above" }],
});
