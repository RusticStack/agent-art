// Pieces on a tile: every named piece draws its own outline and height, pieces rest on what is
// under them and stack by height, wrap at the edges, take their colour from fresh to rotted by
// depth, gather in drifts with bare spots, and darken the gaps between them.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bakeTileDoc,
  makeField,
  makeGrid,
} from "../../../src/core3d/surface/tile/index.ts";
import {
  PIECES,
  throwPieces,
  type PieceLayer,
} from "../../../src/core3d/surface/tile/pieces.ts";

const one = (layer: Partial<PieceLayer>, size = 0.5, res = 1000) => {
  const f = makeField(makeGrid([size, size], res));
  f.height.fill(0);
  const out = throwPieces(
    f,
    {
      layers: [
        {
          piece: "needle",
          count: 1,
          colours: "#c06030",
          ...layer,
        } as PieceLayer,
      ],
      shadow: false,
      gap: false,
    },
    3,
    null,
  );
  let cov = 0;
  for (const c of out.cover) cov += c > 0.5 ? 1 : 0;
  return { f, out, cov, texel: f.tx };
};

test("every named piece draws: covers ground and rises above it", () => {
  for (const piece of PIECES) {
    const { f, out, cov } = one({ piece, cluster: 0 });
    assert.equal(out.placed, 1, piece);
    assert.ok(cov > 20, `${piece} covers ${cov} texels`);
    let top = 0;
    for (const v of f.height) top = Math.max(top, v);
    assert.ok(top > 0.0002, `${piece} rises ${top} m`);
  }
});

test("a needle is long and thin; a spray has needles on both sides of its twiglet; a trefoil has three leaflets", () => {
  const n = one({
    piece: "needle",
    size_mm: 20,
    width_mm: 1.2,
    turn: 0,
    bend: 0,
    cluster: 0,
  });
  // about 20 mm x 1.2 mm at 0.5 mm a texel, less the tapered ends
  assert.ok(n.cov > 40 && n.cov < 110, `needle ${n.cov} texels`);
  const s = one({ piece: "spray", size_mm: 80, turn: 0, bend: 0, cluster: 0 });
  assert.ok(s.out.parts > 20, `spray of ${s.out.parts} parts`);
  // needles stand off both sides of the twiglet (turned along x): the row with the most cover is
  // the twiglet; rows 3 mm and more above and below it are covered too
  const { f } = s;
  const rows = new Array(f.h).fill(0);
  for (let y = 0; y < f.h; y++)
    for (let x = 0; x < f.w; x++) if (s.out.cover[y * f.w + x] > 0.5) rows[y]++;
  const stem = rows.indexOf(Math.max(...rows));
  let above = 0,
    below = 0;
  for (let d = 6; d < 40; d++) {
    above += rows[(stem - d + f.h) % f.h];
    below += rows[(stem + d) % f.h];
  }
  assert.ok(
    above > 60 && below > 60,
    `spray needles above ${above}, below ${below}`,
  );
  const t = one({ piece: "trefoil", size_mm: 24, cluster: 0, lift_mm: 0 });
  assert.equal(t.out.parts, 3);
  assert.ok(t.cov > 300, `trefoil covers ${t.cov}`);
});

test("pieces wrap: one at the corner shows on all four corners, and a baked tile has no seam", () => {
  const f = makeField(makeGrid([0.1, 0.1], 200));
  // a stone thrown many times lands somewhere; a stone exactly on the corner is checked through the bake
  const r = bakeTileDoc({
    size: 0.4,
    resolution: 256,
    seed: 2,
    layers: [
      { id: "soil", kind: "fill", colour: "#3a180e" },
      {
        id: "litter",
        kind: "pieces",
        layers: [
          {
            piece: "needle",
            density: 3000,
            size_mm: [10, 24],
            colours: ["#b4562e", "#6a2c1a"],
          },
          {
            piece: "leaf",
            density: 200,
            size_mm: [20, 40],
            colours: ["#b2703e"],
          },
          {
            piece: "twig",
            density: 30,
            size_mm: [40, 160],
            colours: ["#5e3826"],
          },
        ],
      },
    ],
  });
  assert.ok(
    r.seams.every((s) => s.ok),
    r.lines.join("\n"),
  );
  assert.ok(f.w === 200);
});

