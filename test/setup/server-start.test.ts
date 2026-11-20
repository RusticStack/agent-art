// The MCP server starts from the unbuilt sources on Node and on Bun, lists its tools on the
// default and the 3d profile, and stops when its input closes. Bun is skipped when not on PATH.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { listTools } from "../../scripts/mcp-list.mjs";
import { TOOLS3D } from "../../src/tools3d/index.ts";

const ROOT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
const ENTRY = path.join(ROOT, "bin", "agent-art.js");

/** The released default list's hash, read from the snapshot test (not imported: that would run it). */
const RELEASED_SHA256 = /RELEASED_SHA256 = '([0-9a-f]{64})'/.exec(
  fs.readFileSync(path.join(ROOT, "test", "toollist-snapshot.test.js"), "utf8"),
)?.[1];

const bunOnPath =
  spawnSync("bun", ["--version"], { windowsHide: true }).status === 0;

for (const runtime of ["node", "bun"]) {
  const skip = runtime === "bun" && !bunOnPath ? "bun is not on PATH" : false;

  test(
    `server start on ${runtime}: default profile is the released list`,
    { skip },
    async () => {
      assert.ok(RELEASED_SHA256, "hash found in the snapshot test");
      const r = await listTools({ entry: ENTRY, runtime });
      assert.equal(r.code, 0, r.err);
      assert.equal(r.tools?.length, 32); // 29 released + the 3 beta-2 3D tools
      assert.equal(r.sha, RELEASED_SHA256);
    },
  );

  test(
    `server start on ${runtime}: 3d profile lists the new tools`,
    { skip },
    async () => {
      const r = await listTools({ entry: ENTRY, runtime, profile: "3d" });
      assert.equal(r.code, 0, r.err);
      assert.deepEqual(
        r.tools?.map((t: { name: string }) => t.name),
        TOOLS3D.map((t) => t.name),
      );
    },
  );
}
