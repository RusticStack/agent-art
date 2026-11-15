// P2.30 use run (not product code): the compact weapon's foregrip by texture. The T build (no cut
// grooves) is unwrapped and textured with the surface statements; the shallow detail (grooves,
// the stitched band round the window, rubber grain) is relief in the normal map. The G build
// (grooves as geometry) gets the same materials without the relief. Both are drawn beside the
// picture crops: side (plain left view) and the two oblique pictures through cameras solved from
// point pairs (the P4.2u pairs).
//
//   node docs/plans/3d-replan/handover/P2.30/surface.ts <list.json> <round> [density texels/m]
//
// list.json (private, outside the repository): { "G": dir, "T": dir (each with weapon.json and
// recipe.json), "out": dir, "store": dir, "side": file, "ob1": file, "ob2": file,
// "crops": { "side": [x, y, w, h], "ob1": [...], "ob2": [...] } }.
// Writes <out>/<round>/{side,ob1,ob2}.png: picture crop | G | T (textured), and the maps.
import fs from "node:fs";
import path from "node:path";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { Studio } = await import(S("look/sheet.ts"));
const { decode } = await import(S("backends/picture.ts"));
const D = await import(S("ref/depth.ts"));
const { texturedMesh } = await import(S("surface/look.ts"));
const { lookCameraOf } = await import(S("surface/guide.ts"));
const { bodyOwners } = await import(S("surface/select.ts"));
const { mapImage } = await import(S("surface/sheet.ts"));
const St = await import(S("surface/statements.ts"));
const { hardDoc } = await import(
  new URL("test/3d/surface/solids.ts", root).href
);
const { encodePNG } = await import(new URL("src/base/png.js", root).href);
const { createRequire } = await import("node:module");
const sharp = createRequire(import.meta.url)("sharp");

const [listFile, round = "r1", densArg] = process.argv.slice(2);
const list = JSON.parse(fs.readFileSync(listFile!, "utf8"));
const density = Number(densArg ?? 4000);
const out = path.join(
  list.out,
  density === 4000 ? round : `${round}-${density}`,
);
fs.mkdirSync(out, { recursive: true });
const now = () => performance.now();
const secs = (t0: number) => +((now() - t0) / 1000).toFixed(1);

// the side picture's scale and origin (the tracing state's)
const mpp = 0.0003259452411994785;
const O: [number, number] = [778, 260];
const px = (x: number, y: number, X = 0): [number, number, number] => [
  X,
  -(y - O[1]) * mpp,
  -(x - O[0]) * mpp,
];

// ---------------------------------------------------------------- statements
const materials = {
  body: { colour: "#2a2f2f", roughness: 0.55, metallic: 0 },
  rubber: { colour: "#191c1c", roughness: 0.9, metallic: 0 },
  steel: { colour: "#b8bcc2", roughness: 0.25, metallic: 1 },
  socket: { colour: "#26282a", roughness: 0.5, metallic: 0.6 },
  lining: { colour: "#4e2c22", roughness: 0.9, metallic: 0 },
  brass: { colour: "#c0905a", roughness: 0.35, metallic: 1 },
};
const assign = [
  { id: "a_body", material: "body", body: ["foregrip", "fg_tab"] },
  { id: "a_strip", material: "rubber", body: ["fg_strip"] },
  { id: "a_base", material: "steel", body: ["fg_base"] },
  { id: "a_bolts", material: "steel", region: ["hw_fg_bolts"] },
  {
    id: "a_sock",
    material: "socket",
    name: ["hw_fg_bolts.*:socket_*", "hw_fg_bolts_seat.*"],
  },
  { id: "a_stud", material: "brass", region: ["brass_fg_stud"] },
  {
    id: "a_lining",
    material: "lining",
    name: ["fg_hole:rim*", "fg_hole_r:top*", "fg_hole_r:inner*"],
  },
];

