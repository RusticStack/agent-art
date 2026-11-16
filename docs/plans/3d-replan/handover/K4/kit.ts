// K4 use run (not product code): the shared steps of the tree village kit. Every shape is a
// toolset statement (turned, profile, cable, bar, union); every texel comes from the surface pass
// (materials, patterns, edges, wear, occlusion); the file is the toolset's own export (writeGlb).
// This file only orchestrates those calls, splits the built mesh by material slot (one map set
// per slot) and assembles sheets.
//
// Frame: the game's own (metres, +Y up, the prop's front faces -Z, origin at the footprint
// centre on the ground). Statements are written straight in that frame, so the export turns
// nothing (no `axes`) and keeps the origin.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type {
  AssetDoc,
  JsonObject,
  Stage,
} from "../../../../../src/core3d/doc/index.ts";
import {
  HardBuilder,
  buildReply,
} from "../../../../../src/core3d/hard/build.ts";
import { meshDocument } from "../../../../../src/core3d/place/index.ts";
import { makeMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import * as St from "../../../../../src/core3d/surface/statements.ts";
import { setShading } from "../../../../../src/core3d/look/shading.ts";
import { writeGlb, readGlb } from "../../../../../src/core3d/backends/gltf.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";

const sharp = createRequire(import.meta.url)("sharp");

export type V3 = [number, number, number];
export type V2 = [number, number];

export interface Step {
  id: string;
  kind: string;
  stage: Stage;
  inputs: string[];
  params: unknown;
}

/** One material slot of the kit and its surface recipe (a starting look; props add their own). */
export interface SlotLook {
  colour: string;
  roughness: number;
  emissive?: string;
  emissiveStrength?: number;
  layers: (on: string[], dirOf: (b: string) => V3 | null) => object[];
}

const ribsAlong = (
  id: string,
  on: string[],
  dirOf: (b: string) => V3 | null,
  p: object,
) => {
  // one pattern layer per body direction (patterns run along a stated direction)
  const groups = new Map<string, string[]>();
  for (const b of on) {
    const d = dirOf(b);
    const k = d ? d.map((v) => v.toFixed(2)).join(",") : "0,1,0";
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(b);
  }
  // angle 90: the lines run along the body (grain); the pattern's own 0 runs them across
  return [...groups.entries()].map(([k, bodies], i) => ({
    id: `${id}${i}`,
    kind: "pattern",
    on: { body: bodies },
    // the layer's colour is the pattern's main colour
    ...("colour" in p ? { colour: (p as { colour: string }).colour } : {}),
    pattern: {
      angle: 90,
      ...p,
      along: { direction: k.split(",").map(Number) },
    },
  }));
};
/** Lashings (bodies named lash*) wear the rope's turns across their axis. */
const isLash = (b: string) => /^lash/.test(b);

/** The kit's slot looks: values by kind (all non-metal), patterns for grain, fibre and weave. */
export const SLOTS: Record<string, SlotLook> = {
  glow: {
    colour: "#ffc27a",
    roughness: 0.6,
    emissive: "#ffa848",
    emissiveStrength: 3,
    layers: () => [],
  },
  herbs: {
    colour: "#6d7240",
    roughness: 0.85,
    layers: (on, dirOf) =>
      ribsAlong("hb_stem", on, dirOf, {
        type: "ribs",
        scale_mm: 6,
        depth_mm: 1,
        colour: "#6d7240",
        colour2: "#4a4e2a",
      }),
  },
  planks: {
    colour: "#8d8574",
    roughness: 0.82,
    layers: (on, dirOf) => [
      ...ribsAlong("pk_grain", on, dirOf, {
        type: "ribs",
        scale_mm: 34,
        depth_mm: 0.35,
        colour: "#857c6a",
        colour2: "#6c6556",
      }),
      {
        id: "pk_mottle",
        kind: "pattern",
        on: { body: on },
        opacity: 0.22,
        pattern: {
          type: "camo",
          scale_mm: 260,
          colours: ["#958c79", "#7b7464", "#8a8270"],
          seed: 3,
        },
        colour: "#857c6a",
      },
    ],
  },
  pole_wood: {
    colour: "#b3a487",
    roughness: 0.72,
    layers: (on, dirOf) => [
      ...ribsAlong("pw_grain", on, dirOf, {
        type: "ribs",
        scale_mm: 22,
        depth_mm: 0.4,
        colour: "#b3a487",
        colour2: "#8f8064",
      }),
      {
        id: "pw_mottle",
        kind: "pattern",
        on: { body: on },
        opacity: 0.25,
        pattern: {
          type: "camo",
          scale_mm: 220,
          colours: ["#b8aa8c", "#9e8f73", "#a89a7d"],
          seed: 7,
        },
        colour: "#b3a487",
      },
    ],
  },
  rope: {
    colour: "#b49b6e",
    roughness: 0.9,
    layers: (on, dirOf) => [
      ...ribsAlong(
        "rp_twist",
        on.filter((b) => !isLash(b)),
        dirOf,
        {
          type: "ribs",
          angle: 60,
          scale_mm: 9,
          depth_mm: 1.2,
          colour: "#b49b6e",
          colour2: "#7d6a4a",
        },
      ),
      ...ribsAlong("rp_turns", on.filter(isLash), dirOf, {
        type: "stripes",
        angle: 0,
        width_mm: 9,
        gap_mm: 3,
        colour: "#b49b6e",
        colour2: "#5e4d33",
      }),
    ],
  },
  weave: {
    colour: "#c49a5c",
    roughness: 0.78,
    layers: (on) => [
      {
        id: "wv_weave",
        kind: "pattern",
        on: { body: on },
        pattern: {
          type: "weave",
          scale_mm: 22,
          depth_mm: 2,
          colour2: "#7e5f33",
          along: { direction: [0, 1, 0] },
        },
        colour: "#c49a5c",
      },
    ],
  },
  thatch: {
    colour: "#6e604c",
    roughness: 0.92,
    layers: (on) => [
      {
        id: "th_reed",
        kind: "pattern",
        on: { body: on },
        pattern: {
          type: "ribs",
          scale_mm: 14,
          depth_mm: 3,
          colour2: "#463b2e",
          along: { direction: [0, 1, 0] },
        },
        colour: "#6e604c",
      },
    ],
  },
  hide: {
    colour: "#d2bd98",
    roughness: 0.75,
    layers: (on) => [
      {
        id: "hd_mottle",
        kind: "pattern",
        on: { body: on },
        opacity: 0.6,
        pattern: {
          type: "camo",
          scale_mm: 60,
          colours: ["#dccaa6", "#bfa983", "#cdb68e"],
          seed: 11,
        },
        colour: "#d2bd98",
      },
    ],
  },
  straw: {
    colour: "#c6ae6c",
    roughness: 0.92,
    layers: (on, dirOf) =>
      ribsAlong("st_stalk", on, dirOf, {
        type: "ribs",
        scale_mm: 7,
        depth_mm: 1.6,
        colour: "#c6ae6c",
        colour2: "#8c7440",
      }),
  },
  clay: {
    colour: "#9c5a36",
    roughness: 0.7,
    layers: (on) => [
      {
        id: "cl_mottle",
        kind: "pattern",
        on: { body: on },
        opacity: 0.5,
        pattern: {
          type: "camo",
          scale_mm: 40,
          colours: ["#a8653e", "#87492c", "#93522f"],
          seed: 5,
        },
        colour: "#b0643c",
      },
    ],
  },
  carved_wood: {
    colour: "#9a7a55",
    roughness: 0.7,
    layers: (on, dirOf) =>
      ribsAlong("cw_grain", on, dirOf, {
        type: "ribs",
        scale_mm: 8,
        depth_mm: 0.4,
        colour: "#9a7a55",
        colour2: "#7d6243",
      }),
  },
  bark: {
    colour: "#5f4d3d",
    roughness: 0.9,
    layers: (on, dirOf) =>
      ribsAlong("bk_furrow", on, dirOf, {
        type: "ribs",
        scale_mm: 16,
        depth_mm: 2.5,
        colour: "#5f4d3d",
        colour2: "#3a2e24",
      }),
  },
  stone: {
    colour: "#8a8a82",
    roughness: 0.8,
    layers: (on) => [
      {
        id: "sn_mottle",
        kind: "pattern",
        on: { body: on },
        opacity: 0.6,
        pattern: {
          type: "camo",
          scale_mm: 50,
          colours: ["#94948c", "#7a7a72", "#868680"],
          seed: 9,
        },
        colour: "#8a8a82",
      },
    ],
  },
};

/** A prop being stated: its statements, which slot each body wears, round bodies, directions. */
export class Prop {
  name: string;
  steps: Step[] = [];
  bodies: string[] = [];
  slot = new Map<string, string>();
  dir = new Map<string, V3>();
  smooth = new Set<string>();
  /** A map set of its own for some bodies (default: the slot's set); the look stays the slot's. */
  set = new Map<string, string>();
  /** Mesh chord (m) and angle (rad) per body, where it differs from the prop's. */
  tol = new Map<string, [number, number]>();
  extraLayers: Record<string, object[]> = {};
  /**
   * Assembly (the joining proof only): while `Prop.ctx` is set, a new Prop is a view that writes
   * its statements into the target, ids prefixed, points turned about +Y and moved.
   */
  static ctx: { target: Prop; pre: string; rot: number; t: V3 } | null = null;
  view: { target: Prop; pre: string; rot: number; t: V3 } | null = null;
  constructor(name: string) {
    this.name = name;
    if (Prop.ctx) this.view = { ...Prop.ctx };
  }
  private get R(): Prop {
    return this.view?.target ?? this;
  }
  private N(id: string) {
    return this.view ? `${this.view.pre}${id}` : id;
  }
  /** A direction turned by the view (from +X toward +Z by rot degrees). */
  private V(v: V3): V3 {
    if (!this.view) return v;
    const a = (this.view.rot * Math.PI) / 180;
    return [
      v[0] * Math.cos(a) - v[2] * Math.sin(a),
      v[1],
      v[0] * Math.sin(a) + v[2] * Math.cos(a),
    ];
  }
  private P(v: V3): V3 {
    return this.view ? add(this.V(v), this.view.t) : v;
  }
  private setDir(id: string, v: V3) {
    this.R.dir.set(this.N(id), this.V(v));
  }
  private body(id: string, kind: string, slot: string, params: unknown) {
    const R = this.R;
    id = this.N(id);
    if (R.slot.has(id)) throw new Error(`body ${id} twice`);
    R.steps.push({ id, kind, stage: "form", inputs: [], params });
    R.bodies.push(id);
    R.slot.set(id, slot);
  }
  /**
   * A pole between two points: a turned body, `facets` flats (0: round), radius r0 at a and r1 at
   * b; optional `mid` stations [share 0..1, r] for a bulge or a waist.
   */
  pole(
    id: string,
    slot: string,
    a: V3,
    b: V3,
    r0: number,
    r1 = r0,
    o: {
      facets?: number;
      mid?: [number, number][];
      ends?: object;
      smooth?: boolean;
    } = {},
  ) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const st: { at: number; r: number }[] = [{ at: 0, r: r0 }];
    for (const [s, r] of o.mid ?? []) st.push({ at: s * L, r });
    st.push({ at: L, r: r1 });
    const facets = o.facets ?? 7;
    const segs = st.slice(1).map((_, k) => ({
      ...(facets ? { facets } : {}),
      ...(k === 0 && o.ends ? { ends: o.ends } : {}),
    }));
    this.body(id, "turned", slot, {
      axis: [this.P(a), this.P(b)],
      stations: st,
      segments: segs,
    });
    this.setDir(id, unit(sub(b, a)));
    if (o.smooth !== false) this.R.smooth.add(this.N(id));
  }
  /** A turned body with stated stations (at metres from a, r), each segment `facets` flats. */
  turned(
    id: string,
    slot: string,
    a: V3,
    b: V3,
    st: [number, number][],
    facets = 0,
    extra: object = {},
    smooth = true,
  ) {
    this.body(id, "turned", slot, {
      axis: [this.P(a), this.P(b)],
      stations: st.map(([at, r]) => ({ at, r })),
      // one entry per segment: a pair of stations that lie apart (a step is no segment)
      segments: st
        .slice(1)
        .filter(([at], i) => at !== st[i]![0])
        .map(() => (facets ? { facets } : null)),
      ...extra,
    });
    this.setDir(id, unit(sub(b, a)));
    if (smooth) this.R.smooth.add(this.N(id));
  }
  /**
   * A flat piece: an outline in a plane ("top": x = +X, y = -Z; "front": x = +X, y = +Y; "left":
   * x = -Z, y = +Y), `width` thick across it, its middle `centre` metres along the plane's normal.
   */
  slab(
    id: string,
    slot: string,
    plane: "top" | "front" | "left",
    pts: V2[],
    width: number,
    centre: number,
    o: { chamfer?: number; dir?: V3 } = {},
  ) {
    if (this.view) {
      // in an assembly the plane turns: the same outline as an extrusion in a turned frame
      const F: Record<string, [V3, V3, V3]> = {
        top: [
          [0, centre, 0],
          [1, 0, 0],
          [0, 1, 0],
        ],
        front: [
          [0, 0, centre],
          [1, 0, 0],
          [0, 0, 1],
        ],
        left: [
          [centre, 0, 0],
          [0, 0, -1],
          [1, 0, 0],
        ],
      };
      const [org, xd, nm] = F[plane]!;
      this.plate(id, slot, org, xd, nm, pts, [width / 2, width / 2], o);
      return;
    }
    this.body(id, "profile", slot, {
      outline: {
        start: pts[0],
        segments: pts.slice(1).map((p) => ({ to: p })),
        close: true,
      },
      plane,
      width,
      centre,
      across: o.chamfer ? { chamfer: o.chamfer } : "flat",
    });
    if (o.dir) this.setDir(id, o.dir);
  }
  /** A rope through points (a cable with a round section), hanging `sag` between points. */
  rope(
    id: string,
    pts: V3[],
    r: number,
    o: { sag?: number; slot?: string; tol?: number } = {},
  ) {
    const local = pts;
    pts = pts.map((q) => this.P(q));
    const d = unit(sub(pts[1]!, pts[0]!));
    const e = unit(sub(pts[pts.length - 1]!, pts[pts.length - 2]!));
    this.body(id, "cable", o.slot ?? "rope", {
      from: { point: pts[0], normal: d },
      to: { point: pts[pts.length - 1], normal: [-e[0], -e[1], -e[2]] },
      radius: r,
      lead: Math.min(0.02, r * 2),
      ...(pts.length > 2 ? { via: pts.slice(1, -1) } : {}),
      ...(o.sag ? { sag: o.sag } : {}),
      // a coarse round: about 7 sides, few rings along a straight run
      // (the mesh rule takes a chord of at most 10 mm)
      mesh: { tolerance: Math.min(0.01, o.tol ?? r * 0.6), angle: 1.3 },
    });
    this.setDir(id, unit(sub(local[local.length - 1]!, local[0]!)));
    this.R.smooth.add(this.N(id));
  }
  /** A lashing: a few turns of rope round a pole, a short fat ring on the pole's axis. */
  lash(id: string, at: V3, axis: V3, rPole: number, len = 0.07, facets = 7) {
    if (!isLash(id)) throw new Error(`lashing ${id} must be named lash*`);
    const u = unit(axis);
    const a = add(at, u, -len / 2),
      b = add(at, u, len / 2);
    // across the flats of the pole's own facets, plus the rope (about 12 mm)
    const r = rPole + 0.012;
    // a rounded band: thinner at both ends, the turns drawn by the rope's texture
    this.turned(
      id,
      "rope",
      a,
      b,
      [
        [0, r - 0.007],
        [len * 0.5, r],
        [len, r - 0.007],
      ],
      facets,
    );
    this.setDir(id, u);
  }
  /** A peg: a short round pin. */
  peg(id: string, a: V3, b: V3, r: number) {
    this.pole(id, "pole_wood", a, b, r, r * 0.85, { facets: 6 });
  }
  /** A statement that is not a body of the prop (a tool body for a cut or an intersection). */
  tool(
    id: string,
    kind: string,
    params: unknown,
    inputs: string[] = [],
    stage: Stage = "form",
  ) {
    if (this.view)
      throw new Error(`tool statements are not turned in an assembly (${id})`);
    this.steps.push({ id, kind, stage, inputs, params });
  }
  /** A statement that makes a body of the prop from others (intersect, cut, shell). */
  derived(
    id: string,
    kind: string,
    slot: string,
    inputs: string[],
    params: unknown = {},
  ) {
    const R = this.R;
    R.steps.push({
      id: this.N(id),
      kind,
      stage: "features",
      inputs: inputs.map((i) => this.N(i)),
      params,
    });
    R.bodies.push(this.N(id));
    R.slot.set(this.N(id), slot);
  }
  /** Drops a body from the gathered ones (it stays a statement: a tool). */
  unbody(id: string) {
    const R = this.R;
    R.bodies = R.bodies.filter((b) => b !== this.N(id));
  }
  /**
   * A flat piece in any frame: an outline in the frame's x (xDir) and y (normal x xDir),
   * extruded `[back, forward]` metres along the normal (both counted positive).
   */
  plate(
    id: string,
    slot: string,
    origin: V3,
    xDir: V3,
    normal: V3,
    pts: V2[],
    dist: [number, number],
    o: { dir?: V3 } = {},
  ) {
    this.body(id, "extrude", slot, {
      section: {
        start: pts[0],
        segments: pts.slice(1).map((q) => ({ to: q })),
        close: true,
        frame: {
          origin: this.P(origin),
          xDir: unit(this.V(xDir)),
          normal: unit(this.V(normal)),
        },
      },
      distance: dist,
    });
    if (o.dir) this.setDir(id, o.dir);
  }
  /** A body stated as raw params of any kind (form stage). */
  raw(id: string, kind: string, slot: string, params: unknown, smooth = false) {
    if (this.view)
      throw new Error(`raw statements are not turned in an assembly (${id})`);
    this.body(id, kind, slot, params);
    if (smooth) this.smooth.add(id);
  }
  layer(slot: string, l: object) {
    // an assembly keeps the slots' own looks only
    if (this.view) return;
    (this.extraLayers[slot] ??= []).push(l);
  }
  /** The document: every body gathered (separate bodies, not joined). */
  doc(): AssetDoc {
    // every body is built and meshed on its own (no union: the pieces stay separate bodies)
    const ops = [...this.steps];
    return addOps(
      createDoc({ name: this.name, solids: [{ name: "w", kind: "exact" }] })
        .doc,
      ops.map((s) => ({
        id: s.id,
        kind: s.kind,
        solid: "w",
        stage: s.stage,
        params: s.params as JsonObject,
        inputs: s.inputs,
        names: [],
      })),
    ).doc;
  }
}

