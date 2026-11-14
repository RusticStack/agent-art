// Look service: tiles at one stated scale, perspective cameras, close-ups with a scale bar.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import {
  Studio,
  resolveView,
  sheetLine,
} from "../../../src/core3d/look/sheet.ts";
import type { Mesh } from "../../../src/core3d/look/mesh.ts";
import { box, extrude } from "./solids.ts";
import { diffCount, hex, modelPixels } from "./pixels.ts";
import type { Img } from "./pixels.ts";

let studio: Studio;
before(async () => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});

function shift(m: Mesh, d: [number, number, number]): Mesh {
  const p = Float32Array.from(m.positions);
  for (let i = 0; i < p.length; i += 3) {
    p[i] += d[0];
    p[i + 1] += d[1];
    p[i + 2] += d[2];
  }
  return { positions: p, indices: m.indices };
}
function join(a: Mesh, b: Mesh): Mesh {
  const n = a.positions.length / 3;
  return {
    positions: Float32Array.from([...a.positions, ...b.positions]),
    indices: Uint32Array.from([
      ...a.indices,
      ...Array.from(b.indices, (v) => v + n),
    ]),
  };
}

/** Backdrop pixels along one row of a tile, as runs [start, length]. */
function backdropRuns(
  img: Img,
  t: { x: number; w: number },
  y: number,
  backdrop: string,
) {
  const [br, bg, bb] = hex(backdrop);
  const runs: [number, number][] = [];
  let start = -1;
  for (let x = t.x; x <= t.x + t.w; x++) {
    const i = (y * img.width + x) * 4;
    const isBack =
      x < t.x + t.w &&
      Math.abs(img.rgba[i] - br) +
        Math.abs(img.rgba[i + 1] - bg) +
        Math.abs(img.rgba[i + 2] - bb) <=
        12;
    if (isBack && start < 0) start = x;
    if (!isBack && start >= 0) {
      runs.push([start - t.x, x - start]);
      start = -1;
    }
  }
  return runs;
}

test("scale shared: every tile has the same metres per pixel, sizes compare across tiles", async () => {
  const m = box(0.4, 0.2, 0.1);
  const s = await studio.sheet(m, {
    views: ["front", "left", "top"],
    tile: 700,
    scale: "shared",
    edges: false,
  });
  const mpps = s.tiles.map((t) => t.mpp as number);
  assert.ok(
    mpps.every((v) => Math.abs(v - mpps[0]) < 1e-12),
    `${mpps}`,
  );
  assert.equal(s.scale.mode, "shared");
  assert.equal(s.scale.mpp, mpps[0]);
  const img = await studio.decode(s.png);
  const [front, left, top] = s.tiles.map((t) =>
    modelPixels(img, t, s.backdrop),
  );
  const mpp = mpps[0];
  // front shows x (0.4) by y (0.2); left shows z (0.1) by y; top shows x by z
  assert.ok(
    Math.abs(front.w - 0.4 / mpp) <= 3,
    `front ${front.w} px vs ${0.4 / mpp}`,
  );
  assert.ok(
    Math.abs(left.w - 0.1 / mpp) <= 3,
    `left ${left.w} px vs ${0.1 / mpp}`,
  );
  assert.ok(Math.abs(left.h - front.h) <= 2, "same height on every tile");
  assert.ok(Math.abs(top.h - 0.1 / mpp) <= 3);
  const line = sheetLine(s, "out/x.png");
  assert.match(line, /^out\/x\.png \| /);
  assert.match(line, /scale \d+(\.\d+)? mm\/px on every tile/);
});

test("scale default: each tile fits its own view, and the reply says the scales differ", async () => {
  const s = await studio.sheet(box(0.4, 0.2, 0.1), {
    views: ["front", "left"],
    tile: 700,
  });
  assert.notEqual(s.tiles[0].mpp, s.tiles[1].mpp);
  assert.equal(s.scale.mpp, null);
  assert.match(
    sheetLine(s, "a.png"),
    /scale per tile: front \d+(\.\d+)? mm\/px, left .*"shared"/,
  );
});

