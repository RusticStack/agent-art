// A stated surround for reflections: soft boxes over a floor and a horizon, generated at render
// time. Polished metal reflects the boxes sharply, satin blurred; a bevel lights because it faces
// a box; pale gloss keeps its highlight inside range under the roll-off. Without `environment`
// and `tone` a sheet is drawn exactly as before.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  Studio,
  sheetLine,
  type Sheet,
} from "../../../src/core3d/look/sheet.ts";
import {
  environmentRadiance,
  rolloff,
  wireEnvironment,
} from "../../../src/core3d/look/environment.ts";
import { ball, bevelBox, join } from "./lookshapes.ts";

let studio: Studio;
before(async () => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});

const EVID = process.env.LOOK_EVIDENCE;
const save = (s: Sheet, f: string) => {
  if (EVID) fs.writeFileSync(`${EVID}/${f}.png`, s.png);
};

/** Luminance per pixel of one tile, row by row (tile pixels). */
async function tileLum(s: Sheet, k = 0) {
  const img = await studio.decode(s.png);
  const t = s.tiles[k];
  const l = new Float32Array(t.w * t.h);
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      const i = ((t.y + y) * img.width + t.x + x) * 4;
      l[y * t.w + x] =
        0.2126 * img.rgba[i] +
        0.7152 * img.rgba[i + 1] +
        0.0722 * img.rgba[i + 2];
    }
  return { l, w: t.w, h: t.h };
}
const mean = (a: number[]) =>
  a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);

const mirror = { colour: "#d0d0d0", roughness: 0.05, metallic: 1 };
const front = {
  views: ["front"],
  tile: 700,
  edges: false as const,
  surround: "dark" as const,
};

test("the surround is stated and generated: presets name their boxes, a box lights the side of a mirror ball that faces it", async () => {
  // the radiance itself: inside a box, outside it, the floor, the horizon band
  const w = wireEnvironment({
    boxes: [{ dir: [1, 0, 0], size: 20, strength: 4 }],
    floor: { colour: "#ffffff", strength: 0.5 },
    horizon: { colour: "#ffffff", strength: 1, width: 10 },
  });
  assert.ok(environmentRadiance(w, [1, 0.01, 0.01])[0] > 4);
  assert.ok(environmentRadiance(w, [0, 1, 0])[0] < 0.01, "sky stated black");
  assert.ok(
    Math.abs(environmentRadiance(w, [0, -1, 0])[0] - 0.5) < 1e-6,
    "floor",
  );
  assert.ok(environmentRadiance(w, [0, 0.02, -1])[0] > 0.9, "horizon band");
  // one box on the camera's right, nothing else: the ball's right half carries it
  const m = join([ball("b", [0, 0, 0], 0.05, 64)]);
  const env = {
    boxes: [
      { dir: [1, 0, 0.4] as [number, number, number], size: 40, strength: 3 },
    ],
  };
  const s = await studio.sheet(m, {
    ...front,
    assign: [{ region: "b", material: mirror }],
    environment: env,
  });
  save(s, "env-box-right");
  const { l, w: W, h: H } = await tileLum(s);
  const left: number[] = [],
    right: number[] = [];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const v = l[y * W + x];
      (x < W / 2 ? left : right).push(v);
    }
  const brightR = right.filter((v) => v > 200).length;
  const brightL = left.filter((v) => v > 200).length;
  assert.ok(
    brightR > 2000 && brightL < brightR / 20,
    `bright px right ${brightR}, left ${brightL}`,
  );
  // presets: the reply names the preset and every box
  for (const p of ["dark-room", "bench", "shop"] as const) {
    const t = await studio.sheet(m, {
      ...front,
      assign: [{ region: "b", material: mirror }],
      environment: p,
    });
    save(t, `env-${p}`);
    assert.match(
      t.environment ?? "",
      new RegExp(`^environment ${p} in camera space`),
    );
    assert.match(t.environment ?? "", /soft box/);
    assert.match(sheetLine(t, "x.png"), /tone roll-off above 0\.6 linear/);
  }
  const d = await studio.sheet(m, {
    ...front,
    assign: [{ region: "b", material: mirror }],
    environment: "dark-room",
  });
  assert.match(
    d.environment ?? "",
    /left strip toward \[-1, 0\.2, -0\.25\] 10 x 70 deg strength 6/,
  );
  // a wrong preset is refused with the list
  await assert.rejects(
    studio.sheet(m, { ...front, environment: "garage" as never }),
    /dark-room, bench, shop/,
  );
});

