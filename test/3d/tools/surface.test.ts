// art_surface over MCP (profile 3d): materials by body, a wear layer, maps written; patch and undo.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CRATE, CRATE_SURFACE, Server } from "./mcp.ts";

test("art_surface: materials and wear on the built mesh write base and ORM maps; a layer is patched by id", async () => {
  const s = new Server();
  try {
    await s.call("art_solid", {
      action: "create",
      asset: "crate",
      recipe: CRATE,
    });
    const r = await s.call("art_surface", {
      action: "set",
      asset: "crate",
      ...CRATE_SURFACE,
    });
    assert.deepEqual(r.materials, ["wood", "painted_metal"]);
    assert.deepEqual(r.layers, ["worn"]);
    assert.ok(
      fs.statSync(r.maps.base).size > 0 && fs.statSync(r.maps.orm).size > 0,
    );
    assert.match(r.text, /every body has a material/);
    const p = await s.call("art_surface", {
      action: "set",
      asset: "crate",
      layers: [{ id: "worn", wear: { strength: 0.1, scuffs: true } }],
    });
    assert.match(p.text, /strength 0\.1/);
    const u = await s.call("art_surface", { action: "undo", asset: "crate" });
    assert.match(u.text, /strength 0\.3/);
    await assert.rejects(
      s.call("art_surface", {
        action: "set",
        asset: "crate",
        remove: ["nope"],
      }),
      /no layer or assignment nope/,
    );
  } finally {
    await s.close();
  }
});
