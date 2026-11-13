// Compare service: holes belong to their host part, no reply prints an endless distance, names that
// differ by a prefix or op id match by part role, a document goes in and is meshed here, fitted
// values are written rounded, and the picture has two tiles (three when the origin is given).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compare } from "../../../src/core3d/compare/compare.ts";
import {
  compareDocument,
  documentMesh,
} from "../../../src/core3d/compare/document.ts";
import { comparePictures } from "../../../src/core3d/compare/picture.ts";
import { fit } from "../../../src/core3d/fit/index.ts";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import {
  ORIGIN,
  PARTS,
  edited,
  modelOf,
  writeState,
  type PartBox,
} from "./cases.ts";
import { gunDoc, TRUE } from "../fit/cases.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "compare-holes-"));
const studio = new Studio();
after(async () => {
  await studio.close();
});

// the stock with a window through it along x: seen as an opening in the left view
const HOLE: PartBox = {
  name: "stock_window",
  min: [-0.015, -0.01, -0.26],
  max: [0.015, 0.01, -0.19],
};
function frame(hole: PartBox): PartBox[] {
  const s = PARTS.find((p) => p.name === "stock") as PartBox;
  const [x0, x1] = [s.min[0], s.max[0]];
  return [
    {
      name: "stock",
      min: [x0, hole.max[1], s.min[2]],
      max: [x1, s.max[1], s.max[2]],
    },
    {
      name: "stock",
      min: [x0, s.min[1], s.min[2]],
      max: [x1, hole.min[1], s.max[2]],
    },
    {
      name: "stock",
      min: [x0, hole.min[1], s.min[2]],
      max: [x1, hole.max[1], hole.min[2]],
    },
    {
      name: "stock",
      min: [x0, hole.min[1], hole.max[2]],
      max: [x1, hole.max[1], s.max[2]],
    },
  ];
}
const withFrame = (hole: PartBox) => [
  ...PARTS.filter((p) => p.name !== "stock"),
  ...frame(hole),
];
const numbersIn = (lines: string[]) =>
  lines
    .join("\n")
    .match(/-?\d+(\.\d+)? mm/g)
    ?.map((s) => Number.parseFloat(s)) ?? [];

test("a hole belongs to its host: the host compared with its hole, the hole against the model's opening", () => {
  const state = writeState(tmp(), [...PARTS, HOLE], ["left"]);
  // without saying it is a hole: the window is a part missing in the model, the stock's outline differs
  const plain = compare(modelOf(withFrame(HOLE)), { state, remember: false });
  const stock0 = plain.parts.find((p) => p.part === "stock");
  assert.ok(stock0 && stock0.state === "off", plain.lines.join("\n"));
  assert.equal(
    plain.parts.find((p) => p.part === "stock_window")?.state,
    "missing",
  );
  const map = { stock_window: { hole_of: "stock" } };
  const r = compare(modelOf(withFrame(HOLE)), { state, map, remember: false });
  const stock = r.parts.find((p) => p.part === "stock");
  const win = r.parts.find((p) => p.part === "stock_window");
  assert.equal(stock?.state, "on", r.lines.join("\n"));
  assert.equal(win?.state, "on", r.lines.join("\n"));
  // the opening 5 mm too far back in the model
  const back: PartBox = {
    ...HOLE,
    min: [HOLE.min[0], HOLE.min[1], HOLE.min[2] - 0.005],
    max: [HOLE.max[0], HOLE.max[1], HOLE.max[2] - 0.005],
  };
  const off = compare(modelOf(withFrame(back)), {
    state,
    map,
    remember: false,
  });
  const w = off.parts.find((p) => p.part === "stock_window");
  assert.equal(w?.state, "off");
  assert.match(
    w?.text ?? "",
    /^stock_window \(hole in stock\): opening 5 mm too far back/,
  );
  // a model without the opening: said, not a number
  const none = compare(modelOf(PARTS), { state, map, remember: false });
  assert.match(
    none.parts.find((p) => p.part === "stock_window")?.text ?? "",
    /no opening in the model's stock where it is traced/,
  );
});

test("no reply prints an endless distance: a part with no overlap says so", () => {
  const sight = PARTS.find((p) => p.name === "sight") as PartBox;
  const flat: PartBox = {
    ...sight,
    max: [sight.max[0], sight.min[1], sight.max[2]],
  };
  const state = writeState(tmp(), PARTS, ["left", "top"]);
  const r = compare(modelOf(edited(PARTS, { sight: flat })), {
    state,
    remember: false,
  });
  for (const n of numbersIn(r.lines))
    assert.ok(
      Number.isFinite(n) && Math.abs(n) < 1e4,
      `${n} mm in ${r.lines.join("\n")}`,
    );
  assert.match(
    r.lines.join("\n"),
    /sight \(left\): .*no overlap with the traced outline/,
  );
});

