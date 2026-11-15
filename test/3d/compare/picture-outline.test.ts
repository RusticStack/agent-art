// The picture sheet without a mask: a flat picture's outline is taken from the picture itself (its
// background is the border's colour, flood-filled from the border), so a flat view gets gap
// numbers without the user's own mask; a dark part inside the model stays inside; the mask is
// written beside the sheet and the reply says how it was found.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  makeMesh,
  type RegionMesh,
} from "../../../src/core3d/kernel/mesh/types.ts";
import { decode, encodePng } from "../../../src/core3d/backends/picture.ts";
import {
  fillTriangles,
  orthoProjector,
  type P2,
} from "../../../src/core3d/compare/project.ts";
import {
  outlineFromPicture,
  pictureSheet,
} from "../../../src/core3d/compare/picture-sheet.ts";

type V3 = [number, number, number];
const W = 700;
const H = 400;

/** Boxes as one mesh, faces as regions `<body>:<face>`. */
function boxes(list: [string, V3, V3][]): RegionMesh {
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  const names: string[] = [];
  const F: [number, number, number, number][] = [
    [0, 1, 3, 2],
    [4, 6, 7, 5],
    [0, 4, 5, 1],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 5, 7, 3],
  ];
  for (const [b, lo, hi] of list) {
    const v0 = pos.length / 3;
    for (let i = 0; i < 8; i++)
      pos.push(
        i & 4 ? hi[0] : lo[0],
        i & 2 ? hi[1] : lo[1],
        i & 1 ? hi[2] : lo[2],
      );
    let r = names.indexOf(`${b}:all`);
    if (r < 0) ((r = names.length), names.push(`${b}:all`));
    for (const [a, c, d, e] of F) {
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

const craft = (grow = 0) =>
  boxes([
    ["hull", [-0.6, -0.4, -4], [0.6, 0.5, 3]],
    ["pod", [2.0, -0.5 - grow, -2.2], [2.8, 0.3 + grow, 1.4]],
    ["pod", [-2.8, -0.5 - grow, -2.2], [-2.0, 0.3 + grow, 1.4]],
    ["wing", [-2.0, -0.1, -1.8], [2.0, 0.05, 0.8]],
  ]);

function maskOf(m: RegionMesh, px: (p: V3) => P2): Uint8Array {
  const tris: P2[][] = [];
  for (let t = 0; t < m.triangles.length / 3; t++)
    tris.push(
      [0, 1, 2].map((k) => {
        const v = m.triangles[3 * t + k]!;
        return px([
          m.positions[3 * v]!,
          m.positions[3 * v + 1]!,
          m.positions[3 * v + 2]!,
        ]);
      }),
    );
  const c = fillTriangles({ x0: 0, y0: 0, k: 1, w: W, h: H }, tris);
  return Uint8Array.from(c, (v) => (v ? 255 : 0));
}

test("a flat picture's outline from the picture itself: the border's colour flood-filled, a dark part inside kept, gaps without a mask", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "picoutline-"));
  const mpp = 0.01;
  const origin: P2 = [350, 200];
  const pr = orthoProjector(0, 0, mpp, origin, false);
  const truth = craft();
  const inside = maskOf(truth, (p) => pr.px(p));
  // the craft light grey on a dark blue-grey ground (with a little noise), a patch of the ground's
  // own colour in the middle of the hull (a dark intake), which is not reached from the border
  const bg = [36, 44, 58];
  const data = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const x = i % W;
    const y = Math.floor(i / W);
    const patch = Math.abs(x - origin[0]) < 25 && Math.abs(y - origin[1]) < 15;
    const n = ((x * 7 + y * 13) % 9) - 4;
    for (let c = 0; c < 3; c++)
      data[i * 3 + c] = inside[i] && !patch ? 190 + n : bg[c]! + n;
  }
  const picFile = path.join(dir, "front.png");
  await encodePng({ width: W, height: H, channels: 3, data }, picFile);

  const o = outlineFromPicture(await decode(picFile));
  let same = 0;
  for (let i = 0; i < W * H; i++)
    if ((o.mask[i] ? 1 : 0) === (inside[i] ? 1 : 0)) same++;
  assert.ok(same / (W * H) > 0.999, `agree ${same / (W * H)}`);
  assert.equal(
    o.mask[origin[1] * W + origin[0]],
    255,
    "the dark patch inside the hull stays inside",
  );
  assert.ok(Math.abs(o.background[0] - 36) <= 4 && o.borderShare > 0.95);

  const r = await pictureSheet(craft(0.15), {
    picture: picFile,
    camera: { view: "front", mpp, origin },
    regions: [
      { name: "hull", body: "hull" },
      { name: "pod", body: "pod", side: "+x" },
    ],
    out: dir,
    name: "front",
  });
  assert.match(r.lines[0]!, /worst pod/);
  const ol = r.lines.find((l) => l.startsWith("outline:")) ?? "";
  assert.match(
    ol,
    /outline: from the picture itself \(no mask given\): background #[0-9a-f]{6}, the median of its border, flood-filled from the border through pixels within 24 of it; \d+ % of the picture inside; mask written to .*front-outline\.png/,
  );
  const fMask = path.join(dir, "front-outline.png");
  assert.ok(fs.existsSync(fMask) && r.files.includes(fMask));
  const pod = r.regions.find((x) => x.name.startsWith("pod"))!.gap!;
  assert.ok(
    Math.abs(pod.largestM - 0.15) < 0.03,
    `pod largest ${pod.largestM} m`,
  );
  // off: no outline, no gaps
  const off = await pictureSheet(craft(0.15), {
    picture: picFile,
    camera: { view: "front", mpp, origin },
    regions: [{ name: "pod", body: "pod", side: "+x" }],
    background: false,
    out: dir,
    name: "off",
  });
  assert.match(off.lines[0]!, /no mask given, so no gaps/);
});
