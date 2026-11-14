// Public proof for P3.2b (no private picture): a generated craft of skins rendered through a known
// perspective camera, its parts masked from that render; then the same route as on a picture:
// camera from part pairs with a coarse box model (the trace tool's camera op), bodies with wrong
// proportions fitted to the part outlines through that camera, compare per part.
//   node docs/plans/3d-replan/handover/P3.2b/public-proof.ts <out dir>
// Then: node docs/plans/3d-replan/handover/P3.2b/craft.ts <out dir>/rebuild.config.json fit compare facet sheets
import fs from "node:fs";
import path from "node:path";
import { buildSkin, type SkinSpec } from "../../../../../src/core3d/soft/skin.ts";
import { encodePng } from "../../../../../src/core3d/backends/picture.ts";
import {
  apart,
  lookCamera,
  meshCentre,
  type CamParams,
} from "../../../../../src/core3d/ref/camera.ts";
import { groupRender } from "../../../../../src/core3d/ref/campairs.ts";
import { run } from "../../../../../src/core3d/ref/trace.ts";

const out = path.resolve(process.argv[2] ?? "evidence/P3.2b/public");
fs.mkdirSync(out, { recursive: true });
const W = 1200;
const H = 700;
const TRUTH: CamParams = { az: 38, el: 22, roll: -4, distance: 26, fov: 32, sx: 20, sy: -15 };

const profiles: Record<string, [number, number, string][]> = {
  hull: [
    [0.2, 0.5, "deck_left"],
    [0.5, 0.05, "chine_left"],
    [0.3, -0.5, "keel_left"],
    [-0.3, -0.5, "keel_right"],
    [-0.5, 0.05, "chine_right"],
    [-0.2, 0.5, "deck_right"],
  ],
  hump: [
    [0.25, 0.5, "top_left"],
    [0.5, -0.5, "foot_left"],
    [-0.5, -0.5, "foot_right"],
    [-0.25, 0.5, "top_right"],
  ],
  pod: [
    [0.3, 0.5, "top_left"],
    [0.5, 0.0, "chine_left"],
    [0.3, -0.5, "keel_left"],
    [-0.3, -0.5, "keel_right"],
    [-0.5, 0.0, "chine_right"],
    [-0.3, 0.5, "top_right"],
  ],
};
const sec = (name: string, at: number, profile: string, w: number, h: number, up = 0) => ({
  name,
  at,
  profile,
  w,
  h,
  ...(up ? { offset: [0, up] } : {}),
});

/** The craft: bodies as the craft config states them (profiles expanded by craft.ts). */
function bodies(k: number[]): { name: string; skin: Record<string, unknown>; mirror?: string }[] {
  // k scales: hull w, hull h, canopy z, pod x, pod length, tail y (1 = truth)
  return [
    {
      name: "hull",
      skin: {
        spine: { start: [0, 0, -8], dir: [0, 0, 1], length: 14 },
        sections: [
          sec("rear", 0, "hull", 2.6 * k[0], 1.5 * k[1], 0.2),
          sec("mid", 7, "hull", 3.0 * k[0], 1.6 * k[1], 0.2),
          sec("fore", 14, "hull", 1.6 * k[0], 0.8 * k[1]),
        ],
        ends: { end: { kind: "point", length: 4 } },
      },
    },
    {
      name: "canopy",
      skin: {
        spine: { start: [0, 1.25, -3 * k[2]], dir: [0, 0, 1], length: 3.5 },
        sections: [sec("back", 0, "hump", 1.2, 0.7), sec("front", 3.5, "hump", 0.9, 0.4, -0.15)],
        ends: { end: { kind: "point", length: 1.2 } },
      },
    },
    {
      name: "pod",
      mirror: "pod_r",
      skin: {
        spine: { start: [4.2 * k[3], -0.1, -6], dir: [0, 0, 1], length: 7 * k[4] },
        sections: [
          sec("rear", 0, "pod", 1.2, 1.1),
          sec("front", 7 * k[4], "pod", 1.4, 1.2),
        ],
      },
    },
    {
      name: "arm",
      mirror: "arm_r",
      skin: {
        spine: { start: [1.2, 0, -3], dir: [1, 0, 0], length: 2.6 * k[3] },
        sections: [
          { name: "root", at: 0, w: 3.5, h: 0.35 },
          { name: "outer", at: 2.6 * k[3], w: 2.5, h: 0.3, offset: [0.4, 0] },
        ],
      },
    },
    {
      name: "tail",
      skin: {
        spine: { start: [0, 1.4 * k[5], -8.5], dir: [0, 0, 1], length: 3 },
        sections: [sec("back", 0, "hump", 1.8, 1.4), sec("front", 3, "hump", 1.5, 1.0, -0.2)],
      },
    },
  ];
}

