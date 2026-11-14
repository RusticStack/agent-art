// Build script for P3.2h (not product code): bodies through the lifted points and lines of a
// tracing state, joined, faceted and shown on look sheets beside and over the picture.
//   node docs/plans/3d-replan/handover/P3.2h/build.ts <state.json> <out dir> [sheets]
// Every body is made from lifted names; the only statements are the rules written beside them.
import fs from "node:fs";
import path from "node:path";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import type { SkinSpec } from "../../../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../../../src/core3d/soft/join.ts";
import type { SoftBody } from "../../../../../src/core3d/soft/types.ts";

type V3 = [number, number, number];
const [stateFile, out, ...steps] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const st = JSON.parse(fs.readFileSync(stateFile, "utf8")) as {
  picture: string;
  height: number;
  doc: string;
};
const lifted = JSON.parse(
  fs.readFileSync(stateFile.replace(/\.json$/, "-lifted.json"), "utf8"),
) as { points: Record<string, V3>; lines: Record<string, V3[]> };
const P = (n: string): V3 => {
  const p = lifted.points[n];
  if (!p) throw new Error(`no lifted point ${n}`);
  return p;
};
const k = await MeshKernel.load();
const log = (s: string) => console.log(s);

// ---- statements (each one a rule, no coordinates)
// S1 the hull's top centre line runs nose, spine marks, canopy front and rear, back top.
const spine = [
  "nose",
  "spine_a",
  "spine_b",
  "canopy_front",
  "canopy_rear",
  "back_top",
].map(P);
// S2 the hull chine: the lifted line pair, then near-only chine marks (held at the chine's height),
//    then the wing root's trailing point (the chine runs into the wing root).
const chine = [
  ...lifted.lines.chine,
  P("ch4_l"),
  P("ch5_l"),
  P("root_te_l"),
].sort((a, b) => b[2] - a[2]);
// S3 canopy: ridge on the centre plane; waist on the near side at the canopy front's height.
const ridge = ["canopy_front", "canopy_top", "canopy_rear"].map(P);
// S3b the glazing ends in points at its front and rear (the waist meets the ridge there).
const waist = ["cw1_l", "cw2_l", "cw3_l"].map(P);
// S4 wing plate: on the plane through its four lifted points; its rear outer corner is the pod's
//    rear top point dropped onto that plane.
const plane = (() => {
  const a = P("root_le_l"),
    b = P("wle_pod"),
    c = P("root_te_l");
  const u = b.map((x, i) => x - a[i]),
    v = c.map((x, i) => x - a[i]);
  const n: V3 = [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  const l = Math.hypot(...n);
  return { a, n: n.map((x) => x / l) as V3 };
})();
const drop = (p: V3): V3 => {
  const d = p.reduce((s, x, i) => s + (x - plane.a[i]) * plane.n[i], 0);
  return p.map((x, i) => x - d * plane.n[i]) as V3;
};
// S4b the plate runs into the pod: its outer corners are the centres of the pod's front and rear
//     corners dropped onto the plate's plane (so plate and pod overlap without a weld).
const centre = (ns: string[]): V3 =>
  [0, 1, 2].map((i) => ns.reduce((s, n) => s + P(n)[i], 0) / ns.length) as V3;
// the pod's centre line at a station z, between its front and rear corner centres
const podAt = (z: number): V3 => {
  const f = centre(["pfi", "pfk", "pfo_l", "pfb_l"]),
    r = centre(["prear", "pro_l", "prb_l", "prin_l"]);
  const t = (z - f[2]) / (r[2] - f[2]);
  return f.map((x, i) => x + (r[i] - x) * t) as V3;
};
const wingOutline = [
  P("root_le_l"),
  P("wle_pod"),
  drop(podAt(P("wle_pod")[2])),
  drop(centre(["prear", "pro_l", "prb_l", "prin_l"])),
  P("root_te_l"),
];
if ((process.env.REV ?? "1") === "1") wingOutline.reverse();
// work round: the plate refuses a four-corner outline (self-intersection at a corner); the same outline
// with points every DENSE metres along its edges.
const dense = Number(process.env.DENSE ?? 1);
const wingPlate: V3[] = dense
  ? wingOutline.flatMap((a, i) => {
      const b = wingOutline[(i + 1) % wingOutline.length];
      const n = Math.max(
        1,
        Math.ceil(Math.hypot(...b.map((x, j) => x - a[j])) / dense),
      );
      return Array.from(
        { length: n },
        (_, t) => a.map((x, j) => x + ((b[j] - x) * t) / n) as V3,
      );
    })
  : wingOutline;

// S5 hull keel on the centre plane: from the nose tip straight back and down to the wing root's
//    leading height at the root's station (0.3 m under the chine where the chine starts), then level to the back (the bottom is not seen).
const c0 = lifted.lines.chine[0];
const keel: V3[] = [
  [0, c0[1] - 0.3, c0[2]],
  [0, P("root_le_l")[1], P("root_le_l")[2]],
  [0, P("root_le_l")[1], P("back_top")[2]],
];
const lines: Record<string, V3[]> = { spine, chine, ridge, waist, keel };
const bodies: {
  name: string;
  body: SoftBody;
  mirror?: boolean;
  into?: string;
  weld?: number;
}[] = [];
const tryBuild = (
  name: string,
  spec: SkinSpec,
  extra: Partial<(typeof bodies)[0]> = {},
) => {
  try {
    const body = buildSkin(name, spec);
    log(
      `${name}: ${body.mesh.triangles.length / 3} tris; ${body.report.slice(0, 6).join(" | ")}`,
    );
    bodies.push({ name, body, ...extra });
  } catch (e) {
    log(
      `${name} REFUSED: ${(e as Error).message.split("\n").slice(0, 3).join(" ")}`,
    );
  }
};
const want = new Set(steps);
const only = process.env.BODIES?.split(",");
const on = (n: string) => !only || only.includes(n);

// S5 hull underside: a flat bottom 1.6 m below the two chines (stated depth; HULL_UNDER=keel uses the keel line).
if (on("hull"))
  tryBuild("hull", {
    through: ["spine", "chine"],
    lines,
    under:
      process.env.HULL_UNDER === "keel"
        ? { keel: "keel" }
        : Number(process.env.HULL_UNDER ?? 1.6),
    stations: [
      ...new Set([
        ...spine.map((p) => p[2]),
        P("ch4_l")[2],
        P("ch5_l")[2],
        P("root_te_l")[2],
        lifted.lines.chine.at(-1)![2],
      ]),
    ]
      .filter(
        (z) => process.env.NOSE !== "point" || z <= lifted.lines.chine[0][2],
      )
      .sort((a, b) => a - b),
    ...(process.env.NOSE === "point"
      ? {
          ends: {
            end: { kind: "point", length: Math.abs(lifted.lines.chine[0][2]) },
          },
        }
      : {}),
    sections: [],
  } as unknown as SkinSpec);
// S6 canopy underside flat at its waist.
if (on("canopy"))
  tryBuild("canopy", {
    through: ["ridge", "waist"],
    lines,
    under: process.env.CANOPY_UNDER ? Number(process.env.CANOPY_UNDER) : "flat",
    stations: waist.map((p) => p[2]),
    ends: {
      start: {
        kind: "point",
        length: Math.abs(P("canopy_rear")[2] - waist[2][2]),
      },
      end: {
        kind: "point",
        length: Math.abs(waist[0][2] - P("canopy_front")[2]),
      },
    },
    sections: [],
  } as unknown as SkinSpec);
// S7 wing plate 0.6 m thick, square edges (thinner plates fail to build or to facet here).
if (on("wing"))
  tryBuild(
    "wing",
    {
      plate: {
        outline: wingPlate,
        thickness: Number(process.env.THICK ?? 0.6),
        taper: Number(process.env.TAPER ?? 0),
        face: "top",
      },
      sections: [],
    } as unknown as SkinSpec,
    { mirror: true },
  );
// S8 pod from its front face corners and rear corners (near side marks, mirrored by the join).
if (on("pod"))
  tryBuild(
    "pod",
    {
      corners_from: [
        "pfi",
        "pfk",
        "pfo_l",
        "pfb_l",
        "prear",
        "pro_l",
        "prb_l",
        "prin_l",
      ],
      points: lifted.points,
      mirror: false,
      sections: [],
    } as unknown as SkinSpec,
    { mirror: true },
  );

const side = (() => {
  const pos: number[] = [],
    tri: number[] = [],
    reg: number[] = [],
    names: string[] = [];
  for (const b of bodies) {
    const m = b.body.mesh,
      off = pos.length / 3;
    pos.push(...m.positions);
    for (const t of m.triangles) tri.push(t + off);
    for (const r of m.region) reg.push(r + names.length);
    names.push(...m.regions);
  }
  return { positions: pos, triangles: tri, region: reg, regions: names };
})();
fs.writeFileSync(path.join(out, "bodies.json"), JSON.stringify(side));

let m: RegionMesh;
try {
  const t = Date.now();
  const joined = joinBodies(
    k,
    "craft",
    bodies.map((b) => ({
      name: b.name,
      body: b.body,
      mirror: !!b.mirror,
      ...(b.into ? { into: b.into, weld: b.weld } : {}),
    })) as Parameters<typeof joinBodies>[2],
  );
  log(`joined (${Date.now() - t} ms): ${joined.report.join(" | ")}`);
  fs.writeFileSync(
    path.join(out, "joined.json"),
    JSON.stringify(meshToJSON(joined.mesh)),
  );
  const f = facetBody(k, joined, {
    size: Number(process.env.SIZE ?? 0.65),
    symmetry: true,
  });
  log(`faceted: ${f.report.slice(0, 8).join(" | ")}`);
  m = f.mesh;
} catch (e) {
  log(`JOIN FAULT: ${(e as Error).message.split("\n").slice(0, 4).join(" ")}`);
  m = {
    positions: Float64Array.from(side.positions),
    triangles: Uint32Array.from(side.triangles),
    region: Uint32Array.from(side.region),
    regions: side.regions,
    hardEdges: new Uint32Array(0),
  } as unknown as RegionMesh;
}
log(
  `model: ${m.triangles.length / 3} triangles, ${m.check?.ok ? "valid" : `not valid: ${m.check?.message ?? "unchecked"}`}`,
);
fs.writeFileSync(path.join(out, "model.json"), JSON.stringify(meshToJSON(m)));

if (want.has("sheets")) {
  const doc = JSON.parse(fs.readFileSync(st.doc, "utf8")) as {
    references: { pictures: { camera?: Record<string, unknown> }[] };
  };
  const look = doc.references.pictures[0].camera;
  const studio = new Studio();
  const mesh = fromRegionMesh(m, "clay");
  // S9 key light from upper front left of the subject, as the picture's highlights fall.
  const base = {
    edges: "both" as const,
    light: { key: "upper_front_left", ratio: 4 },
  };
  const write = async (name: string, opts: Record<string, unknown>) => {
    const s = await studio.sheet(mesh, { ...base, ...opts } as never);
    const file = path.join(out, `${name}.png`);
    fs.writeFileSync(file, s.png);
    log(`${file}${s.overlay ? `: overlay gap ${s.overlay.gapPx} px` : ""}`);
  };
  await write("views", {});
  if (look) {
    const view = { camera: look, name: "picture camera" };
    await write("over", {
      views: [view],
      tile: 1000,
      reference: { file: st.picture, view },
    });
    await write("beside", { views: [view], tile: 1000 });
  }
  for (const c of (process.env.CLOSE ?? "hull,canopy,pod,wing").split(","))
    await write(`close-${c}`, {
      views: ["front_left", "left", "top", "front"],
      close: { region: c, pad: 0.3 },
    });
  await studio.close();
}
