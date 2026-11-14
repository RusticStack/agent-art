// Fair outlines: a hand trace of a known outline (uneven points, a pixel or two of noise) gives the
// clean outline back: few corners at the real turns, straight runs and smooth curves, within the
// tolerance; symmetric outlines come back symmetric; an open line's ends stay on the outline they
// touch; the trace op stores the fair line beside the trace and corners move by number.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sampleSegments } from "../../../src/core3d/compare/project.ts";
import {
  fairOutline,
  resample,
  traceDistance,
  type P2,
} from "../../../src/core3d/ref/fair.ts";
import { fairRefs } from "../../../src/core3d/ref/fairop.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import { refsOf, putOutline } from "../../../src/core3d/ref/refset.ts";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { craftReferences, ORIGIN, SIZE } from "../soft/viewcraft.ts";
import { handTrace, tracedOutline } from "./noisytrace.ts";

const dir = () => mkdtempSync(join(tmpdir(), "fair-"));

/** Turns of a clean polyline of at least `deg` degrees over a 12 px stretch: the true corners. */
function trueTurns(line: P2[], closed: boolean, deg: number): P2[] {
  const D = resample(line, closed, 1);
  const n = D.length;
  const out: { p: P2; t: number; i: number }[] = [];
  const w = 12;
  for (let i = 0; i < n; i++) {
    if (!closed && (i < w || i >= n - w)) continue;
    const a = D[(i - w + n) % n];
    const b = D[i];
    const c = D[(i + w) % n];
    const u = [b[0] - a[0], b[1] - a[1]];
    const v = [c[0] - b[0], c[1] - b[1]];
    const t = Math.abs(
      (Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]) * 180) /
        Math.PI,
    );
    if (t >= deg) out.push({ p: b, t, i });
  }
  return out.map((o) => o.p);
}

test("a hand trace of the generated hull's plan comes back fair: on the truth, few corners, symmetric", () => {
  const set = craftReferences(dir(), { origin: true });
  const o = set.refs.outlines.find((x) => x.name === "top_hull")!;
  const truth = sampleSegments(o.segments_px, 1) as P2[];
  const trace = handTrace(truth, true, 3);
  assert.ok(
    trace.length > 40 && trace.length < 400,
    `trace of ${trace.length} points`,
  );
  // without symmetry
  const f = fairOutline(trace, true, { tol: 2 });
  const vsTruth = traceDistance(truth, true, f.samples, true);
  assert.ok(vsTruth.median < 0.7, `median from the truth ${vsTruth.median} px`);
  assert.ok(vsTruth.max < 4, `largest from the truth ${vsTruth.max} px`);
  assert.ok(f.pieces <= 24, `${f.pieces} pieces`);
  assert.ok(f.segments_px.length < truth.length / 4);
  // each corner is a real turn of the true line
  const turns = trueTurns(truth, true, 5);
  for (const c of f.corners)
    assert.ok(
      turns.some((t) => Math.hypot(t[0] - c[0], t[1] - c[1]) < 6),
      `corner [${c}] is not on a real turn`,
    );
  // symmetric about the view's middle line: the fair line is its own mirror
  const s = fairOutline(trace, true, { tol: 2, axis: ORIGIN.top[0] });
  const mirror = s.samples.map((p): P2 => [2 * ORIGIN.top[0] - p[0], p[1]]);
  const mm = traceDistance(mirror, true, s.samples, true);
  assert.ok(mm.max < 0.6, `mirror mismatch ${mm.max} px`);
  const sTruth = traceDistance(truth, true, s.samples, true);
  assert.ok(
    sTruth.median < 0.7 && sTruth.max < 4,
    `symmetric: ${sTruth.median} / ${sTruth.max} px`,
  );
});

test("straight runs stay straight and corners are crisp: a chamfered box from a noisy trace", () => {
  const box: P2[] = [
    [100, 100],
    [300, 100],
    [330, 130],
    [330, 260],
    [100, 260],
  ];
  for (const seed of [1, 2, 3]) {
    const f = fairOutline(handTrace(box, true, seed), true, { tol: 2 });
    assert.equal(
      f.corners.length,
      5,
      `seed ${seed}: ${f.corners.length} corners`,
    );
    for (const c of box)
      assert.ok(
        f.corners.some((k) => Math.hypot(k[0] - c[0], k[1] - c[1]) < 3),
        `seed ${seed}: no corner near [${c}]`,
      );
    assert.ok(f.pieces <= 6, `seed ${seed}: ${f.pieces} pieces`);
    const d = traceDistance(box, true, f.samples, true);
    assert.ok(d.max < 2.5, `seed ${seed}: ${d.max} px from the truth`);
  }
  // a stated corner count keeps the strongest turns only
  const f4 = fairOutline(handTrace(box, true, 1), true, { tol: 2, corners: 3 });
  assert.equal(f4.corners.length, 3);
  // an ellipse has no corner
  const ell: P2[] = [];
  for (let a = 0; a < 360; a += 3)
    ell.push([
      500 + 150 * Math.cos((a * Math.PI) / 180),
      300 + 70 * Math.sin((a * Math.PI) / 180),
    ]);
  const fe = fairOutline(handTrace(ell, true, 4), true, { tol: 2 });
  assert.equal(fe.corners.length, 0, `ellipse corners ${fe.corners.length}`);
  assert.ok(traceDistance(ell, true, fe.samples, true).max < 2.5);
});

