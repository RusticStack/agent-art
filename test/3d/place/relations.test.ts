// One part per relation on the test body (pocket in the top, rail edge along the top, slanted
// front face), measured independently; symmetry; replies; errors and contradictions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { PlaceError, place } from "../../../src/core3d/place/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/types.ts";
import { BASE, build } from "./body.ts";
import {
  above,
  alongEdge,
  base,
  half,
  inFace,
  insetFrom,
  top,
} from "./measure.ts";

const cad = await loadCad();
const TOP = "body:side.3";
const SLANT = "body:side.2";
const RAIL = "body:cap.end|body:side.3";
const close = (a: number, b: number, what: string, tol = 1e-6) =>
  assert.ok(Math.abs(a - b) < tol, `${what}: ${a} vs ${b}`);
const one = async (spec: JsonObject) => {
  const r = await build(cad, BASE, [spec]);
  return { ...r, text: r.texts[0]! };
};

test("seated_in: centred in the opening, base on the floor or at a depth below the mouth", async () => {
  const { parts, geo, text } = await one({
    name: "pad",
    size: [0.02, 0.04, 0.008],
    relations: [{ rel: "seated_in", pocket: "pocket" }],
  });
  const pad = parts.get("pad")!;
  assert.equal(parts.size, 1, "on the symmetry plane: single");
  const floor = geo.face("pocket:floor", "t");
  close(above(floor, base(pad)), 0, "base on floor");
  close(pad.centre[0], 0, "x centred");
  close(pad.centre[2], -0.03, "z centred");
  assert.deepEqual(pad.touches.includes("pocket:floor"), true);
  close(pad.clears!.gap, 0.005, "clears the side walls");
  assert.match(
    text,
    /^placed 1 part \(0 mirrored\)\npad: centre \(0\.000, 0\.044, -0\.030\) m, 0\.020 w x 0\.040 h x 0\.008 d m, faces \+Y \(up\)/,
  );
  assert.match(
    text,
    /by seated_in pocket; touches pocket:floor; clears pocket:wall\.[13] by 0\.005 m/,
  );

  const deep = (
    await one({
      name: "pad",
      size: [0.02, 0.04, 0.008],
      relations: [{ rel: "seated_in", pocket: "pocket", depth: 0.004 }],
    })
  ).parts.get("pad")!;
  close(base(deep)[1], 0.05 - 0.004, "base 4 mm below the mouth");
});

test("flush_with and proud_of set the top against a face; proud_of without by rests on it", async () => {
  const flush = (
    await one({
      name: "cap",
      size: [0.01, 0.01, 0.004],
      relations: [
        { rel: "flush_with", face: TOP },
        { rel: "centred_on", face: "pocket:floor" },
      ],
    })
  ).parts.get("cap")!;
  close(top(flush)[1], 0.05, "top in the top face");
  const { parts, geo } = await one({
    name: "boss",
    size: [0.01, 0.01, 0.006],
    relations: [
      { rel: "proud_of", face: TOP, by: 0.003 },
      { rel: "centred_on", face: TOP },
    ],
  });
  const boss = parts.get("boss")!;
  const f = geo.face(TOP, "t");
  close(above(f, top(boss)), 0.003, "3 mm proud");
  const c = inFace(f, boss.centre);
  close(c[0], 0, "centred across");
  close(c[1], 0, "centred up");
  const rest = (
    await one({
      name: "knob",
      size: [0.01, 0.01, 0.006],
      relations: [
        { rel: "proud_of", face: TOP },
        { rel: "centred_on", face: TOP },
      ],
    })
  ).parts.get("knob")!;
  close(above(f, base(rest)), 0, "rests on the face");
});

test("centred_on an edge and inset_from it: off the plane, so a mirrored twin with the mirrored name", async () => {
  const { parts, geo, text } = await one({
    name: "lug",
    size: [0.01, 0.02, 0.005],
    relations: [
      { rel: "proud_of", face: TOP },
      { rel: "centred_on", edge: RAIL },
      { rel: "inset_from", edge: RAIL, by: 0.002 },
    ],
  });
  assert.deepEqual([...parts.keys()].sort(), ["lug.left", "lug.right"]);
  const l = parts.get("lug.left")!;
  const r = parts.get("lug.right")!;
  const e = geo.edge(RAIL, "t");
  close(alongEdge(geo, RAIL, l.centre), e.length / 2, "midway along");
  close(
    insetFrom(geo, geo.face(TOP, "t"), RAIL, l),
    0.002,
    "2 mm in from the edge",
  );
  close(l.centre[0], 0.03 - 0.002 - 0.005, "left side at +X");
  close(r.centre[0], -l.centre[0], "twin mirrored in X");
  close(r.centre[2], l.centre[2], "twin same Z");
  assert.equal(r.twinOf, "lug.left");
  assert.match(text, /placed 2 parts \(1 mirrored\)/);
  assert.match(text, /lug\.right: .*mirror of lug\.left/);
  assert.match(
    text,
    /lug\.left: .*touches body:side\.3; clears body:cap\.end by 0\.002 m/,
  );
});

