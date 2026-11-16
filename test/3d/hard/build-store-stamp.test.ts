// The build store's key changes with the code that builds: the stamp hashes every file the build
// reaches by import, so a change in any of them gives new keys; records of other code are not
// matched and nothing in the store is deleted.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import {
  BUILD_STORE_VERSION,
  BuildStore,
  buildStoreDir,
  codeStamp,
} from "../../../src/core3d/hard/build-store.ts";
import type { StoredMeta } from "../../../src/core3d/hard/build-store.ts";
import { readStore, writeStore } from "../../../src/core3d/surface/store.ts";

test("the code stamp follows every imported file, not others", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stamp-"));
  const w = (n: string, s: string) => fs.writeFileSync(path.join(dir, n), s);
  fs.mkdirSync(path.join(dir, "sub"));
  w(
    "a.ts",
    'import { b } from "./b.ts";\nexport const a = () => import("./sub/c.ts");\n',
  );
  w("b.ts", 'export * from "./sub/d.ts";\nexport const b = 1;\n');
  w("sub/c.ts", "export const c = 1;\n");
  w("sub/d.ts", "export const d = 1;\n");
  w("e.ts", "export const e = 1;\n");
  const entry = pathToFileURL(path.join(dir, "a.ts"));
  const s0 = codeStamp(entry);
  assert.match(s0, /^[0-9a-f]{16}$/);
  assert.equal(codeStamp(entry), s0, "the same files give the same stamp");
  w("e.ts", "export const e = 2;\n");
  assert.equal(codeStamp(entry), s0, "a file not imported does not count");
  for (const f of ["b.ts", "sub/c.ts", "sub/d.ts"]) {
    const old = fs.readFileSync(path.join(dir, f), "utf8");
    w(f, `${old}// changed\n`);
    assert.notEqual(codeStamp(entry), s0, `${f} counts`);
    w(f, old.replace(/\n/g, "\r\n"));
    assert.equal(codeStamp(entry), s0, `${f}: line ends do not count`);
    w(f, old);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the store version holds the stamp of the build's own code", () => {
  const src = new URL("../../../src/core3d/hard/", import.meta.url);
  const stamp = codeStamp(new URL("build.ts", src), [
    new URL("../../../package.json", import.meta.url),
  ]);
  assert.ok(BUILD_STORE_VERSION.endsWith(`/${stamp}`), BUILD_STORE_VERSION);
});

test("records of older code are not matched, the build runs, nothing is deleted", async () => {
  const cad = await loadCad();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "stamp-store-"));
  const dir = buildStoreDir(home);
  const doc = addOps(
    createDoc({ name: "st", solids: [{ name: "w", kind: "exact" }] }).doc,
    [
      {
        id: "base",
        kind: "profile",
        solid: "w",
        stage: "form" as never,
        inputs: [],
        names: [],
        params: {
          plane: "left",
          width: 0.02,
          outline: {
            start: [0, 0],
            segments: [
              { to: [0.1, 0] },
              { to: [0.1, 0.03] },
              { to: [0, 0.03] },
            ],
            close: true,
          },
        } as unknown as JsonObject,
      },
    ],
  ).doc;
  const a = new HardBuilder(cad, { disk: dir });
  const r1 = await a.build(doc);
  assert.ok(r1.ok, buildReply(r1).join("\n"));
  a.dispose();
  // every record turned into one older code wrote at the same key, and one more old record
  const metas = fs.readdirSync(dir).filter((f) => f.endsWith(".meta.bin"));
  assert.ok(metas.length > 0);
  for (const f of metas) {
    const m = readStore<StoredMeta>(path.join(dir, f))!;
    writeStore(path.join(dir, f), { ...m, version: "hard-build-3/1.0.1" });
  }
  writeStore(path.join(dir, "0123456789abcdef.meta.bin"), {
    version: "hard-build-3/1.0.1",
  });
  const store = new BuildStore(dir);
  for (const f of metas)
    assert.equal(store.meta(f.replace(".meta.bin", "")), null);
  const b = new HardBuilder(cad, { disk: dir });
  const r2 = await b.build(doc);
  assert.ok(r2.ok, buildReply(r2).join("\n"));
  assert.ok(
    r2.ran.some((x) => x.id === "base"),
    "the statement runs again",
  );
  b.dispose();
  assert.ok(fs.existsSync(path.join(dir, "0123456789abcdef.meta.bin")));
  fs.rmSync(home, { recursive: true, force: true });
});
