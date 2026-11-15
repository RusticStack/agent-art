// Check mode agrees with the build. Twelve statements on a housing whose side is in two pieces
// (84 mm wide in front, 70 mm behind), read partly off a perspective picture: the build and check
// mode name the same refusals; a statement that stands next to a change check mode does not cut
// is checked on its body as the build makes it (check mode cuts those changes for it). The fault this reproduces: a
// picture point over the front bevel was carried onto the plane of whichever side piece was the
// largest, and a window cut in the front piece made the rear piece the largest, so check mode
// (no window) and the build (window) placed the same slot 7 mm apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import type { BuildReport } from "../../../src/core3d/hard/build.ts";
import { project } from "../../../src/core3d/ref/perspective.ts";
import type { V3 } from "../../../src/core3d/ref/perspective.ts";
import { CAMERAS, H0, W0 } from "../ref/perspective-scene.ts";

/** With PROOF set, a reply is printed (the proof run keeps the output). */
const show = (title: string, lines: string[]) => {
  if (process.env.PROOF) console.log([`== ${title}`, ...lines].join("\n"));
};

const cad = await loadCad();
const B = CAMERAS.high_front!;
const px = (X: V3) => project(B, X)!.map((v) => Math.round(v * 10) / 10);
const refs = {
  references: {
    pictures: [
      {
        name: "L",
        file: "L.png",
        view: "perspective",
        mirrored: false,
        kind: "photo",
        size_px: [W0, H0],
        perspective: {
          stands_for: "left",
          basis: B,
          on: { default: "centre", outlines: {} },
        },
      },
    ],
    outlines: [],
  },
};
type S = { id: string; kind: string; params: unknown };
// left plane: u = -z; the top 0.1 m over the front half, 0.07 m sloping to 0.05 m over the rear
const housing: S = {
  id: "housing",
  kind: "profile",
  params: {
    outline: {
      start: [-0.2, 0],
      segments: [
        { to: [0.2, 0] },
        { to: [0.2, 0.05] },
        { to: [0.1, 0.07] },
        { to: [0, 0.07] },
        { to: [0, 0.1] },
        { to: [-0.2, 0.1] },
      ],
      close: true,
    },
    width: 0.084,
    across: {
      stations: [
        {
          at: -0.2,
          shape: [
            [0.084, "bottom"],
            [0.084, -0.012],
            [0.06, "top"],
          ],
        },
        {
          at: 0,
          shape: [
            [0.07, "bottom"],
            [0.07, -0.01],
            [0.05, "top"],
          ],
        },
      ],
      follow: "top",
    },
  },
};
const at = (x: number, y: number, z: number) => [
  { rel: "offset_from", point: [x, y, z], by: [0, 0] },
];
const P = (X: V3) => ({ point: px(X), view: "L", on: "face" });
/** The twelve statements; `faulty` marks the ones the build refuses. */
const STEPS: (S & { faulty?: boolean })[] = [
  housing,
  // a large window through the front piece: the front piece's area drops below the rear's
  {
    id: "win",
    kind: "opening",
    params: {
      face: "left",
      outline: { rect: [0.18, 0.07] },
      at: at(0.042, 0.044, 0.1),
    },
  },
  // the slot over the front bevel, its place a picture point (the fault check mode refused)
  {
    id: "slot_top",
    kind: "pocket",
    params: {
      face: "left",
      outline: { slot: [0.012, 0.004] },
      at: P([0.036, 0.094, 0.0055]),
      depth: 0.001,
    },
  },
  // a pocket whose centre misses the side by 0.3 m (faulty in both)
  {
    id: "p_off",
    kind: "pocket",
    faulty: true,
    params: {
      face: "left",
      outline: { rect: [0.02, 0.01] },
      depth: 0.002,
      at: at(0.035, 0.03, -0.5),
    },
  },
  // a pocket deeper than the body (faulty in both)
  {
    id: "p_deep",
    kind: "pocket",
    faulty: true,
    params: {
      face: "left",
      outline: { rect: [0.02, 0.01] },
      depth: 0.09,
      at: at(0.035, 0.025, -0.1),
    },
  },
  // a sound boss on the rear piece
  {
    id: "b_rear",
    kind: "boss",
    params: {
      face: "left",
      outline: { circle: 0.006 },
      height: 0.002,
      at: at(0.035, 0.02, -0.15),
    },
  },
  // a pocket larger than the rear piece is high (faulty in both)
  {
    id: "p_big",
    kind: "pocket",
    faulty: true,
    params: {
      face: "left",
      outline: { rect: [0.03, 0.09] },
      depth: 0.002,
      at: at(0.035, 0.03, -0.06),
    },
  },
  // a pocket that runs into the window: the build refuses the overlap; check mode does not cut
  // the window, so it cannot tell (a caution)
  {
    id: "p_win",
    kind: "pocket",
    faulty: true,
    params: {
      face: "left",
      outline: { rect: [0.03, 0.01] },
      depth: 0.002,
      at: at(0.042, 0.08, 0.1),
    },
  },
  // a sound pocket on the rear piece
  {
    id: "p_rear",
    kind: "pocket",
    params: {
      face: "left",
      outline: { rect: [0.02, 0.01] },
      depth: 0.002,
      at: at(0.035, 0.02, -0.09),
    },
  },
  // a row of 30 slots that cannot fit across the side (faulty in both)
  {
    id: "row",
    kind: "pattern",
    faulty: true,
    params: {
      on: "housing:side_left",
      feature: {
        kind: "pocket",
        outline: { rect: [0.012, 0.01] },
        depth: 0.001,
      },
      layout: { type: "across", count: 30 },
    },
  },
  // a sound slot at the rear end
  {
    id: "s_rear",
    kind: "pocket",
    params: {
      face: "left",
      outline: { slot: [0.02, 0.004] },
      depth: 0.001,
      at: at(0.035, 0.015, -0.18),
    },
  },
  // a sound pocket on the front bottom strip under the window
  {
    id: "p_low",
    kind: "pocket",
    params: {
      face: "left",
      outline: { rect: [0.03, 0.004] },
      depth: 0.001,
      at: at(0.042, 0.004, 0.15),
    },
  },
];

