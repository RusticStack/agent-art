// Stored records are packed (zstd, the codec named in the header) and read back to exactly the
// bytes that went in: over every record of a store made by the perf fixture's hard build, over
// every typed array kind, and plain (older) records still read. A packed record cut short or
// with an unknown codec is a miss.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  decodeRecord,
  encodeRecord,
  plainRecord,
  readStore,
  writeStore,
} from "../../../src/core3d/surface/store.ts";

const same = (a: Uint8Array, b: Uint8Array) =>
  assert.ok(Buffer.from(a).equals(Buffer.from(b)));

test("every record of the fixture's hard build store round-trips to the same bytes", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "store-packed-"));
  const before = process.env.AGENT_ART_HOME;
  process.env.AGENT_ART_HOME = home;
  try {
    // @ts-ignore: a script module without types
    const { hardBuild } = await import("../../../scripts/perf/run3d.mjs");
    await hardBuild();
  } finally {
    if (before === undefined) delete process.env.AGENT_ART_HOME;
    else process.env.AGENT_ART_HOME = before;
  }
  const dir = path.join(home, "cache", "hard-build");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".bin"));
  assert.ok(
    files.some((f) => f.endsWith(".part.bin")),
    "parts were stored",
  );
  for (const f of files) {
    const bytes = fs.readFileSync(path.join(dir, f));
    assert.equal(bytes.subarray(0, 8).toString("latin1"), "AASURC1\n", f);
    assert.equal(bytes.subarray(8, 12).toString("latin1"), "zstd", f);
    const plain = plainRecord(bytes);
    const value = decodeRecord(plain);
    same(encodeRecord(value), plain);
    // the same value written plain reads back alike
    const p2 = path.join(home, `plain-${f}`);
    const n = writeStore(p2, value, { packed: false });
    assert.equal(n, plain.length, "the size reported is the plain record's");
    same(fs.readFileSync(p2), plain);
    same(encodeRecord(readStore(p2)), plain);
    same(encodeRecord(readStore(path.join(dir, f))), plain);
  }
  fs.rmSync(home, { recursive: true, force: true });
});

test("every typed array kind, unaligned views and plain data round-trip; damaged records are misses", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "store-kinds-"));
  const raw = new Uint8Array(64).map((_, i) => i * 7);
  const value = {
    name: "x",
    n: [1, -0, 2.5e-300, null],
    f64: new Float64Array([Math.PI, -0, NaN, Infinity]),
    f32: new Float32Array([1.5, -2]),
    i32: new Int32Array([-1, 2 ** 31 - 1]),
    u32: new Uint32Array([2 ** 32 - 1]),
    i16: new Int16Array([-3]),
    u16: new Uint16Array([65535]),
    i8: new Int8Array([-128]),
    u8: new Uint8Array(raw.buffer, 3, 9),
    c8: new Uint8ClampedArray([255, 0]),
    deep: { list: [new Float64Array(1000).map((_, i) => Math.sin(i))] },
  };
  const file = path.join(dir, "k.bin");
  const n = writeStore(file, value);
  const plain = encodeRecord(value);
  assert.equal(n, plain.length);
  assert.ok(fs.statSync(file).size < plain.length, "packed is smaller");
  same(encodeRecord(readStore(file)), plain);
  const back = readStore<typeof value>(file)!;
  assert.ok(Object.is(back.f64[1], -0) && Number.isNaN(back.f64[2]));
  assert.deepEqual(Array.from(back.u8), Array.from(value.u8));
  // cut short, unknown codec, not a record: misses
  const bytes = fs.readFileSync(file);
  fs.writeFileSync(file, bytes.subarray(0, bytes.length - 5));
  assert.equal(readStore(file), null);
  const other = Buffer.from(bytes);
  other.write("lz4\0", 8, "latin1");
  fs.writeFileSync(file, other);
  assert.equal(readStore(file), null);
  fs.writeFileSync(file, "nothing");
  assert.equal(readStore(file), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
