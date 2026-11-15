// P2.32 use run (not product code): the compact weapon's grip restated as one shaped piece with the
// soft tools (a rails body from sections in metres at stations, no guides), placed into the hard
// build at the mesh level.
//
// The rails body is stated in its own frame: z along the grip (from the foot up), x across, y
// fore and aft (0 at the front edge, negative toward the back). Each section is read from the three
// pictures at a station; the stations are side-picture pixels along the grip's front edge. The
// built mesh is moved into the weapon's frame (the side picture's scale and origin) and the hard
// grip's handle triangles are dropped (a polygon in side-picture pixels); the stock's lower arm
// and the foot stay hard.
//
//   node docs/plans/3d-replan/handover/P2.32/grip.ts <out.json>   (the grip alone, its reply)
import fs from "node:fs";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;

type V2 = [number, number];
type RM = {
  positions: Float64Array;
  triangles: Uint32Array;
  region: Uint32Array;
  regions: { name: string; op?: string }[];
  hardEdges: Uint32Array;
};

// the side picture's scale and origin (the tracing state's)
const mpp = 0.0003259452411994785;
const O: V2 = [778, 260];
/** Side picture px to the weapon's frame: X across (given), Y up, Z toward the muzzle. */
const world = (x: number, y: number, X: number): [number, number, number] => [
  X,
  -(y - O[1]) * mpp,
  -(x - O[0]) * mpp,
];

// the grip's frame in side-picture px: Q0 the front edge's foot, a up the front edge, n toward the butt
const Q0: V2 = [842, 668];
const a: V2 = (() => {
  const d: V2 = [765 - 842, 480 - 668];
  const l = Math.hypot(d[0], d[1]);
  return [d[0] / l, d[1] / l];
})();
const n: V2 = [-a[1], a[0]];
/** Picture px of a grip-frame point: s px up the front edge, t px back from it. */
export const gripPx = (s: number, t: number): V2 => [
  Q0[0] + s * a[0] + t * n[0],
  Q0[1] + s * a[1] + t * n[1],
];

/**
 * Sections read at stations (millimetres): s (px up the front edge), B the depth fore and aft from
 * the front edge to the back, W the half width across. Env GRIP_SEC overrides (JSON rows [s, B, W]).
 */
export const STATIONS: [number, number, number][] = JSON.parse(
  process.env.GRIP_SEC ??
    "[[-12,47,14.5],[20,46,14.2],[77,44.7,13.8],[154,39,13.5],[220,30,13.5],[271,23,13.5],[295,20,13.5]]",
);

/** One half section (x >= 0), front centre round to the back centre: a rounded front, flat sides, a fuller rounded back. */
const half = (B: number, W: number) => {
  const p = (name: string, x: number, y: number, fold?: string) => ({
    name,
    x: x / 1000,
    y: y / 1000,
    ...(fold ? { fold } : {}),
  });
  const f = Math.min(5, B * 0.18);
  const r = Math.min(8, B * 0.28);
  return [
    p("front", 0, 0),
    p("front_r", 0.55 * W, -0.5, "soft"),
    p("front_s", 0.9 * W, -0.45 * f, "soft"),
    p("side_f", W, -f, "soft"),
    p("side_b", W, -B + r, "soft"),
    p("back_s", 0.86 * W, -B + 0.38 * r, "soft"),
    p("back_r", 0.5 * W, -B + 0.06 * r, "soft"),
    p("back", 0, -B),
  ];
};

/** The rubber panel on the grip's side, a closed line in the grip's frame (s px, t px), read from the side picture. */
export const PANEL: V2[] = JSON.parse(
  process.env.GRIP_PANEL ?? "[[25,17],[25,62],[120,64],[235,54],[235,17]]",
);

export const gripSpec = () => {
  const z = (s: number) => s * mpp;
  const sections = STATIONS.map(([s, B, W]) => ({
    at: z(s),
    unit: "m",
    points: half(B, W),
  }));
  return {
    bodies: [
      {
        name: "grip",
        kind: "rails",
        spec: {
          rails: [],
          sections,
          material: "plate",
          paint: [
            // the stitched band down the grip's rounded back
            { material: "lining", from: "side_b", to: "back" },
            // the rubber panel on each side (a closed line seen from the side, mirrored)
            {
              material: "rubber",
              inside: {
                view: "left",
                points: PANEL.map(([s, t]) => [z(s), -t * mpp]),
              },
            },
          ],
          ends: { front: { kind: "flat" }, rear: { kind: "flat" } },
        },
      },
    ],
    join: false,
    compare: "none",
  };
};

export async function buildGrip(): Promise<{ mesh: RM; report: string[] }> {
  const { buildCraft } = await import(S("soft/craft.ts"));
  const { MeshKernel } = await import(S("kernel/mesh/index.ts"));
  const { createDoc } = await import(S("doc/index.ts"));
  const { refsOf } = await import(S("ref/refset.ts"));
  const k = await MeshKernel.load();
  const refs = refsOf(createDoc({ name: "grip" }).doc);
  const g = buildCraft("grip", gripSpec() as never, { refs, kernel: k });
  const m = g.mesh as RM;
  // into the weapon's frame: local (x, y, z) -> picture (s = z / mpp, t = -y / mpp), X = -x (the
  // local frame's turn into the weapon's is a reflection; X = -x keeps the winding)
  const P = new Float64Array(m.positions.length);
  for (let v = 0; v < m.positions.length; v += 3) {
    const x = m.positions[v]!,
      y = m.positions[v + 1]!,
      zz = m.positions[v + 2]!;
    const [px, py] = gripPx(zz / mpp, -y / mpp);
    const w = world(px, py, -x);
    P[v] = w[0];
    P[v + 1] = w[1];
    P[v + 2] = w[2];
  }
  return {
    mesh: { ...m, positions: P, hardEdges: m.hardEdges ?? new Uint32Array() },
    report: g.report as string[],
  };
}