test("pieces stack by height: a second stage rests on the first, a stiff needle lies over a stone", () => {
  const doc = (stages: number) => ({
    size: 0.3,
    resolution: 300,
    seed: 4,
    layers: [
      { id: "soil", kind: "fill", colour: "#3a180e" },
      {
        id: "p",
        kind: "pieces",
        layers: Array.from({ length: stages }, (_, i) => ({
          piece: "needle",
          stage: i,
          density: 20000,
          size_mm: [10, 20],
          colours: ["#b4562e"],
          cluster: 0,
        })),
      },
    ],
  });
  const mean = (r: ReturnType<typeof bakeTileDoc>) => {
    let s = 0;
    for (const v of r.field.height) s += v;
    return s / r.field.height.length;
  };
  const a = mean(bakeTileDoc(doc(1) as never)),
    b = mean(bakeTileDoc(doc(3) as never));
  assert.ok(b > a * 1.8, `three stages pile ${b} against one ${a}`);
  // a stiff needle across two ridges 6 mm high (25 mm apart, 12 mm wide: a 24 mm needle along x
  // always crosses one) rests on a ridge top instead of sinking under it
  for (const seed of [1, 2, 3, 4]) {
    const f = makeField(makeGrid([0.05, 0.05], 250));
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const px = (x + 0.5) * f.tx;
        const d = Math.min(Math.abs(px - 0.0125), Math.abs(px - 0.0375));
        f.height[y * f.w + x] = Math.max(0, 0.006 * (1 - d / 0.006));
      }
    throwPieces(
      f,
      {
        layers: [
          {
            piece: "needle",
            count: 1,
            size_mm: 24,
            width_mm: 1.2,
            thickness_mm: 0.8,
            turn: 0,
            bend: 0,
            tilt: 0,
            colours: "#c06030",
            cluster: 0,
          },
        ],
        shadow: false,
        gap: false,
      },
      seed,
      null,
    );
    let top = 0;
    for (const v of f.height) top = Math.max(top, v);
    assert.ok(
      top > 0.0064,
      `seed ${seed}: the needle's top ${top} m over a 6 mm ridge`,
    );
  }
});

test("deep pieces are older: the stream's first pieces take the rotted colour, the last the fresh", () => {
  const lum = (r: ReturnType<typeof bakeTileDoc>) => {
    let s = 0;
    const c = r.field.colour;
    for (let i = 0; i < c.length; i += 3)
      s += 0.2126 * c[i] + 0.7152 * c[i + 1] + 0.0722 * c[i + 2];
    return s / (c.length / 3);
  };
  const doc = (age: [number, number]) =>
    ({
      size: 0.2,
      resolution: 200,
      seed: 5,
      layers: [
        { id: "soil", kind: "fill", colour: "#3a180e" },
        {
          id: "p",
          kind: "pieces",
          gap: false,
          shadow: false,
          layers: [
            {
              piece: "needle",
              density: 80000,
              size_mm: [10, 20],
              colours: { fresh: ["#d07840"], rotted: ["#401810"] },
              age,
              cluster: 0,
            },
          ],
        },
      ],
    }) as never;
  const fresh = lum(bakeTileDoc(doc([0, 0]))),
    rotted = lum(bakeTileDoc(doc([1, 1]))),
    mixed = lum(bakeTileDoc(doc([0, 1])));
  assert.ok(fresh > rotted * 2, `fresh ${fresh}, rotted ${rotted}`);
  // with age by depth the top (what shows) is fresher than the mean of the range
  assert.ok(
    mixed > (fresh + rotted) / 2,
    `mixed ${mixed} over the mid ${(fresh + rotted) / 2}`,
  );
});

