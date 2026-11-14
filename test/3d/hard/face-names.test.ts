// Names in replies: a face of a feature asked by a plain name it does not have ("p1:floor" where
// the mirrored pocket has "p1:floor.left" and "p1:floor.right") is refused with the names it has
// and the nearest one, by a face name or by a picture point on that face; every feature's reply
// lists its faces once, short; the build reply lists them on request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { shortNames } from "../../../src/core3d/hard/face-names.ts";
import { featureReply } from "../../../src/core3d/hard/features.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";

/** With PROOF set, a reply is printed (the proof run keeps the output). */
const show = (title: string, lines: string[]) => {
  if (process.env.PROOF) console.log([`== ${title}`, ...lines].join("\n"));
};

const cad = await loadCad();
// a plain left view, 1 mm a pixel, its middle (500, 300) at the origin
const refs = {
  references: {
    pictures: [
      {
        name: "F",
        file: "F.png",
        view: "left",
        mirrored: false,
        kind: "photo",
        size_px: [1000, 600],
        scale: {
          from: [0, 0],
          to: [1000, 0],
          metres: 1,
          metres_per_px: 0.001,
        },
      },
    ],
    outlines: [],
  },
};
type S = { id: string; kind: string; params: unknown };
const slab: S = {
  id: "a",
  kind: "profile",
  params: {
    outline: {
      start: [-0.1, 0],
      segments: [{ to: [0.1, 0] }, { to: [0.1, 0.06] }, { to: [-0.1, 0.06] }],
      close: true,
    },
    plane: "left",
    width: 0.04,
  },
};
const p1: S = {
  id: "p1",
  kind: "pocket",
  params: {
    face: "a:side_left",
    outline: { rect: [0.06, 0.03] },
    depth: 0.004,
  },
};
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

test("short names fold numbered faces", () => {
  assert.equal(
    shortNames(
      [
        "p1:floor.left",
        "p1:floor.right",
        "p1:wall.0.left",
        "p1:wall.1.left",
        "p1:wall.2.left",
        "p1:wall.0.right",
        "p1:wall.1.right",
        "p1:wall.2.right",
      ],
      "p1",
    ),
    "floor.left, floor.right, wall.<0-2>.left, wall.<0-2>.right",
  );
});

test("a feature's face by a plain name it lacks: its names and the nearest", async () => {
  const b = new HardBuilder(cad, { refs });
  const r = await b.build(
    docOf([
      slab,
      p1,
      // by face name
      {
        id: "b1",
        kind: "boss",
        params: {
          face: "p1:floor",
          outline: { circle: 0.004 },
          height: 0.002,
        },
      },
      // by a picture point on that face (the face named in `on`)
      {
        id: "b2",
        kind: "boss",
        params: {
          face: "p1:floor.left",
          outline: { circle: 0.004 },
          height: 0.002,
          at: [
            {
              rel: "offset_from",
              point: { point: [510, 270], view: "F", on: "p1:floor" },
              by: [0, 0],
            },
          ],
        },
      },
    ]),
  );
  const lines = buildReply(r, { faces: true });
  show("a face by a name it lacks", lines);
  const all = lines.join("\n");
  for (const id of ["b1", "b2"]) {
    const x = r.refusals.find((e) => e.id === id && e.class === "refused");
    assert.ok(x, `${id}\n${all}`);
    assert.match(
      x.cause,
      /"p1" has no face "floor"; its faces: .*floor\.left, floor\.right, .*wall\.<0-3>\.left/,
      all,
    );
    assert.match(x.cause, /nearest: "p1:floor\.left"/);
    assert.match(x.fix, /^name face "p1:floor\.left"/);
  }
  // the feature's own reply lists its faces once; the build reply on request
  const t = featureReply(r.results.get("p1") as Part) ?? "";
  assert.equal(t.match(/faces of "p1"/g)?.length, 1, t);
  assert.match(t, /faces of "p1": .*floor\.left, floor\.right/);
  assert.ok(
    lines.some((l) => /^faces of "p1": .*wall\.<0-3>\.right/.test(l)),
    all,
  );
  // and with the right name it builds
  const ok = await b.build(
    docOf([
      slab,
      p1,
      {
        id: "b1",
        kind: "boss",
        params: {
          face: "p1:floor.left",
          outline: { circle: 0.004 },
          height: 0.002,
        },
      },
    ]),
  );
  assert.ok(ok.ok, buildReply(ok).join("\n"));
  b.dispose();
});