/** The handle of the hard grip, in side-picture px: its triangles inside are dropped. */
export const HANDLE: V2[] = JSON.parse(
  process.env.GRIP_CUT ??
    "[[758,392],[818,386],[890,466],[946,536],[930,600],[905,660],[880,700],[835,700],[770,440]]",
);
const inPoly = (p: V2, poly: V2[]) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!,
      [xj, yj] = poly[j]!;
    if (
      yi > p[1] !== yj > p[1] &&
      p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi
    )
      c = !c;
  }
  return c;
};

/**
 * The weapon mesh with the hard handle's triangles dropped (those of `drop` bodies whose centre
 * lies inside HANDLE seen from the side) and the grip appended (its own vertices and regions).
 */
export function splice(
  w: RM,
  grip: RM,
  bodyOfTri: (t: number) => string,
  drop: Set<string>,
): { mesh: RM; dropped: number } {
  const tris: number[] = [],
    reg: number[] = [];
  let dropped = 0;
  // the selector (a feature of the hard grip) is kept and moved in across by the difference
  // between the hard grip's panel floor and the soft grip's side (GRIP_KEEP ops, GRIP_SHIFT mm)
  const keep = new Set(
    (process.env.GRIP_KEEP ?? "p_selector").split(",").filter(Boolean),
  );
  const shift = Number(process.env.GRIP_SHIFT ?? 3.9) / 1000;
  const moved = new Set<number>();
  const W = new Float64Array(w.positions);
  for (let t = 0; t < w.region.length; t++) {
    if (keep.has(w.regions[w.region[t]!]!.name.split(":")[0]!)) {
      for (let k = 0; k < 3; k++) {
        const v = w.triangles[t * 3 + k]!;
        if (moved.has(v)) continue;
        moved.add(v);
        const X = W[v * 3]!;
        if (Math.abs(X) > 0.009) W[v * 3] = X - Math.sign(X) * shift;
      }
      tris.push(
        w.triangles[t * 3]!,
        w.triangles[t * 3 + 1]!,
        w.triangles[t * 3 + 2]!,
      );
      reg.push(w.region[t]!);
      continue;
    }
    if (drop.has(bodyOfTri(t))) {
      let cx = 0,
        cy = 0;
      for (let k = 0; k < 3; k++) {
        const v = w.triangles[t * 3 + k]! * 3;
        cx += w.positions[v + 2]!;
        cy += w.positions[v + 1]!;
      }
      const p: V2 = [O[0] - cx / 3 / mpp, O[1] - cy / 3 / mpp];
      if (inPoly(p, HANDLE)) {
        dropped++;
        continue;
      }
    }
    tris.push(
      w.triangles[t * 3]!,
      w.triangles[t * 3 + 1]!,
      w.triangles[t * 3 + 2]!,
    );
    reg.push(w.region[t]!);
  }
  const nv = w.positions.length / 3;
  const nr = w.regions.length;
  const positions = new Float64Array(
    w.positions.length + grip.positions.length,
  );
  positions.set(W);
  positions.set(grip.positions, w.positions.length);
  for (let i = 0; i < grip.triangles.length; i++)
    tris.push(grip.triangles[i]! + nv);
  for (let i = 0; i < grip.region.length; i++) reg.push(grip.region[i]! + nr);
  const he = new Uint32Array(w.hardEdges.length + grip.hardEdges.length);
  he.set(w.hardEdges);
  for (let i = 0; i < grip.hardEdges.length; i++)
    he[w.hardEdges.length + i] = grip.hardEdges[i]! + nv;
  return {
    mesh: {
      positions,
      triangles: new Uint32Array(tris),
      region: new Uint32Array(reg),
      regions: [...w.regions, ...grip.regions],
      hardEdges: he,
    },
    dropped,
  };
}

if (/grip\.ts$/.test(process.argv[1] ?? "")) {
  const t = performance.now();
  const g = await buildGrip();
  const s = ((performance.now() - t) / 1000).toFixed(1);
  console.log(
    `grip: ${g.mesh.region.length} triangles, ${g.mesh.regions.length} regions, ${s} s`,
  );
  for (const l of g.report) console.log(`  ${l.slice(0, 500)}`);
  console.log(
    [...new Set(g.mesh.regions.map((r) => r.name))].join(" ").slice(0, 3000),
  );
  if (process.argv[2])
    fs.writeFileSync(
      process.argv[2],
      JSON.stringify({
        positions: [...g.mesh.positions],
        triangles: [...g.mesh.triangles],
        region: [...g.mesh.region],
        regions: g.mesh.regions,
      }),
    );
}
