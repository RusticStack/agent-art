// A pattern round the flats of a faceted turned segment: one statement puts the same feature on
// every flat (or on the flats stated), each placed the same way on its flat: the outline's u
// along the turned axis, its v across the flat. Copies are named <id>.<j>:... (j the flat).
//   { kind: "pattern", on: "collar:seg4", feature: { kind: "boss", outline: { rect: [0.03, 0.012] }, height: 0.002 },
//     layout: { type: "flats", flats: [0, 3, 6, 9], along: 0.005 } }

import type { Cad } from "../backends/cad.ts";
import { Part } from "../kernel/exact/part.ts";
import type { Vec3 } from "../place/index.ts";
import { FeatureError, applyFeature } from "./features.ts";
import type { FeatureKind, FeatureSpec } from "./features.ts";
import { addRefLine } from "./refs.ts";
import { turnedAxis } from "./turned.ts";

export interface FlatsLayout {
  type: "flats";
  /** Flat numbers (as the turned reply names them), or "all" (default). */
  flats?: number[] | "all";
  /** Metres along the axis from each flat's middle (default 0). */
  along?: number;
  /** Or metres along the turned axis from its first point (the same place on every flat). */
  station?: number;
}

const fail = (cause: string, where: string, fix: string): never => {
  throw new FeatureError("query.name", cause, where, fix);
};

/** True when a pattern's layout is a flats layout. */
export const isFlatsLayout = (l: unknown): l is FlatsLayout =>
  !!l && typeof l === "object" && (l as { type?: unknown }).type === "flats";

/** Applies `feature` on each chosen flat of segment `on`; returns the reply line. */
export function applyFlatsPattern(
  cad: Cad,
  body: Part,
  id: string,
  spec: {
    on?: string;
    face?: string;
    feature?: FeatureSpec & { kind?: string };
    layout: FlatsLayout;
  },
): string {
  const label = `pattern "${id}"`;
  const on = String(spec.on ?? spec.face ?? "");
  const seg = on.replace(/\.flat\d+(#\d+)?$/, "");
  const m = /^([^:]+):seg(\d+)$/.exec(seg);
  const flats = new Map<number, string>();
  for (const n of body.names()) {
    const f = new RegExp(
      `^${seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.flat(\\d+)$`,
    ).exec(n.replace(/#\d+$/, ""));
    if (f) flats.set(Number(f[1]), n.replace(/#\d+$/, ""));
  }
  if (!m || !flats.size) {
    const segs = [
      ...new Set(
        body
          .names()
          .map((n) => /^([^:]+:seg\d+)\.flat\d+/.exec(n)?.[1])
          .filter(Boolean),
      ),
    ];
    fail(
      `${label}: "${on}" is no faceted segment of a turned body (a flats layout goes round the flats of one segment).`,
      segs.length
        ? `faceted segments here: ${segs.join(", ")}`
        : "no faceted segment on this part",
      segs.length
        ? `give on: "${segs[0]}"`
        : 'give a turned body a segment with facets: N, then on: "<id>:seg<k>"',
    );
  }
  const T = turnedAxis(cad, m![1]!);
  const L = spec.layout;
  const all = [...flats.keys()].sort((a, b) => a - b);
  const want =
    L.flats === undefined || L.flats === "all" ? all : [...new Set(L.flats)];
  const bad = want.filter((j) => !flats.has(j));
  if (bad.length)
    fail(
      `${label}: segment "${seg}" has no flat ${bad.join(", ")}.`,
      `its flats: ${all.join(", ")}`,
      `give flats from ${all[0]} to ${all[all.length - 1]}, or "all"`,
    );
  const f = spec.feature;
  if (!f || typeof f.kind !== "string")
    fail(
      `${label}: needs a feature.`,
      "",
      'give feature: { kind: "boss", outline: { rect: [0.03, 0.01] }, height: 0.002 }',
    );
  const { kind, ...rest } = f!;
  const texts: string[] = [];
  for (const j of want) {
    const face = flats.get(j)!;
    const c = body.faceMeasure(face).centre as Vec3;
    let shift = L.along ?? 0;
    if (typeof L.station === "number") {
      if (!T)
        fail(
          `${label}: station counts along a turned body's axis; "${m![1]}" has none on this library instance.`,
          "",
          "give along (metres from each flat's middle)",
        );
      const d = [0, 1, 2].reduce(
        (s, k) => s + (c[k]! - T!.a[k]!) * T!.u[k]!,
        0,
      );
      shift = L.station - d;
    }
    const u = T?.u ?? ([0, 0, 1] as Vec3);
    const at: Vec3 = [
      c[0] + u[0] * shift,
      c[1] + u[1] * shift,
      c[2] + u[2] * shift,
    ];
    try {
      const r = applyFeature(cad, body, `${id}.${j}`, kind as FeatureKind, {
        ...(rest as FeatureSpec),
        face,
        at: [{ rel: "offset_from", point: at, by: [0, 0] } as never],
        symmetry: "none",
      });
      texts.push(r.text);
    } catch (e) {
      const k = e as FeatureError;
      throw new FeatureError(
        (k.code ?? "query.name") as never,
        `${label}, flat ${j}: ${(k.message ?? String(e)).split(" Where:")[0]}`,
        k.place ?? "",
        k.retry ?? "",
      );
    }
  }
  const line = `pattern ${id} round the flats of ${seg}: ${want.length} ${kind} copies on flat(s) ${want.join(", ")} of ${all.length}${shift0(L)}; each outline's u runs along the axis, v across its flat; copies ${id}.<flat>:...`;
  addRefLine(body, line);
  return line;
}

const shift0 = (L: FlatsLayout) =>
  typeof L.station === "number"
    ? `, at station ${L.station} m`
    : L.along
      ? `, ${L.along} m along the axis from each flat's middle`
      : ", at each flat's middle";
