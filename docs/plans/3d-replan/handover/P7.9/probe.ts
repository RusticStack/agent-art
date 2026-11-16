// P7.9 probe (development time): build one style and print its reply.
// Usage: node probe.ts <style> [female|male]   (HAIR_DEBUG=1 traces the reduction)
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { buildHair, HAIR_STYLES, BEARDS } from "../../../../../src/core3d/human/hair/index.ts";

const name = process.argv[2] ?? "swept_back";
const st = HAIR_STYLES[name] ?? BEARDS[name];
const h = await buildHair(st, loadBase((process.argv[3] ?? "female") as "female"));
console.log(h.reply.split("\n").slice(0, 2).join("\n"));
