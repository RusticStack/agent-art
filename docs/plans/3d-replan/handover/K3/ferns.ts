// K3: giant_fern and small_fern. Each frond is a rails body in its own frame (length along z, up
// y, across x; mirrored half sections: a raised midrib and a drooping edge), its width stepping in
// and out along its length (the pinnae), its spine arching up and over (the centre's y per
// station). Each frond is then turned round the crown to its own azimuth (a rotation, as an
// instance is placed) and the fronds are laid side by side.
//   node docs/plans/3d-replan/handover/K3/ferns.ts giant|small
import * as L from "./lib.ts";

type Frond = {
  len: number;
  w: number;
  rise: number;
  drop: number;
  az: number;
  tilt: number;
  seed: number;
  st: number;
};

function frondBody(name: string, f: Frond) {
  const rnd = L.rng(f.seed);
  const secs = [];
  for (let i = 0; i <= f.st; i++) {
    const t = i / f.st;
    const z = 0.04 + f.len * t;
    // the spine: up steeply, over the top, down toward the tip
    const y =
      f.rise * Math.sin(Math.min(1, t * 1.4) * Math.PI * 0.5) -
      f.drop * Math.pow(t, 2.4);
    // the blade: widest at a third, a point at the tip; every other station a notch between pinnae
    const env =
      Math.sin(Math.PI * Math.min(1, Math.pow(t, 0.75))) *
      (t < 0.1 ? t / 0.1 : 1);
    const notch = i % 2 === 1 && i < f.st - 1 ? 0.45 : 1;
    const w = Math.max(0.012, f.w * env * notch * (0.92 + 0.16 * rnd()));
    const th = 0.012 + 0.01 * (1 - t);
    secs.push({
      at: +z.toFixed(4),
      unit: "m",
      points: [
        { name: "rib", x: 0, y: +(y + th).toFixed(4) },
        {
          name: "edge",
          x: +w.toFixed(4),
          y: +(y - 0.15 * w + 0.006).toFixed(4),
        },
        {
          name: "edge_b",
          x: +w.toFixed(4),
          y: +(y - 0.15 * w - 0.006).toFixed(4),
        },
        { name: "under", x: 0, y: +(y - th - 0.05 * w).toFixed(4) },
      ],
    });
  }
  return {
    name,
    kind: "rails",
    spec: { rails: [], sections: secs, material: "fern_fronds", split: "fold" },
  };
}

/** The frond's frame (x across, y up, z out) turned to the build frame (z up) at azimuth `az`, tilted out. */
function place(m: L.RM, az: number, tilt: number): L.RM {
  const P = new Float64Array(m.positions.length);
  const c = Math.cos(az),
    s = Math.sin(az),
    ct = Math.cos(tilt),
    st = Math.sin(tilt);
  for (let i = 0; i < P.length; i += 3) {
    const x = m.positions[i]!,
      y0 = m.positions[i + 1]!,
      z0 = m.positions[i + 2]!;
    // a lean outward about x (y up toward z out), a rotation
    const y = y0 * ct - z0 * st,
      z = y0 * st + z0 * ct;
    P[i] = z * c - x * s;
    P[i + 1] = z * s + x * c;
    P[i + 2] = y;
  }
  return { ...m, positions: P };
}

const kind = process.argv[2] ?? "giant";
const G = kind === "giant";
const rnd = L.rng(G ? 501 : 502);
const fronds: L.RM[] = [];
const NF = G ? 6 : 5;
for (let i = 0; i < NF; i++) {
  const f: Frond = G
    ? {
        len: 1.3 + 0.3 * rnd(),
        w: 0.22 + 0.05 * rnd(),
        rise: 1.35 + 0.3 * rnd(),
        drop: 0.75 + 0.3 * rnd(),
        az: (i / NF) * Math.PI * 2 + 0.3 * rnd(),
        tilt: 0.12 + 0.12 * rnd(),
        seed: 600 + i,
        st: 10,
      }
    : {
        len: 0.32 + 0.12 * rnd(),
        w: 0.06 + 0.02 * rnd(),
        rise: 0.24 + 0.14 * rnd(),
        drop: 0.12 + 0.1 * rnd(),
        az: (i / NF) * Math.PI * 2 + 0.4 * rnd(),
        tilt: 0.1 * rnd(),
        seed: 700 + i,
        st: 6,
      };
  const c = L.craft(`frond${i + 1}`, [frondBody(`frond${i + 1}`, f)], {
    turn: false,
  });
  fronds.push(L.yUp(place(c.mesh, f.az, f.tilt)));
}
// the crown: a low mound the fronds rise from
const crown = L.craft("crown", [
  L.blob({
    name: "crown",
    c: [0, 0, G ? 0.05 : 0.02],
    rx: G ? 0.2 : 0.06,
    ry: G ? 0.18 : 0.05,
    h: G ? 0.3 : 0.1,
    n: 6,
    profile: [
      [-0.5, 0.8],
      [0, 1],
      [0.5, 0.4],
    ],
    seed: 9,
    material: "fern_fronds",
  }),
]).mesh;
const mesh = L.concat([crown, ...fronds]);
const name = G ? "giant_fern" : "small_fern";

