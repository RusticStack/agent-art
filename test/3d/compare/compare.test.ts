// Compare service on generated cases: references traced from a known model, then a copy with
// one part moved, one resized and one missing; each is named with its error, and a second run
// after a fix reports that part as better.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compare } from "../../../src/core3d/compare/compare.ts";
import { PARTS, edited, modelOf, writeState, type PartBox } from "./cases.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "compare-"));
const byName = (n: string) => PARTS.find((p) => p.name === n) as PartBox;
const grip = byName("grip");
const mag = byName("mag");
const MOVED: PartBox = {
  ...grip,
  min: [grip.min[0], grip.min[1], grip.min[2] - 0.01],
  max: [grip.max[0], grip.max[1], grip.max[2] - 0.01],
};
const RESIZED: PartBox = {
  ...mag,
  min: [mag.min[0], mag.min[1] - 0.015, mag.min[2]],
};
const WRONG = edited(PARTS, { grip: MOVED, mag: RESIZED, sight: null });

const within = (got: number, want: number) =>
  assert.ok(
    Math.abs(got - want) <= 0.1 * Math.abs(want),
    `got ${got}, want ${want} within 10%`,
  );

test("the model the references came from is on the reference everywhere", () => {
  const state = writeState(tmp(), PARTS, ["left", "top"]);
  const r = compare(modelOf(PARTS), { state });
  assert.equal(r.total, 12);
  assert.equal(r.off, 0, r.lines.join("\n"));
  for (const v of r.views) {
    assert.ok(
      (v.silhouette?.overlap ?? 0) > 0.97,
      `${v.view} overlap ${v.silhouette?.overlap}`,
    );
    assert.equal(
      v.silhouette?.stretches.length,
      0,
      JSON.stringify(v.silhouette?.stretches),
    );
  }
  assert.match(
    r.lines[0],
    /^0 of 12 parts off the reference \(tolerance 2 mm\)/,
  );
});

test("a moved, a resized and a missing part are each named with their error", () => {
  const state = writeState(tmp(), PARTS, ["left", "top"]);
  const r = compare(modelOf(WRONG), { state });
  const get = (view: string, part: string) =>
    r.parts.find((p) => p.view === view && p.part === part) as NonNullable<
      (typeof r.parts)[0]
    >;

  // moved 10 mm back: left view's right axis is -Z, the top view's up axis is -Z
  const gl = get("left", "grip");
  assert.equal(gl.state, "off");
  within(gl.centre?.[0] as number, 0.01);
  assert.match(
    gl.text,
    /^grip \(left\): 10 mm too far back, outline otherwise within/,
  );
  const gt = get("top", "grip");
  within(gt.centre?.[1] as number, 0.01);
  assert.match(gt.text, /10 mm too far back/);

  // 15 mm taller downwards: size error 15 mm, centre 7.5 mm low
  const ml = get("left", "mag");
  within(ml.size?.[1] as number, 0.015);
  within(-(ml.centre?.[1] as number), 0.0075);
  assert.match(ml.text, /15 mm too tall/);
  assert.match(ml.text, /7.5 mm too low/);
  assert.equal(get("top", "mag").state, "on");

  // missing
  assert.equal(get("left", "sight").state, "missing");
  assert.match(get("left", "sight").text, /missing in the model/);

  // the lead line: count and the three largest
  assert.equal(r.off, 5); // grip x2, mag (left), sight x2
  assert.match(
    r.lines[0],
    /^5 of 12 parts off the reference \(tolerance 2 mm\)\. Largest: /,
  );
  assert.ok(
    r.parts[0].error >= r.parts[1].error &&
      r.parts[1].error >= r.parts[2].error,
  );

  // silhouette: the longer magazine sticks out below the body
  const sl = r.views.find((v) => v.view === "left")?.silhouette;
  assert.ok(sl && sl.overlap < 1);
  const out = sl.stretches.find((s) => s.side === "outside");
  assert.ok(out, JSON.stringify(sl.stretches));
  within(out.gap, 0.015);
  assert.match(out.text, /sticks out by up to 15 mm at z /);
  // the missing sight leaves the model short above the body
  assert.ok(
    sl.stretches.some(
      (s) => s.side === "inside" && Math.abs(s.gap - 0.02) < 0.003,
    ),
  );
});

test("a second run after fixing one part reports it better; a part that leaves warns", () => {
  const dir = tmp();
  const state = writeState(dir, PARTS, ["left", "top"]);
  compare(modelOf(WRONG), { state });
  const fixed = edited(WRONG, { grip });
  const r2 = compare(modelOf(fixed), { state });
  assert.equal(r2.run, 2);
  const g = r2.parts.find((p) => p.view === "left" && p.part === "grip");
  assert.equal(g?.change?.verdict, "better");
  within(g?.change?.was as number, 0.01);
  assert.match(
    r2.lines.join("\n"),
    /grip \(left\): better, 10 mm -> [0-9.]+ mm, now on the reference/,
  );
  assert.equal(
    r2.parts.find((p) => p.view === "left" && p.part === "mag")?.change
      ?.verdict,
    "same",
  );

  const barrel = byName("barrel");
  const r3 = compare(
    modelOf(
      edited(fixed, {
        barrel: {
          ...barrel,
          max: [barrel.max[0], barrel.max[1], barrel.max[2] + 0.02],
        },
      }),
    ),
    { state },
  );
  assert.ok(
    r3.warnings.some((w) => /^barrel \(left\) left the reference/.test(w)),
    r3.warnings.join("; "),
  );
  assert.match(r3.lines[1], /^WARNING: barrel/);
});

test("unmatched names on either side are listed, a map joins them, perspective without a camera is skipped", () => {
  const dir = tmp();
  const state = writeState(dir, PARTS, ["left"]);
  const renamed = modelOf(PARTS);
  renamed.regions = renamed.regions.map((r) =>
    r.op === "grip" ? { name: "handle:solid", op: "handle" } : r,
  );
  const r = compare(renamed, { state, remember: false });
  assert.ok(r.unmatched.model.includes("handle"));
  assert.ok(r.unmatched.ledger.includes("grip"));
  assert.match(r.lines.join("\n"), /In the model, not in the ledger: handle/);
  const m = compare(renamed, {
    state,
    remember: false,
    map: { grip: "handle" },
  });
  assert.equal(m.off, 0, m.lines.join("\n"));

  // a perspective picture: skipped without a camera, silhouette only with one
  const doc = JSON.parse(
    fs.readFileSync(path.join(dir, "trace.asset.json"), "utf8"),
  );
  doc.references.pictures.push({
    ...doc.references.pictures[0],
    name: "photo",
    view: "perspective",
  });
  const sil = doc.references.outlines.find(
    (o: { name: string }) => o.name === "silhouette",
  );
  doc.references.outlines.push({ ...sil, picture: "photo" });
  fs.writeFileSync(path.join(dir, "trace.asset.json"), JSON.stringify(doc));
  const p = compare(modelOf(PARTS), { state, remember: false });
  assert.match(
    p.lines.join("\n"),
    /perspective \(photo\): skipped, perspective view without a camera/,
  );
  const c = compare(modelOf(PARTS), {
    state,
    remember: false,
    cameras: { photo: { fov: 30, az: 90, el: 0, distance: 2 } },
  });
  const pv = c.views.find((v) => v.picture === "photo");
  assert.equal(pv?.kind, "perspective");
  assert.ok(pv?.silhouette && pv.silhouette.overlap > 0, JSON.stringify(pv));
});
