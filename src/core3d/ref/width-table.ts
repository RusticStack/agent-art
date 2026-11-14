// The widths of flat bodies from several pictures in one call: each body's sides read on every
// picture given (a second view, the picture of the opposite side), then one proposal per body
// with its uncertainty and what it rests on:
//   both sides seen in one picture  -> that width (several: their mean by support), +-0.6 mm or
//                                      half their spread;
//   the near side in each of two pictures (the +x side in one, the -x side in the other)
//                                   -> the distance between them, +-1.2 mm (two readings);
//   one side only                   -> the near side doubled about the body's centre, said so,
//                                      +- half the side's move plus 0.6 mm (the far side unseen);
//   nothing                         -> why, from the picture that came closest.
// The across shape (a round or chamfer on the side's edge) comes from the reading with most lines.

import type { Raster } from "../backends/picture.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { Basis } from "./campairs.ts";
import { measureWidths } from "./depth.ts";
import type { AcrossKind, BodyWidth } from "./depth.ts";

export type TableView = {
  /** The picture's name, as replies name it. */
  name: string;
  basis: Basis;
  picture: Raster;
  /** The model as this picture sees it (posed), when it differs from the table's mesh. */
  mesh?: RegionMesh;
};

export type WidthRow = {
  body: string;
  /** Proposed full width across x, metres; null when no side was seen. */
  width: number | null;
  /** Plus or minus, metres. */
  uncertainty: number | null;
  /** What the proposal rests on, in words. */
  basis: "both sides" | "two near sides" | "one side" | "none";
  /** The centre across x the readings put the body at, metres. */
  centre: number | null;
  modelWidth: number;
  across?: AcrossKind;
  line: string;
};

const mm = (v: number) => (v * 1000).toFixed(1);
const pc = (v: number) => Math.round(v * 100);

/** One proposal per body from every picture's reading; `lines` is the table for the reply. */
export function widthTable(
  mesh: RegionMesh,
  views: TableView[],
  opts: { bodies?: string[] } = {},
): { rows: WidthRow[]; lines: string[] } {
  const readings = views.map((v) => ({
    view: v.name,
    r: measureWidths(v.mesh ?? mesh, v.basis, v.picture, {
      ...(opts.bodies ? { bodies: opts.bodies } : {}),
    }).bodies,
  }));
  const names = [...new Set(readings.flatMap((x) => x.r.map((b) => b.body)))];
  const rows: WidthRow[] = [];
  for (const body of names) {
    const seen = readings
      .map((x) => ({ view: x.view, b: x.r.find((b) => b.body === body)! }))
      .filter((x) => x.b);
    const flat = seen.filter((x) => x.b.kind === "flat" && x.b.plus);
    const model = seen[0]?.b.modelWidth ?? 0;
    const row = flat.length
      ? flatRow(body, flat)
      : {
          body,
          width: seen.find((x) => x.b.seenWidth != null)?.b.seenWidth ?? null,
          uncertainty: null,
          basis: "none" as const,
          centre: null,
          modelWidth: model,
          line: `${body}: ${seen[0]?.b.line ?? "not measured"}`,
        };
    rows.push(row);
  }
  const lines = [
    `widths from ${views.length} picture(s) (${views.map((v) => v.name).join(", ")}): body: proposed width +- uncertainty, what it rests on, across shape`,
    ...rows.map((r) => r.line),
  ];
  return { rows, lines };
}

function flatRow(
  body: string,
  flat: { view: string; b: BodyWidth }[],
): WidthRow {
  const b0 = flat[0]!.b;
  const modelWidth = b0.modelWidth;
  const xc = (b0.plus!.model + b0.minus!.model) / 2;
  const across = flat
    .map((x) => x.b.across)
    .filter((a): a is AcrossKind => !!a)
    .sort((a, b) => b.lines - a.lines)[0];
  const acrossText =
    across && across.kind !== "sharp"
      ? `, across: { ${across.kind}: ${across.size.toFixed(4)} }`
      : "";
  const acrossWords = across
    ? across.kind === "sharp"
      ? "; side edges sharp"
      : `; side edges ${across.kind} ${mm(across.size)} mm (${across.lines} lines)`
    : "";
  const both = flat.filter((x) => x.b.seenWidth != null);
  const done = (
    width: number,
    unc: number,
    basis: WidthRow["basis"],
    centre: number,
    words: string,
  ): WidthRow => ({
    body,
    width,
    uncertainty: unc,
    basis,
    centre,
    modelWidth,
    ...(across ? { across } : {}),
    line: `${body}: ${mm(width)} +- ${mm(unc)} mm (model ${mm(modelWidth)} mm), ${words}${acrossWords}; proposed: { width: ${width.toFixed(4)}${acrossText} }`,
  });
  if (both.length) {
    const w = both.map((x) => ({
      v: x.view,
      w: x.b.seenWidth!,
      c: x.b.seenCentre ?? xc,
      s: Math.max(0.01, Math.min(x.b.plus!.support, x.b.minus!.support)),
    }));
    const S = w.reduce((a, x) => a + x.s, 0);
    const width = w.reduce((a, x) => a + x.w * x.s, 0) / S;
    const centre = w.reduce((a, x) => a + x.c * x.s, 0) / S;
    const spread =
      Math.max(...w.map((x) => x.w)) - Math.min(...w.map((x) => x.w));
    return done(
      width,
      Math.max(0.0006, spread / 2),
      "both sides",
      centre,
      `both sides seen in ${w.map((x) => `${x.v} (${mm(x.w)} mm, support ${pc(x.s)} %)`).join(", ")}`,
    );
  }
  // the best reading of each side over every picture
  const best = (k: "plus" | "minus") =>
    flat
      .filter((x) => x.b[k]!.seen != null)
      .sort((a, b) => b.b[k]!.support - a.b[k]!.support)[0];
  const P = best("plus");
  const Mn = best("minus");
  if (P && Mn) {
    const p = P.b.plus!.seen!;
    const m = Mn.b.minus!.seen!;
    return done(
      Math.abs(p - m),
      0.0012,
      "two near sides",
      (p + m) / 2,
      `the +x side in ${P.view} (support ${pc(P.b.plus!.support)} %) and the -x side in ${Mn.view} (support ${pc(Mn.b.minus!.support)} %), each picture seeing its near side; centre at ${mm((p + m) / 2)} mm`,
    );
  }
  const one = P ?? Mn;
  if (one) {
    const k = P ? "plus" : "minus";
    const s = one.b[k]!;
    const moved = Math.abs(s.seen! - s.model);
    return done(
      2 * Math.abs(s.seen! - xc),
      moved / 2 + 0.0006,
      "one side",
      xc,
      `one side only: the ${k === "plus" ? "+x" : "-x"} side in ${one.view} (support ${pc(s.support)} %), doubled about the centre ${mm(xc)} mm; the far side was not seen (a picture of the other side would read it)`,
    );
  }
  const why = flat.map((x) => x.b.line).sort((a, b) => a.length - b.length)[0];
  return {
    body,
    width: null,
    uncertainty: null,
    basis: "none",
    centre: null,
    modelWidth,
    line: `${body}: no side seen in ${flat.map((x) => x.view).join(", ")}; ${why ?? ""}`,
  };
}