export const sub = (a: V3, b: V3): V3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
export const add = (a: V3, b: V3, k = 1): V3 => [
  a[0] + b[0] * k,
  a[1] + b[1] * k,
  a[2] + b[2] * k,
];
export const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const lerp = (a: V3, b: V3, t: number): V3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
/** Seeded jitter, -1..1. */
export const jit = (seed: number) => {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
};

const bodyOfRegion = (n: string) => n.split(":")[0]!;

/** The triangles of these bodies as their own mesh (assembly: the built mesh split by slot). */
export function subMesh(
  m: RegionMesh,
  keep: (b: string) => boolean,
): RegionMesh {
  const names = m.regions.map((r) => r.name);
  const pos: number[] = [],
    tri: number[] = [],
    reg: number[] = [],
    rn: string[] = [];
  const vmap = new Map<number, number>();
  const rmap = new Map<number, number>();
  for (let t = 0; t < m.region.length; t++) {
    const r = m.region[t]!;
    if (!keep(bodyOfRegion(names[r]!))) continue;
    for (let k = 0; k < 3; k++) {
      const v = m.triangles[t * 3 + k]!;
      let nv = vmap.get(v);
      if (nv === undefined) {
        nv = pos.length / 3;
        vmap.set(v, nv);
        pos.push(
          m.positions[v * 3]!,
          m.positions[v * 3 + 1]!,
          m.positions[v * 3 + 2]!,
        );
      }
      tri.push(nv);
    }
    let nr = rmap.get(r);
    if (nr === undefined) {
      nr = rn.push(names[r]!) - 1;
      rmap.set(r, nr);
    }
    reg.push(nr);
  }
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: rn,
  });
}