test("one_side keeps a single part; symmetry none too", async () => {
  for (const extra of [
    { one_side: true },
    { symmetry: "none" },
  ] as JsonObject[]) {
    const { parts } = await one({
      name: "lug",
      size: [0.01, 0.02, 0.005],
      relations: [
        { rel: "proud_of", face: TOP },
        { rel: "centred_on", edge: RAIL },
        { rel: "inset_from", edge: RAIL, by: 0.002 },
      ],
      ...extra,
    });
    assert.deepEqual([...parts.keys()], ["lug"]);
  }
});

test("centred_on between two facing faces; along an edge at a distance", async () => {
  const { parts, geo } = await one({
    name: "bar",
    size: [0.02, 0.01, 0.004],
    relations: [
      { rel: "proud_of", face: TOP },
      { rel: "centred_on", between: ["body:cap.start", "body:cap.end"] },
      { rel: "along", edge: RAIL, distance: 0.05 },
    ],
  });
  const bar = parts.get("bar")!;
  close(bar.centre[0], 0, "between the long sides");
  close(alongEdge(geo, RAIL, bar.centre), 0.05, "5 cm along the rail");
});

test("same_size_as: width from a face, depth from another placed part", async () => {
  const { parts } = await build(cad, BASE, [
    {
      name: "pad",
      size: [null, 0.04, 0.008],
      relations: [
        { rel: "seated_in", pocket: "pocket" },
        { rel: "same_size_as", dim: "width", of: "pocket:floor" },
      ],
    },
    {
      name: "cover",
      size: [0.02, 0.02, null],
      relations: [
        { rel: "proud_of", face: TOP },
        { rel: "same_size_as", dim: "depth", of: "pad", its: "depth" },
        { rel: "centred_on", between: ["body:cap.start", "body:cap.end"] },
        { rel: "along", edge: RAIL, at: 0.8 },
      ],
    },
  ] as JsonObject[]);
  close(parts.get("pad")!.size[0], 0.03, "pad width = pocket floor width");
  close(parts.get("cover")!.size[2], 0.008, "cover depth = pad depth");
});

test("along an edge with a count: evenly spread; with a spacing: that spacing", async () => {
  const row = (extra: object) =>
    one({
      name: "tooth",
      size: [0.004, 0.006, 0.003],
      relations: [
        { rel: "proud_of", face: TOP },
        { rel: "inset_from", edge: RAIL, by: 0 },
        { rel: "along", edge: RAIL, ...extra },
      ],
    });
  const a = await row({ count: 5 });
  assert.equal(a.parts.size, 10, "5 and their twins");
  const L = a.geo.edge(RAIL, "t").length;
  for (let i = 0; i < 5; i++) {
    const p = a.parts.get(`tooth.${i + 1}.left`)!;
    close(
      alongEdge(a.geo, RAIL, p.centre),
      (L * (i + 0.5)) / 5,
      `tooth ${i + 1}`,
    );
    close(insetFrom(a.geo, a.geo.face(TOP, "t"), RAIL, p), 0, "on the edge");
  }
  const b = await row({ spacing: 0.02 });
  assert.equal(b.parts.size, 2 * Math.floor(L / 0.02));
  const z = [...b.parts.values()]
    .filter((p) => !p.twinOf)
    .map((p) => alongEdge(b.geo, RAIL, p.centre))
    .sort((x, y) => x - y);
  for (let i = 1; i < z.length; i++) close(z[i]! - z[i - 1]!, 0.02, "spacing");
});

test("on the slanted face: facing its normal; aligned_to up turns the width up the slope", async () => {
  const { parts, geo } = await one({
    name: "plate",
    size: [0.04, 0.02, 0.002],
    relations: [
      { rel: "proud_of", face: SLANT },
      { rel: "centred_on", face: SLANT },
      { rel: "aligned_to", axis: "up" },
    ],
  });
  const p = parts.get("plate")!;
  const f = geo.face(SLANT, "t");
  for (let k = 0; k < 3; k++)
    close(p.axes[2][k]!, f.normal[k]!, "faces the slant normal");
  close(Math.abs(p.axes[0][0]), 0, "width no longer along X");
  assert.ok(p.axes[0][1] > 0.2, "width runs up the slope");
  close(above(f, base(p)), 0, "rests on the slant");
  const c = inFace(f, p.centre);
  close(c[0], 0, "centred");
  close(c[1], 0, "centred");
});