test("names that differ by a prefix or op id match by part role; unmatched names are listed once, short", () => {
  const state = writeState(tmp(), PARTS, ["left"]);
  const m = modelOf([
    ...PARTS,
    ...Array.from({ length: 11 }, (_, i): PartBox => ({
      name: `extra${i}`,
      min: [-0.001, 0.2 + i * 0.01, 0],
      max: [0.001, 0.205 + i * 0.01, 0.005],
    })),
  ]);
  m.regions = m.regions.map((r) =>
    r.op === "grip"
      ? { name: "un1:grip.left", op: "un1" }
      : r.op === "mag"
        ? { name: "mag_2:solid", op: "mag_2" }
        : r,
  );
  const r = compare(m, { state, remember: false });
  assert.equal(
    r.parts.find((p) => p.part === "grip")?.state,
    "on",
    r.lines.join("\n"),
  );
  assert.equal(
    r.parts.find((p) => p.part === "mag")?.state,
    "on",
    r.lines.join("\n"),
  );
  assert.ok(
    r.lines.includes(
      "Matched by part role (name differs by a prefix or op id): grip, mag.",
    ),
    r.lines.join("\n"),
  );
  const un = r.lines.filter((l) =>
    l.startsWith("In the model, not in the ledger"),
  );
  assert.equal(un.length, 1);
  assert.match(un[0], /extra0, .*\(\+3 more\)/);
  assert.doesNotMatch(un[0], /un1|mag_2/);
});

test("a document goes in: rebuilt with the assembled evaluator and meshed here; fit writes rounded values", async () => {
  const dir = tmp();
  // traced from the true document's own mesh form
  const truth = await documentMesh(gunDoc(TRUE));
  const boxes: PartBox[] = [];
  for (const name of ["body", "barrel", "grip", "mag", "stock", "sight"]) {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    const want = new Set(
      truth.mesh.regions.flatMap((r, i) => (r.op === name ? [i] : [])),
    );
    for (let t = 0; t < truth.mesh.region.length; t++) {
      if (!want.has(truth.mesh.region[t])) continue;
      for (let k = 0; k < 3; k++)
        for (let a = 0; a < 3; a++) {
          const v =
            truth.mesh.positions[truth.mesh.triangles[t * 3 + k] * 3 + a];
          lo[a] = Math.min(lo[a], v);
          hi[a] = Math.max(hi[a], v);
        }
    }
    assert.ok(
      Number.isFinite(lo[0]),
      `part ${name} in the document's mesh form`,
    );
    boxes.push({ name, min: lo as never, max: hi as never });
  }
  const state = writeState(dir, boxes, ["left", "top"]);
  const r = await compareDocument(gunDoc(TRUE), { state, remember: false });
  assert.equal(r.off, 0, r.lines.join("\n"));
  const longer = { ...TRUE, body: { ...TRUE.body, len: 0.26 } };
  const res = await fit(gunDoc(longer), {
    state,
    free: [{ part: "body", what: ["size"] }],
    place: { pic_left: ORIGIN, pic_top: ORIGIN },
  });
  const line = res.lines.find((l) => l.startsWith("- body.size.z"));
  assert.equal(line, "- body.size.z 0.260 -> 0.300", res.lines.join("\n"));
});

test("compare picture: two tiles with the outlines; the third only when the origin is given", async () => {
  const dir = tmp();
  const state = writeState(dir, PARTS, ["left"]);
  const mesh = modelOf(PARTS);
  const est = compare(mesh, { state, remember: false });
  const [a] = await comparePictures(mesh, est, {
    state,
    out: path.join(dir, "a"),
    studio,
  });
  const given = compare(mesh, {
    state,
    remember: false,
    place: { pic_left: ORIGIN },
  });
  const [b] = await comparePictures(mesh, given, {
    state,
    out: path.join(dir, "b"),
    studio,
  });
  const width = (f: string) => fs.readFileSync(f).readUInt32BE(16);
  const wa = width(a);
  const wb = width(b);
  assert.ok(
    Math.abs(wb / wa - 1.5) < 0.02,
    `widths ${wa} and ${wb}: two tiles, then three`,
  );
});
