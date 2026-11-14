// Mark candidates from the picture's own edges, on the generated craft rendered with one grey per
// face (faceted art): corners where straight edges meet, the straight edges between them, and the
// twin's line through a mark toward the x vanishing point.
import { test } from "node:test";
import assert from "node:assert/strict";
import { meshCentre, type CamParams } from "../../../src/core3d/ref/camera.ts";
import { camBasis, groupRender } from "../../../src/core3d/ref/campairs.ts";
import { projectB, type Px } from "../../../src/core3d/ref/symmetry.ts";
import type { Raster } from "../../../src/core3d/backends/picture.ts";
import { suggest, twinCandidates } from "../../../src/core3d/ref/suggest.ts";
import { craft } from "./craft.ts";

type V3 = [number, number, number];
const W = 1200;
const H = 700;
const TRUTH: CamParams = {
  az: 50,
  el: 30,
  roll: 3,
  distance: 11,
  fov: 40,
  sx: 0,
  sy: 0,
};
const C = craft();
const centre = meshCentre(C.mesh).centre;
const B = camBasis(TRUTH, centre, W, H);
const S = 4;

/** The craft rendered 4 times larger with one grey per face (by its normal), averaged down. */
function render(): { r: Raster; face: Int32Array } {
  const T = C.mesh.indices;
  const P = C.mesh.positions;
  const nt = T.length / 3;
  const face = new Int32Array(nt);
  const grey: number[] = [];
  const L = [0.35, 0.8, 0.48];
  for (let t = 0; t < nt; t++) {
    const p = (k: number) => [
      P[T[t * 3 + k] * 3],
      P[T[t * 3 + k] * 3 + 1],
      P[T[t * 3 + k] * 3 + 2],
    ];
    const a = p(0);
    const b = p(1);
    const c = p(2);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    face[t] = t;
    grey[t] =
      70 +
      150 * Math.abs((n[0] * L[0] + n[1] * L[1] + n[2] * L[2]) / l) +
      7 * C.part[t];
  }
  const { ids, w, h } = groupRender(C.mesh, face, TRUTH, centre, W, H, S);
  const data = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let dy = 0; dy < S; dy++)
        for (let dx = 0; dx < S; dx++) {
          const id = ids[(y * S + dy) * w + x * S + dx];
          s += id < 0 ? 30 : Math.min(250, grey[id]);
        }
      const v = s / (S * S);
      data[(y * W + x) * 3] = v;
      data[(y * W + x) * 3 + 1] = v;
      data[(y * W + x) * 3 + 2] = v;
    }
  void h;
  return { r: { width: W, height: H, channels: 3, data } as Raster, face: ids };
}

/** Box corners whose own box is seen right at them (not hidden by another part or its own faces). */
function visibleCorners(ids: Int32Array): Px[] {
  const T = C.mesh.indices;
  const P = C.mesh.positions;
  const w = W * S;
  const out: Px[] = [];
  const seen = new Set<string>();
  for (let v = 0; v < P.length / 3; v++) {
    const X: V3 = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
    const key = X.map((x) => x.toFixed(4)).join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    const q = projectB(B, X);
    if (!q || q[0] < 20 || q[1] < 20 || q[0] > W - 20 || q[1] > H - 20)
      continue;
    // triangles that use this corner
    const own = new Set<number>();
    for (let t = 0; t < T.length / 3; t++)
      for (let k = 0; k < 3; k++) {
        const u = T[t * 3 + k];
        if (
          Math.hypot(
            P[u * 3] - X[0],
            P[u * 3 + 1] - X[1],
            P[u * 3 + 2] - X[2],
          ) < 1e-6
        )
          own.add(t);
      }
    let hits = 0;
    const r = 3;
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const x = Math.floor(q[0] * S) + dx;
        const y = Math.floor(q[1] * S) + dy;
        if (own.has(ids[y * w + x])) hits++;
      }
    if (hits >= 3) out.push(q);
  }
  return out;
}