/** Round statements: what changes between rounds (see the P2.30 note). */
const R: Record<string, any> = {
  r1: {
    groove: {
      count: 12,
      // the first rib tip and the step to the next, side picture px
      tip0: [236, 494],
      step: [10.9, 17.9],
      lean: 37, // degrees over the picture's horizontal, rising toward the butt
      inset_mm: 1.5,
      width_mm: 2.4,
      point_mm: 3,
      depth_mm: 0.8,
      back_px: 4, // the groove's point stops this far short of the rib tips' line
      colour: "#0e1010",
    },
    // the front edge of the strip (side picture px), as traced
    front: [
      [197, 528],
      [323, 741],
    ],
    lining: {
      type: "weave",
      scale_mm: 0.7,
      depth_mm: 0.15,
      colour2: "#24130d",
    },
    grain: null,
  },
};
// round 2: the decals of round 1 sat on the strip's front round, whose normal leans 40 to 50
// degrees off the side: laid in that tangent plane they came out steeper than the picture and the
// points stood apart from their grooves. Now the grooves are one ribs pattern seen along the side
// view: a mask outline in side picture px (both sides), its inner edge a saw whose teeth are the
// rib tips, so the ribs end in points; the lining darker.
R.r2 = {
  ...R.r1,
  groove: null,
  ribs: {
    count: 12,
    tip0: [236, 494],
    step: [10.9, 17.9],
    lean: 37,
    inset_mm: 1.2,
    back_px: 9, // the valley between two tips lies this far back from the tips' line
    depth_mm: 0.8,
    colour2: "#070808",
  },
  lining: {
    type: "weave",
    scale_mm: 0.7,
    depth_mm: 0.15,
    colour2: "#140a07",
  },
  liningColour: "#3a2119",
};
// round 3: round 2's field showed only on the strip's inner band: the front round and the far
// side were "hidden from the left view" (53706 texels left out), so the mask goes through; the
// field stood proud with a hard saw edge, so the mask's edge is soft (the ribs run out into the
// tips) and the outline runs past the front edge (no step there); the pitch's phase is set on the
// middle rib (half the nudge's drift at each end); deeper relief.
R.r3 = {
  ...R.r2,
  ribs: {
    ...R.r2.ribs,
    // the mask drawn red (DEBUG=1) showed the model's front edge about 10 mm ahead of the traced
    // front line at mid height: the outline now runs well past it
    inset_mm: -12,
    // the strip's back rounds (along the seam) take the pattern nearly end-on and drew a band of
    // fine lines: only the side, the front round and its neighbours
    on: {
      name: [
        "fg_strip:side_*",
        "fg_strip:round_9_*",
        "fg_strip:round_10_*",
        "fg_strip:round_11_*",
      ],
    },
    through: true,
    soft: 0.002,
    phaseRib: 6,
    depth_mm: 1.2,
  },
};
// round 4: round 3's relief per face showed the front round (round_10, the strip's front 10 mm)
// at 0 mm everywhere: the picture outline never reaches it. The same ribs on it by height.
R.r4 = {
  ...R.r3,
  ribs: {
    ...R.r3.ribs,
    frontRound: { faces: ["fg_strip:round_10_*"], y_px: [492, 724] },
  },
};
// round 5: the ribs pattern cannot follow the front round (its axis is laid per texel, so on a
// round the lines bend along the edge, round 4). Back to round 1's grooves as decals, each turned
// by the angle worked out from the face's frame at its centre (round 1 used the picture's angle,
// which the round's tilted frame made steeper); round 2's darker lining.
R.r5 = {
  ...R.r1,
  groove: { ...R.r1.groove, turn: true },
  lining: R.r2.lining,
  liningColour: R.r2.liningColour,
};
// round 6: round 5 drew each groove as a short box with its point standing apart (a lit seam
// between them) and shorter than the picture's: the bar now runs 0.3 mm under the point, the
// grooves reach 3 px past the tips' line (back_px -3), wider (2.8 mm) and inset 1 mm.
R.r6 = {
  ...R.r5,
  groove: {
    ...R.r5.groove,
    overlap_mm: 0.3,
    back_px: -3,
    width_mm: 2.8,
    inset_mm: 1,
  },
};
const P = R[round] ?? R.r1;

