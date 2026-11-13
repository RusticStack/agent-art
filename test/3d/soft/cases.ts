// Generated reference outlines for soft-body tests and proofs: closed loops in metres, projected
// into an orthographic picture per view and written into a tracing state the compare service
// reads (as in test/3d/compare/cases.ts). Also the stated outlines of a skin, from its spec.
import fs from "node:fs";
import path from "node:path";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import {
  addOutline,
  addPicture,
  segsFromPx,
  setScale,
} from "../../../src/core3d/ref/refset.ts";
import {
  orthoProjector,
  viewAngles,
  type P2,
} from "../../../src/core3d/compare/project.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import type { SkinSpec, EndSpec } from "../../../src/core3d/soft/skin.ts";

export const MPP = 0.002;
export const SIZE: [number, number] = [1600, 1200];
export const ORIGIN: P2 = [800, 600];

/** A tracing state with one picture per view and one closed outline "silhouette" on each. */
export function silhouetteState(
  dir: string,
  loops: { view: string; points: Vec3[] }[],
  mpp = MPP,
): string {
  fs.mkdirSync(dir, { recursive: true });
  let doc = createDoc({ name: "softcase" }).doc;
  for (const { view, points } of loops) {
    const pic = `pic_${view}`;
    doc = addPicture(doc, {
      name: pic,
      file: path.join(dir, `${pic}.png`),
      view,
      size_px: SIZE,
    }).doc;
    doc = setScale(doc, pic, [0, 0], [100, 0], 100 * mpp).doc;
    const [az, el] = viewAngles(view) as [number, number];
    const pr = orthoProjector(az, el, mpp, ORIGIN, false);
    const px = points.map((p) => pr.px(p));
    const segs = px.map((p, i) => {
      const q = px[(i + 1) % px.length];
      return [p[0], p[1], q[0], q[1]];
    });
    doc = addOutline(doc, {
      name: "silhouette",
      picture: pic,
      closed: true,
      made_by: "agent",
      simplify_px: 1,
      segments: segsFromPx(segs),
    }).result.doc;
  }
  const docFile = path.join(dir, "trace.asset.json");
  fs.writeFileSync(docFile, JSON.stringify(doc));
  const state = path.join(dir, "trace.json");
  fs.writeFileSync(state, JSON.stringify({ doc: docFile }));
  return state;
}

const endOf = (e: EndSpec | undefined) =>
  e === undefined
    ? { kind: "flat" as const }
    : typeof e === "string"
      ? { kind: e }
      : e;

/**
 * The top and side outlines a straight skin along +Z from the origin was stated with: per
 * section the half width and the top and bottom, straight between sections (ruled), with
 * the stated ends. Sections are rect, ellipse or superellipse with w, h and an optional offset.
 */
export function statedOutlines(spec: SkinSpec): { top: Vec3[]; side: Vec3[] } {
  const S = spec.sections.map((s) => s.at as number);
  const half = spec.sections.map(
    (s) => (s.w as number) / 2 + (s.offset?.[0] ?? 0),
  );
  const halfR = spec.sections.map(
    (s) => (s.w as number) / 2 - (s.offset?.[0] ?? 0),
  );
  const up = spec.sections.map(
    (s) => (s.h as number) / 2 + (s.offset?.[1] ?? 0),
  );
  const down = spec.sections.map(
    (s) => -(s.h as number) / 2 + (s.offset?.[1] ?? 0),
  );
  const cU = spec.sections.map((s) => s.offset?.[0] ?? 0);
  const cV = spec.sections.map((s) => s.offset?.[1] ?? 0);
  const ends = [endOf(spec.ends?.start), endOf(spec.ends?.end)];
  const n = S.length;
  // one side of an outline from tail to nose: (z, value), with the end profiles
  const profile = (vals: number[], centre: number[]): [number, number][] => {
    const out: [number, number][] = [];
    const cap = (
      i: number,
      dir: number,
      e: { kind: string; length?: number },
    ) => {
      const sec = spec.sections[i];
      const size = Math.max(sec.w as number, sec.h as number) / 2;
      const L = e.length ?? size;
      const pts: [number, number][] = [];
      if (e.kind === "point") pts.push([S[i] + dir * L, centre[i]]);
      else if (e.kind === "dome")
        for (let k = 1; k <= 16; k++) {
          const phi = (Math.PI / 2) * (k / 16);
          pts.push([
            S[i] + dir * L * Math.sin(phi),
            centre[i] + (vals[i] - centre[i]) * Math.cos(phi),
          ]);
        }
      else pts.push([S[i], centre[i]]);
      return pts;
    };
    out.push(...cap(0, -1, ends[0]).reverse());
    for (let i = 0; i < n; i++) out.push([S[i], vals[i]]);
    out.push(...cap(n - 1, 1, ends[1]));
    return out;
  };
  const left = profile(half, cU);
  const right = profile(
    halfR.map((v) => -v),
    cU,
  );
  const top: Vec3[] = [
    ...left.map(([z, x]): Vec3 => [x, 0, z]),
    ...right.reverse().map(([z, x]): Vec3 => [x, 0, z]),
  ];
  const a = profile(up, cV);
  const b = profile(down, cV);
  const side: Vec3[] = [
    ...a.map(([z, y]): Vec3 => [0, y, z]),
    ...b.reverse().map(([z, y]): Vec3 => [0, y, z]),
  ];
  return { top: dedupe(top), side: dedupe(side) };
}

function dedupe(p: Vec3[]): Vec3[] {
  const out: Vec3[] = [];
  for (const q of p) {
    const l = out[out.length - 1];
    if (!l || Math.hypot(l[0] - q[0], l[1] - q[1], l[2] - q[2]) > 1e-9)
      out.push(q);
  }
  if (
    out.length > 1 &&
    Math.hypot(
      ...([0, 1, 2].map((k) => out[0][k] - out[out.length - 1][k]) as Vec3),
    ) < 1e-9
  )
    out.pop();
  return out;
}