function expand(b: { skin: Record<string, unknown> }): SkinSpec {
  const s = JSON.parse(JSON.stringify(b.skin));
  for (const x of s.sections) {
    const pr = profiles[x.profile];
    if (!pr) continue;
    x.shape = "polygon";
    x.points = pr.map(([u, v, n]) => ({ at: [u * x.w, v * x.h], name: n }));
    delete x.profile;
    delete x.w;
    delete x.h;
  }
  return { ...s, detail: 0.15 };
}

// ---------------------------------------------------------------- the truth, rendered
const truth = bodies([1, 1, 1, 1, 1, 1]);
const pos: number[] = [];
const idx: number[] = [];
const part: number[] = [];
const partNames: string[] = [];
for (const b of truth) {
  const m = buildSkin(b.name, expand(b)).mesh;
  for (const mirror of b.mirror ? [false, true] : [false]) {
    const k = partNames.length;
    partNames.push(mirror ? b.mirror! : b.name);
    const o = pos.length / 3;
    for (let i = 0; i < m.positions.length; i += 3)
      pos.push(mirror ? -m.positions[i] : m.positions[i], m.positions[i + 1], m.positions[i + 2]);
    for (let t = 0; t < m.triangles.length; t += 3) {
      if (mirror) idx.push(m.triangles[t] + o, m.triangles[t + 2] + o, m.triangles[t + 1] + o);
      else idx.push(m.triangles[t] + o, m.triangles[t + 1] + o, m.triangles[t + 2] + o);
      part.push(k);
    }
  }
}
const mesh = { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
const { centre } = meshCentre(mesh);
const ids = groupRender(mesh, Int32Array.from(part), TRUTH, centre, W, H).ids;
const tones = [200, 120, 170, 170, 140, 140, 220];
const rgb = new Uint8Array(W * H * 3);
for (let i = 0; i < W * H; i++) rgb.fill(ids[i] >= 0 ? tones[ids[i]] : 35, 3 * i, 3 * i + 3);
const pic = path.join(out, "picture.png");
fs.writeFileSync(pic, await encodePng({ width: W, height: H, channels: 3, data: rgb }));
const maskFile = (name: string, keep: (v: number) => boolean) => {
  const f = path.join(out, `mask-${name}.png`);
  const a = Uint8Array.from(ids, (v) => (keep(v) ? 255 : 0));
  return encodePng({ width: W, height: H, channels: 1, data: a }).then((b) => {
    fs.writeFileSync(f, b);
    return f;
  });
};

// ---------------------------------------------------------------- tracing state with masks
const state = path.join(out, "state.json");
for (const f of [state, path.join(out, "state.asset.json")]) if (fs.existsSync(f)) fs.rmSync(f);
let r = await run(state, { op: "open", picture: pic.replace(/\\/g, "/"), view: "perspective" });
if (!r.ok) throw new Error(JSON.stringify(r));
const st = JSON.parse(fs.readFileSync(state, "utf8"));
st.masks = [
  { name: "craft", png: await maskFile("craft", (v) => v >= 0), made_by: "render", kind: "cutout" },
];
for (const n of ["canopy", "pod", "pod_r", "tail"]) {
  const k = partNames.indexOf(n);
  st.masks.push({ name: n, png: await maskFile(n, (v) => v === k), made_by: "render", kind: "part" });
}
fs.writeFileSync(state, JSON.stringify(st));

// ---------------------------------------------------------------- coarse model and the camera from pairs
// boxes of about the right proportion, each 10 to 20 % off
const box = (name: string, c: number[], s: number[]) => ({
  name,
  skin: {
    spine: { start: [c[0], c[1], c[2] - s[2] / 2], dir: [0, 0, 1], length: s[2] },
    sections: [
      { at: 0, w: s[0], h: s[1] },
      { at: s[2], w: s[0], h: s[1] },
    ],
  },
});
const coarse = {
  out: path.join(out, "coarse"),
  detail: 0.3,
  bodies: [
    { ...box("hull", [0, 0.1, -0.5], [3.3, 1.4, 17]) },
    { ...box("canopy", [0, 1.4, -0.8], [1.0, 0.7, 4.2]) },
    { ...box("pod", [4.6, -0.1, -2.8], [1.5, 1.3, 6.2]), mirror: "pod_r" },
    { ...box("tail", [0, 1.6, -7.2], [1.5, 1.3, 2.6]) },
  ],
  landmarks: [],
};
fs.writeFileSync(path.join(out, "coarse.config.json"), JSON.stringify(coarse, null, 1));
console.log(`truth camera: ${JSON.stringify(TRUTH)}`);
console.log(`picture ${pic}; state ${state}`);
// the rebuild: the truth's bodies with wrong proportions, fitted to the part outlines
const wrong = bodies([1.15, 0.85, 1.25, 1.12, 0.85, 1.2]);
const rebuild = {
  out: path.join(out, "rebuild"),
  detail: 0.15,
  state,
  profiles,
  bodies: wrong,
  parts: [
    { name: "canopy", picture: "canopy", model: "canopy" },
    { name: "pod", picture: "pod", model: "pod" },
    { name: "pod_r", picture: "pod_r", model: "pod_r" },
    { name: "tail", picture: "tail", model: "tail" },
    {
      name: "hull",
      picture: { rest_of: "craft", minus: ["canopy", "pod", "pod_r", "tail"] },
      model: ["hull", "arm", "arm_r"],
    },
  ],
  fit: [
    { body: "hull", parts: ["hull"], what: ["size"], iters: 60 },
    { body: "pod", parts: ["pod", "pod_r"], what: ["size", "position"], iters: 60 },
    { body: "canopy", parts: ["canopy"], what: ["position"], iters: 40 },
    { body: "tail", parts: ["tail"], what: ["position"], iters: 40 },
  ],
  facet: { size: 0.6 },
  close: ["canopy", "pod", "hull"],
};
fs.writeFileSync(path.join(out, "rebuild.config.json"), JSON.stringify(rebuild, null, 1));

const camArg = process.argv.find((a) => a.startsWith("--camera"));
if (camArg) {
  const meshFile = camArg.includes("=") ? camArg.slice(9) : path.join(out, "coarse", "parts.json");
  // the coarse parts mesh must exist: craft.ts <out>/coarse.config.json build
  const t = Date.now();
  r = await run(state, {
    op: "camera",
    mesh: meshFile.replace(/\\/g, "/"),
    mask: "craft",
    fov: [20, 70],
    pairs: [
      { picture: "canopy", model: "canopy" },
      { picture: "pod", model: "pod" },
      { picture: "pod_r", model: "pod_r" },
      { picture: "tail", model: "tail" },
    ],
  });
  if (!r.ok) throw new Error(JSON.stringify(r));
  const a = r.angles_deg as { az: number; el: number; roll: number; fov: number };
  const got = { ...TRUTH, az: a.az, el: a.el };
  console.log(
    `camera from pairs (${Date.now() - t} ms): az ${a.az} el ${a.el} roll ${a.roll} fov ${a.fov}, ${apart(got, TRUTH).toFixed(2)} deg from the truth; distance ${r.distance_m} m to the coarse model's centre; overlap ${r.overlap}; pairs ${JSON.stringify(r.pairs)}; ${r.disagree ?? "no pair disagrees"}`,
  );
  // the truth camera in the look form, for the rebuild's compare against the true camera
  const look = lookCamera(TRUTH, mesh, W, H);
  const fitted = (r.camera as { position: number[] }).position;
  console.log(
    `camera position ${fitted.map((v) => v.toFixed(2)).join(", ")} m; truth ${look.position.map((v) => v.toFixed(2)).join(", ")} m; off by ${Math.hypot(...fitted.map((v, i) => v - look.position[i])).toFixed(2)} m of ${Math.hypot(...look.position.map((v, i) => v - look.target[i])).toFixed(2)} m`,
  );
}