type V2 = [number, number];
type V3 = [number, number, number];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit3 = (a: V3): V3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
// the T mesh, read once here so a decal's turn can be worked out from the face under it
const TJ = JSON.parse(
  fs.readFileSync(path.join(list.T, "weapon.json"), "utf8"),
);
/** The normal of the face's triangle nearest a point (by triangle centre). */
const normalNear = (face: string, p: V3): V3 => {
  const ri = TJ.regions.findIndex((r: { name: string }) => r.name === face);
  let best = Infinity,
    bn: V3 = [1, 0, 0];
  for (let t = 0; t < TJ.region.length; t++) {
    if (TJ.region[t] !== ri) continue;
    const v = [0, 1, 2].map((k) => TJ.triangles[t * 3 + k]);
    const P3 = v.map((i) =>
      [0, 1, 2].map((k) => TJ.positions[i * 3 + k]),
    ) as V3[];
    const c: V3 = [0, 1, 2].map(
      (k) => (P3[0]![k]! + P3[1]![k]! + P3[2]![k]!) / 3,
    ) as V3;
    const dd = Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]);
    if (dd < best) {
      best = dd;
      bn = unit3(
        cross3(
          [
            P3[1]![0]! - P3[0]![0]!,
            P3[1]![1]! - P3[0]![1]!,
            P3[1]![2]! - P3[0]![2]!,
          ],
          [
            P3[2]![0]! - P3[0]![0]!,
            P3[2]![1]! - P3[0]![1]!,
            P3[2]![2]! - P3[0]![2]!,
          ],
        ),
      );
    }
  }
  return bn;
};
const sub2 = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
/** The decals of the grooves on one side (X > 0 left, X < 0 right). */
const grooveLayers = (g: any, front: [V2, V2], side: "left" | "right") => {
  const out: any[] = [];
  const a = (g.lean * Math.PI) / 180;
  const d: V2 = [Math.cos(a), -Math.sin(a)]; // picture px, toward the inner end
  const [f0, f1] = front;
  const fe = sub2(f1, f0);
  for (let k = 0; k < g.count; k++) {
    const tip: V2 = [
      g.tip0[0] + (k + 0.5) * g.step[0] - g.back_px * d[0],
      g.tip0[1] + (k + 0.5) * g.step[1] - g.back_px * d[1],
    ];
    // back along -d to the front edge line, then in by the inset
    // tip - s d = f0 + t fe  ->  solve for s
    const det = -d[0] * fe[1] + d[1] * fe[0];
    const r = sub2(f0, tip);
    const s = (r[0] * fe[1] - r[1] * fe[0]) / det;
    const start: V2 = [
      tip[0] - (s - g.inset_mm / 1000 / mpp) * d[0],
      tip[1] - (s - g.inset_mm / 1000 / mpp) * d[1],
    ];
    const len_mm = Math.hypot(...sub2(tip, start)) * mpp * 1000;
    // g.overlap_mm: the bar runs this far under the point (the two engraved edges otherwise
    // leave a lit seam between them; depths add, so only about a texel)
    const bar_mm = len_mm - g.point_mm + (g.overlap_mm ?? 0);
    const barC: V2 = [
      start[0] + (bar_mm / 2 / 1000 / mpp) * d[0],
      start[1] + (bar_mm / 2 / 1000 / mpp) * d[1],
    ];
    const triC: V2 = [
      start[0] + ((len_mm - g.point_mm / 2) / 1000 / mpp) * d[0],
      start[1] + ((len_mm - g.point_mm / 2) / 1000 / mpp) * d[1],
    ];
    const X = side === "left" ? 0.02 : -0.02;
    const face = `fg_strip:round_10_${side}`;
    // g.turn: the turn worked out from the face's own frame at the decal's centre (the decal is
    // laid in the tangent plane there: up is world +y laid on the face, right = up x normal), so
    // the groove runs along the picture's lean as seen from the side
    const turnAt = (c: V2, dirPic: V2) => {
      if (!g.turn) {
        const base = side === "left" ? g.lean : 180 - g.lean;
        return dirPic === d ? base : base - 90;
      }
      const n = normalNear(face, px(c[0], c[1], X));
      const up0: V3 = [0, 1, 0];
      const dn = up0[1] * n[1];
      const up = unit3([-dn * n[0], 1 - dn * n[1], -dn * n[2]]);
      const right = cross3(up, n);
      // the wanted direction in world (side picture px to world), laid on the face
      const w0: V3 = [0, -dirPic[1], -dirPic[0]];
      const wn = w0[0] * n[0] + w0[1] * n[1] + w0[2] * n[2];
      const w: V3 = [w0[0] - wn * n[0], w0[1] - wn * n[1], w0[2] - wn * n[2]];
      return +(
        (Math.atan2(dot3(w, up), dot3(w, right)) * 180) /
        Math.PI
      ).toFixed(1);
    };
    const rot = turnAt(barC, d);
    const rotTip = turnAt(triC, d) - 90;
    if (process.env.DEBUG === "turn")
      console.log(
        `turn ${side} ${k}: bar ${rot}, point ${rotTip}, normal ${normalNear(face, px(barC[0], barC[1], X)).map((v) => v.toFixed(2))}`,
      );
    const common = {
      kind: "decal",
      colour: g.colour,
      roughness: 0.95,
    };
    out.push({
      id: `gv_${side}_${k}`,
      ...common,
      decal: {
        face,
        symbol: "bar",
        size_mm: [+bar_mm.toFixed(2), g.width_mm],
        rotate: rot,
        effect: "engraved",
        depth_mm: g.depth_mm,
        at: { point: px(barC[0], barC[1], X) },
      },
    });
    out.push({
      id: `gp_${side}_${k}`,
      ...common,
      decal: {
        face,
        symbol: "triangle",
        size_mm: [g.width_mm, g.point_mm],
        rotate: rotTip,
        effect: "engraved",
        depth_mm: g.depth_mm,
        at: { point: px(triC[0], triC[1], X) },
      },
    });
  }
  return out;
};

