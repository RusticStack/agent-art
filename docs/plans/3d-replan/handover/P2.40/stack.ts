// P2.40 proof (not product code): each sheet of <before dir> over the same sheet of <after dir>,
// a red bar between them, written to every <out dir> given.
//   node docs/plans/3d-replan/handover/P2.40/stack.ts <before> <after> <out> [<out> ...]
import fs from "node:fs";
import path from "node:path";
import { decode, encodePng } from "../../../../../src/core3d/backends/picture.ts";

const [before, after, ...outs] = process.argv.slice(2).map((p) => path.resolve(p));
for (const f of fs.readdirSync(after!).filter((f) => f.endsWith(".png"))) {
  const a = await decode(new Uint8Array(fs.readFileSync(path.join(before!, f))));
  const b = await decode(new Uint8Array(fs.readFileSync(path.join(after!, f))));
  const W = Math.max(a.width, b.width),
    gap = 10,
    H = a.height + gap + b.height;
  const data = new Uint8Array(W * H * 4).fill(255);
  const put = (r: typeof a, y0: number) => {
    for (let y = 0; y < r.height; y++)
      for (let x = 0; x < r.width; x++)
        for (let c = 0; c < 4; c++)
          data[((y0 + y) * W + x) * 4 + c] =
            c < r.channels ? r.data[(y * r.width + x) * r.channels + c]! : 255;
  };
  put(a, 0);
  for (let y = a.height; y < a.height + gap; y++)
    for (let x = 0; x < W; x++) data.set([200, 30, 30, 255], (y * W + x) * 4);
  put(b, a.height + gap);
  for (const o of outs) {
    fs.mkdirSync(o, { recursive: true });
    await encodePng({ width: W, height: H, channels: 4, data }, path.join(o, f));
  }
  console.log(f, W, H);
}
