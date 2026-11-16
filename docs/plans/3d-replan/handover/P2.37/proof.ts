// P2.37 generated proof: a plate whose swell has three hard steps, a border, an upper band
// raised 4 mm with a 2 mm chamfer across every step, a seam line and two fasteners stated on the
// plate's original side face; and a slanted shoe whose swell runs along its own direction.
// Clay sheets from the side and two obliques.
//   node docs/plans/3d-replan/handover/P2.37/proof.ts <out dir> <label>
// Run it once from an old source tree (label "before") and once from this one ("after"); then
//   node docs/plans/3d-replan/handover/P2.37/proof.ts <out dir> compose
// stacks after over before per scene (a refused scene is a tile with its refusal).
import fs from "node:fs";
import sharp from "sharp";

const out = process.argv[2] ?? "evidence/P2.37";
const label = process.argv[3] ?? "after";
const SCENES = ["plate", "shoe"] as const;
const box = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});

// the plate in the left plane: u 0 to 0.24 m along the body (world -z), v up; three hard steps
const W = [0.03, 0.026, 0.022, 0.018];
const STEPS = [0.06, 0.12, 0.18];
const stations = W.flatMap((w, k) => [
  { at: k ? STEPS[k - 1]! : 0, width: w },
  { at: k < 3 ? STEPS[k]! : 0.24, width: w },
]);
const halfAt = (u: number) => W[STEPS.filter((s) => u > s).length]! / 2;
const PLATE = [
  {
    id: "plate",
    kind: "profile",
    params: {
      plane: "left",
      outline: box(0, 0, 0.24, 0.06),
      width: W[0],
      swell: { stations, blend: "linear" },
      border: { width: 0.003, drop: 0.001 },
      panel: [
        // the upper band stands 4 mm proud over the lower side, a 2 mm chamfer round it,
        // across all three steps
        {
          region: box(-0.02, 0.038, 0.26, 0.08),
          raise: 0.004,
          edge: { chamfer: [0.002, 0.002] },
        },
      ],
    },
  },
  // a seam line and two fasteners stated on the original side face (its place before the band)
  {
    id: "seam",
    kind: "panel_line",
    inputs: ["plate"],
    params: {
      on: ["plate:side_left"],
      points: [
        [W[0] / 2, 0.022, -0.012],
        [W[0] / 2, 0.022, -0.228],
      ],
      width: 0.0008,
      depth: 0.0005,
    },
  },
  ...[
    [0.09, 0.05],
    [0.15, 0.012],
  ].map(([u, v], k) => ({
    id: `bolt${k}`,
    kind: "fastener",
    inputs: [k ? "bolt0" : "seam"],
    params: {
      face: "plate:side_left",
      kind: "socket",
      d: 0.004,
      head_h: 0.0025,
      washer: { d: 0.0075, h: 0.0005 },
      seat: "flush",
      at: [[halfAt(u!), v, -u!]],
    },
  })),
];

// the shoe: a bar slanted 35 degrees in the side view, its width stepping down along its own
// direction (stations counted from its heel)
const T = (35 * Math.PI) / 180;
const D = [Math.cos(T), Math.sin(T)];
const N = [-D[1], D[0]];
const HEEL = [0.01, 0.0];
const at = (s: number, h: number) => [
  HEEL[0]! + D[0]! * s + N[0]! * h,
  HEEL[1]! + D[1]! * s + N[1]! * h,
];
const SHOE = [
  {
    id: "shoe",
    kind: "profile",
    params: {
      plane: "left",
      outline: {
        start: at(0, -0.008),
        segments: [
          { to: at(0.1, -0.008) },
          { to: at(0.1, 0.008) },
          { to: at(0, 0.008) },
        ],
        close: true,
      },
      width: 0.032,
      swell: {
        stations: [
          { at: 0, width: 0.032 },
          { at: 0.05, width: 0.032 },
          { at: 0.05, width: 0.024 },
          { at: 0.1, width: 0.02 },
        ],
        blend: "linear",
        axis: { angle: 35, from: HEEL },
      },
      border: { width: 0.002, drop: 0.001 },
    },
  },
];

const BOX: Record<string, [number[], number[]]> = {
  plate: [
    [-0.022, -0.005, -0.245],
    [0.022, 0.065, 0.005],
  ],
  shoe: [
    [-0.02, -0.012, -0.1],
    [0.02, 0.07, 0.0],
  ],
};

if (label === "compose") {
  for (const sc of SCENES) {
    const tile = async (lab: string) => {
      const png = `${out}/${lab}/${sc}-close.png`;
      if (fs.existsSync(png)) return png;
      // a refused build: its refusal as a tile
      const txt = fs.existsSync(`${out}/${lab}/${sc}.txt`)
        ? fs.readFileSync(`${out}/${lab}/${sc}.txt`, "utf8")
        : "no result";
      const lines = txt
        .split("\n")
        .flatMap((l) => l.match(/.{1,150}/g) ?? [""])
        .slice(0, 18);
      const esc = (s: string) =>
        s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2100" height="${60 + lines.length * 26}"><rect width="100%" height="100%" fill="#fff"/><text x="20" y="36" font-family="monospace" font-size="24" fill="#a00">${lab}: refused</text>${lines.map((l, i) => `<text x="20" y="${70 + i * 26}" font-family="monospace" font-size="18">${esc(l)}</text>`).join("")}</svg>`;
      const f = `${out}/${lab}/${sc}-refused.png`;
      await sharp(Buffer.from(svg)).png().toFile(f);
      return f;
    };
    const rows = [await tile("after"), await tile("before")];
    const meta = await Promise.all(rows.map((f) => sharp(f).metadata()));
    const w = Math.max(...meta.map((m) => m.width!));
    const h = meta.reduce((a, m) => a + m.height!, 0);
    let y = 0;
    const comp = rows.map((f, k) => {
      const o = { input: f, top: y, left: 0 };
      y += meta[k]!.height!;
      return o;
    });
    const f = `${out}/${sc}-after-over-before.png`;
    await sharp({
      create: { width: w, height: h, channels: 3, background: "#ffffff" },
    })
      .composite(comp)
      .png()
      .toFile(f);
    console.log(`sheet ${f}`);
  }
  process.exit(0);
}

const { loadCad } = await import("../../../../../src/core3d/backends/cad.ts");
const { Studio } = await import("../../../../../src/core3d/look/sheet.ts");
const { run } = await import("../P2.26/try.ts");
const cad = await loadCad();
const studio = new Studio();
const dir = `${out}/${label}`;
fs.mkdirSync(dir, { recursive: true });
for (const [name, steps] of [
  ["plate", PLATE],
  ["shoe", SHOE],
] as const) {
  const log: string[] = [];
  const keep = console.log;
  console.log = (...a: unknown[]) => {
    log.push(a.join(" "));
    keep(...a);
  };
  try {
    await run(studio, cad, dir, name, steps as never, {
      views: ["left", "front_left", "back_right"],
      box: BOX[name],
      tile: 700,
    });
  } catch (e) {
    log.push(`error: ${(e as Error).message}`);
    fs.rmSync(`${dir}/${name}-close.png`, { force: true });
  }
  console.log = keep;
  fs.writeFileSync(`${dir}/${name}.txt`, log.join("\n"));
}
await studio.close();
process.exit(0);
