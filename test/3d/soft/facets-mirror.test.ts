// Closing a facet body by `mirror_about`: the seen half of a side body mirrored about a stated
// plane (through corners, at a corner's x, or by point and normal), corners near it snapped and
// shared, faces beyond it left to the mirror, and the borders off the plane bridged flat, with a
// belly and chamfer or a rear plane when stated.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildFacets,
  type FacetsSpec,
} from "../../../src/core3d/soft/facets.ts";
import { signedVolume } from "../../../src/core3d/soft/geom.ts";
import { polyVolume, seenEdges, sideBody } from "./polyhedra.ts";

type V3 = [number, number, number];
const EYE: V3 = [6, 7, 7];
const view = { eye: EYE, at: [2, -0.2, 0] as V3 };
const S = sideBody();
const TRUE = polyVolume(S);
const vol = (b: ReturnType<typeof buildFacets>) =>
  signedVolume(b.mesh.positions, b.mesh.triangles);

/** The seen edges and only the corners they use. */
function seen(
  corners = S.corners,
  eye = EYE,
): Pick<FacetsSpec, "corners" | "edges"> {
  const edges = seenEdges(S, eye);
  const used = new Set(edges.flat());
  return {
    corners: Object.fromEntries(
      Object.entries(corners).filter(([n]) => used.has(n)),
    ),
    edges,
  };
}

test("the whole surface stated: cut at the plane and mirrored, it closes with the true volume", () => {
  const b = buildFacets("sb", {
    corners: S.corners,
    edges: seenEdges(S, EYE),
    faces: S.faces,
    view,
    close: { mirror_about: { plane: { x_of: "m0" } } },
  });
  assert.equal(b.mesh.check?.ok, true, b.report.join("\n"));
  assert.ok(Math.abs(vol(b) - TRUE) < 1e-6, `${vol(b)} vs ${TRUE}`);
  assert.ok(b.report.some((l) => /faces beyond it left to the mirror/.test(l)));
});

test("the seen side only: the far top beyond the ridge is cut, the belly and chamfer close it exactly", () => {
  const spec: FacetsSpec = {
    ...seen(),
    view,
    close: {
      mirror_about: {
        plane: { x_of: "m0" },
        belly: { y: -0.5, chamfer: 0.15, top: -0.3 },
      },
    },
  };
  const b = buildFacets("sb", spec);
  assert.equal(b.mesh.check?.ok, true, b.report.join("\n"));
  assert.ok(Math.abs(vol(b) - TRUE) < 1e-6 * TRUE, `${vol(b)} vs ${TRUE}`);
  assert.match(b.report[0], /closed and valid/);
  const regions = b.mesh.regions.map((r) => r.name);
  assert.ok(regions.includes("sb:belly"), regions.join(", "));
  // symmetric about x = 2
  const xs = [...b.mesh.positions].filter((_, i) => i % 3 === 0);
  assert.ok(Math.abs(Math.max(...xs) + Math.min(...xs) - 4) < 1e-9);
  // every seen edge on the kept side is still a crease
  const creases = new Set(b.lines.map((l) => l.name));
  for (const [a, c] of spec.edges)
    if (S.corners[a][0] > 2 + 1e-9 && S.corners[c][0] > 2 + 1e-9)
      assert.ok(
        creases.has(`sb:crease.${a}.${c}`) ||
          creases.has(`sb:crease.${c}.${a}`),
        `${a}-${c} is not a crease`,
      );
});

test("without a belly the border is bridged straight to its mirror: closed, the chamfer missing", () => {
  // seen from the side: neither end is seen, the ends close by bridges too
  const eye: V3 = [7, 7, 0];
  const b = buildFacets("sb", {
    ...seen(S.corners, eye),
    view: { eye, at: [2, -0.2, 0] },
    close: { mirror_about: { plane: { x_of: "m0" } } },
  });
  assert.equal(b.mesh.check?.ok, true, b.report.join("\n"));
  const v = vol(b);
  assert.ok(v < TRUE && v > 0.75 * TRUE, `${v} vs ${TRUE}`);
  assert.ok(b.report.some((l) => /bridged to their mirror images/.test(l)));
});

test("the plane through three corners, or by point and normal, closes the same body; a corner near it is snapped", () => {
  const a = buildFacets("sb", {
    ...seen(),
    view,
    close: {
      mirror_about: {
        plane: { through: ["f0", "m0", "r0"] },
        belly: { y: -0.5, chamfer: 0.15, top: -0.3 },
      },
    },
  });
  const c = { ...S.corners, m0: [2.012, S.corners.m0[1], 0] as V3 };
  const b = buildFacets("sb", {
    ...seen(c),
    view,
    close: {
      mirror_about: {
        plane: { point: [2, 0, 0], normal: [1, 0, 0] },
        belly: { y: -0.5, chamfer: 0.15, top: -0.3 },
      },
    },
  });
  assert.equal(a.mesh.check?.ok, true, a.report.join("\n"));
  assert.equal(b.mesh.check?.ok, true, b.report.join("\n"));
  assert.ok(
    Math.abs(vol(a) - vol(b)) < 0.01 * vol(a),
    `${vol(a)} vs ${vol(b)}`,
  );
  assert.ok(
    b.report.some((l) => /snapped onto the mirror plane: m0 12 mm/.test(l)),
    b.report.join("\n"),
  );
});

test("a rear plane cuts the half body and closes the cut flat", () => {
  const b = buildFacets("sb", {
    ...seen(),
    view,
    close: {
      mirror_about: {
        plane: { x_of: "m0" },
        belly: { y: -0.5, chamfer: 0.15, top: -0.3 },
        back: { point: [0, 0, -1], normal: [0, 0, 1] },
      },
    },
  });
  assert.equal(b.mesh.check?.ok, true, b.report.join("\n"));
  const zs = [...b.mesh.positions].filter((_, i) => i % 3 === 2);
  assert.ok(
    Math.min(...zs) > -1 - 1e-9 || Math.max(...zs) < -1 + 1e-9,
    `${Math.min(...zs)} ${Math.max(...zs)}`,
  );
  assert.ok(vol(b) < TRUE);
  assert.ok(
    b.report.some((l) => /^back .*cut there/.test(l)),
    b.report.join("\n"),
  );
});

test("refusals: a plane past every seen face, a belly above a corner, a seen end that would fold back", () => {
  assert.throws(
    () =>
      buildFacets("sb", {
        ...seen(),
        view,
        close: { mirror_about: { plane: { x_of: "m0" } } },
      }),
    (e: Error & { retry?: string }) =>
      /folds back over face/.test(e.message) && /belly/.test(e.retry ?? ""),
  );
  assert.throws(
    () =>
      buildFacets("sb", {
        ...seen(),
        view,
        close: {
          mirror_about: { plane: { point: [9, 0, 0], normal: [1, 0, 0] } },
        },
      }),
    (e: Error & { retry?: string }) =>
      /mirror_about/.test(e.message) || /beyond/.test(e.message),
  );
  assert.throws(
    () =>
      buildFacets("sb", {
        ...seen(),
        view,
        close: {
          mirror_about: { plane: { x_of: "m0" }, belly: { y: -0.2 } },
        },
      }),
    (e: Error & { retry?: string }) =>
      /under the belly/.test(e.message) && /belly under/.test(e.retry ?? ""),
  );
});
