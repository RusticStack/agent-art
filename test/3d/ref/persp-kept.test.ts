// The perspective op keeps statements between calls: the reply says which are in force and which
// came from earlier calls (a fov stated once stays), and "clear" drops one. A call with no
// statements sketches the kept camera.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { shadedRender } from "../../../src/core3d/ref/depth.ts";
import type { V2 } from "../../../src/core3d/ref/perspective.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import {
  BODIES,
  CAMERAS,
  H0,
  W0,
  boxesMesh,
  reader,
} from "./perspective-scene.ts";

const B = CAMERAS.high_front!;
const rd = reader(B);
const body = (n: string) => BODIES.find((b) => b.name === n)!;
const rc = body("receiver");
const edges = [
  "receiver",
  "stock",
  "barrel",
  "handle",
  "rail",
  "shroud",
].flatMap((n) => {
  const b = body(n);
  return [b.y[0], b.y[1]].map((y): [V2, V2] => [
    rd([b.hw, y, b.z[0]]),
    rd([b.hw, y, b.z[1]]),
  ]);
});
const ups = ["receiver", "magazine", "butt", "muzzle", "grip", "stock"].flatMap(
  (n) => {
    const b = body(n);
    return b.z.map((z): [V2, V2] => [
      rd([b.hw, b.y[0], z]),
      rd([b.hw, b.y[1], z]),
    ]);
  },
);
const ST = {
  stands_for: "left",
  origin: rd([rc.hw, 0, 0]),
  origin_on: { offset: rc.hw },
  length: {
    from: rd([rc.hw, 0, 0]),
    to: rd([rc.hw, 0, 0.45]),
    metres: 0.45,
    on: { offset: rc.hw },
  },
  along: [
    { axis: "z", lines: edges },
    { axis: "y", lines: ups },
  ],
};

test("kept statements are listed with where they came from; clear drops one; no statements sketches the kept camera", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-persp-kept-"));
  try {
    const pic = path.join(dir, "pic.png");
    await encodePng(shadedRender(boxesMesh(), B, W0, H0), pic);
    const state = path.join(dir, "s.json");
    await run(state, { op: "open", picture: pic, view: "perspective" });
    type R = {
      lines: string[];
      kept?: Record<string, string>;
      fov_deg: number;
      picture?: string;
    };
    const r1 = (await run(state, {
      op: "perspective",
      ...ST,
      fov: 40,
      show: false,
    })) as R;
    assert.match(
      r1.lines.join(" "),
      /statements in force: .*fov 40 deg.*\(this call\)/,
    );
    // a later call without fov: the fov of 40 is kept, and said
    const r2 = (await run(state, {
      op: "perspective",
      along: ST.along,
      show: false,
    })) as R;
    assert.match(
      r2.lines.join(" "),
      /fov 40 deg.*\(kept from earlier calls; drop one with "clear"/,
    );
    assert.equal(r2.kept?.fov, "fov 40 deg");
    assert.ok(Math.abs(r2.fov_deg - 40) < 0.01);
    // clear it: the picture's own fov again
    const r3 = (await run(state, {
      op: "perspective",
      clear: ["fov"],
      show: false,
    })) as R;
    assert.match(r3.lines.join(" "), /cleared: fov/);
    assert.equal(r3.kept?.fov, undefined);
    assert.ok(Math.abs(r3.fov_deg - 55) < 2, `${r3.fov_deg}`);
    // nothing stated: the kept camera, sketched
    const r4 = (await run(state, { op: "perspective" })) as R;
    assert.match(r4.lines[0]!, /camera kept/);
    assert.ok(r4.picture && fs.existsSync(r4.picture));
    // a name that is no statement is refused with the list
    const r5 = await run(state, { op: "perspective", clear: ["origin"] }).catch(
      (e: Error) => ({ error: e.message }),
    );
    assert.match(JSON.stringify(r5), /give one or more of/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