/**
 * The ribs as one pattern seen along the side view: the pitch runs across the ribs in the side
 * plane; the mask is the rib field's outline in side picture px, its inner edge a saw (tips and
 * valleys). The pattern has no origin to state, so the pitch is nudged until a rib's middle
 * falls on the first tip's line (the nudge is printed).
 */
const extra: any[] = [];
const ribLayer = (g: any, front: [V2, V2]) => {
  const a = (g.lean * Math.PI) / 180;
  const d: V2 = [Math.cos(a), -Math.sin(a)];
  const q: V2 = [Math.sin(a), Math.cos(a)]; // across the ribs, picture px (down the strip)
  const qw: [number, number, number] = [0, -q[1], -q[0]];
  const tip = (k: number): V2 => [
    g.tip0[0] + k * g.step[0],
    g.tip0[1] + k * g.step[1],
  ];
  const valley = (k: number): V2 => [
    g.tip0[0] + (k + 0.5) * g.step[0] - g.back_px * d[0],
    g.tip0[1] + (k + 0.5) * g.step[1] - g.back_px * d[1],
  ];
  const [f0, f1] = front;
  const fe = sub2(f1, f0);
  const fl = Math.hypot(...fe);
  const nIn: V2 = [fe[1] / fl, -fe[0] / fl];
  const ins = g.inset_mm / 1000 / mpp;
  const g0: V2 = [f0[0] + ins * nIn[0], f0[1] + ins * nIn[1]];
  /** The point of the inset front line on the line through p along d. */
  const onFront = (p: V2): V2 => {
    const det = -d[0] * fe[1] + d[1] * fe[0];
    const r = sub2(g0, p);
    const s = (r[0] * fe[1] - r[1] * fe[0]) / det;
    return [p[0] + s * d[0], p[1] + s * d[1]];
  };
  const saw: V2[] = [valley(-1)];
  for (let k = 0; k < g.count; k++) saw.push(tip(k), valley(k));
  const loop: V2[] = [
    onFront(valley(-1)),
    ...saw,
    onFront(valley(g.count - 1)),
  ];
  const P0 = (g.step[0] * q[0] + g.step[1] * q[1]) * mpp;
  const p0 = px(...tip(g.phaseRib ?? 0));
  const u0 = p0[0] * qw[0] + p0[1] * qw[1] + p0[2] * qw[2];
  // fr(u0 / P) = 0.5: a rib's middle on the first tip
  let Pm = u0 / (Math.round(u0 / P0 - 0.5) + 0.5);
  if (g.phaseRib !== undefined) {
    // the pitch within 5 % of the read one whose ribs' middles fall nearest all the tips' lines
    const us = Array.from({ length: g.count }, (_, k) => {
      const p = px(...tip(k));
      return p[0] * qw[0] + p[1] * qw[1] + p[2] * qw[2];
    });
    let best = Infinity;
    for (let P = P0 * 0.95; P <= P0 * 1.05; P += P0 * 0.0002) {
      let e = 0;
      for (const u of us) {
        const f = u / P - Math.floor(u / P);
        e += (f - 0.5) ** 2;
      }
      if (e < best) {
        best = e;
        Pm = P;
      }
    }
    console.log(
      `ribs: worst rib middle off its tip line ${(Math.max(...us.map((u) => Math.abs(u / Pm - Math.floor(u / Pm) - 0.5))) * Pm * 1000).toFixed(2)} mm`,
    );
  }
  console.log(
    `ribs: pitch ${(P0 * 1000).toFixed(3)} mm read, ${(Pm * 1000).toFixed(3)} mm stated (no origin to state: nudged so a rib's middle lies on the first tip), mask ${loop.length} points`,
  );
  const front_ = g.frontRound
    ? {
        // the front round is not reached by the outline (the mask leaves it out at any setting):
        // the same pattern on it alone, limited by height
        id: "ribs_front",
        kind: "pattern",
        on: { name: g.frontRound.faces },
        mask: {
          height: {
            axis: "y",
            from: px(0, g.frontRound.y_px[1])[1],
            to: px(0, g.frontRound.y_px[0])[1],
          },
          soft: g.soft ?? 0.001,
        },
        colour: materials.rubber.colour,
        roughness: 0.9,
        pattern: {
          type: "ribs",
          scale_mm: +(Pm * 1000).toFixed(4),
          along: { direction: qw },
          depth_mm: g.depth_mm,
          colour2: g.colour2,
        },
      }
    : null;
  if (front_) extra.push(front_);
  return {
    id: "ribs",
    kind: "pattern",
    on: g.on ?? { body: "fg_strip" },
    mask: {
      outline: {
        points_px: loop.map((p) => [+p[0].toFixed(1), +p[1].toFixed(1)]),
        picture: "side",
        view: "left",
        side: "both",
        ...(g.through ? { through: true } : {}),
      },
      ...(g.soft ? { soft: g.soft } : {}),
    },
    colour: materials.rubber.colour,
    roughness: 0.9,
    pattern: {
      type: "ribs",
      scale_mm: +(Pm * 1000).toFixed(4),
      along: { direction: qw },
      depth_mm: g.depth_mm,
      colour2: g.colour2,
    },
  };
};