/** Several meshes as one (assembly: positions and triangles appended, region names merged). */
export function concatMeshes(ms: RegionMesh[]): RegionMesh {
  const pos: number[] = [],
    tri: number[] = [],
    reg: number[] = [],
    rn: string[] = [];
  for (const m of ms) {
    const base = pos.length / 3;
    for (const v of m.positions) pos.push(v);
    for (const v of m.triangles) tri.push(v + base);
    const map = m.regions.map((x) => {
      let i = rn.indexOf(x.name);
      if (i < 0) i = rn.push(x.name) - 1;
      return i;
    });
    for (const r of m.region) reg.push(map[r]!);
  }
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: rn,
  });
}

export interface MakeOptions {
  out: string;
  /** Atlas side per slot (default by surface share: 1024 the largest, then 512, 256). */
  maps?: Record<string, number>;
  nodes?: {
    name: string;
    bodies: string[];
    pivot?: V3;
    axis?: V3;
    motion?: "turn" | "slide";
  }[];
  empties?: { name: string; at: V3 }[];
  rays?: number;
  meshTol?: number;
  meshAng?: number;
  /** The largest atlas side (default 1024). */
  top?: number;
}

export interface Made {
  file: string;
  mesh: RegionMesh;
  triangles: number;
  bytes: number;
  log: string[];
  box: { min: V3; max: V3 };
}