test("scale fixed: 1 mm per pixel draws a 0.4 m edge 400 px long; the band carries a scale bar", async () => {
  const s = await studio.sheet(box(0.4, 0.2, 0.1), {
    views: ["front"],
    tile: 700,
    scale: 0.001,
    edges: false,
  });
  const img = await studio.decode(s.png);
  const t = s.tiles[0];
  const px = modelPixels(img, t, s.backdrop);
  assert.ok(Math.abs(px.w - 400) <= 2, `width ${px.w}`);
  // scale bar: 0.001 m/px * 700 px * 0.25 = 0.175 m -> nice length 0.1 m = 100 px, drawn in the band
  const y = t.y - 20;
  let run = 0,
    best = 0;
  for (let x = t.x + t.w / 2; x < t.x + t.w; x++) {
    const i = (y * img.width + x) * 4;
    if (img.rgba[i] > 200 && img.rgba[i + 1] > 200) run++;
    else run = 0;
    best = Math.max(best, run);
  }
  assert.ok(Math.abs(best - 100) <= 2, `scale bar ${best} px`);
  await assert.rejects(studio.sheet(box(1, 1, 1), { scale: -1 }), /above 0/);
});

test("perspective camera: the nearer of two equal cubes is drawn larger, by the distance ratio", async () => {
  const c = 0.2;
  const near = shift(box(c, c, c), [-0.3, 0, 0.5]);
  const far = shift(box(c, c, c), [0.3, 0, -0.5]);
  const s = await studio.sheet(join(near, far), {
    views: [{ name: "persp", camera: { fov: 40, az: 0, el: 0, distance: 2 } }],
    tile: 700,
    edges: false,
  });
  assert.equal(s.tiles[0].mpp, null);
  const img = await studio.decode(s.png);
  const t = s.tiles[0];
  const half = (x0: number) =>
    modelPixels(img, { ...t, x: t.x + x0, w: t.w / 2 }, s.backdrop);
  const l = half(0),
    r = half(t.w / 2);
  // camera at z 2: the near front face (z 0.6) is 1.4 m away, the far one (z -0.4) 2.4 m
  const ratio = l.h / r.h;
  assert.ok(
    Math.abs(ratio - 2.4 / 1.4) < 0.12,
    `size ratio ${ratio.toFixed(3)}`,
  );
  assert.match(sheetLine(s, "p.png"), /perspective/);
});

test("perspective camera: position and target, az/el/distance and a full matrix give the same picture", async () => {
  const m = box(0.3, 0.2, 0.1);
  const d = 1.5,
    az = (30 * Math.PI) / 180,
    el = (20 * Math.PI) / 180;
  const pos: [number, number, number] = [
    d * Math.sin(az) * Math.cos(el),
    d * Math.sin(el),
    d * Math.cos(az) * Math.cos(el),
  ];
  // camera to world: columns are right, up, back (-forward), position
  const f = pos.map((v) => -v / d);
  const r0 = [f[1] * 0 - f[2] * 1, f[2] * 0 - f[0] * 0, f[0] * 1 - f[1] * 0];
  const rl = Math.hypot(...r0);
  const right = r0.map((v) => v / rl);
  const up = [
    right[1] * f[2] - right[2] * f[1],
    right[2] * f[0] - right[0] * f[2],
    right[0] * f[1] - right[1] * f[0],
  ];
  const matrix = [...right, 0, ...up, 0, ...f.map((v) => -v), 0, ...pos, 1];
  const opts = (camera: object) => ({
    views: [{ name: "c", camera }],
    tile: 700,
    edges: false,
  });
  const a = await studio.sheet(
    m,
    opts({ fov: 35, az: 30, el: 20, distance: d }),
  );
  const b = await studio.sheet(
    m,
    opts({ fov: 35, position: pos, target: [0, 0, 0] }),
  );
  const c = await studio.sheet(m, opts({ fov: 35, matrix }));
  const ia = await studio.decode(a.png);
  const db = diffCount(ia, await studio.decode(b.png));
  const dc = diffCount(ia, await studio.decode(c.png));
  assert.ok(db.pixels < 200, `position form differs in ${db.pixels} px`);
  assert.ok(dc.pixels < 200, `matrix form differs in ${dc.pixels} px`);
  assert.throws(
    () => resolveView({ camera: { fov: 30 } }),
    /needs a position, a matrix, or az, el and distance/,
  );
  assert.throws(
    () => resolveView({ camera: { fov: 200, distance: 1 } }),
    /fov 200 is outside/,
  );
});

