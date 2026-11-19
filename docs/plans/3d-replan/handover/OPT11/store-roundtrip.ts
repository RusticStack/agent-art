// OPT11 (proof, not product code): every record of a real store, read, written packed into a
// scratch folder and read again, gives the same plain bytes. Also reports the packed size.
// Use: node docs/plans/3d-replan/handover/OPT11/store-roundtrip.ts <store dir> <scratch dir>
import fs from "node:fs";
import path from "node:path";
import {
  decodeRecord,
  encodeRecord,
  plainRecord,
  readStore,
  writeStore,
} from "../../../../../src/core3d/surface/store.ts";

const [dir, scratch] = process.argv.slice(2) as [string, string];
fs.mkdirSync(scratch, { recursive: true });
let n = 0,
  raw = 0,
  packed = 0;
const bad: string[] = [];
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".bin"))) {
  const plain = plainRecord(fs.readFileSync(path.join(dir, f)));
  const value = decodeRecord(plain);
  const again = encodeRecord(value);
  const out = path.join(scratch, f);
  writeStore(out, value);
  const back = encodeRecord(readStore(out));
  if (!Buffer.from(again).equals(Buffer.from(plain)) || !Buffer.from(back).equals(Buffer.from(plain)))
    bad.push(f);
  n++;
  raw += plain.length;
  packed += fs.statSync(out).size;
  fs.rmSync(out);
}
console.log(
  JSON.stringify({ records: n, differ: bad.length, bad: bad.slice(0, 5), rawMB: +(raw / 2 ** 20).toFixed(1), packedMB: +(packed / 2 ** 20).toFixed(1) }),
);
