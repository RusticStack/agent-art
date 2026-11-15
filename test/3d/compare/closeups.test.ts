// Close-up sheets: a generated craft of boxes rendered through a known view is the picture; the
// model is the same craft with planted changes. The call cuts both into the same tiles and part
// crops (one per copy of a mirrored body), states how far the model sits off the picture, crops
// places the document does not state, writes a findings file the check refuses unfilled, and on a
// second call after a model change renders the model only and reuses the picture panels.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  makeMesh,
  type RegionMesh,
} from "../../../src/core3d/kernel/mesh/types.ts";
import type { Basis } from "../../../src/core3d/ref/campairs.ts";
import { encodePng, decode } from "../../../src/core3d/backends/picture.ts";
import {
  renderModel,
  type SheetCamera,
} from "../../../src/core3d/compare/picture-sheet.ts";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import {
  closeups,
  closeupsCheck,
  type CloseupsSpec,
} from "../../../src/core3d/compare/closeups.ts";
import { HEADS } from "../../../src/core3d/compare/closeups-findings.ts";

type V3 = [number, number, number];

/** Named boxes (a mirrored pair under one name): faces as regions `<body>:<face>~<material>`. */
function craft(
  o: {
    noFin?: boolean;
    podShift?: number;
    podOut?: number;
    noseLong?: number;
  } = {},
): RegionMesh {
  const s = o.podShift ?? 0;
  const w = o.podOut ?? 0;
  const n = o.noseLong ?? 0;
  const boxes: [string, string, V3, V3][] = [
    ["hull", "paint", [-0.6, -0.4, -4], [0.6, 0.5, 3]],
    ["nose", "paint", [-0.35, -0.3, 3], [0.35, 0.2, 4.5 + n]],
    ["pod", "red", [2.0 + w, -0.5, -2.2 + s], [2.8 + w, 0.3, 1.4 + s]],
    ["pod", "red", [-2.8 - w, -0.5, -2.2 + s], [-2.0 - w, 0.3, 1.4 + s]],
    ["wing", "paint", [0.6, -0.1, -1.8], [2.0, 0.05, 0.8]],
    ["wing", "paint", [-2.0, -0.1, -1.8], [-0.6, 0.05, 0.8]],
  ];
  if (!o.noFin) boxes.push(["fin", "red", [-0.05, 0.5, -4], [0.05, 1.6, -2.6]]);
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  const names: string[] = [];
  const F: [number, number, number, number, string][] = [
    [0, 1, 3, 2, "x0"],
    [4, 6, 7, 5, "x1"],
    [0, 4, 5, 1, "y0"],
    [2, 3, 7, 6, "y1"],
    [0, 2, 6, 4, "z0"],
    [1, 5, 7, 3, "z1"],
  ];
  for (const [b, mat, lo, hi] of boxes) {
    const v0 = pos.length / 3;
    for (let i = 0; i < 8; i++)
      pos.push(
        i & 4 ? hi[0] : lo[0],
        i & 2 ? hi[1] : lo[1],
        i & 1 ? hi[2] : lo[2],
      );
    for (const [a, c, d, e, f] of F) {
      const name = `${b}:${f}~${mat}`;
      let r = names.indexOf(name);
      if (r < 0) ((r = names.length), names.push(name));
      tri.push(v0 + a, v0 + c, v0 + d, v0 + a, v0 + d, v0 + e);
      reg.push(r, r);
    }
  }
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
  });
}

const MATERIALS = {
  paint: { colour: "#c8ccd2", roughness: 0.4, metallic: 0.3 },
  red: { colour: "#b3262d", roughness: 0.4, metallic: 0 },
};

const W = 640;
const H = 320;
const MPP = 0.025;
// the top view: picture right +x, picture up -z
const TOP = {
  view: "top" as const,
  mpp: MPP,
  origin: [320, 160] as [number, number],
};