test("camera space stays with the camera, model space turns with the model", async () => {
  const m = join([ball("b", [0, 0, 0], 0.05, 64)]);
  const box = {
    dir: [1, 0, 0.4] as [number, number, number],
    size: 40,
    strength: 3,
  };
  const half = async (space: "camera" | "model") => {
    const s = await studio.sheet(m, {
      ...front,
      views: ["front", "back"],
      assign: [{ region: "b", material: mirror }],
      environment: { boxes: [box], space },
    });
    const out: string[] = [];
    for (const k of [0, 1]) {
      const { l, w, h } = await tileLum(s, k);
      let r = 0,
        lf = 0;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
          if (l[y * w + x] > 200) x < w / 2 ? lf++ : r++;
      out.push(r > lf ? "right" : "left");
    }
    return out;
  };
  assert.deepEqual(await half("camera"), ["right", "right"]);
  // the box at the model's +x: on the picture's right from the front, on its left from the back
  assert.deepEqual(await half("model"), ["right", "left"]);
});

test("polished reflects the boxes sharply, satin blurred", async () => {
  const m = join([
    ball("p", [-0.06, 0, 0], 0.05, 64),
    ball("s", [0.06, 0, 0], 0.05, 64),
  ]);
  const s = await studio.sheet(m, {
    ...front,
    assign: [
      {
        region: "p",
        material: { colour: "#b0b4b8", roughness: 0.05, metallic: 1 },
      },
      {
        region: "s",
        material: { colour: "#b0b4b8", roughness: 0.45, metallic: 1 },
      },
    ],
    environment: "dark-room",
    tone: "none",
  });
  save(s, "env-polished-satin");
  const { l, w, h } = await tileLum(s);
  // each ball's pixels (off the backdrop, away from the outline); per ball the steps between
  // neighbours: a sharp reflection has steep steps at the strips' borders, a blurred one none
  const bg = l[0];
  const on = (i: number) => Math.abs(l[i] - bg) > 1.5;
  const P: number[] = [],
    S: number[] = [],
    PL: number[] = [],
    SL: number[] = [];
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      if (
        !on(i) ||
        !on(i - 2) ||
        !on(i + 2) ||
        !on(i - 2 * w) ||
        !on(i + 2 * w)
      )
        continue;
      const step = Math.max(
        Math.abs(l[i + 1] - l[i]),
        Math.abs(l[i + w] - l[i]),
      );
      (x < w / 2 ? P : S).push(step);
      (x < w / 2 ? PL : SL).push(l[i]);
    }
  const q = (a: number[], f: number) =>
    [...a].sort((u, v) => u - v)[Math.floor(f * (a.length - 1))];
  assert.ok(
    q(P, 0.995) > 3 * q(S, 0.995),
    `steepest steps polished ${q(P, 0.995).toFixed(1)}, satin ${q(S, 0.995).toFixed(1)}`,
  );
  // blurred: the light spreads, so more of the satin ball reaches a quarter of its own peak
  const share = (a: number[]) => {
    const peak = q(a, 0.995);
    return a.filter((v) => v > peak / 4).length / a.length;
  };
  assert.ok(
    share(SL) > share(PL) * 1.5,
    `broad share satin ${share(SL).toFixed(3)} vs polished ${share(PL).toFixed(3)}`,
  );
});

test("a bevel lights because it faces a box: overhead box lights the top bevel, not the bottom", async () => {
  const m = join([bevelBox("plate", [0, 0, 0], [0.12, 0.08, 0.02], 0.008)]);
  const plate = { colour: "#3a3f44", roughness: 0.3, metallic: 1 };
  const profile = async (env: object | undefined) => {
    const s = await studio.sheet(m, {
      ...front,
      assign: [{ region: "plate", material: plate }],
      ...(env ? { environment: env } : {}),
    });
    const { l, w, h } = await tileLum(s);
    const col: number[] = [];
    for (let y = 0; y < h; y++) col.push(l[y * w + Math.floor(w / 2)]);
    const rows = col.map((v, y) => [v, y]).filter(([v]) => v > 30 || v < 20);
    void rows;
    // the model's rows: find the face's first and last row by the backdrop's value
    const bd = col[2];
    const on = col.map((v) => Math.abs(v - bd) > 1.5);
    const y0 = on.indexOf(true),
      y1 = on.lastIndexOf(true);
    const hgt = y1 - y0;
    // bevels: the outer 8/80 of the height; the face: the middle
    const band = (a: number, b: number) =>
      mean(col.slice(Math.round(y0 + a * hgt), Math.round(y0 + b * hgt)));
    return {
      s,
      top: band(0.02, 0.08),
      face: band(0.4, 0.6),
      bottom: band(0.92, 0.98),
    };
  };
  const over = await profile({
    boxes: [{ dir: [0, 1, 0.15], size: [80, 60], strength: 3 }],
  });
  save(over.s, "env-bevel-overhead");
  assert.ok(
    over.top > over.face + 40,
    `overhead: top bevel ${over.top.toFixed(0)}, face ${over.face.toFixed(0)}`,
  );
  assert.ok(
    over.top > over.bottom + 40,
    `overhead: top ${over.top.toFixed(0)}, bottom ${over.bottom.toFixed(0)}`,
  );
  const under = await profile({
    boxes: [{ dir: [0, -1, 0.15], size: [80, 60], strength: 3 }],
  });
  save(under.s, "env-bevel-under");
  assert.ok(
    under.bottom > under.top + 40,
    `under: bottom ${under.bottom.toFixed(0)}, top ${under.top.toFixed(0)}`,
  );
  // without the environment, the old studio lights the bottom bevel by its bounce light's highlight
  const old = await profile(undefined);
  assert.ok(
    old.bottom > old.face,
    "old studio: bottom bevel lit by the bounce light",
  );
  // lights "all" keeps the studio's soft lights, so the bottom bevel catches the bounce again
  const all = await profile({
    boxes: [{ dir: [0, 1, 0.15], size: [80, 60], strength: 3 }],
    lights: "all",
  });
  assert.ok(
    all.bottom > over.bottom + 20,
    `lights all: bottom ${all.bottom.toFixed(0)} vs ${over.bottom.toFixed(0)}`,
  );
  assert.match(over.s.environment ?? "", /keeps only its key light/);
});

