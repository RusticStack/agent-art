// art_look over MCP (profile 3d): the whole chain recipe -> union -> material/wear -> bake -> look
// sheet -> .glb export, read back here with readGlb.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { readGlb } from "../../../src/core3d/backends/gltf.ts";
import { CRATE, CRATE_SURFACE, Server } from "./mcp.ts";

test("art_look: textured sheet, check list, .glb export with a LOD, round trip the same", async () => {
  const s = new Server();
  try {
    await s.call("art_solid", {
      action: "create",
      asset: "crate",
      recipe: CRATE,
    });
    const clay = await s.call("art_look", {
      action: "sheet",
      asset: "crate",
      views: ["front", "30:15"],
    });
    assert.equal(clay.tiles, 2);
    await s.call("art_surface", {
      action: "set",
      asset: "crate",
      ...CRATE_SURFACE,
    });
    const sh = await s.call("art_look", {
      action: "sheet",
      asset: "crate",
      views: ["front_left"],
    });
    assert.match(sh.file, /crate_textured\.png$/);
    assert.ok(fs.statSync(sh.file).size > 1000);
    const chk = await s.call("art_look", { action: "check", asset: "crate" });
    assert.deepEqual(chk.refusals, []);
    assert.equal(chk.open_edges, 0);
    assert.deepEqual(chk.glb_problems, []);
    const ex = await s.call("art_look", {
      action: "export",
      asset: "crate",
      lod: [0.5],
    });
    assert.equal(ex.roundtrip, "same");
    assert.deepEqual(ex.nodes, ["crate"]);
    assert.deepEqual(
      ex.box_mm.min,
      [-270, 0, -220],
      "origin base: centre bottom",
    );
    const back = readGlb(new Uint8Array(fs.readFileSync(ex.file)));
    assert.deepEqual(back.problems, []);
    assert.equal(back.facts.triangles, ex.triangles);
    assert.equal(
      back.facts.nodes.filter((n) => !n.empty).length,
      1,
      "one mesh node",
    );
    assert.ok(back.facts.textures.length >= 2);
    assert.ok(
      ex.lods[0].triangles < ex.triangles && fs.existsSync(ex.lods[0].file),
    );
  } finally {
    await s.close();
  }
});