function docOf(steps: S[]) {
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  return addOps(
    d0,
    steps.map((s, i, all) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (i === 0 ? "form" : "features") as never,
      params: s.params as JsonObject,
      inputs: i === 0 ? [] : [all[i - 1]!.id],
      names: [],
    })),
  ).doc;
}
const ids = (r: BuildReport, cls: string) =>
  r.refusals
    .filter((x) => x.class === cls)
    .map((x) => x.id)
    .sort();

test("check mode and the build name the same refusals; near an uncut change it checks on the body the build makes", async () => {
  assert.equal(STEPS.length, 12);
  const doc = docOf(STEPS);
  const b = new HardBuilder(cad, { refs });
  const c = await b.build(doc, { check: true });
  const r = await b.build(doc);
  const cl = buildReply(c).join("\n");
  const rl = buildReply(r).join("\n");
  show("check mode", buildReply(c));
  show("build", buildReply(r));
  const faulty = STEPS.filter((s) => s.faulty)
    .map((s) => s.id)
    .sort();
  assert.deepEqual(ids(r, "refused"), faulty, rl);
  // every check refusal is a build refusal; every build refusal check refused or cautioned
  for (const id of ids(c, "refused"))
    assert.ok(ids(r, "refused").includes(id), `${id}\n${cl}\n${rl}`);
  for (const id of ids(r, "refused"))
    assert.ok(
      ids(c, "refused").includes(id) || ids(c, "caution").includes(id),
      `${id}\n${cl}`,
    );
  // the slot over the bevel: placed alike, never refused
  assert.ok(!ids(c, "refused").includes("slot_top"), cl);
  assert.ok(!ids(r, "refused").includes("slot_top"), rl);
  // the pocket into the window: check mode cuts the window for it and refuses it as the build does
  const pw = c.refusals.find((x) => x.id === "p_win")!;
  const pb = r.refusals.find((x) => x.id === "p_win")!;
  assert.equal(pw.class, "refused", cl);
  assert.equal(pw.code, pb.code);
  assert.equal(
    pw.cause.replace(" (checked on the body as the build makes it)", ""),
    pb.cause,
  );
  assert.ok(c.notes.some((n) => /^check mode built \d+ statement/.test(n)));
  b.dispose();
});