test("highlights stay in range: the roll-off keeps pale gloss under white and leaves mid tones alone", async () => {
  // the curve: slope 1 at the knee, never 1
  assert.equal(rolloff(0.5, 0.6), 0.5);
  assert.ok(rolloff(1, 0.6) < 0.81 && rolloff(100, 0.6) < 1);
  const m = join([ball("g", [0, 0, 0], 0.05, 64)]);
  const opts = {
    ...front,
    assign: [
      { region: "g", material: { from: "gloss_paint", colour: "#e4e6e8" } },
    ],
    environment: "bench" as const,
    exposure: 1.5,
  };
  const none = await studio.sheet(m, { ...opts, tone: "none" });
  const roll = await studio.sheet(m, opts);
  save(none, "env-gloss-tone-none");
  save(roll, "env-gloss-tone-rolloff");
  assert.match(none.environment ?? "", /tone none: a face over white clips/);
  assert.match(
    roll.environment ?? "",
    /tone roll-off .* \(the default with an environment\)/,
  );
  const a = await tileLum(none),
    b = await tileLum(roll);
  let burntNone = 0,
    burntRoll = 0,
    mid = 0,
    midDiff = 0;
  for (let i = 0; i < a.l.length; i++) {
    if (a.l[i] >= 254) burntNone++;
    if (b.l[i] >= 254) burntRoll++;
    if (a.l[i] > 40 && a.l[i] < 180) {
      mid++;
      midDiff += Math.abs(a.l[i] - b.l[i]);
    }
  }
  assert.ok(burntNone > 3000, `burnt without a curve ${burntNone} px`);
  assert.ok(
    burntRoll < burntNone / 50,
    `burnt with the roll-off ${burntRoll} px`,
  );
  assert.ok(
    mid > 1000 && midDiff / mid < 1,
    `mid tones moved ${(midDiff / mid).toFixed(2)} levels`,
  );
  await assert.rejects(
    studio.sheet(m, { ...opts, tone: { knee: 2 } }),
    /knee: 0\.2 to 0\.95/,
  );
});

test("defaults unchanged: without environment and tone the sheet is the same picture, tone none with no environment too", async () => {
  const m = join([
    bevelBox("plate", [0, 0, 0], [0.12, 0.08, 0.02], 0.008),
    ball("b", [0.1, 0, 0], 0.03),
  ]);
  const base = {
    views: ["front", "front_left"],
    tile: 700,
    assign: [{ region: "b", material: "bare_metal" }],
  };
  const a = await studio.sheet(m, base);
  const b = await studio.sheet(m, { ...base, tone: "none" });
  assert.deepEqual(Buffer.from(b.png), Buffer.from(a.png));
  assert.equal(a.environment, null);
  // a sheet after one with an environment is drawn as before (the renderer is shared)
  await studio.sheet(m, { ...base, environment: "shop" });
  const c = await studio.sheet(m, base);
  assert.deepEqual(Buffer.from(c.png), Buffer.from(a.png));
  const clay = await studio.sheet(m, { views: ["front"], tile: 700 });
  await studio.sheet(m, { views: ["front"], tile: 700, environment: "bench" });
  const clay2 = await studio.sheet(m, { views: ["front"], tile: 700 });
  assert.deepEqual(Buffer.from(clay2.png), Buffer.from(clay.png));
});