let cadP: ReturnType<typeof loadCad> | null = null;

/** Builds, surfaces and exports one prop; returns the file and the facts. */
export async function make(p: Prop, o: MakeOptions): Promise<Made> {
  const log: string[] = [];
  const say = (s: string) => {
    log.push(s);
    console.log(s);
  };
  fs.mkdirSync(o.out, { recursive: true });
  const cad = await (cadP ??= loadCad());
  const doc = p.doc();
  const b = new HardBuilder(cad, {});
  const t0 = performance.now();
  const r = await b.build(doc, {});
  for (const l of buildReply(r)) say(l.slice(0, 900));
  const last = r.last ? r.results.get(r.last) : undefined;
  // each body meshed from its own statement's part (a body made by an intersection or a cut
  // keeps its source's face names; they are prefixed with the body so every triangle knows it)
  const parts: RegionMesh[] = [];
  for (const id of p.bodies) {
    const part = r.results.get(id);
    if (!part) {
      say(`  body ${id}: no part (refused)`);
      continue;
    }
    const [tol, ang] = p.tol.get(id) ?? [o.meshTol ?? 0.008, o.meshAng ?? 0.9];
    const md = meshDocument(cad, part as never, doc, {
      tolerance: tol,
      angle: ang,
    });
    const m = md.mesh;
    const rn = m.regions.map((x) => {
      const [src, face] = [
        bodyOfRegion(x.name),
        x.name.slice(x.name.indexOf(":") + 1),
      ];
      return src === id ? x.name : `${id}:${src}.${face}`;
    });
    parts.push(
      makeMesh({
        positions: Array.from(m.positions),
        triangles: Array.from(m.triangles),
        region: Array.from(m.region),
        regionNames: rn,
      }),
    );
  }
  const mesh = concatMeshes(parts);
  void last;
  if (process.env.REGIONS)
    say(`regions: ${mesh.regions.map((x) => x.name).join(" ")}`);
  say(
    `${p.name}: built ${p.bodies.length} bodies, ${mesh.region.length} triangles in ${((performance.now() - t0) / 1000).toFixed(1)} s`,
  );
  // per slot: its own document (the slot's material and layers) on its own part of the mesh
  const setOf = (x: string) => p.set.get(x) ?? p.slot.get(x)!;
  const slots = [...new Set(p.bodies.map(setOf))];
  const area = new Map<string, number>();
  const names = mesh.regions.map((x) => x.name);
  for (let t = 0; t < mesh.region.length; t++) {
    const s = setOf(bodyOfRegion(names[mesh.region[t]!]!));
    const i = mesh.triangles[t * 3]! * 3,
      j = mesh.triangles[t * 3 + 1]! * 3,
      k = mesh.triangles[t * 3 + 2]! * 3;
    const P = mesh.positions;
    const ab = [P[j]! - P[i]!, P[j + 1]! - P[i + 1]!, P[j + 2]! - P[i + 2]!];
    const ac = [P[k]! - P[i]!, P[k + 1]! - P[i + 1]!, P[k + 2]! - P[i + 2]!];
    const cr = [
      ab[1]! * ac[2]! - ab[2]! * ac[1]!,
      ab[2]! * ac[0]! - ab[0]! * ac[2]!,
      ab[0]! * ac[1]! - ab[1]! * ac[0]!,
    ];
    area.set(s, (area.get(s) ?? 0) + Math.hypot(...cr) / 2);
  }
  const order = [...slots].sort((a, c) => area.get(c)! - area.get(a)!);
  const top = o.top ?? 1024;
  const sizeOf = (s: string) => {
    if (o.maps?.[s]) return o.maps[s]!;
    const share = area.get(s)! / area.get(order[0]!)!;
    return share > 0.45 ? top : share > 0.12 ? top / 2 : top / 4;
  };
  const sets: object[] = [];
  for (const s of order) {
    const bodies = p.bodies.filter((x) => setOf(x) === s);
    const bs = new Set(bodies);
    const sm = subMesh(mesh, (x) => bs.has(x));
    // these bodies' statements and every statement they are made from
    const need = new Set<string>();
    const pull = (id: string) => {
      if (need.has(id)) return;
      need.add(id);
      for (const i of p.steps.find((x) => x.id === id)?.inputs ?? []) pull(i);
    };
    bodies.forEach(pull);
    const slotName = p.slot.get(bodies[0]!)!;
    const look = SLOTS[slotName]!;
    let d: AssetDoc = createDoc({
      name: `${p.name}_${s}`,
      solids: [{ name: "w", kind: "exact" }],
    }).doc;
    // the statements of these bodies only (owners, kinds, forms come from them)
    d = addOps(
      d,
      p.steps
        .filter((x) => need.has(x.id))
        .map((x) => ({
          id: x.id,
          kind: x.kind,
          solid: "w",
          stage: x.stage,
          params: x.params as JsonObject,
          inputs: x.inputs,
          names: [],
        })),
    ).doc;
    const size = sizeOf(s);
    d = St.setUnwrap(
      d,
      { size, maxSize: size },
      { occlusion: { rays: o.rays ?? 24 } },
    ).doc;
    d = St.assign(d, [
      {
        id: s,
        material: {
          colour: look.colour,
          roughness: look.roughness,
          metallic: 0,
          ...(look.emissive
            ? {
                emissive: look.emissive,
                emissiveStrength: look.emissiveStrength ?? 2,
              }
            : {}),
        },
      },
    ]).doc;
    const layers = [
      ...look.layers(bodies, (x) => p.dir.get(x) ?? null),
      ...(p.extraLayers[slotName] ?? []),
      {
        id: "edges",
        kind: "edges",
        edges: {
          angle: 35,
          convex: { width_mm: 6, strength: slotName === "rope" ? 0.08 : 0.2 },
          concave: { width_mm: 8, strength: 0.4 },
        },
      },
      {
        id: "wear",
        kind: "wear",
        wear: {
          strength: 0.6,
          dust: { scale_mm: 60 },
          smudges: { scale_mm: 180 },
        },
      },
    ];
    d = St.addLayers(d, layers as never).doc;
    const smooth = bodies.filter((x) => p.smooth.has(x));
    if (smooth.length)
      d = setShading(d, {
        crease_deg: 40,
        groups: [{ body: smooth, shading: { crease_deg: 60 } }],
      } as never).doc;
    const t1 = performance.now();
    const res = St.evaluateSurface(d, sm, {}, new St.SurfaceCache());
    say(
      `  slot ${s}: ${bodies.length} bodies, ${sm.region.length} triangles, map ${res.maps.size} px, ${(res.layout.density / 1000).toFixed(2)} texels/mm, ${((performance.now() - t1) / 1000).toFixed(1)} s`,
    );
    const warn = res.reply
      .split("\n")
      .filter((l: string) => /lost|warning|refused|matches nothing/i.test(l));
    for (const w of warn) say(`    ${w.slice(0, 400)}`);
    sets.push({ mesh: sm, ...res, set: s });
  }
  const file = path.join(o.out, `${p.name}.glb`);
  const g = writeGlb(
    sets as never,
    {
      name: p.name,
      // props are seen from a metre or more: 0.25 texels per mm is 4 mm texels
      texelFloor: 0.25,
      ...(o.nodes ? { nodes: o.nodes } : {}),
      ...(o.empties ? { empties: o.empties } : {}),
    } as never,
  );
  fs.writeFileSync(file, g.glb);
  say(g.reply.slice(0, 2500));
  for (const w of g.warnings) say(`  export: ${w.slice(0, 300)}`);
  const back = readGlb(new Uint8Array(fs.readFileSync(file)));
  say(
    `read back: ${back.reply.split("\n")[0]}; problems ${back.problems.length}`,
  );
  for (const q of back.problems) say(`  problem: ${String(q).slice(0, 300)}`);
  let mn: V3 = [Infinity, Infinity, Infinity],
    mx: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.positions.length; i += 3)
    for (let c = 0; c < 3; c++) {
      mn[c] = Math.min(mn[c]!, mesh.positions[i + c]!);
      mx[c] = Math.max(mx[c]!, mesh.positions[i + c]!);
    }
  say(
    `box x ${mn[0].toFixed(3)}..${mx[0].toFixed(3)}, y ${mn[1].toFixed(3)}..${mx[1].toFixed(3)}, z ${mn[2].toFixed(3)}..${mx[2].toFixed(3)} m; ${g.facts.triangles} triangles; ${(g.glb.length / 1e6).toFixed(2)} MB`,
  );
  fs.writeFileSync(
    path.join(o.out, `${p.name}.log.txt`),
    log.join("\n") + "\n",
  );
  return {
    file,
    mesh,
    triangles: g.facts.triangles,
    bytes: g.glb.length,
    log,
    box: { min: mn, max: mx },
  };
}

