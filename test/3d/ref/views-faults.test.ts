// Suggested elevation on every view (the rear view finds its features), "exact with 2 features",
// the check against the view's own outline numbers, and perspective as the likelier cause.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { suggestElevation, viewOp } from "../../../src/core3d/ref/agree.ts";
import {
  orthoProjector,
  viewAngles,
  type P2,
} from "../../../src/core3d/compare/project.ts";
import { craftReferences, MPP, ORIGIN } from "../soft/viewcraft.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "vfaults-"));
const px = (view: string, p: [number, number, number], el = 0): P2 => {
  const [az, e] = viewAngles(view) as [number, number];
  return orthoProjector(az, e + el, MPP, ORIGIN[view], false).px(p);
};
const PTS: Record<string, [number, number, number]> = {
  nose: [0, 0, 6],
  tail_top: [0, 0.7, -6],
  pod_front: [3.2, -0.2, 2.3],
  canopy: [0, 1.55, 1],
};

test("elevation suggested on front and rear views from features marked in top and side views", () => {
  const set = craftReferences(tmp(), {
    origin: true,
    elevation: 12,
    stateElevation: false,
  });
  for (const view of ["front", "back"]) {
    const marks: Record<string, Record<string, P2>> = {};
    for (const [k, p] of Object.entries(PTS))
      marks[k] = { [`pic_${view}`]: px(view, p, 12), pic_left: px("left", p) };
    const s = suggestElevation(set.refs, `pic_${view}`, marks);
    assert.ok(
      Math.abs(s.elevation - 12) <= 0.2,
      `${view}: ${JSON.stringify(s)}`,
    );
    assert.equal(s.used, 4);
    assert.equal(s.exact, false);
    assert.match(
      s.check,
      /spans [\d.]+ m in height against [\d.]+ m traced here/,
    );
  }
});

test("left and right views find theirs; two features are exact and the reply says so", () => {
  const set = craftReferences(tmp(), { origin: true });
  const marks: Record<string, Record<string, P2>> = {};
  for (const [k, p] of Object.entries(PTS).slice(0, 2))
    marks[k] = {
      pic_left: px("left", p),
      pic_top: px("top", p),
      pic_front: px("front", p),
    };
  const s = suggestElevation(set.refs, "pic_left", marks);
  assert.ok(Math.abs(s.elevation) <= 0.2, JSON.stringify(s));
  assert.equal(s.exact, true);
  const r = viewOp(set.doc, "pic_left", { suggest: true, marks });
  assert.match(String(r.reply.exact), /exact with 2 features/);
});

test("features that fit no single elevation: perspective is the likelier cause, do not state it", () => {
  const set = craftReferences(tmp(), { origin: true });
  const marks: Record<string, Record<string, P2>> = {};
  for (const [k, p] of Object.entries(PTS)) {
    const q = px("front", p);
    // a near point drawn larger than a far one: heights grow with nearness
    q[1] -= (((p[1] * p[2]) / 6) * 0.3) / MPP;
    marks[k] = { pic_front: q, pic_left: px("left", p) };
  }
  const r = viewOp(set.doc, "pic_front", { suggest: true, marks });
  assert.match(
    String(r.reply.perspective),
    /perspective is the likelier cause/,
  );
  assert.match(String(r.reply.next), /do not state/);
});
