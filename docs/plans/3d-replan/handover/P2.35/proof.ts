// P2.35 generated proof: one plate stated with the shaped statements (a width that tapers along
// the body, zones raised and sunk with stated edges, a border, an opening, two fasteners) beside
// the same plate as a one-width profile. Clay sheets from the side, above and two obliques,
// stacked new over old; triangles and seconds printed.
//   node docs/plans/3d-replan/handover/P2.35/proof.ts <out dir>
import fs from "node:fs";
import sharp from "sharp";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { run } from "../P2.26/try.ts";

const out = process.argv[2] ?? "C:/dev-overflow/claude-tmp/P2.35/evidence";
const box = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
// the plate in the left plane: u 0 to 0.3 m along the body (world -z), v up
const OUTLINE = {
  start: [0, 0.008],
  segments: [
    { to: [0.02, 0], name: "toe" },
    { to: [0.3, 0], name: "low" },
    { to: [0.3, 0.042], name: "rear" },
    { to: [0.26, 0.06], name: "back" },
    { to: [0.0, 0.06], name: "top" },
    { to: [0, 0.008], name: "front" },
  ],
  close: true,
};
const HOLE = box(0.15, 0.014, 0.22, 0.034);
const W0 = 0.026;
const W1 = 0.0176;
const half = (u: number) => (W0 + ((W1 - W0) * u) / 0.3) / 2;
const bolts = (id: string, host: string, shaped: boolean) =>
  [
    [0.06, 0.02],
    [0.27, 0.018],
  ].map(([u, v], k) => ({
    id: `${id}${k}`,
    kind: "fastener",
    inputs: [k ? `${id}0` : host],
    params: {
      face: `${host}:side_left`,
      kind: "socket",
      d: 0.004,
      head_h: 0.0025,
      washer: { d: 0.0075, h: 0.0005 },
      seat: "flush",
      at: [[shaped ? half(u!) : W0 / 2, v, -u!]],
    },
  }));
const BORDER = {
  width: 0.003,
  drop: 0.001,
  stretches: [{ sides: ["low"], width: 0.006 }],
};
const NEW = [
  {
    id: "plate",
    kind: "profile",
    params: {
      plane: "left",
      outline: OUTLINE,
      width: W0,
      swell: {
        stations: [
          { at: 0, width: W0 },
          { at: 0.3, width: W1 },
        ],
        blend: "linear",
      },
      border: BORDER,
      holes: [HOLE],
      panel: [
        // the upper band overhangs the lower side: 1.5 mm proud, a sharp (shadowed) step
        {
          region: box(0.06, 0.044, 0.32, 0.08),
          raise: 0.0015,
        },
        // the stepped deck at the front: the top sits 2 mm back behind a chamfered step
        {
          region: box(-0.02, 0.05, 0.06, 0.08),
          depth: 0.002,
          edge: { chamfer: [0.0015, 0.001] },
        },
        // the lower run falls further: a second drop of 1 mm with a broad bevel over 5 mm
        {
          region: {
            below: [
              [0.02, 0.007],
              [0.3, 0.007],
            ],
          },
          depth: 0.001,
          edge: { chamfer: [0.005, 0.001] },
        },
      ],
    },
  },
  ...bolts("bolt", "plate", true),
];
const OLD = [
  {
    id: "plate",
    kind: "profile",
    params: {
      plane: "left",
      outline: OUTLINE,
      width: W0,
      border: BORDER,
      holes: [HOLE],
    },
  },
  ...bolts("bolt", "plate", false),
];

const cad = await loadCad();
const studio = new Studio();
const views = ["left", "top", "front_left", "back_right"];
const box3: [number[], number[]] = [
  [-0.02, -0.005, -0.305],
  [0.02, 0.065, 0.005],
];
fs.mkdirSync(out, { recursive: true });
const rows: string[] = [];
for (const [name, steps] of [
  ["shaped", NEW],
  ["one-width", OLD],
] as const) {
  const r = await run(studio, cad, out, name, steps as never, {
    views,
    box: box3,
    tile: 700,
  });
  const m = JSON.parse(fs.readFileSync(`${out}/${name}.json`, "utf8"));
  const tris = (m.triangles?.length ?? 0) / 3;
  console.log(
    `${name}: ${r.seconds.toFixed(2)} s, ${r.faces} faces, ${tris} triangles`,
  );
  rows.push(`${out}/${name}-close.png`);
}
const imgs = await Promise.all(rows.map((f) => sharp(f).metadata()));
const W = Math.max(...imgs.map((i) => i.width!));
const H = imgs.reduce((a, i) => a + i.height!, 0);
let y = 0;
const comp = rows.map((f, k) => {
  const o = { input: f, top: y, left: 0 };
  y += imgs[k]!.height!;
  return o;
});
await sharp({
  create: { width: W, height: H, channels: 3, background: "#ffffff" },
})
  .composite(comp)
  .png()
  .toFile(`${out}/plate-shaped-over-one-width.png`);
console.log(`sheet ${out}/plate-shaped-over-one-width.png`);
await studio.close();
process.exit(0);