/** A 0.7 m bar with one 3 mm wide, 3 mm deep notch across its top. */
function notchedBar(): Mesh {
  const L = 0.7,
    H = 0.05,
    w = 0.003,
    d = 0.003,
    x = 0.1;
  return extrude(
    [
      [-L / 2, -H / 2],
      [L / 2, -H / 2],
      [L / 2, H / 2],
      [x + w / 2, H / 2],
      [x + w / 2, H / 2 - d],
      [x - w / 2, H / 2 - d],
      [x - w / 2, H / 2],
      [-L / 2, H / 2],
    ],
    0.05,
  );
}

test("close-up: a 3 mm notch on a 0.7 m bar is a few pixels in the whole view and over 40 px in a close-up", async () => {
  const bar = notchedBar();
  const whole = await studio.sheet(bar, { views: ["front"], tile: 760 });
  const near = await studio.sheet(bar, {
    views: ["front"],
    tile: 760,
    close: {
      box: [
        [0.08, 0.015, -0.03],
        [0.12, 0.03, 0.03],
      ],
      pad: 0.002,
    },
  });
  const notchPx = (s: typeof whole, img: Img) => {
    const t = s.tiles[0];
    const mpp = t.mpp as number;
    // the row 1.5 mm below the bar's top: find it from the model's top in the tile
    const px = modelPixels(img, t, s.backdrop);
    let top = t.y;
    for (let y = t.y; y < t.y + t.h; y++) {
      const runs = backdropRuns(img, t, y, s.backdrop);
      if (runs.length > 1 || (runs.length === 1 && runs[0][1] < t.w)) {
        top = y;
        break;
      }
    }
    const y = Math.round(top + 0.0015 / mpp);
    const inner = backdropRuns(img, t, y, s.backdrop).filter(
      ([x0, len]) => x0 > 0 && x0 + len < t.w,
    );
    return {
      mpp,
      gap: inner.length ? Math.max(...inner.map((r) => r[1])) : 0,
      px,
    };
  };
  const w = notchPx(whole, await studio.decode(whole.png));
  const n = notchPx(near, await studio.decode(near.png));
  console.log(
    `notch 3 mm: whole view ${w.gap} px at ${(w.mpp * 1000).toFixed(3)} mm/px, close-up ${n.gap} px at ${(n.mpp * 1000).toFixed(4)} mm/px`,
  );
  assert.ok(w.gap <= 6, `whole view ${w.gap} px`);
  assert.ok(n.gap >= 40, `close-up ${n.gap} px`);
  assert.ok(
    Math.abs(n.gap - 0.003 / n.mpp) <= 3,
    "close-up width matches its scale",
  );
  assert.ok(near.close, "close-up box reported");
  assert.match(sheetLine(near, "c.png"), /close-up of \[/);
});

test("close-up by region name, and an unknown region skipped with the known ones named", async () => {
  const bar = notchedBar();
  const T = bar.indices.length / 3;
  const region = new Uint32Array(T);
  for (let t = 0; t < T; t++) {
    let cx = 0;
    for (let k = 0; k < 3; k++)
      cx += bar.positions[bar.indices[t * 3 + k] * 3] / 3;
    // the notch walls and floor sit at x 0.0985..0.1015
    const xs = [0, 1, 2].map((k) => bar.positions[bar.indices[t * 3 + k] * 3]);
    region[t] = xs.every((x) => Math.abs(x - 0.1) < 0.0016) ? 1 : 0;
    void cx;
  }
  const m: Mesh = { ...bar, region, regionNames: ["bar:body", "notch:walls"] };
  const s = await studio.sheet(m, {
    views: ["front"],
    tile: 760,
    close: { region: "notch" },
  });
  const mpp = s.tiles[0].mpp as number;
  assert.ok(0.003 / mpp > 40, `notch ${0.003 / mpp} px`);
  const g = await studio.sheet(m, {
    views: ["front"],
    close: { region: "grip" },
  });
  assert.ok(g.tiles.length >= 1, "the sheet is still made");
  assert.equal(g.close, null, "no close-up when no name matches");
  assert.deepEqual(g.skipped, [
    "close grip: no region of that name (regions: bar:body, notch:walls)",
  ]);
});