test("gap_to a cut's faces and to a placed part, on a stated side", async () => {
  const { parts } = await build(cad, BASE, [
    {
      name: "pad",
      size: [0.02, 0.04, 0.008],
      relations: [{ rel: "seated_in", pocket: "pocket" }],
    },
    {
      name: "stud",
      size: [0.01, 0.01, 0.004],
      relations: [
        { rel: "proud_of", face: TOP },
        { rel: "centred_on", between: ["body:cap.start", "body:cap.end"] },
        { rel: "gap_to", neighbour: "pocket", side: "front", by: 0.01 },
      ],
    },
    {
      name: "stud2",
      size: [0.01, 0.01, 0.004],
      relations: [
        { rel: "proud_of", face: TOP },
        { rel: "centred_on", between: ["body:cap.start", "body:cap.end"] },
        { rel: "gap_to", neighbour: "stud", side: "front", by: 0.005 },
      ],
    },
  ] as JsonObject[]);
  const s = parts.get("stud")!;
  close(s.centre[2] - half(s, [0, 0, 1]), 0.01, "1 cm in front of the pocket");
  const s2 = parts.get("stud2")!;
  close(
    s2.centre[2] - half(s2, [0, 0, 1]) - (s.centre[2] + half(s, [0, 0, 1])),
    0.005,
    "5 mm in front of the stud",
  );
});

const refuse = async (spec: JsonObject, code: string, ...words: RegExp[]) => {
  await assert.rejects(build(cad, BASE, [spec]), (e: Error) => {
    for (const w of words) assert.match(e.message, w);
    assert.match(e.message, /Retry: /);
    void code; // the code is lost through the rebuild report; the words carry it
    return true;
  });
};

test("errors: unknown names list the nearest; a part too large for its pocket says by how much and where", async () => {
  await refuse(
    {
      name: "x",
      size: [0.01, 0.01, 0.01],
      relations: [{ rel: "proud_of", face: "body:side3" }],
    },
    "place.name",
    /no face is named "body:side3"/,
    /nearest faces: body:side\.3/,
  );
  await refuse(
    {
      name: "x",
      size: [0.01, 0.01, 0.01],
      relations: [{ rel: "seated_in", pocket: "pockt" }],
    },
    "place.name",
    /no pocket has that name/,
    /pockets: pocket/,
  );
  await refuse(
    {
      name: "x",
      size: [0.01, 0.01, 0.01],
      relations: [
        { rel: "proud_of", face: TOP },
        { rel: "along", edge: "body:cap.end|body:side.9" },
      ],
    },
    "place.name",
    /no edge is named/,
    /nearest edges: body:cap\.end\|body:side\.[0-4]/,
  );
  await refuse(
    {
      name: "pad",
      size: [0.04, 0.07, 0.008],
      relations: [{ rel: "seated_in", pocket: "pocket" }],
    },
    "place.fit",
    /pad does not fit pocket "pocket": larger by 0\.010 m along \+X \(left\) \(part 0\.040, pocket 0\.030\) and 0\.010 m along -Z \(back\)/,
    /at most 0\.030 x 0\.060 m/,
  );
  await refuse(
    {
      name: "pad",
      size: [0.02, 0.04, 0.008],
      relations: [{ rel: "seated_in", pocket: "pocket", depth: 0.015 }],
    },
    "place.fit",
    /0\.005 m deeper than its floor/,
    /depth at most 0\.010/,
  );
});

