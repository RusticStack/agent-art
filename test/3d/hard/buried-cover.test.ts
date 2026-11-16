// A body the union reports as buried names the body that covers it and the share of its surface
// that shows; a shaft that stands out of a housing (its one side face's point and its edges'
// middles inside or on the others) is not reported buried. The build store gives the same reply.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { buildStoreDir } from "../../../src/core3d/hard/build-store.ts";

const cad = await loadCad();
type S = { id: string; kind: string; inputs?: string[]; params: unknown };
const docOf = (steps: S[]) =>
  addOps(
    createDoc({ name: "bc", solids: [{ name: "w", kind: "exact" }] }).doc,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (s.kind === "union" ? "features" : "form") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
const rod = (id: string, x0: number, x1: number, d: number): S => ({
  id,
  kind: "turned",
  params: {
    axis: [
      [x0, 0, 0],
      [x1, 0, 0],
    ],
    stations: [
      { at: 0, d },
      { at: x1 - x0, d },
    ],
  },
});
// a housing 40 mm a side; a shaft 8 mm across from inside it to 6.5 mm out of its +x side, a
// head over the shaft's end (every face point and edge middle of the shaft then lies inside the
// housing or the head, though 4.5 mm of its side shows); a pin wholly inside the housing
const steps = (shaftEnd: number): S[] => [
  {
    id: "housing",
    kind: "profile",
    params: {
      plane: "front",
      outline: {
        start: [-0.02, -0.02],
        segments: [
          { to: [0.02, -0.02] },
          { to: [0.02, 0.02] },
          { to: [-0.02, 0.02] },
        ],
        close: true,
      },
      width: 0.04,
    },
  },
  rod("shaft", -0.015, shaftEnd, 0.008),
  rod("head", shaftEnd - 0.002, shaftEnd + 0.002, 0.012),
  rod("pin", -0.01, 0.01, 0.004),
  {
    id: "all",
    kind: "union",
    inputs: ["housing", "shaft", "head", "pin"],
    params: {},
  },
];

test("a shaft standing out is not buried; a pin inside is, with its cover named, also from the store", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "buried-cover-"));
  const dir = buildStoreDir(home);
  const a = new HardBuilder(cad, { disk: dir });
  const r = await a.build(docOf(steps(0.0265)));
  const lines = buildReply(r);
  const text = lines.join("\n");
  a.dispose();
  const buried = r.refusals.filter((x) => x.class === "buried");
  assert.ok(
    buried.some((x) => x.id === "pin"),
    text,
  );
  assert.ok(
    !buried.some((x) => x.id === "shaft"),
    `the shaft stands 6.5 mm out:\n${text}`,
  );
  const pin = buried.find((x) => x.id === "pin")!;
  assert.match(pin.cause, /inside "housing", 0 % of its surface shows/);
  // the same document from the store: the same reply
  const other = await cad.sibling();
  const b = new HardBuilder(other, { disk: dir });
  const r2 = await b.build(docOf(steps(0.0265)));
  assert.equal(r2.ran.length, 0);
  const pin2 = r2.refusals.find((x) => x.class === "buried" && x.id === "pin");
  assert.equal(pin2?.cause, pin.cause);
  assert.ok(!r2.refusals.some((x) => x.class === "buried" && x.id === "shaft"));
  b.dispose();
  fs.rmSync(home, { recursive: true, force: true });
});