const reliefLayers = (p: any) => [
  ...(p.groove ? grooveLayers(p.groove, p.front, "left") : []),
  ...(p.groove ? grooveLayers(p.groove, p.front, "right") : []),
  ...(p.ribs ? [ribLayer(p.ribs, p.front), ...extra.splice(0)] : []),
  // DEBUG=1: the ribs' mask drawn red, to see where the picture outline lands
  ...(p.ribs && (process.env.DEBUG === "1" || process.env.DEBUG === "box")
    ? [
        {
          id: "dbg",
          kind: "fill",
          on: { body: ["fg_strip", "foregrip"] },
          colour: "#ff0000",
          mask:
            process.env.DEBUG === "box"
              ? {
                  outline: {
                    points_px: [
                      [200, 600],
                      [260, 600],
                      [260, 640],
                      [200, 640],
                    ],
                    picture: "side",
                    view: "left",
                    side: "both",
                    through: true,
                  },
                }
              : ribLayer(p.ribs, p.front).mask,
        },
      ]
    : []),
  {
    id: "lining_weave",
    kind: "pattern",
    on: {
      name: ["fg_hole:rim*", "fg_hole_r:top*", "fg_hole_r:inner*"],
    },
    colour: p.liningColour ?? materials.lining.colour,
    roughness: 0.9,
    pattern: { ...p.lining, along: { direction: [0, 1, 0] } },
  },
  ...(p.grain
    ? [
        {
          id: "grain",
          kind: "pattern",
          on: { body: "fg_strip" },
          colour: materials.rubber.colour,
          roughness: 0.92,
          pattern: p.grain,
        },
      ]
    : []),
];