test("corner candidates lie within 1.5 px of the true corners for 90 % of the visible corners; edges join them", () => {
  const { r, face } = render();
  const truth = visibleCorners(face);
  const { corners, edges } = suggest(r, undefined, { max: 400 });
  let within = 0;
  const miss: string[] = [];
  for (const q of truth) {
    const d = Math.min(
      ...corners.map((c) => Math.hypot(c.at[0] - q[0], c.at[1] - q[1])),
    );
    if (d <= 1.5) within++;
    else miss.push(`${q.map((v) => v.toFixed(1))} ${d.toFixed(2)} px`);
  }
  console.log(
    `visible corners ${truth.length}, within 1.5 px ${within} (${((100 * within) / truth.length).toFixed(0)} %), candidates ${corners.length}, edges ${edges.length}; missed: ${miss.slice(0, 6).join("; ")}`,
  );
  assert.ok(truth.length >= 30, String(truth.length));
  assert.ok(within >= 0.9 * truth.length, `${within} of ${truth.length}`);
  assert.ok(edges.length >= 20);
  for (const e of edges) assert.ok(e.from !== e.to);
});

test("a mark's twin line toward the x vanishing point lists the true twin among its candidates", () => {
  const { r } = render();
  const { corners } = suggest(r, undefined, { max: 400 });
  let found = 0;
  let tried = 0;
  for (const X of [
    [0.6, 0.25, 2],
    [1.9, 0.15, 0.6],
    [1.9, -0.35, 0.6],
    [0.3, 0.6, 1.6],
    [1.9, 0.15, -2.4],
  ] as V3[]) {
    const m = projectB(B, X)!;
    const t = projectB(B, [-X[0], X[1], X[2]])!;
    const nearMark = corners.find(
      (c) => Math.hypot(c.at[0] - m[0], c.at[1] - m[1]) < 1.5,
    );
    const nearTwin = corners.find(
      (c) => Math.hypot(c.at[0] - t[0], c.at[1] - t[1]) < 1.5,
    );
    if (!nearMark || !nearTwin) continue;
    tried++;
    const list = twinCandidates(B, nearMark.at, corners, 3);
    if (list.near.some((c) => c.n === nearTwin.n)) found++;
  }
  console.log(`twins listed ${found} of ${tried}`);
  assert.ok(tried >= 3, String(tried));
  assert.equal(found, tried);
});

test("ops: suggest numbers candidates on a picture; marks by corner or edge number, and typed marks snapped", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { encodePng } = await import("../../../src/core3d/backends/picture.ts");
  const { run } = await import("../../../src/core3d/ref/trace.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-suggest-"));
  try {
    const { r } = render();
    const pic = path.join(dir, "craft.png");
    fs.writeFileSync(pic, await encodePng(r));
    const state = path.join(dir, "s.json");
    await run(state, { op: "open", picture: pic, view: "perspective" });
    const q = projectB(B, [1.9, 0.15, 0.6])!;
    let res = await run(state, {
      op: "suggest",
      rect: [q[0] - 80, q[1] - 60, 160, 120],
    });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.ok(fs.existsSync(String(res.picture)));
    const list = res.corner_list as string[];
    const near = list
      .map((s) => /^(\d+) \[([-\d.]+), ([-\d.]+)\]/.exec(s)!)
      .map((m) => ({
        n: Number(m[1]),
        d: Math.hypot(Number(m[2]) - q[0], Number(m[3]) - q[1]),
      }))
      .sort((a, b) => a.d - b.d)[0];
    assert.ok(near.d < 1.5, String(near.d));
    res = await run(state, {
      op: "points",
      points: {
        pod_top_front_l: { corner: near.n },
        typed: [q[0] + 2, q[1] - 1.5],
        edge_end: { edge: 1, end: "a" },
      },
      snap: true,
    });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.match(
      JSON.stringify(res.added),
      new RegExp(`typed \\[[^\\]]+\\] snapped [\\d.]+ px to corner ${near.n}`),
    );
    res = await run(state, { op: "points", points: { bad: { corner: 9999 } } });
    assert.equal(res.ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
