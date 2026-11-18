// The head's facets (P7.10). The dense smooth remesh this file measured (valence 5 to 7, small
// turns between neighbouring faces, facet centres within 1.5 mm of S) is gone: the head is now the
// stated low-poly template, whose planes turn on purpose by tens of degrees. Its checks, as strict
// or stricter for the faceted look (stated plane counts, facet sizes, a convex skull within 2.3 mm
// of the warped S at p90, flat stated faces, the eyes), are in head-template.test.ts; what of the
// old measures still means the same on the template stays here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import {
  headFacts,
  type HeadFacts,
} from "../../../src/core3d/human/head-facts.ts";
import { loadHeadSurface } from "../../../src/core3d/human/head-surface.ts";

const facts: Record<string, HeadFacts> = {};
for (const sex of ["female", "male"] as const) {
  const f = loadBase(sex);
  const S = loadHeadSurface(sex);
  facts[sex] = headFacts(f, f.positions, (p) => S.closest(p).d);
}
const both = (fn: (h: HeadFacts, sex: string) => void) => {
  for (const [sex, h] of Object.entries(facts)) fn(h, sex);
};

test("ear: rim at least 3.5 mm thick", () => {
  both((h, sex) =>
    assert.ok(h.ear.thickness >= 3.5, `${sex} ${h.ear.thickness}`),
  );
});

test("cranium: no dent (a concave edge over 2 degrees above the brow)", () => {
  both((h, sex) =>
    assert.equal(
      h.dentsAt.length,
      0,
      `${sex} dents at ${JSON.stringify(h.dentsAt)}`,
    ),
  );
});