test("an open line's ends that touch another outline are kept on it", () => {
  const box: P2[] = [
    [100, 100],
    [300, 100],
    [300, 260],
    [100, 260],
  ];
  const line: P2[] = [
    [150, 100],
    [180, 180],
    [250, 260],
  ];
  const tr = handTrace(line, false, 5, 1.5);
  tr[0] = [151, 103.5]; // 3.5 px inside the box's top
  tr[tr.length - 1] = [249, 256]; // 4 px short of its bottom
  const f = fairOutline(tr, false, {
    tol: 2,
    touch: [{ name: "box", pts: resample(box, true, 1).concat([box[0]]) }],
  });
  const a = f.samples[0];
  const b = f.samples[f.samples.length - 1];
  assert.ok(Math.abs(a[1] - 100) < 0.01, `start y ${a[1]}`);
  assert.ok(Math.abs(b[1] - 260) < 0.01, `end y ${b[1]}`);
  assert.equal(f.snapped.length, 2);
  assert.equal(f.corners.length, 1, `${f.corners.length} corners`);
});

test("the fair op stores the fair line beside the trace, draws it, and moves a corner by number", async () => {
  const d = dir();
  const set = craftReferences(d, { origin: true });
  // a blank picture to draw over
  const pic = join(d, "pic_top.png");
  writeFileSync(
    pic,
    await encodePng({
      width: SIZE[0],
      height: SIZE[1],
      channels: 4,
      data: new Uint8Array(SIZE[0] * SIZE[1] * 4).fill(40),
    }),
  );
  const docFile = JSON.parse(readFileSync(set.state, "utf8")).doc as string;
  let doc = JSON.parse(readFileSync(docFile, "utf8"));
  const truth = sampleSegments(
    set.refs.outlines.find((x) => x.name === "top_pod")!.segments_px,
    1,
  ) as P2[];
  doc = putOutline(
    doc,
    tracedOutline("pod_trace", "pic_top", handTrace(truth, true, 9), true),
  ).doc;
  writeFileSync(docFile, JSON.stringify(doc));
  const r1 = (await run(set.state, {
    op: "fair",
    outline: "pod_trace",
  })) as Record<string, unknown>;
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const lines = r1.lines as string[];
  assert.match(
    lines[0],
    /pod_trace: fair, \d+ corners, \d+ pieces .*largest [\d.]+ px \([\d.]+ m\) at \[/,
  );
  assert.match(lines[1], /corners \(px\): C1 \[/);
  assert.ok(
    ((r1.pictures as string[]) ?? []).length === 1 &&
      (r1.pictures as string[]).every((p) => existsSync(p)),
    JSON.stringify(r1.lines),
  );
  const refs = refsOf(JSON.parse(readFileSync(docFile, "utf8")));
  const trace = refs.outlines.find((x) => x.name === "pod_trace")!;
  const fair = refs.outlines.find((x) => x.name === "pod_trace.fair")!;
  assert.equal(trace.made_by, "agent", "the trace is kept");
  assert.equal(fair.fair_of, "pod_trace");
  const n = fair.fair!.corners_px.length;
  assert.ok(n >= 1);
  // move corner 1 by 4 px and refair: it lies there now
  const c1 = fair.fair!.corners_px[0];
  const to: P2 = [c1[0] + 4, c1[1]];
  const r2 = (await run(set.state, {
    op: "fair",
    outline: "pod_trace",
    move: { "1": to },
  })) as Record<string, unknown>;
  assert.equal(r2.ok, true, JSON.stringify(r2));
  const f2 = refsOf(JSON.parse(readFileSync(docFile, "utf8"))).outlines.find(
    (x) => x.name === "pod_trace.fair",
  )!;
  assert.ok(
    f2.fair!.corners_px.some(
      (c) => Math.hypot(c[0] - to[0], c[1] - to[1]) < 0.2,
    ),
  );
  // remove it again
  const r3 = (await run(set.state, {
    op: "fair",
    outline: "pod_trace",
    remove: [1],
  })) as Record<string, unknown>;
  assert.equal(r3.ok, true);
  const f3 = refsOf(JSON.parse(readFileSync(docFile, "utf8"))).outlines.find(
    (x) => x.name === "pod_trace.fair",
  )!;
  assert.equal(f3.fair!.corners_px.length, n - 1);
  // the reference set the bodies build from takes the fair line under the trace's name
  const fr = fairRefs(refsOf(JSON.parse(readFileSync(docFile, "utf8"))));
  assert.deepEqual(
    fr.refs.outlines.find((x) => x.name === "pod_trace")!.segments_px,
    f3.segments_px,
  );
  assert.equal(fr.used.length, 1);
  // a refusal names the call
  const bad = (await run(set.state, { op: "fair", outline: "nope" })) as Record<
    string,
    unknown
  >;
  assert.equal(bad.ok, false);
  assert.match(String(bad.next), /"op":"fair"/);
});
