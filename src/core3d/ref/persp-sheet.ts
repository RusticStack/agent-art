// A picture's camera in the look service's form, so the side sheet beside and over a
// perspective picture draws the model through that camera (not at one scale), for the whole
// picture or a crop of it. The sheet's overlay gap is then in pixels of the picture.
import type { Basis } from "./campairs.ts";
import { refsOf } from "./refset.ts";
import type { AssetDoc } from "../doc/index.ts";

type V3 = [number, number, number];

export type SheetCamera = {
  fov: number;
  matrix: number[];
  projection: number[];
  aspect: number;
};

/**
 * The look camera of a basis for the picture rect `crop` ([x, y, w, h] px; the whole picture
 * when absent): camera-to-world matrix and a projection whose centre is the picture's principal
 * point, both column-major. `reach` (metres) sets the depth range.
 */
export function sheetCamera(
  B: Basis,
  crop: [number, number, number, number],
  reach = 5,
): SheetCamera {
  const [x0, y0, cw, ch] = crop;
  const dist = Math.hypot(...B.P);
  const far = dist + reach * 2 + 1;
  const near = Math.max(1e-3, Math.min(0.05, dist / 50));
  const z: V3 = [-B.f[0], -B.f[1], -B.f[2]];
  const r7 = (v: number) => Math.round(v * 1e9) / 1e9;
  return {
    fov:
      Math.round(((2 * Math.atan(ch / 2 / B.F) * 180) / Math.PI) * 1e4) / 1e4,
    aspect: cw / ch,
    matrix: [...B.r, 0, ...B.u, 0, ...z, 0, ...B.P, 1].map(r7),
    projection: [
      (2 * B.F) / cw,
      0,
      0,
      0,
      0,
      (2 * B.F) / ch,
      0,
      0,
      -((2 * (B.cx - x0)) / cw - 1),
      (2 * (B.cy - y0)) / ch - 1,
      -(far + near) / (far - near),
      -1,
      0,
      0,
      (-2 * far * near) / (far - near),
      0,
    ].map(r7),
  };
}

/**
 * The sheet reference of a perspective picture on an asset document (`file`, the camera for
 * `crop`), or a reason why there is none.
 */
export function perspectiveReference(
  doc: AssetDoc,
  picture: string,
  crop?: [number, number, number, number],
): {
  file: string;
  crop?: [number, number, number, number];
  camera: SheetCamera;
} {
  const refs = refsOf(doc);
  const pic = refs.pictures.find((p) => p.name === picture);
  if (!pic)
    throw new Error(
      `no picture "${picture}" on the document; pictures: ${refs.pictures.map((p) => p.name).join(", ")}`,
    );
  const rec = pic.perspective as unknown as { basis: Basis } | undefined;
  if (!rec?.basis)
    throw new Error(
      `picture "${picture}" has no perspective camera; solve it first with the trace op perspective`,
    );
  const c = crop ?? [0, 0, pic.size_px[0], pic.size_px[1]];
  return {
    file: pic.file,
    ...(crop ? { crop } : {}),
    camera: sheetCamera(rec.basis, c),
  };
}