// L.make builds from statements; here the fronds are already built, so the same steps by hand
import path from "node:path";
const lg = L.log(path.join(L.OUT, "work", `${name}.log`));
lg.say(
  `${name}: ${L.tris(mesh)} triangles, box ${L.box(mesh).size.join(" x ")} m, fronds ${fronds.map((m) => (m.check?.ok ? "valid" : m.check?.message)).join(", ")}`,
);
const bodies = [...new Set(mesh.regions.map((r) => r.op))];
const s = L.surface(name, {
  mesh,
  materials: {
    fern_fronds: { colour: "#4a8a2a", roughness: 0.7, metallic: 0 },
  },
  assign: [{ id: "fern_fronds", material: "fern_fronds", body: bodies }],
  layers: [
    // darker near the crown, fresh and light toward the tips
    {
      id: "base_dark",
      kind: "fill",
      mask: { near: { point: [0, 0.1, 0], radius: G ? 0.55 : 0.15 } },
      colour: "#2f5a1e",
      opacity: 0.8,
    },
    {
      id: "tips",
      kind: "fill",
      mask: {
        near: { point: [0, 0.1, 0], radius: G ? 1.1 : 0.32 },
        invert: true,
      },
      colour: "#7aad3e",
      opacity: 0.55,
    },
    {
      id: "unders",
      kind: "fill",
      mask: {
        outline: {
          loop: [
            [-5, -5],
            [5, -5],
            [5, 5],
            [-5, 5],
          ],
          view: "bottom",
        },
      },
      colour: "#3a6a24",
      opacity: 0.6,
    },
  ],
  size: 1024,
  rays: Number(process.env.RAYS ?? 16),
  shading: { default: "smooth", crease_deg: 60 },
});
for (const l of s.r.reply.split("\n").slice(0, 16))
  lg.say(`  ${l.slice(0, 300)}`);
const file = path.join(L.KIT, `${name}.glb`);
const e = L.exportGlb(file, mesh, s.r, { name: "fern_fronds" });
lg.say(`  ${e.out.reply.split("\n").join("\n  ")}`);
L.deliver(name, {
  file: `kit/${name}.glb`,
  mb: +e.mb.toFixed(2),
  tris: L.tris(mesh),
  size: L.box(mesh).size,
});
const S = G ? 1 : 0.3;
await L.sheetOf(
  file,
  path.join(L.SHEETS, `${name}-${process.env.ROUND ?? "r1"}.png`),
  [
    { az: 30, el: 12, name: "az30" },
    { az: 160, el: 30, name: "az160" },
    { az: 0, el: 85, name: "from above" },
  ],
  [
    {
      name: "crown and frond roots",
      box: [
        [-0.5 * S, 0, -0.5 * S],
        [0.5 * S, 1 * S, 0.5 * S],
      ],
      az: 70,
      el: 20,
    },
    {
      name: "frond tips",
      box: [
        [0.4 * S, 0, -1.3 * S],
        [1.3 * S, 1.6 * S, 0],
      ],
      az: 120,
      el: 15,
    },
    {
      name: "eye height",
      box: [
        [-1.3 * S, 0, -1.3 * S],
        [1.3 * S, 1.8 * S, 1.3 * S],
      ],
      az: 250,
      el: 5,
    },
  ],
  3,
);
lg.save();
await L.closeStudio();
process.exit(0);
