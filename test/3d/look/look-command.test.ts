// The studio sheet command: mesh file in, PNG out, one line of facts, non-zero exit on failure.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "../../../src/core3d/look/cli.ts";
import { slottedBlock } from "./solids.ts";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);
const CLI = path.join(ROOT, "src", "core3d", "look", "cli.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-cli-"));
const run = (...args: string[]) =>
  spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 90000,
  });

function writeObj(file: string) {
  const m = slottedBlock();
  const lines: string[] = [];
  for (let i = 0; i < m.positions.length; i += 3)
    lines.push(
      `v ${m.positions[i]} ${m.positions[i + 1]} ${m.positions[i + 2]}`,
    );
  for (let i = 0; i < m.indices.length; i += 3)
    lines.push(
      `f ${m.indices[i] + 1} ${m.indices[i + 1] + 1} ${m.indices[i + 2] + 1}`,
    );
  fs.writeFileSync(file, lines.join("\n"));
}

/** Minimal glTF binary with one triangle-list mesh. */
function writeGlb(file: string) {
  const m = slottedBlock();
  const pos = Float32Array.from(m.positions);
  const idx = Uint32Array.from(m.indices);
  const bin = Buffer.concat([Buffer.from(pos.buffer), Buffer.from(idx.buffer)]);
  const lo = [0, 1, 2].map((k) =>
    Math.min(...[...pos].filter((_, i) => i % 3 === k)),
  );
  const hi = [0, 1, 2].map((k) =>
    Math.max(...[...pos].filter((_, i) => i % 3 === k)),
  );
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, translation: [1, 0, 0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: idx.byteLength },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: pos.length / 3,
        type: "VEC3",
        min: lo,
        max: hi,
      },
      { bufferView: 1, componentType: 5125, count: idx.length, type: "SCALAR" },
    ],
  };
  let js = Buffer.from(JSON.stringify(json));
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
  const ch = (len: number, type: number) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(len, 0);
    b.writeUInt32LE(type, 4);
    return b;
  };
  fs.writeFileSync(
    file,
    Buffer.concat([
      header,
      ch(js.length, 0x4e4f534a),
      js,
      ch(bin.length, 0x004e4942),
      bin,
    ]),
  );
}

test("options parse into a sheet request", () => {
  const a = parseArgs([
    "m.obj",
    "o.png",
    "--views",
    "front,30:10",
    "--tile",
    "800",
    "--ref",
    "p.png",
    "--crop",
    "1,2,3,4",
    "--ref-view",
    "left",
    "--ref-flip",
  ]);
  assert.deepEqual(a.opts.views, ["front", "30:10"]);
  assert.equal(a.opts.tile, 800);
  assert.deepEqual(a.opts.reference, {
    file: "p.png",
    crop: [1, 2, 3, 4],
    view: "left",
    flip: true,
  });
  assert.throws(() => parseArgs(["m.obj"]), /mesh file and an output/);
  assert.throws(
    () => parseArgs(["m.obj", "o.png", "--crop", "1,2"]),
    /x,y,w,h/,
  );
});

test("obj in, png out, one line of facts", () => {
  const obj = path.join(dir, "block.obj");
  const out = path.join(dir, "block.png");
  writeObj(obj);
  const r = run(obj, out, "--views", "front_left,top");
  assert.equal(r.status, 0, r.stderr);
  assert.match(
    r.stdout.trim(),
    /^\S+block\.png \| sheet \d+x\d+ px: model 0\.2 x 0\.08 x 0\.06 m, 112 triangles, views front_left top \| scale per tile: front_left /,
  );
  assert.equal(r.stdout.trim().split("\n").length, 1);
  assert.deepEqual([...fs.readFileSync(out).subarray(0, 4)], [137, 80, 78, 71]);
});

test("glb in, node transforms applied", () => {
  const glb = path.join(dir, "block.glb");
  writeGlb(glb);
  const r = run(glb, path.join(dir, "glb.png"), "--views", "front");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /model 0\.2 x 0\.08 x 0\.06 m, 112 triangles/);
});

test("failure: clear message, exit code 1", () => {
  const r = run(path.join(dir, "missing.obj"), path.join(dir, "x.png"));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /look failed: look: no file at/);
  const u = run(
    path.join(dir, "block.obj"),
    path.join(dir, "x.png"),
    "--views",
    "sideways",
  );
  assert.equal(u.status, 1);
  assert.match(u.stderr, /unknown view "sideways"/);
});
