import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { loadMesh } from "../../../src/core3d/backends/mesh.ts";

const absent = async (name: string) => {
  throw new Error(`Cannot find package '${name}'`);
};

test("CAD backend: a missing library gives a clear message with the fix", async () => {
  await assert.rejects(loadCad({ importer: absent }), (e: Error) => {
    assert.match(e.message, /CAD library is missing/);
    assert.match(e.message, /agent-art setup 3d/);
    return true;
  });
});

test("mesh backend: a missing library gives a clear message with the fix", async () => {
  await assert.rejects(loadMesh({ importer: absent }), (e: Error) => {
    assert.match(e.message, /mesh library is missing/);
    assert.match(e.message, /agent-art setup 3d/);
    return true;
  });
});

test("both backends load once and are reused", async () => {
  const [a, b] = [await loadCad(), await loadCad()];
  assert.equal(a, b);
  const [m, n] = [await loadMesh(), await loadMesh()];
  assert.equal(m, n);
});
