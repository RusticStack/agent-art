// Named regions and landmarks on a frozen mesh: by box, sphere, plane side, growth over the
// surface, face group; they follow the mesh when it moves; left and right names state their
// mirror; mirror pairs report the vertices without a partner.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyFixed,
  freezeMesh,
  landmarkAt,
  regionFaces,
  regionVertices,
} from "../../../src/core3d/soft/fixed/index.ts";
import { headMesh } from "./shapes.ts";

const head = headMesh();
const base = freezeMesh(head.mesh).fixed;

test("regions by box, sphere, plane side, growth and face group", () => {
  const r = applyFixed(base, [
    { region: "top", plane: { point: [0, 0.18, 0], normal: [0, 1, 0] } },
    { region: "nose", sphere: { centre: head.at.nose_tip, radius: 0.025 } },
    {
      region: "left_cheek",
      box: { min: [0.03, 0.06, 0], max: [0.08, 0.11, 0.1] },
    },
    { region: "around_nose", grow: { from: head.at.nose_tip, distance: 0.03 } },
    { region: "lips", group: "lips" },
    { region: "face_no_lips", group: "head:face", minus: "lips" },
  ]);
  const f = r.fixed;
  for (const v of regionVertices(f, "top"))
    assert.ok(f.positions[v * 3 + 1] >= 0.18);
  assert.ok(regionVertices(f, "nose").length > 5);
  // left and right: the mirror is stated too, vertex for vertex
  const L = regionVertices(f, "left_cheek");
  const R = regionVertices(f, "right_cheek");
  assert.equal(L.length, R.length);
  for (const v of L) assert.ok(R.includes(f.mirror[v]));
  assert.match(
    r.report.join("\n"),
    /region right_cheek: \d+ vertices \(mirror of left_cheek\)/,
  );
  // growth is over the surface: within 3 cm of the nose tip and none on the back of the head
  for (const v of regionVertices(f, "around_nose"))
    assert.ok(f.positions[v * 3 + 2] > 0.03);
  assert.ok(regionFaces(f, "lips").length > 0);
  const lips = new Set(regionVertices(f, "lips"));
  for (const v of regionVertices(f, "face_no_lips")) assert.ok(!lips.has(v));
});

test("growth over the surface does not jump across the closed mouth", () => {
  // from the upper lip, 1 cm over the surface reaches neither the lower lip nor the pocket floor
  const f = applyFixed(base, [
    { landmark: "upper_lip", vertex: head.upperLip },
    { region: "near_upper", grow: { from: "upper_lip", distance: 0.01 } },
  ]).fixed;
  const vs = regionVertices(f, "near_upper");
  assert.ok(vs.includes(head.upperLip));
  assert.ok(!vs.includes(head.lowerLip));
  const P = f.positions;
  const air = Math.hypot(
    P[head.upperLip * 3 + 1] - P[head.lowerLip * 3 + 1],
    P[head.upperLip * 3 + 2] - P[head.lowerLip * 3 + 2],
  );
  assert.ok(air < 0.004, `lips ${air} m apart in the air`);
});

test("landmarks sit on the surface and follow the mesh; left names state their mirror", () => {
  const r = applyFixed(base, [
    { landmark: "nose_tip", at: head.at.nose_tip },
    { landmark: "left_temple", at: head.at.left_temple },
    { region: "nose", sphere: { centre: head.at.nose_tip, radius: 0.03 } },
    {
      sculpt: "move",
      where: { region: "nose" },
      radius: 0.02,
      by: [0, 0, 0.01],
    },
  ]);
  const f = r.fixed;
  const tip = landmarkAt(f, "nose_tip");
  assert.ok(
    Math.abs(tip[2] - (head.at.nose_tip[2] + 0.01)) < 1e-3,
    `tip ${tip}`,
  );
  const lt = landmarkAt(f, "left_temple");
  const rt = landmarkAt(f, "right_temple");
  // the quads' diagonals do not mirror, so the partner point lies on the neighbouring face:
  // within a tenth of a millimetre of the exact mirror
  assert.ok(
    Math.hypot(lt[0] + rt[0], lt[1] - rt[1], lt[2] - rt[2]) < 1e-4,
    `${lt} / ${rt}`,
  );
  assert.match(
    r.report.join("\n"),
    /landmark right_temple at .* \(mirror of left_temple\)/,
  );
});

test("mirror pairs: an asymmetric mesh reports the vertices without a partner", () => {
  const m = headMesh().mesh;
  // push a patch of the left side out by 5 mm (asymmetric)
  for (let v = 0; v < m.positions.length / 3; v++)
    if (m.positions[v * 3] > 0.05 && m.positions[v * 3 + 1] > 0.12)
      m.positions[v * 3] += 0.005;
  const r = freezeMesh(m);
  const unpaired = Number(/(\d+) without a partner/.exec(r.report[1])?.[1]);
  let count = 0;
  for (let v = 0; v < r.fixed.mirror.length; v++)
    if (r.fixed.mirror[v] < 0) count++;
  assert.ok(unpaired > 0);
  assert.equal(unpaired, count);
  // a symmetric region statement leaves them out and says so
  const s = applyFixed(r.fixed, [
    {
      region: "left_upper",
      box: { min: [0.04, 0.12, -0.2], max: [0.2, 0.3, 0.2] },
    },
  ]);
  assert.match(
    s.report.join("\n"),
    /\d+ vertices have no partner and are left out/,
  );
});

test("refusals name the fix", () => {
  assert.throws(
    () =>
      applyFixed(base, [
        { region: "x", box: { min: [5, 5, 5], max: [6, 6, 6] } },
      ]),
    /selects no vertex.*Fix: check the place in metres/,
  );
  assert.throws(
    () =>
      applyFixed(base, [
        {
          region: "x",
          box: { min: [0, 0, 0], max: [1, 1, 1] },
          sphere: { centre: [0, 0, 0], radius: 1 },
        },
      ]),
    /states box and sphere; state exactly one/,
  );
  assert.throws(
    () =>
      applyFixed(base, [
        {
          sculpt: "inflate",
          where: { landmark: "chin" },
          radius: 0.01,
          amount: 0.001,
        },
      ]),
    /statement 1 \(sculpt\): no landmark chin/,
  );
});
