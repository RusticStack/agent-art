// Openings with frames on one or both faces, and what stands round them. A one-sided frame with
// rim faces "both" frames the far face too and stays open; a ring round an opening on the far
// face is placed by its ring (before or after the opening is cut); a ring on the far face is no
// overlap for the near frame 30 mm away; an opening cut again over an open hole says it is open
// already; check mode and the build agree on a padded rim. The faults this reproduces came from
// a use run where each of these cost a round or a work-round.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { docOf, genus, rayHits } from "./through-helpers.ts";
import type { S } from "./through-helpers.ts";

const show = (title: string, lines: string[]) => {
  if (process.env.PROOF) console.log([`== ${title}`, ...lines].join("\n"));
};
const cad = await loadCad();
const rect = {
  start: [-0.1, 0],
  segments: [{ to: [0.1, 0] }, { to: [0.1, 0.08] }, { to: [-0.1, 0.08] }],
  close: true,
};
// 30 mm thick: side_left at x 0.015, side_right at x -0.015
const plate: S = {
  id: "p",
  kind: "profile",
  params: { outline: rect, width: 0.03 },
};
const at = (x: number, y = 0.04, z = 0) => [
  { rel: "offset_from", point: [x, y, z], by: [0, 0] },
];
const RIM = { width: 0.003, height: 0.0012, depth: 0.0008 };
/** A circle of radius r about (y, z) on a left-plane outline (u = -z). */
const circ = (r: number, y = 0.04, z = 0) => ({
  start: [-z - r, y],
  segments: [
    { to: [-z + r, y], through: [-z, y + r] },
    { to: [-z - r, y], through: [-z, y - r] },
  ],
  close: true,
});
const frame = (extra: object = {}): S => ({
  id: "h",
  kind: "framed",
  params: {
    face: "p:side_left",
    symmetry: "none",
    outline: { loop: circ(0.008) },
    rim: RIM,
    depth: "through",
    at: at(0.015),
    ...extra,
  },
});
const ringOn = (id: string, face: string, x: number): S => ({
  id,
  kind: "boss",
  params: {
    face,
    symmetry: "none",
    outline: { loop: circ(0.011) },
    ring: true,
    holes: [{ loop: circ(0.008) }],
    height: 0.0012,
    at: at(x),
  },
});

async function build(steps: S[], check = false) {
  const b = new HardBuilder(cad, {});
  const r = await b.build(docOf(steps), { check });
  return { b, r, lines: buildReply(r) };
}
const refused = (r: { refusals: { class: string; id: string }[] }) =>
  r.refusals.filter((x) => x.class === "refused").map((x) => x.id);
const openAt = (p: Part) =>
  rayHits(cad, p, [0.05, 0.04, 0], [-1, 0, 0], 0, 0.1);

test('rim faces "both": one statement frames both faces, the opening open', async () => {
  const { b, r, lines } = await build([
    plate,
    frame({ rim: { ...RIM, faces: "both" } }),
  ]);
  show("rim both", lines);
  assert.deepEqual(refused(r), [], lines.join("\n"));
  const p = r.results.get("h") as Part;
  assert.deepEqual(openAt(p), [], "open");
  assert.equal(genus(cad, p), 1);
  // a rim on each face: the far rim's top 1.2 mm out of the far face
  const far = p.names().filter((n) => /^h:rim\.far(#\d+)?$/.test(n));
  assert.ok(
    far.length,
    p
      .names()
      .filter((n) => n.startsWith("h:"))
      .join(", "),
  );
  const fm = p.faceMeasure(far[0]!);
  assert.ok(
    Math.abs(fm.centre[0] - -0.0162) < 1e-4,
    `far rim at x ${fm.centre[0]}`,
  );
  assert.ok(p.names().includes("h:rim"), "near rim");
  // the same with the frame mirrored: the same solid
  const m = await build([
    plate,
    {
      ...frame(),
      params: { ...(frame().params as object), symmetry: "x", at: at(0.015) },
    },
  ]);
  const pm = m.r.results.get("h") as Part;
  assert.ok(
    Math.abs(pm.measure().volume - p.measure().volume) < 1e-9,
    `${pm.measure().volume} vs ${p.measure().volume}`,
  );
  b.dispose();
  m.b.dispose();
});

test("a ring on the far face is no overlap for the near frame; placed before or after the opening", async () => {
  // before: the ring first, the frame after it without allow_overlap
  const a = await build([
    plate,
    ringOn("ring", "p:side_right", -0.015),
    frame(),
  ]);
  show("ring before", a.lines);
  assert.deepEqual(refused(a.r), [], a.lines.join("\n"));
  assert.deepEqual(openAt(a.r.results.get("h") as Part), []);
  // after: the ring centred in the opening on the far face
  const b = await build([
    plate,
    frame(),
    ringOn("ring", "p:side_right", -0.015),
  ]);
  show("ring after", b.lines);
  assert.deepEqual(refused(b.r), [], b.lines.join("\n"));
  const p = b.r.results.get("ring") as Part;
  assert.ok(p.names().some((n) => n.startsWith("ring:top")));
  assert.deepEqual(openAt(p), []);
  a.b.dispose();
  b.b.dispose();
});

test("an opening cut again over an open hole says it is open already", async () => {
  const { b, r, lines } = await build([
    plate,
    frame(),
    {
      id: "again",
      kind: "opening",
      params: {
        face: "p:side_left",
        symmetry: "none",
        outline: { loop: circ(0.0075) },
        at: at(0.015),
        allow_overlap: true,
      },
    },
  ]);
  show("again", lines);
  const x = r.refusals.find((q) => q.id === "again");
  assert.ok(x, lines.join("\n"));
  assert.match(x!.cause, /open already/);
  b.dispose();
});

test("check mode and the build agree on a padded rim", async () => {
  const steps: S[] = [
    plate,
    frame(),
    { id: "pad", kind: "padded_rim", params: { opening: "h", round: 0.0008 } },
  ];
  const c = await build(steps, true);
  show("check", c.lines);
  assert.deepEqual(refused(c.r), [], c.lines.join("\n"));
  const r = await build(steps);
  assert.deepEqual(refused(r.r), [], r.lines.join("\n"));
  assert.ok(
    (r.r.results.get("pad") as Part)
      .names()
      .some((n) => n.startsWith("pad:pad")),
  );
  c.b.dispose();
  r.b.dispose();
});
