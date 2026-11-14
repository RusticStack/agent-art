// Tolerant and visible lift state: drop removes what matches and names what did not; show3d
// writes the lifted points' picture and returns its path. On the generated craft.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "../../../src/core3d/ref/trace.ts";
import { setup } from "./liftsetup.ts";

test("drop removes what matches and names what did not; nothing matching is refused", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-liftvis-"));
  try {
    const state = await setup(dir);
    let r = await run(state, {
      op: "lift",
      planes: { level: { point: "pod_top_front", normal: [0, 1, 0] } },
      on_plane: [
        { point: "wing_e", plane: "level", name: "wing_mid" },
        { point: "wing_a", plane: "level", name: "wing_root" },
      ],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    r = await run(state, {
      op: "drop",
      names: ["wing_mid", "fin_", "nothing"],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.dropped, ["wing_mid"]);
    assert.match(String(r.not_dropped), /^fin_, nothing: no lifted name/);
    r = await run(state, { op: "drop", names: ["fin_"] });
    assert.equal(r.ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("show3d writes the lifted points' picture and returns its path", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-liftvis-"));
  try {
    const state = await setup(dir);
    const r = await run(state, {
      op: "lift",
      on_plane: [{ point: "canopy_mid", name: "canopy_centre" }],
      show3d: true,
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(fs.existsSync(String(r.model)), String(r.model));
    assert.match(String(r.model_picture), /\.png$/);
    assert.ok(fs.existsSync(String(r.model_picture)), String(r.model_picture));
    assert.ok(fs.statSync(String(r.model_picture)).size > 10000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