// ---------------------------------------------------------------- evaluate
const load = (dir: string) => {
  const j = JSON.parse(fs.readFileSync(path.join(dir, "weapon.json"), "utf8"));
  const mesh = {
    positions: new Float64Array(j.positions),
    triangles: new Uint32Array(j.triangles),
    region: new Uint32Array(j.region),
    regions: j.regions,
    hardEdges: new Uint32Array(j.hardEdges ?? []),
  };
  const ops = JSON.parse(
    fs.readFileSync(path.join(dir, "recipe.json"), "utf8"),
  );
  return { mesh, ops };
};
const sidePic = await decode(list.side);
const sideSize = [sidePic.width, sidePic.height];
const cache = new St.SurfaceCache({ disk: path.join(list.store, "surface") });
const textured = (which: "G" | "T", relief: boolean) => {
  const { mesh, ops } = load(list[which]);
  bodyOwners(ops);
  let doc = hardDoc(
    "foregrip",
    ops.map((o: any) => [o.id, o.kind, o.stage, o.params, o.inputs]),
  );
  // the side picture as a reference, so masks can be drawn by its pixels (P4.2u: the origin is
  // given here and again in the evaluate context)
  doc = {
    ...doc,
    references: {
      pictures: [
        {
          name: "side",
          file: list.side,
          view: "left",
          mirrored: false,
          kind: "photo",
          size_px: sideSize,
          scale: { from: [0, 0], to: [1, 0], metres: mpp, metres_per_px: mpp },
          origin_px: O,
        },
      ],
      outlines: [],
    },
  } as any;
  doc = St.setUnwrap(
    doc,
    // the maps are kept to 2048 at most (the brief's disk limit)
    { density, maxSize: 2048 },
    { occlusion: { rays: 12 } },
    { relief_edge_mm: P.relief_edge_mm ?? 0.4 },
  ).doc;
  doc = St.assign(doc, assign as any, materials).doc;
  const layers = relief ? reliefLayers(P) : [];
  if (layers.length) doc = St.addLayers(doc, layers as any).doc;
  const t0 = now();
  const r = St.evaluateSurface(doc, mesh, { origin_px: { side: O } }, cache);
  const s = secs(t0);
  const tris = mesh.triangles.length / 3;
  console.log(
    `${which}: ${tris} triangles, map ${r.maps.size} px at ${density} texels/m (${density / 1000} per mm), ${layers.length} relief layers, evaluate ${s} s`,
  );
  console.log(
    r.reply
      .split("\n")
      .filter((l: string) => !/^\s*(gv|gp)_\w+ on /.test(l))
      .slice(0, 60)
      .map((l: string) => `  ${l.slice(0, 400)}`)
      .join("\n"),
  );
  return { r, mesh, tris, s };
};
const G = textured("G", false);
const T = textured("T", true);
for (const m of ["baseColor", "normal", "metallicRoughness"] as const) {
  const img =
    m === "normal"
      ? T.r.maps.normal
      : m === "baseColor"
        ? T.r.maps.baseColor
        : T.r.maps.metallicRoughness;
  if (img)
    fs.writeFileSync(
      path.join(out, `T-${m}.png`),
      encodePNG(T.r.maps.size, T.r.maps.size, img),
    );
}
void mapImage;
if (process.env.DEBUG === "faces" && T.r.maps.height) {
  // relief range per strip face: where the pattern drew and where it did not
  const b = T.r.bake as any;
  const st = new Map<string, [number, number, number]>();
  for (let i = 0; i < b.face.length; i++) {
    const f = b.face[i];
    if (f < 0) continue;
    const n = T.mesh.regions[f]?.name ?? String(f);
    if (!n.startsWith("fg_strip")) continue;
    const h = T.r.maps.height[i] * 1000;
    const s = st.get(n) ?? [Infinity, -Infinity, 0];
    st.set(n, [Math.min(s[0], h), Math.max(s[1], h), s[2] + 1]);
  }
  for (const [n, s] of st)
    console.log(
      `face ${n}: ${s[2]} texels, relief ${s[0].toFixed(2)} to ${s[1].toFixed(2)} mm`,
    );
}