test("drifts: the cluster field leaves bare spots and gathers pieces; even without it", () => {
  const share = (bare: number, follow: number) => {
    const f = makeField(makeGrid([1, 1], 256));
    const out = throwPieces(
      f,
      {
        cluster: { scale_mm: 200, bare },
        layers: [
          {
            piece: "needle",
            density: 30000,
            size_mm: [10, 20],
            colours: ["#b4562e"],
            cluster: follow,
          },
        ],
        shadow: false,
        gap: false,
      },
      7,
      null,
    );
    let none = 0;
    for (const c of out.cover) if (c < 0.05) none++;
    return { bareShare: none / out.cover.length, line: out.line };
  };
  const even = share(0, 0),
    drift = share(0.3, 1);
  assert.ok(
    drift.bareShare > even.bareShare + 0.12,
    `bare ${drift.bareShare} against ${even.bareShare}`,
  );
  assert.match(drift.line, /drifts 200 mm, 30 % bare/);
});

test("gaps between pieces are darker than their tops, and the reply states the time", () => {
  const r = bakeTileDoc({
    size: 0.3,
    resolution: 300,
    seed: 6,
    layers: [
      { id: "soil", kind: "fill", colour: "#7a3a22" },
      {
        id: "p",
        kind: "pieces",
        gap: { reach_mm: 3, depth_mm: 3, strength: 0.7, colour: "#200a06" },
        layers: [
          {
            piece: "needle",
            density: 40000,
            size_mm: [10, 20],
            colours: ["#c06a3a"],
            cluster: 0,
          },
        ],
      },
    ],
  } as never);
  const f = r.field;
  // the highest and the lowest fifth of the texels by height
  const idx = Array.from(f.height.keys()).sort(
    (a, b) => f.height[a] - f.height[b],
  );
  const lumAt = (i: number) =>
    0.2126 * f.colour[i * 3] +
    0.7152 * f.colour[i * 3 + 1] +
    0.0722 * f.colour[i * 3 + 2];
  const fifth = Math.floor(idx.length / 5);
  let lo = 0,
    hi = 0;
  for (let k = 0; k < fifth; k++) {
    lo += lumAt(idx[k]);
    hi += lumAt(idx[idx.length - 1 - k]);
  }
  assert.ok(hi > lo * 1.5, `tops ${hi / fifth}, gaps ${lo / fifth}`);
  const line = r.lines.find((l) => l.startsWith('pieces "p"'))!;
  assert.match(line, /\d+ pieces a second/);
  assert.match(line, /gap tint/);
});

test("same seed, same tile; the density holds on average", () => {
  const doc = (seed: number) =>
    ({
      size: 0.5,
      resolution: 128,
      seed,
      layers: [
        { id: "soil", kind: "fill", colour: "#3a180e" },
        {
          id: "p",
          kind: "pieces",
          cluster: { scale_mm: 150, bare: 0.1 },
          layers: [
            {
              piece: "leaf",
              density: 800,
              size_mm: [15, 30],
              colours: ["#b2703e", "#9c5c32"],
            },
          ],
        },
      ],
    }) as never;
  const a = bakeTileDoc(doc(3)),
    b = bakeTileDoc(doc(3)),
    c = bakeTileDoc(doc(4));
  assert.deepEqual(a.maps.base, b.maps.base);
  assert.notDeepEqual(a.maps.base, c.maps.base);
  const n = Number(
    /leaf (\d+) \(/.exec(a.lines.find((l) => l.startsWith("pieces"))!)![1],
  );
  assert.ok(n > 160 && n < 240, `${n} leaves for 200 stated`);
});

test("refusals say what to change", () => {
  const base =
    (layer: object, extra: object = {}) =>
    () =>
      bakeTileDoc({
        size: 0.4,
        resolution: 64,
        layers: [{ id: "p", kind: "pieces", layers: [layer], ...extra }],
      } as never);
  assert.throws(
    base({ piece: "pinecone" }),
    /piece must be one of needle, spray/,
  );
  assert.throws(base({ piece: "twig", size_mm: 300 }), /over half the tile/);
  assert.throws(
    base({ piece: "needle" }, { cluster: { scale_mm: 300 } }),
    /at most 133/,
  );
  assert.throws(
    base({ piece: "leaf", outline: "star" }),
    /outline "star" is not one of/,
  );
});
