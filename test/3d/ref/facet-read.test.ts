// A facet graph an agent can read in few pictures: every number in a call is the last picture's,
// numbers stay where the corner still exists, an edit's reply says what changed; the stored lines
// drawn with their numbers; the picture by kind and zoom; the part alone in 8 views; the body
// built at once from the graph with `close` (generated scene: the tapered pod beside the hull).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "../../../src/core3d/ref/trace.ts";
import { projectB } from "../../../src/core3d/ref/symmetry.ts";
import { B, POD, podScene } from "./podscene.ts";

function podRect(pad = 14): number[] {
  const P = Object.values(POD.corners).map((p) => projectB(B, p)!);
  const xs = P.map((p) => p[0]);
  const ys = P.map((p) => p[1]);
  const x0 = Math.round(Math.min(...xs) - pad);
  const y0 = Math.round(Math.min(...ys) - pad);
  return [
    x0,
    y0,
    Math.round(Math.max(...xs) + pad) - x0,
    Math.round(Math.max(...ys) + pad) - y0,
  ];
}

async function scene() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "facet-read-"));
  const state = await podScene(dir);
  await run(state, { op: "lines" });
  const r = await run(state, { op: "facets", part: "pod", rect: podRect() });
  assert.equal(r.ok, true, JSON.stringify(r));
  return { state, first: r };
}

const numbers = (state: string) =>
  JSON.parse(fs.readFileSync(state, "utf8")).facetGraphs.pod.numbers as {
    corners: [number, number][];
  };

test("numbers in one call are the last picture's; kept numbers stay, the reply says what changed", async () => {
  const { state, first } = await scene();
  // the dangling line ends on two corners of the first picture
  const dang = /c(\d+) \(line (\d+)\)/.exec(String(first.dangling))!;
  const line = Number(dang[2]);
  const before = numbers(state).corners;
  // drop the line and, in the same call, label edge e1 by the first picture's number
  const r = await run(state, {
    op: "facets",
    part: "pod",
    drop_lines: [line],
    labels: { e1: "free" },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  const changed = r.changed as string[];
  assert.ok(
    changed.some((l) => /^corners gone: c\d+/.test(l)),
    changed.join("\n"),
  );
  const after = numbers(state).corners;
  // every corner of the first picture that is still there kept its number, unless it filled a gap
  const moved = changed.find((l) => l.startsWith("renumbered")) ?? "";
  const movedOld = [...moved.matchAll(/c(\d+) ->/g)].map((m) => Number(m[1]));
  before.forEach((p, i) => {
    const j = after.findIndex((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1);
    if (j >= 0 && !movedOld.includes(i + 1)) assert.equal(j, i);
  });
  assert.ok(after.length < before.length);
  assert.match(String(r.edges), /^e1 free \([xyz] [0-9.]+\) stated/);
});

test("the stored lines drawn with their numbers; the graph picture by kind and zoom; the part alone", async () => {
  const { state } = await scene();
  const l = await run(state, { op: "lines", part: "pod", zoom: 2 });
  assert.equal(l.ok, true, JSON.stringify(l));
  assert.match(String(l.drawn), /\d+ lines in yellow \(the graph of pod\)/);
  assert.ok(fs.existsSync(String(l.picture)));
  const r = await run(state, {
    op: "facets",
    part: "pod",
    only: "corners",
    zoom: 2,
    show3d: true,
  });
  assert.ok(fs.existsSync(String(r.picture)));
  assert.ok(fs.existsSync(String(r.model_picture)), String(r.model_picture));
  await run(state, { op: "facets", part: "pod", accept: true });
  const s = await run(state, { op: "lift", show3d: true, part: "pod" });
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.ok(fs.existsSync(String(s.model_picture)), String(s.model_picture));
  assert.match(String(s.model_marks), /^marks on the sheet: 1=pod_c\d+/);
});

test("close builds the body from the graph at once, mirrored about the pod's middle, or says what to change by number", async () => {
  const { state, first } = await scene();
  const line = Number(/\(line (\d+)\)/.exec(String(first.dangling))![1]);
  await run(state, { op: "facets", part: "pod", drop_lines: [line] });
  const bad = await run(state, {
    op: "facets",
    part: "pod",
    close: {
      mirror_about: { plane: { point: [2.2, 0, 0], normal: [1, 0, 0] } },
    },
  });
  // the seen front ring stands square to the middle plane: its lowest edge needs a belly
  assert.match(String(bad.body), /^refused: .*c\d+-c\d+/);
  assert.match(String(bad.body_fix), /belly|add an edge c\d+-c\d+/);
  const r = await run(state, {
    op: "facets",
    part: "pod",
    close: {
      mirror_about: {
        plane: { point: [2.2, 0, 0], normal: [1, 0, 0] },
        belly: { y: -1.17 },
      },
    },
  });
  const body = r.body as string[];
  assert.ok(Array.isArray(body), String(r.body));
  assert.match(body[0], /closed and valid/);
  assert.ok(fs.existsSync(String(r.body_picture)));
  // accepted: the closing rule goes to the lifted file with the part's corner names
  const a = await run(state, { op: "facets", part: "pod", accept: true });
  const f = JSON.parse(fs.readFileSync(String(a.file), "utf8")).facets.pod;
  assert.ok(f.close?.mirror_about, JSON.stringify(f.close));
});

test("a face that is two facets says which crease is missing, as a numbered addition; the box comes from the part's region", async () => {
  const { state, first } = await scene();
  const line = Number(/\(line (\d+)\)/.exec(String(first.dangling))![1]);
  await run(state, { op: "facets", part: "pod", drop_lines: [line] });
  const st = JSON.parse(fs.readFileSync(state, "utf8"));
  const E = st.facetGraphs.pod.numbers.edges as [number, number][][];
  const L = st.lines.lines as { n: number; a: number[]; b: number[] }[];
  const near = (p: number[], q: number[]) =>
    Math.hypot(p[0] - q[0], p[1] - q[1]) < 10;
  // the longest graph edge between two faces as seen: drop its line, the two faces become one
  const long = E.map((e) => ({
    e,
    l: Math.hypot(e[0][0] - e[1][0], e[0][1] - e[1][1]),
  }))
    .sort((a, b) => b.l - a.l)
    .map(({ e }) =>
      L.find(
        (l) =>
          (near(l.a, e[0]) && near(l.b, e[1])) ||
          (near(l.a, e[1]) && near(l.b, e[0])),
      ),
    )
    .filter((l) => l !== undefined);
  // the longest long edge with a line of its own: dropped, its two faces read as one
  const r0 = await run(state, {
    op: "facets",
    part: "pod",
    drop_lines: [long[0]!.n],
  });
  const hint = ((r0.missing_creases ?? []) as string[])[0] ?? "";
  assert.match(
    hint,
    /^f\d+ is two facets: a crease c\d+-c\d+ is missing .*"add":\[\["c\d+","c\d+"\]\]/,
  );
  const [, a, b] = /"add":\[\["(c\d+)","(c\d+)"\]\]/.exec(hint)!;
  const r = await run(state, { op: "facets", part: "pod", add: [[a, b]] });
  assert.equal(r.missing_creases, undefined, String(r.missing_creases));
  assert.ok(
    (r.changed as string[]).some((x) => /^new edges: e\d+ c\d+-c\d+/.test(x)),
  );
  // once the part has lifted points, its box comes from them
  await run(state, { op: "facets", part: "pod", accept: true });
  const k = await run(state, { op: "facets", part: "pod" });
  assert.match(String(k.lift), /lifted points inside the part's region/);
});