test("contradictions name the two relations; missing freedom names what to add", async () => {
  await refuse(
    {
      name: "x",
      size: [0.01, 0.01, 0.004],
      relations: [
        { rel: "flush_with", face: TOP },
        { rel: "proud_of", face: TOP, by: 0.01 },
        { rel: "centred_on", face: TOP },
      ],
    },
    "place.contradiction",
    /"flush_with body:side\.3" and "proud_of body:side\.3 by 0\.010 m" put its base at different heights, 0\.010 m apart/,
    /drop one of them/,
  );
  await refuse(
    {
      name: "x",
      size: [0.01, 0.01, 0.004],
      relations: [
        { rel: "proud_of", face: TOP },
        { rel: "centred_on", face: TOP },
        { rel: "inset_from", edge: RAIL, by: 0.002 },
      ],
    },
    "place.contradiction",
    /"inset_from body:cap\.end\|body:side\.3 by 0\.002 m" and "centred_on body:side\.3" disagree: "inset_from body:cap\.end\|body:side\.3 by 0\.002 m" puts it 23\.\d\d mm toward [+-][XYZ]/,
  );
  // two points 9 mm apart along X (and 0.03 mm along Z): the message says the 9 mm along X
  {
    const c = [0.005, 0.05, -0.06];
    await refuse(
      {
        name: "x",
        size: [0.01, 0.01, 0.004],
        relations: [
          { rel: "proud_of", face: TOP },
          { rel: "offset_from", point: [c[0] + 0.009, c[1], c[2]], by: [0, 0] },
          {
            rel: "offset_from",
            point: [c[0], c[1], c[2] + 0.00003],
            by: [0, 0],
          },
        ],
      },
      "place.contradiction",
      /puts it 9\.00 mm toward [+-]X \(\w+\) and 0\.03 mm toward [+-]Z/,
    );
  }
  await refuse(
    {
      name: "x",
      size: [0.01, 0.01, 0.004],
      relations: [
        { rel: "proud_of", face: TOP },
        { rel: "along", edge: RAIL },
      ],
    },
    "place.missing",
    /fixes it along \+Z \(front\) only; its position along/,
    /add centred_on \{face\}, inset_from \{edge, by\}/,
  );
  await refuse(
    {
      name: "x",
      size: [0.01, 0.01, 0.004],
      relations: [{ rel: "centred_on", face: TOP }],
    },
    "place.missing",
    /no face to sit on/,
    /proud_of/,
  );
  await refuse(
    {
      name: "x",
      size: [0.01, 0.01, null],
      relations: [
        { rel: "proud_of", face: TOP },
        { rel: "centred_on", face: TOP },
      ],
    },
    "place.missing",
    /its depth is unknown/,
    /same_size_as/,
  );
  await refuse(
    {
      name: "x",
      size: [0.04, 0.01, 0.004],
      relations: [
        { rel: "proud_of", face: TOP },
        { rel: "centred_on", edge: RAIL },
        { rel: "inset_from", edge: RAIL, by: 0.005 },
      ],
    },
    "place.contradiction",
    /off the symmetry plane X = 0 but reaches 0\.015 m across it/,
    /one_side: true/,
  );
});

test("the resolver works without a document: same input, same output", async () => {
  const { geo } = await build(cad, BASE);
  const spec = {
    name: "lug",
    size: [0.01, 0.02, 0.005] as [number, number, number],
    relations: [
      { rel: "proud_of" as const, face: TOP },
      { rel: "centred_on" as const, edge: RAIL },
      { rel: "inset_from" as const, edge: RAIL, by: 0.002 },
    ],
  };
  const a = place(geo, spec);
  const b = place(geo, spec);
  assert.equal(a.text, b.text);
  assert.throws(() => place(geo, { ...spec, relations: [] }), PlaceError);
});

test("offset_from: plain numbers in the host face's across and up from a face centre, a point or a part", async () => {
  const { geo } = await build(cad, BASE);
  const f = geo.face(TOP, "t").frame;
  const at = (rel: Record<string, unknown>, others = [] as never[]) =>
    place(
      geo,
      {
        name: "stud",
        size: [0.01, 0.01, 0.004],
        relations: [{ rel: "proud_of", face: TOP }, rel as never],
        symmetry: "none",
      },
      others,
    ).parts[0]!;
  const a = at({ rel: "offset_from", face: TOP, by: [0.01, -0.02] });
  const d = [0, 1, 2].map((k) => a.centre[k]! - f.origin[k]!);
  const dot = (u: number[], v: readonly number[]) =>
    u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
  close(dot(d, f.across), 0.01, "across");
  close(dot(d, f.up), -0.02, "up");
  // a point: the same position given as the face centre's coordinates
  const b = at({ rel: "offset_from", point: f.origin, by: [0.01, -0.02] });
  for (let k = 0; k < 3; k++) close(b.centre[k]!, a.centre[k]!, `point ${k}`);
  // a placed part's centre
  const c = at({ rel: "offset_from", part: "stud", by: [0, 0.01] }, [
    a,
  ] as never);
  close(
    dot(
      [0, 1, 2].map((k) => c.centre[k]! - a.centre[k]!),
      f.up,
    ),
    0.01,
    "from a part",
  );
  assert.match(
    place(geo, {
      name: "s",
      size: [0.01, 0.01, 0.004],
      relations: [
        { rel: "proud_of", face: TOP },
        { rel: "offset_from", face: TOP, by: [0.01, 0] },
      ],
      symmetry: "none",
    }).text,
    /by proud_of body:side\.3 \(rests on it\), offset_from body:side\.3 by \(0\.010, 0\.000\) m/,
  );
  assert.throws(
    () => at({ rel: "offset_from", face: TOP, by: [0.01] }),
    /by must be \[across, up\]/,
  );
  assert.throws(
    () => at({ rel: "offset_from", face: TOP, part: "x", by: [0, 0] }),
    /exactly one of face, part, point/,
  );
});