function basis(): Basis {
  const P: V3 = [9, 7, 10];
  const nn = (v: V3): V3 => {
    const l = Math.hypot(...v);
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const f = nn([-P[0], -P[1], -P[2]]);
  const r = nn([-f[2], 0, f[0]]);
  const u: V3 = [
    r[1] * f[2] - r[2] * f[1],
    r[2] * f[0] - r[0] * f[2],
    r[0] * f[1] - r[1] * f[0],
  ];
  return {
    P,
    r,
    u,
    f,
    F: H / 2 / Math.tan((30 * Math.PI) / 360),
    cx: W / 2,
    cy: H / 2,
  };
}

let dir = "";
let studio: Studio;
const truth = craft();

async function picture(name: string, camera: SheetCamera): Promise<string> {
  const r = renderModel(truth, {
    camera,
    width: W,
    height: H,
    materials: MATERIALS,
  });
  const file = path.join(dir, `${name}.png`);
  await encodePng(r.raster, file);
  return file;
}

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "closeups-"));
  studio = new Studio();
});
after(async () => {
  await studio.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("tiles and part crops: same boxes in picture and model, one crop per copy, background skipped, json and findings", async () => {
  const top = await picture("top", TOP);
  const out = path.join(dir, "a");
  // the model lacks the fin: a planted difference
  const r = await closeups(craft({ noFin: true }), {
    asset: "the generated craft",
    pictures: [{ name: "top", file: top, camera: TOP }],
    out,
    materials: MATERIALS,
    grid: [4, 3],
    studio,
  } as CloseupsSpec);
  assert.match(
    r.lines[0]!,
    /^closeups: \d+ sheets for 1 picture of the generated craft; open .*index\.png first/,
  );
  const v = r.views[0]!;
  assert.ok(v.render[1] >= 700, "the render is at least 700 px tall");
  assert.ok(v.scale >= 2);
  // the craft is aligned: its silhouette lies on the picture's
  assert.ok(v.alignment, v.alignment_note);
  assert.ok(v.alignment!.median_px <= 1.5, v.alignment_note);
  assert.equal(v.alignment!.places_not_measured, false);
  // corners of a 4 x 3 grid over a 640 x 320 picture hold no craft: skipped and counted
  assert.ok(v.background_skipped >= 1, `skipped ${v.background_skipped}`);
  assert.equal(v.tiles + v.background_skipped, v.grid.cols * v.grid.rows);
  // the mirrored pod gives one crop per copy, each round its own copy only
  const pods = r.sheets.filter((s) => s.id.startsWith("part pod"));
  assert.deepEqual(pods.map((s) => s.id).sort(), [
    "part pod +x",
    "part pod -x",
  ]);
  const px = pods.find((s) => s.id === "part pod +x")!;
  // +x is picture right in the top view: its box lies right of the centre, and only that copy
  assert.ok(px.box_px[0] > 320, JSON.stringify(px.box_px));
  // the copy is 32 px wide (x 400 to 432) with its margin; both copies would span 224 px
  assert.ok(px.box_px[2] < 120, JSON.stringify(px.box_px));
  assert.ok(
    Math.abs(px.box_px[0] + px.box_px[2] / 2 - 416) < 1,
    JSON.stringify(px.box_px),
  );
  assert.deepEqual((px.box_m as { min: V3 }).min, [2, -0.5, -2.2]);
  // the missing fin: no part crop (the model has none), but the tile over it shows it in the picture
  assert.ok(!r.sheets.some((s) => s.id === "part fin"));
  for (const s of r.sheets) assert.ok(fs.existsSync(s.file), s.file);
  assert.ok(fs.existsSync(v.index));
  // the sheet: picture, clay, colour side by side at one scale
  const sh = await decode(pods[0]!.file);
  assert.ok(
    sh.width > 3 * 360 * (pods[0]!.box_px[2] / pods[0]!.box_px[3]) * 0.9,
  );
  const json = JSON.parse(fs.readFileSync(r.sheetsJson, "utf8"));
  assert.equal(json.asset, "the generated craft");
  assert.equal(json.sheets.length, r.sheets.length);
  for (const k of ["view", "kind", "id", "box_px", "box_m", "file"])
    assert.ok(k in json.sheets[0], k);
  // findings: one empty entry per sheet under the five heads
  const f = JSON.parse(fs.readFileSync(r.findings, "utf8"));
  assert.equal(f.sheets.length, r.sheets.length);
  for (const h of HEADS) assert.equal(f.sheets[0][h], "");
  assert.match(r.lines.at(-1)!, /^cost: 2 renders .* s, \d+ sheets/);
});

test("alignment stated: a model off the picture says places are not measured; align tile shifts the panels", async () => {
  // the picture's origin 20 px left of where the model is placed: the model sits 20 px right
  const top = await picture("off", { ...TOP, origin: [300, 160] });
  const out = path.join(dir, "b");
  const r = await closeups(craft(), {
    asset: "the generated craft",
    pictures: [{ name: "top", file: top, camera: TOP }],
    out,
    materials: MATERIALS,
    grid: [3, 2],
    align: "tile",
    parts: false,
    studio,
  });
  const v = r.views[0]!;
  assert.ok(
    v.alignment!.median_px > 8 && v.alignment!.median_px < 30,
    v.alignment_note,
  );
  assert.ok(
    Math.abs(v.alignment!.median_m - v.alignment!.median_px * MPP) < 1e-3,
  );
  assert.equal(v.alignment!.places_not_measured, true);
  assert.match(r.lines[0]!, /places in this view are not measured/);
  const shifted = r.sheets.filter((s) => s.shift_px);
  assert.ok(shifted.length >= 1);
  for (const s of shifted) {
    assert.ok(Math.abs(s.shift_px![0] - 20) <= 2, JSON.stringify(s.shift_px));
    assert.ok(Math.abs(s.shift_px![1]) <= 2, JSON.stringify(s.shift_px));
    assert.equal(s.places_not_measured, true);
  }
});

test("a solved perspective camera places the model on the picture; extra places are cropped by box", async () => {
  const B = basis();
  const pers = await picture("persp", { basis: B });
  const out = path.join(dir, "c");
  const r = await closeups(craft(), {
    asset: "the generated craft",
    pictures: [
      {
        name: "persp",
        file: pers,
        camera: { basis: B },
        extra: [{ name: "lamp", box: [100, 100, 30, 20] }],
      },
    ],
    out,
    materials: MATERIALS,
    parts: ["pod"],
    studio,
  });
  const v = r.views[0]!;
  assert.ok(v.alignment!.median_px <= 1.5, v.alignment_note);
  const ex = r.sheets.find((s) => s.id === "extra lamp")!;
  assert.equal(ex.kind, "extra");
  assert.ok(ex.box_px[0] < 100 && ex.box_px[2] > 30);
  // nearer and farther copy named through the camera
  const pods = r.sheets.filter((s) => s.kind === "part");
  assert.equal(pods.length, 2);
  assert.ok(pods.some((s) => /nearer the camera/.test(s.note ?? "")));
  assert.ok(pods.some((s) => /farther from the camera/.test(s.note ?? "")));
});

test("findings check refuses an unfilled sheet and counts per head and kind", async () => {
  const top = await picture("top2", TOP);
  const out = path.join(dir, "d");
  const r = await closeups(craft(), {
    asset: "the generated craft",
    pictures: [{ name: "top", file: top, camera: TOP }],
    out,
    materials: MATERIALS,
    grid: [2, 2],
    parts: ["hull"],
    studio,
  });
  assert.throws(
    () => closeupsCheck(r.findings),
    /sheets are not filled; first: top tile r0c0 \(shape, edges, missing, extra, surface\)/,
  );
  const f = JSON.parse(fs.readFileSync(r.findings, "utf8"));
  for (const s of f.sheets) for (const h of HEADS) s[h] = "nothing seen";
  f.sheets[0].shape = "the nose is a block where the picture is pointed";
  f.sheets[0].kinds = ["wrong outline"];
  f.sheets.at(-1).missing = "the fin (1)";
  f.sheets.at(-1).kinds = ["missing part", "wrong outline"];
  f.sheets[1].edges = "";
  assert.throws(() => closeupsCheck(f), /1 of \d+ sheets are not filled/);
  f.sheets[1].edges = "agrees";
  const c = closeupsCheck(f);
  assert.equal(c.perHead.shape, 1);
  assert.equal(c.perHead.missing, 1);
  assert.equal(c.perHead.edges, 0);
  assert.equal(c.perSheetKind.tile, 1);
  assert.equal(c.perSheetKind.part, 1);
  assert.equal(c.perKind["wrong outline"], 2);
  assert.match(c.lines[0]!, /findings per head: shape 1, edges 0, missing 1/);
});

test("a second call after a model change renders the model only and reuses the picture panels", async () => {
  const top = await picture("top3", TOP);
  const out = path.join(dir, "e");
  const spec: CloseupsSpec = {
    asset: "the generated craft",
    pictures: [{ name: "top", file: top, camera: TOP }],
    out,
    materials: MATERIALS,
    grid: [3, 2],
    parts: ["hull"],
    studio,
  };
  const a = await closeups(craft({ noFin: true }), spec);
  assert.equal(a.reused, 0);
  assert.equal(a.views[0]!.picture_reused, false);
  // the tile over the fin (picture x 320, y 0 to 56)
  const tile = a.sheets.find(
    (s) =>
      s.kind === "tile" &&
      s.box_px[0] < 316 &&
      s.box_px[0] + s.box_px[2] > 324 &&
      s.box_px[1] < 20,
  )!;
  const before = await decode(tile.file);
  const b = await closeups(craft(), spec);
  assert.equal(b.renders, 2);
  assert.equal(b.views[0]!.picture_reused, true);
  assert.equal(b.reused, b.sheets.length);
  assert.match(b.lines.at(-1)!, /reused \d+ from the earlier call/);
  // the picture panel is the same; the model panels changed (the fin is back)
  const after = await decode(b.sheets.find((s) => s.id === tile.id)!.file);
  assert.equal(after.width, before.width);
  assert.ok(!Buffer.from(after.data).equals(Buffer.from(before.data)));
});

test("a view that lies on the picture names the tiles where a part is out of place", async () => {
  const top = await picture("top4", TOP);
  const r = await closeups(craft({ podOut: 0.5 }), {
    asset: "the generated craft",
    pictures: [{ name: "top", file: top, camera: TOP }],
    out: path.join(dir, "f"),
    materials: MATERIALS,
    grid: [4, 3],
    parts: false,
    studio,
  });
  const v = r.views[0]!;
  assert.equal(v.alignment!.places_not_measured, false, v.alignment_note);
  const off = r.sheets.filter((s) => s.off_here);
  assert.ok(off.length >= 1);
  // the pods lie 20 px out: picture x 188 to 240 and 400 to 452 hold the old and the new
  // place; every flagged tile holds one
  for (const s of off)
    assert.ok(
      (s.box_px[0] < 240 && s.box_px[0] + s.box_px[2] > 188) ||
        (s.box_px[0] < 452 && s.box_px[0] + s.box_px[2] > 400),
      JSON.stringify(s.box_px),
    );
});
