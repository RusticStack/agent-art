// A picture turned (90, 180 or 270 degrees clockwise) and mirrored left to right, written once
// as its own file beside the tracing state, so every pixel the agent reads and states is a pixel
// of the turned picture. The turn is stored on the reference set's picture (`turned`).
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { decode, encodePng } from "../backends/picture.ts";

export const TURNS = [0, 90, 180, 270] as const;

/** Checks a rotate value: 0, 90, 180 or 270 (degrees clockwise). */
export function checkRotate(v: unknown): number {
  const r = v === undefined ? 0 : Number(v);
  if (!(TURNS as readonly number[]).includes(r))
    throw new Error(
      `rotate ${String(v)}: give 90, 180 or 270 (degrees clockwise)`,
    );
  return r;
}

/** Pixel map of a turn: where the source pixel (x, y) of a W x H picture lands. */
export function turnPoint(
  p: [number, number],
  W: number,
  H: number,
  rotate: number,
  flip: boolean,
): [number, number] {
  let [x, y] = p;
  let w = W;
  if (rotate === 90) [x, y, w] = [H - y, x, H];
  else if (rotate === 180) [x, y] = [W - x, H - y];
  else if (rotate === 270) [x, y, w] = [y, W - x, H];
  if (flip) x = w - x;
  return [x, y];
}

/** The turned picture's file (made once; the same file for the same turn). */
export async function turnedPicture(
  file: string,
  rotate: number,
  flip: boolean,
  dir = dirname(file),
): Promise<string> {
  if (!rotate && !flip) return file;
  const out = join(
    dir,
    `${basename(file).replace(/\.[^.]+$/, "")}-r${rotate}${flip ? "f" : ""}.png`,
  );
  if (existsSync(out)) return out;
  const r = await decode(file);
  const { width: W, height: H, channels: C } = r;
  const w = rotate === 90 || rotate === 270 ? H : W;
  const h = rotate === 90 || rotate === 270 ? W : H;
  const data = new Uint8Array(w * h * C);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      // pixel centres map to pixel centres
      const q = turnPoint([x + 0.5, y + 0.5], W, H, rotate, flip);
      const tx = Math.floor(q[0]);
      const ty = Math.floor(q[1]);
      const s = (y * W + x) * C;
      const d = (ty * w + tx) * C;
      for (let c = 0; c < C; c++) data[d + c] = r.data[s + c];
    }
  await encodePng({ width: w, height: h, channels: C, data }, out);
  return out;
}