// ---------------------------------------------------------------- sheets
let studio: Studio | null = null;
export const getStudio = () => (studio ??= new Studio());
export async function closeStudio() {
  if (studio) await studio.close();
  studio = null;
}

export type Shot = {
  label: string;
  view: { az: number; el: number } | string;
  box?: [V3, V3];
};

const labelled = async (png: Buffer, text: string) => {
  const m = await sharp(png).metadata();
  const svg = Buffer.from(
    `<svg width="${m.width}" height="34"><rect width="100%" height="100%" fill="#202226"/><text x="10" y="23" font-family="Segoe UI, Arial" font-size="18" fill="#e8e8e8">${text}</text></svg>`,
  );
  return sharp({
    create: {
      width: m.width,
      height: m.height + 34,
      channels: 3,
      background: "#202226",
    },
  })
    .composite([
      { input: svg, left: 0, top: 0 },
      { input: png, left: 0, top: 34 },
    ])
    .png()
    .toBuffer();
};

/** A sheet of the exported file as read back: each shot a tile (a view, optionally a close box). */
export async function sheet(
  glb: string,
  shots: Shot[],
  file: string,
  o: { tile?: number; columns?: number; title?: string } = {},
) {
  const st = getStudio();
  const m = await st.readMesh(glb);
  const tiles: Buffer[] = [];
  for (const s of shots) {
    const v =
      typeof s.view === "string"
        ? s.view
        : { ...s.view, name: s.label.slice(0, 20) };
    const sh = await st.sheet(m, {
      mode: "textured",
      views: [v],
      tile: o.tile ?? 720,
      edges: false,
      environment: "bench",
      exposure: 1.15,
      light: { key: [0.45, 0.8, 0.4], space: "world" },
      ...(s.box ? { close: { box: s.box, margin: 0.06 } } : {}),
    } as never);
    const ti = (sh as any).tiles[0];
    const cut = await sharp(Buffer.from(sh.png))
      .extract({ left: ti.x, top: ti.y, width: ti.w, height: ti.h })
      .png()
      .toBuffer();
    tiles.push(await labelled(cut, s.label));
  }
  const cols = o.columns ?? 3;
  const ms = await Promise.all(tiles.map((t) => sharp(t).metadata()));
  const w = Math.max(...ms.map((x: any) => x.width));
  const h = Math.max(...ms.map((x: any) => x.height));
  const rows = Math.ceil(tiles.length / cols);
  const head = o.title ? 40 : 0;
  const comp: object[] = tiles.map((t, i) => ({
    input: t,
    left: (i % cols) * (w + 8),
    top: head + Math.floor(i / cols) * (h + 8),
  }));
  if (o.title)
    comp.push({
      input: Buffer.from(
        `<svg width="${cols * (w + 8)}" height="40"><text x="10" y="28" font-family="Segoe UI, Arial" font-size="24" fill="#f0f0f0">${o.title}</text></svg>`,
      ),
      left: 0,
      top: 0,
    });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await sharp({
    create: {
      width: cols * (w + 8),
      height: head + rows * (h + 8),
      channels: 3,
      background: "#202226",
    },
  })
    .composite(comp)
    .png()
    .toFile(file);
  console.log(`sheet ${file}`);
}
