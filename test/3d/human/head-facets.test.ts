// The head's facets (P7.10): the numbers of the head method (smooth sculpted head, densely and
// evenly tessellated, flat shaded). Checks the base does not meet yet are marked todo with the
// target bound; they report but do not fail.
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
const z = (h: HeadFacts, name: string) => h.zones[name];

test("head: valid valence (5 to 7 on 90 %, none over 8 or under 4)", () => {
  both((h, sex) => {
    assert.ok(h.valence.share57 >= 0.9, `${sex} ${h.lines[0]}`);
    assert.ok(h.valence.max <= 8 && h.valence.min >= 4, `${sex} ${h.lines[0]}`);
  });
});

test("cranium and forehead: turn median at most 10 degrees", () => {
  both((h, sex) => {
    for (const n of ["scalp", "forehead"])
      assert.ok(z(h, n).turn[0] <= 10, `${sex} ${n} ${z(h, n).turn}`);
  });
});

test("forehead: turn p90 at most 15 degrees on the female base", () => {
  assert.ok(z(facts.female, "forehead").turn[1] <= 15);
});

test("female cranium: no concave edge over 2 degrees above the brow", () => {
  assert.equal(facts.female.craniumDents, 0, facts.female.lines[0]);
});

test("cranium facet centres within 1.5 mm of S at p90", () => {
  both((h, sex) =>
    assert.ok(h.craniumToSurface![0] <= 1.5, `${sex} ${h.craniumToSurface}`),
  );
});

test("cheek: turn p90 at most 18 degrees", () => {
  both((h, sex) =>
    assert.ok(z(h, "cheek").turn[1] <= 18, `${sex} ${z(h, "cheek").turn}`),
  );
});

test("ear: rim at least 3.5 mm thick", () => {
  both((h, sex) =>
    assert.ok(h.ear.thickness >= 3.5, `${sex} ${h.ear.thickness}`),
  );
});

// targets of the head method not met yet (reported, not failing)
const todo = {
  todo: "target of the head method, not met yet (handover P7.10)",
};

test(
  "cranium and forehead: turn p90 at most 15, worst 20 degrees (both bases)",
  todo,
  () => {
    both((h, sex) => {
      for (const n of ["scalp", "forehead"]) {
        assert.ok(z(h, n).turn[1] <= 15, `${sex} ${n} ${z(h, n).turn}`);
        assert.ok(z(h, n).turn[2] <= 20, `${sex} ${n} ${z(h, n).turn}`);
      }
    });
  },
);

test(
  "male cranium: no concave edge over 2 degrees above the brow",
  todo,
  () => {
    assert.equal(facts.male.craniumDents, 0, facts.male.lines[0]);
  },
);

test("cranium facet centres within 1.5 mm of S everywhere", todo, () => {
  both((h, sex) =>
    assert.ok(h.craniumToSurface![1] <= 1.5, `${sex} ${h.craniumToSurface}`),
  );
});

test("cheek worst 25, jaw p90 22 worst 30 degrees", todo, () => {
  both((h, sex) => {
    assert.ok(
      z(h, "cheek").turn[2] <= 25,
      `${sex} cheek ${z(h, "cheek").turn}`,
    );
    assert.ok(
      z(h, "jaw").turn[1] <= 22 && z(h, "jaw").turn[2] <= 30,
      `${sex} jaw ${z(h, "jaw").turn}`,
    );
  });
});

test("eyes, nose, lips: turn p90 at most 25, 35, 30 degrees", todo, () => {
  both((h, sex) => {
    assert.ok(z(h, "eye").turn[1] <= 25, `${sex} eye ${z(h, "eye").turn}`);
    assert.ok(z(h, "nose").turn[1] <= 35, `${sex} nose ${z(h, "nose").turn}`);
    assert.ok(z(h, "lips").turn[1] <= 30, `${sex} lips ${z(h, "lips").turn}`);
  });
});

test(
  "even facets: edge p90/p10 at most 1.8 and neighbour area ratio at most 2 per zone",
  todo,
  () => {
    both((h, sex) => {
      for (const [n, s] of Object.entries(h.zones)) {
        if (n === "ear") continue;
        assert.ok(
          s.spread <= 1.8 && s.areaRatio <= 2,
          `${sex} ${n} spread ${s.spread} ratio ${s.areaRatio}`,
        );
      }
    });
  },
);

test("angles: smallest at least 30 degrees on 95 %, 22 on all", todo, () => {
  both((h, sex) =>
    assert.ok(
      h.angle30 >= 0.95 && h.smallestAngle >= 22,
      `${sex} ${h.lines[0]}`,
    ),
  );
});

test(
  "profile: brow to nape at least 14 segments, no corner over 18 degrees",
  todo,
  () => {
    both((h, sex) =>
      assert.ok(
        h.profile.segments >= 14 && h.profile.worstCorner <= 18,
        `${sex} ${JSON.stringify(h.profile)}`,
      ),
    );
  },
);

test("ear: no fold over 100 degrees", todo, () => {
  both((h, sex) => assert.equal(h.ear.folds, 0, `${sex} ${h.ear.folds}`));
});
