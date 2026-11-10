import fs from 'node:fs';

/** Parse a .glb file from disk -> { json, bin }. */
export function parseGLBFile(file) {
  const buf = fs.readFileSync(file);
  const jl = buf.readUInt32LE(12);
  const json = JSON.parse(buf.toString('utf8', 20, 20 + jl));
  const bo = 20 + jl;
  return { json, bin: buf.subarray(bo + 8, bo + 8 + buf.readUInt32LE(bo)) };
}
