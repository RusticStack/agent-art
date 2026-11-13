// probe: run the cut-out model on one picture, write the alpha to the private folder
import {
  decode,
  encodePng,
} from "../../../../../src/core3d/backends/picture.ts";
import { pictureModels } from "../../../../../src/core3d/backends/segment.ts";
const [, , pic, out] = process.argv;
const r = await decode(pic);
const M = pictureModels({ home: process.env.AGENT_ART_HOME, log: console.log });
const t = Date.now();
const c = await M.cutout(r);
console.log(
  "cutout",
  c.model,
  c.device,
  "load",
  c.loadMs,
  "run",
  c.ms,
  "total",
  Date.now() - t,
  r.width,
  r.height,
);
await encodePng(
  { width: r.width, height: r.height, channels: 1, data: c.alpha },
  out,
);
await M.close();
