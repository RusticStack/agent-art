// P7.10: the stated head template on both bases (planes, facet sizes, a convex skull, flat stated
// faces), its eyes (the ball under the lids in every gaze and blink: no poke-through, the iris share
// of the opening) and the base that carries it (closed, no self-crossing, the balls on their eye
// bones, the eye rig as morphs, the old topologies mapped). Bounds are the measured values rounded
// outward by a little, not looser.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  templateHead,
  templateSurface,
  TEMPLATE_FRAME,
} from "../../../src/core3d/human/head-build.ts";
import {
  headTemplateFacts,
  eyeState,
  EYE_STATES,
} from "../../../src/core3d/human/head-template-facts.ts";
import { baseBones, loadBase } from "../../../src/core3d/human/base.ts";
import { loadVertexMap } from "../../../src/core3d/human/head-surface.ts";
import { SurfaceGrid } from "../../../src/core3d/soft/remesh/closest.ts";
import { checkMesh } from "../../../src/core3d/kernel/mesh/validity.ts";
import {
  posed,
  regionVertices,
  toRegionMesh,
} from "../../../src/core3d/soft/fixed/index.ts";
import { FINAL_HASH } from "./topology.test.ts";

const SEXES = ["female", "male"] as const;
const facts = Object.fromEntries(
  SEXES.map((sex) => {
    const S = templateSurface(sex);
    const g = new SurfaceGrid(
      S.positions as Float64Array,
      S.triangles as Uint32Array,
      undefined,
      0.01,
    );
    return [
      sex,
      headTemplateFacts(
        templateHead(sex),
        TEMPLATE_FRAME[sex],
        (p) => g.closest(p).d,
      ),
    ];
  }),
);

test("head template: one topology, planes in the stated ranges, facets sized, flat stated faces", () => {
  assert.deepEqual(templateHead("female").T, templateHead("male").T);
  for (const sex of SEXES) {
    const f = facts[sex];
    const why = f.lines.join(" ");
    assert.equal(f.triangles.head, 662, why);
    assert.ok(f.planes.nose >= 10 && f.planes.nose <= 13, why);
    assert.ok(f.planes.lips >= 6 && f.planes.lips <= 10, why);
    assert.ok(f.planes.eye <= 20, why);
    assert.ok(f.planes.face <= 136, why);
    assert.ok(f.facet.largest <= 18.4, why);
    assert.ok(f.facet.smallest >= 2.35, why);
    assert.ok(f.flat.moveMm <= 2, why);
    assert.equal(f.skull.concave, 0, why);
    assert.ok(f.skull.centreToSMm[0] <= 2.3, why);
    assert.ok(f.profile.corners <= 16, why);
  }
});

test("head template eyes: no poke-through in any gaze or blink, the iris a share of the opening", () => {
  for (const sex of SEXES) {
    const m = templateHead(sex);
    for (const [name, pose, view] of EYE_STATES) {
      const s = eyeState(m, TEMPLATE_FRAME[sex], name, pose, view);
      assert.equal(s.poke, 0, `${sex} ${name}`);
      // the lid's rim stands just off the ball (no crossing): the slit seen past it (onto the
      // socket's painted back, which these facts leave out) is measured 2.3 mm2 at most from the
      // front and 10.5 mm2 at most turned three-quarters
      assert.ok(
        s.gap <= (name.includes("3/4") ? 10.6 : 2.4),
        `${sex} ${name}: gap ${s.gap}`,
      );
      if (name === "open")
        assert.ok(
          s.irisShare >= 0.38 && s.irisShare <= 0.48,
          `${sex} iris ${s.irisShare}`,
        );
      if (name === "closed")
        assert.ok(s.opening < 6, `${sex} closed ${s.opening}`);
    }
  }
});

test("the base carries the template: closed, no self-crossing, balls on the eye bones, eye rig, maps", () => {
  const bones = baseBones();
  for (const sex of SEXES) {
    const f = loadBase(sex);
    const rep = checkMesh(toRegionMesh(f), { pieces: 3 });
    assert.ok(rep.ok, `${sex}: ${rep.message}`);
    assert.equal(rep.pieces, 3);
    for (const [side, bone] of [
      ["left", "eye.L"],
      ["right", "eye.R"],
    ]) {
      const vs = regionVertices(f, `${side}_eyeball`);
      assert.equal(vs.length, 19);
      const bi = f.carried.perVertex.source_bone.data,
        bw = f.carried.perVertex.source_weight.data;
      for (const v of vs) {
        assert.equal(bones[bi[v * 4]], bone);
        assert.equal(bw[v * 4], 1);
      }
      // the gaze turns the ball about its centre: every corner keeps its distance to the others' mean
      const P0 = f.positions,
        P1 = posed(f, { look_left: 1 });
      const c0 = [0, 1, 2].map(
        (q) => vs.reduce((s, v) => s + P0[v * 3 + q], 0) / vs.length,
      );
      const c1 = [0, 1, 2].map(
        (q) => vs.reduce((s, v) => s + P1[v * 3 + q], 0) / vs.length,
      );
      let moved = 0;
      for (const v of vs) {
        const r0 = Math.hypot(...[0, 1, 2].map((q) => P0[v * 3 + q] - c0[q]));
        const r1 = Math.hypot(...[0, 1, 2].map((q) => P1[v * 3 + q] - c1[q]));
        assert.ok(
          Math.abs(r0 - r1) < 0.0004,
          `${sex} ${side} ball keeps its size`,
        );
        moved = Math.max(
          moved,
          Math.hypot(...[0, 1, 2].map((q) => P1[v * 3 + q] - P0[v * 3 + q])),
        );
      }
      assert.ok(
        moved > 0.003,
        `${sex} ${side} look_left turns the ball (${moved})`,
      );
    }
    // blink closes the lid: the upper lid's middle comes down at least 6 mm
    const lid = regionVertices(f, "left_eye");
    const P0 = f.positions,
      P1 = posed(f, { blink_left: 1 });
    let down = 0;
    for (const v of lid) down = Math.max(down, P0[v * 3 + 1] - P1[v * 3 + 1]);
    assert.ok(down > 0.006, `${sex} blink ${down}`);
    for (const from of ["46ebdfad05b2b475", "45862f2685f45beb"]) {
      const map = loadVertexMap(sex, from);
      assert.equal(map.to, FINAL_HASH);
      for (let i = 0; i < map.face.length; i++)
        assert.ok(map.face[i] < f.triangles.length / 3);
    }
  }
});
