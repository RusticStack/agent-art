// Scatter that lies loose: a contact shadow under raised edges, every stated colour visible,
// pebbles as separate stones of different sizes with sand between, a wet film of varied gloss.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTileDoc } from "../../../src/core3d/surface/tile/index.ts";

const soil = { id: "g", kind: "fill", colour: "#808080", roughness: 0.9 };
const lum = (b: Uint8Array, i: number) =>
  0.3 * b[i * 4] + 0.59 * b[i * 4 + 1] + 0.11 * b[i * 4 + 2];

test("a leaf's raised edge shades the ground just beside it; with shadow: false it does not", () => {
  const leaf = (shadow?: false) =>
    bakeTileDoc({
      size: 0.5,
      resolution: 256,
      seed: 2,
      layers: [
        soil,
        {
          id: "l",
          kind: "scatter",
          shape: "leaf",
          count: 1,
          size_mm: 200,
          width: 0.5,
          cup: 0.4,
          tilt: 0,
          turn: 0,
          colours: "#c0c0c0",
          vary: 0,
          ...(shadow === false ? { shadow: false } : {}),
        },
      ],
      bake: { occlusion: false },
    });
  const on = leaf(),
    off = leaf(false);
  const { base, w, h } = on.maps;
  const cov = on.covers.get("l")!;
  // ground texels within 3 mm of the leaf against ground texels far from it
  let near = 0,
    nn = 0,
    nearOff = 0;
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      if (cov[i] > 0) continue;
      const by = [1, -1, w, -w, 2, -2, 2 * w, -2 * w].some(
        (d) => cov[i + d] > 0.5,
      );
      if (!by) continue;
      near += lum(base, i);
      nearOff += lum(off.maps.base, i);
      nn++;
    }
  const far = lum(base, 3);
  assert.ok(nn > 20, `${nn} texels beside the leaf`);
  assert.ok(
    far - near / nn > 12,
    `beside ${(near / nn).toFixed(0)}, far ${far.toFixed(0)}`,
  );
  assert.ok(Math.abs(far - nearOff / nn) < 3, "no shadow when stated off");
  assert.match(on.lines.join("\n"), /contact shadow [\d.]+ mm out/);
});

test("every stated colour shows: each shape takes one stop of the ramp", () => {
  const r = bakeTileDoc({
    size: 1,
    resolution: 256,
    seed: 5,
    layers: [
      soil,
      {
        id: "c",
        kind: "scatter",
        shape: "chip",
        count: 60,
        size_mm: [40, 60],
        colours: ["#ff0000", "#00ff00", "#0000ff"],
        vary: 0,
        shadow: false,
      },
    ],
    bake: { occlusion: false },
  });
  const { base, w, h } = r.maps;
  const seen = [0, 0, 0];
  for (let i = 0; i < w * h; i++) {
    const c = [base[i * 4], base[i * 4 + 1], base[i * 4 + 2]];
    const m = Math.max(...c);
    if (m > 150 && c.filter((v) => v > 100).length === 1) seen[c.indexOf(m)]++;
  }
  assert.ok(
    seen.every((s) => s > w * h * 0.01),
    `pure red, green, blue texels ${seen.join(", ")}`,
  );
});

test("pebbles are separate stones of different sizes with sand between, and the wet film's gloss varies", () => {
  const r = bakeTileDoc({
    size: 1,
    resolution: 256,
    seed: 4,
    layers: [
      {
        id: "bed",
        kind: "pebbles",
        size_mm: [20, 120],
        cover: 0.6,
        gap_mm: 4,
        wet: { share: 0.5, edge_mm: 0.5 },
      },
    ],
  });
  const { w, h } = r.maps;
  const cov = r.covers.get("bed")!;
  // stones: connected texels with cover; none fused into one lump
  const lab = new Int32Array(w * h).fill(-1);
  const areas: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (cov[s] < 0.5 || lab[s] >= 0) continue;
    const id = areas.length;
    let n = 0;
    const st = [s];
    lab[s] = id;
    while (st.length) {
      const i = st.pop()!;
      n++;
      const x = i % w,
        y = (i - x) / w;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const j = ((y + dy + h) % h) * w + ((x + dx + w) % w);
        if (cov[j] >= 0.5 && lab[j] < 0) {
          lab[j] = id;
          st.push(j);
        }
      }
    }
    areas.push(n);
  }
  const placed = Number(/(\d+) pebbles/.exec(r.lines.join("\n"))![1]);
  assert.ok(
    areas.length >= placed * 0.9,
    `${areas.length} stones seen of ${placed} placed`,
  );
  const sorted = [...areas].sort((a, b) => a - b);
  assert.ok(
    sorted[sorted.length - 1] > 6 * sorted[Math.floor(sorted.length / 2)],
    `largest ${sorted[sorted.length - 1]}, median ${sorted[Math.floor(sorted.length / 2)]} texels`,
  );
  let bare = 0;
  for (let i = 0; i < w * h; i++) if (cov[i] < 0.1) bare++;
  assert.ok(
    bare / (w * h) > 0.2,
    `sand shows on ${Math.round((bare / (w * h)) * 100)} %`,
  );
  // the wet film: low roughness, but not one even shine
  const ro: number[] = [];
  for (let i = 0; i < w * h; i++)
    if (r.maps.orm[i * 4 + 1] < 0.5 * 255) ro.push(r.maps.orm[i * 4 + 1] / 255);
  const m = ro.reduce((a, b) => a + b, 0) / ro.length;
  const sd = Math.sqrt(ro.reduce((a, b) => a + (b - m) ** 2, 0) / ro.length);
  assert.ok(
    ro.length > w * h * 0.2 && m > 0.18 && m < 0.48,
    `wet mean ${m}, ${ro.length} of ${w * h}`,
  );
  assert.ok(sd > 0.03, `wet gloss spread ${sd}`);
});