// ---------------------------------------------------------------- sheets
const keys: Record<string, [number, number, number]> = {
  side: [0.45, 0.75, 0.45],
  ob1: [-0.2, 0.9, 0.35],
  ob2: [0.35, 0.8, 0.5],
};
type Pair = [string, V2, V2, string, number];
const ob1Pairs: Pair[] = [
  ["rod_front", [1218, 232], [1018, 890], "", 0],
  ["rod_rear", [1320, 232], [1105, 957], "", 0],
  ["frame_a", [1321, 322.5], [1042.5, 1010], "frame", 0.011],
  ["frame_f", [1377.5, 470], [975, 1164], "frame", 0.011],
  ["upr_b", [1415, 322.5], [1120, 1099], "upright", 0.012],
  ["upr_d", [1415, 422.5], [1045, 1170], "upright", 0.012],
  ["padb_c", [1451.5, 322.5], [1148.5, 1120], "pad_bracket", 0.015],
  ["padb_e", [1451.5, 422.5], [1075, 1191], "pad_bracket", 0.015],
  ["grip_g1", [915, 596], [540, 929], "grip", 0.016],
  ["foot_g2", [996.5, 611.5], [582.5, 997.5], "foot", 0.015],
  ["toe_pin", [879, 704], [440, 984], "foot", 0.015],
  ["rx_g4", [763.5, 460], [542.5, 750], "lower", 0.015],
  ["hous_f", [573, 53], [703, 403], "housing", 0.02],
  ["fg_low", [391, 664], [172, 668], "foregrip", 0.011],
  ["fg_pin", [480, 646], [238, 703], "fg_pin", 0.012],
];
const ob2Pairs: Pair[] = [
  ["rod_front", [1218, 232], [1136, 471], "", 0],
  ["rod_rear", [1320, 232], [1206, 499], "", 0],
  ["frame_a", [1321, 322.5], [1173, 574], "frame", 0.011],
  ["frame_f", [1377.5, 470], [1159, 724], "frame", 0.011],
  ["upr_b", [1415, 322.5], [1272, 627], "upright", 0.012],
  ["upr_d", [1415, 422.5], [1227, 708], "upright", 0.012],
  ["padb_c", [1451.5, 322.5], [1298, 634], "pad_bracket", 0.015],
  ["padb_e", [1451.5, 422.5], [1253, 718], "pad_bracket", 0.015],
  ["grip_g1", [915, 596], [739, 655], "grip", 0.016],
  ["foot_g2", [996.5, 611.5], [793, 699], "foot", 0.015],
  ["toe_pin", [879, 704], [675, 730], "foot", 0.015],
  ["rx_g4", [763.5, 460], [706, 512], "lower", 0.015],
  ["hous_f", [573, 53], [761, 193], "housing", 0.02],
  ["fg_low", [391, 664], [407, 555], "foregrip", 0.011],
  ["fg_pin", [480, 646], [461, 565], "fg_pin", 0.012],
];
const rgbaPng = async (file: string, name: string) => {
  const p = await decode(file);
  const d = new Uint8ClampedArray(p.width * p.height * 4);
  for (let i = 0; i < p.width * p.height; i++) {
    for (let c = 0; c < 3; c++)
      d[i * 4 + c] = p.data[i * p.channels + Math.min(c, p.channels - 1)];
    d[i * 4 + 3] = 255;
  }
  const f = path.join(list.out, `${name}-rgba.png`);
  if (!fs.existsSync(f)) fs.writeFileSync(f, encodePNG(p.width, p.height, d));
  return { file: f, W: p.width, H: p.height };
};
const cameraOf = async (k: "ob1" | "ob2") => {
  const ref = await rgbaPng(list[k], k);
  const pairs = k === "ob1" ? ob1Pairs : ob2Pairs;
  const c = D.solvePointCamera(
    pairs.map(([name, s, g, grp, x]) => ({
      name,
      model: px(s[0], s[1], x),
      picture: [g[0], g[1]],
      ...(grp ? { free: grp } : {}),
    })),
    ref.W,
    ref.H,
    { fov: [10, 60] },
  );
  console.log(`${k} camera: ${c.lines[0]}`);
  const lc = lookCameraOf(c.basis, ref.W, ref.H, 0.4);
  return {
    W: ref.W,
    file: ref.file,
    view: {
      camera: {
        fov: lc.fov,
        matrix: lc.matrix,
        projection: lc.projection,
        aspect: lc.aspect,
      },
      name: k,
    },
  };
};
const studio = new Studio();
const H = 520;
const tms = {
  G: texturedMesh(G.mesh, G.r.layout, G.r.maps, { occlusion: 0.6 }),
  T: texturedMesh(T.mesh, T.r.layout, T.r.maps, { occlusion: 0.6 }),
};
const t1 = now();
for (const k of ["side", "ob1", "ob2"] as const) {
  // a perspective reference with a crop crops the picture only (the model tile keeps the whole
  // picture's framing): so the whole picture is drawn and both tiles are cut to the crop here
  const cam = k === "side" ? null : await cameraOf(k);
  const reference = cam
    ? { file: cam.file, view: cam.view, overlay: false }
    : {
        file: list.side,
        view: "left",
        mpp,
        origin: O,
        crop: list.crops.side,
        overlay: false,
      };
  const panels: Buffer[] = [];
  for (const w of ["G", "T"] as const) {
    const s = await studio.sheet(tms[w], {
      mode: "textured",
      tile: cam ? 2400 : 700,
      edges: false,
      light: { key: keys[k], space: "world" },
      views: [],
      reference,
    } as never);
    const tiles = (s as any).tiles as {
      name: string;
      x: number;
      y: number;
      w: number;
      h: number;
    }[];
    if (w === "G")
      console.log(
        `${k} tiles: ${tiles.map((t) => `${t.name} ${t.x},${t.y} ${t.w}x${t.h}`).join("; ")}`,
      );
    const pick = (i: number) => {
      const t = tiles[i]!;
      let box = { left: t.x, top: t.y, width: t.w, height: t.h };
      if (cam) {
        const f = t.w / cam.W;
        const c = list.crops[k] as number[];
        box = {
          left: t.x + Math.round(c[0]! * f),
          top: t.y + Math.round(c[1]! * f),
          width: Math.round(c[2]! * f),
          height: Math.round(c[3]! * f),
        };
      }
      return sharp(Buffer.from(s.png))
        .extract(box)
        .resize({ height: H })
        .png()
        .toBuffer();
    };
    if (w === "G") panels.push(await pick(0));
    panels.push(await pick(tiles.length > 1 ? 1 : 0));
  }
  const ws = await Promise.all(
    panels.map(async (b) => (await sharp(b).metadata()).width as number),
  );
  let x = 0;
  const comp = panels.map((b, i) => {
    const e = { input: b, left: x, top: 0 };
    x += ws[i]! + 6;
    return e;
  });
  const f = path.join(out, `${k}.png`);
  await sharp({
    create: { width: x, height: H, channels: 3, background: "#101010" },
  })
    .composite(comp)
    .png()
    .toFile(f);
  console.log(`${f}: picture crop | G (geometry grooves) | T (texture), ${k}`);
}
if (process.env.CLOSEUPS) {
  // does `closeups` draw the textured model? clay from the mesh, the textured mesh as colour
  const { closeups } = await import(S("compare/closeups.ts"));
  const { fromRegionMesh } = await import(S("look/mesh.ts"));
  const t2 = now();
  const c = await closeups(
    { clay: fromRegionMesh(T.mesh, "clay"), colour: tms.T },
    {
      asset: "the compact weapon",
      pictures: [
        {
          name: "side",
          file: list.side,
          camera: { view: "left", mpp, origin: O },
          extra: [{ name: "foregrip", box: list.crops.side }],
          grid: [1, 1],
        },
      ],
      out: path.join(out, "closeups"),
      parts: false,
      studio,
    },
  );
  console.log(`closeups ${secs(t2)} s:\n${c.lines.join("\n").slice(0, 1500)}`);
}
console.log(
  `sheets ${secs(t1)} s; G ${G.tris} tris evaluate ${G.s} s; T ${T.tris} tris evaluate ${T.s} s; T maps ${T.r.maps.size} px`,
);
await studio.close();
process.exit(0);
