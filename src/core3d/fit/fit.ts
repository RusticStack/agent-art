// Fit solver: moves chosen numbers of a document so that every part lies on its traced outline in
// all orthographic views at once. Structure is the agent's: no statement is added, removed or
// reordered. The residual is the compare service's per-part centre and size errors (plus the
// silhouette where a free part has no outline); the shape left after both is reported, not solved.
// Order: a direct step for numbers that map one-to-one onto an error, then damped least squares
// with numeric derivatives for the rest.
import { writeFileSync } from "node:fs";
import type { AssetDoc } from "../doc/types.ts";
import {
  Rebuilder,
  type Evaluator,
  type RebuildReport,
} from "../doc/rebuild.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import {
  compare,
  type CompareResult,
  type PartResult,
} from "../compare/compare.ts";
import { documentEvaluator } from "../compare/document.ts";
import type { P2, V3 } from "../compare/project.ts";
import {
  AXIS_NAMES,
  FitError,
  opsOfPart,
  partHandles,
  pathHandle,
  type Axis,
  type FreeSpec,
  type Handle,
  type Meaning,
} from "./handles.ts";

export interface FitOptions<R> {
  /** Default: the assembled evaluator with every kind (`buildEvaluator`). */
  evaluator?: Evaluator<R>;
  /**
   * The rebuilt document as one region mesh (names `<op>:<role>`), as the compare service reads
   * it. Default: every part the document ends with (`meshOfReport`).
   */
  meshOf?: (report: RebuildReport<R>, doc: AssetDoc) => RegionMesh;
  /** Tracing state file (pictures, scale, outlines, ledger). */
  state: string;
  /** Numbers that may move. Anything not named never changes. */
  free: FreeSpec[];
  /** Bounds per handle name: `{ "grip.size.h": [0.03, 0.05] }`; null leaves a side open. */
  bounds?: Record<string, [number | null, number | null]>;
  /** When views disagree about a size: the view to follow. Default: the mean. */
  prefer?: string;
  map?: Record<string, string | string[]>;
  silhouette?: string;
  tolerance?: number;
  /** Picture pixel of the world origin per picture or view; default fixed from the first compare. */
  place?: Record<string, P2>;
  /** Most rebuilds the solver may run (default 120). */
  maxEvaluations?: number;
  /** Write the changed document here. The input document is never written over unless this names it. */
  out?: string;
}

export interface FitChange {
  handle: string;
  op: string;
  paths: string[];
  from: number;
  to: number;
}

export interface Conflict {
  part: string;
  axis: string;
  /** Traced size per view, metres. */
  values: Record<string, number>;
  took: number;
  how: string;
}

export interface ViewResidual {
  view: string;
  error: number;
  part: string;
}

export interface FitResult {
  doc: AssetDoc;
  changes: FitChange[];
  before: ViewResidual[];
  after: ViewResidual[];
  conflicts: Conflict[];
  notFitted: { part: string; view: string; error: number; why: string }[];
  evaluations: number;
  ms: number;
  compareBefore: CompareResult;
  compareAfter: CompareResult;
  lines: string[];
}

const mm = (m: number): string => {
  const v = Math.abs(m) * 1000;
  return v < 10 ? `${Math.round(v * 10) / 10} mm` : `${Math.round(v)} mm`;
};
const num = (v: number, angle?: boolean) =>
  angle
    ? `${v.toFixed(2)} deg`
    : v.toFixed(5).replace(/(\.\d{3}\d*?)0+$/, "$1");

function dominant(w: V3): Axis {
  const a = w.map(Math.abs);
  return (a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2) as Axis;
}

type Entry = {
  key: string;
  view: string;
  part: string;
  kind: "size" | "centre" | "sil";
  k: number;
  axis: Axis;
  dir: number;
};

/** Solve (A) x = b by Gaussian elimination with partial pivoting; singular columns give 0. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++)
      if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-18) continue;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => (Math.abs(r[i]) < 1e-18 ? 0 : r[n] / r[i]));
}

/** Fit the free numbers of `doc` to the traced outlines (see the module comment). */
export async function fit<R>(
  doc: AssetDoc,
  opts: FitOptions<R>,
): Promise<FitResult> {
  const t0 = performance.now();
  const budget = opts.maxEvaluations ?? 120;

  // 1. handles
  const handles: Handle[] = [];
  const seen = new Set<string>();
  const addHandle = (h: Handle) => {
    const key = `${h.op}|${[...h.paths].sort().join(",")}`;
    if (seen.has(key)) return;
    seen.add(key);
    const b = opts.bounds?.[h.name];
    if (b) {
      if (b[0] !== null) h.min = b[0];
      if (b[1] !== null) h.max = b[1];
    }
    handles.push(h);
  };
  const namesOf = (part: string): string[] => {
    const v = opts.map?.[part];
    return v === undefined ? [part] : Array.isArray(v) ? v : [v];
  };
  for (const f of opts.free) {
    if ("op" in f) {
      const op = doc.ops.find((o) => o.id === f.op);
      if (!op)
        throw new FitError(
          `free: no statement "${f.op}". Statements: ${doc.ops.map((o) => o.id).join(", ")}.`,
        );
      const paths = Array.isArray(f.path) ? f.path : [f.path];
      addHandle(
        pathHandle(op, paths, f.name ?? `${op.id}.${paths[0]}`, {
          min: f.min,
          max: f.max,
        }),
      );
    } else {
      const ops = opsOfPart(doc, f.part, namesOf(f.part));
      if (!ops.length)
        throw new FitError(
          `free: no statement makes part "${f.part}". Give map:{"${f.part}":"<op id>"} or name the numbers with {op, path}.`,
        );
      for (const op of ops)
        for (const h of partHandles(op, f.part, f.what ?? ["size", "position"]))
          addHandle(h);
    }
  }
  if (!handles.length)
    throw new FitError("free: nothing to move; name at least one number");
  const unknownBounds = Object.keys(opts.bounds ?? {}).filter(
    (n) => !handles.some((h) => h.name === n),
  );
  if (unknownBounds.length)
    throw new FitError(
      `bounds: no free number named ${unknownBounds.join(", ")}. Free numbers: ${handles.map((h) => h.name).join(", ")}.`,
    );

  // 2. evaluation
  let evaluator = opts.evaluator;
  let meshOf = opts.meshOf;
  if (!evaluator || !meshOf) {
    const auto = await documentEvaluator();
    evaluator ??= auto.evaluator as unknown as Evaluator<R>;
    meshOf ??= auto.meshOf as unknown as NonNullable<FitOptions<R>["meshOf"]>;
  }
  const meshOfDoc = meshOf;
  const rb = new Rebuilder(evaluator, { keep: 2 });
  let evaluations = 0;
  let place = opts.place;
  // without a given placement, each picture's origin is two more unknowns (metres right, up)
  const pics: { picture: string; mpp: number; base: P2 }[] = [];
  const placeOf = (x: number[]): Record<string, P2> | undefined => {
    if (opts.place || !pics.length) return place;
    const out: Record<string, P2> = {};
    pics.forEach((p, i) => {
      const n = handles.length;
      out[p.picture] = [
        p.base[0] + x[n + 2 * i] / p.mpp,
        p.base[1] - x[n + 2 * i + 1] / p.mpp,
      ];
    });
    return out;
  };
  const values0 = handles.map((h) => h.get(opById(doc, h.op).params));
  const docOf = (x: number[]): AssetDoc => {
    let d = doc;
    handles.forEach((h, i) => {
      if (x[i] === values0[i]) return;
      d = {
        ...d,
        ops: d.ops.map((o) =>
          o.id === h.op ? { ...o, params: h.set(o.params, x[i]) } : o,
        ),
      };
    });
    return d;
  };
  type Run = {
    doc: AssetDoc;
    report: RebuildReport<R>;
    mesh: RegionMesh;
    cmp: CompareResult;
  };
  const failures: string[] = [];
  const tryRun = async (x: number[]): Promise<Run | null> => {
    try {
      return await run(x);
    } catch (e) {
      if (!(e instanceof FitError)) throw e;
      if (failures.length < 3) failures.push(e.message);
      return null;
    }
  };
  const run = async (x: number[]): Promise<Run> => {
    const d = docOf(x);
    const report = await rb.rebuild(d);
    evaluations++;
    if (!report.ok)
      throw new FitError(
        `rebuild failed at "${report.error?.id}": ${report.error?.message}`,
      );
    const mesh = meshOfDoc(report, d);
    const cmp = compare(mesh, {
      state: opts.state,
      map: opts.map,
      silhouette: opts.silhouette,
      tolerance: opts.tolerance,
      place: placeOf(x),
      remember: false,
    });
    return { doc: d, report, mesh, cmp };
  };

  try {
    let x = [...values0];
    let cur = await run(x);
    const first = cur;
    if (!place) {
      place = {};
      for (const v of cur.cmp.views)
        if (v.kind === "ortho" && v.origin && v.mpp) {
          place[v.picture] = v.origin;
          pics.push({ picture: v.picture, mpp: v.mpp, base: v.origin });
        }
      x = [...x, ...pics.flatMap(() => [0, 0])];
    }
    const tol = cur.cmp.tolerance;

    // 3. residual entries, from the first run
    const entries: Entry[] = [];
    const freeParts = new Set(
      handles.map((h) => h.part).filter((p): p is string => !!p),
    );
    for (const v of cur.cmp.views) {
      if (v.kind !== "ortho" || !v.projector?.right || !v.projector.up)
        continue;
      const dirs = [v.projector.right, v.projector.up];
      for (const p of v.parts) {
        if (!p.centre || !p.size) continue;
        for (const k of [0, 1]) {
          const a = dominant(dirs[k]);
          const dir = Math.sign(dirs[k][a]);
          entries.push({
            key: `${v.picture}|${p.part}|size|${k}`,
            view: v.view,
            part: p.part,
            kind: "size",
            k,
            axis: a,
            dir,
          });
          entries.push({
            key: `${v.picture}|${p.part}|centre|${k}`,
            view: v.view,
            part: p.part,
            kind: "centre",
            k,
            axis: a,
            dir,
          });
        }
      }
      const traced = new Set(v.parts.map((p) => p.part));
      if (v.silhouette && [...freeParts].some((p) => !traced.has(p)))
        entries.push({
          key: `${v.picture}|silhouette`,
          view: v.view,
          part: "silhouette",
          kind: "sil",
          k: 0,
          axis: 0,
          dir: 1,
        });
    }
    const weights = entries.map(() => 1);

    // 4. conflicts: traced sizes along one world axis that disagree between views
    const conflicts: Conflict[] = [];
    const conflicted = new Set<string>();
    const partSize = (mesh: RegionMesh, part: string, a: Axis): number => {
      const names = namesOf(part);
      const want = new Set<number>();
      mesh.regions.forEach((r, i) => {
        if (names.includes(r.name) || names.includes(r.op)) want.add(i);
      });
      let lo = Infinity;
      let hi = -Infinity;
      for (let t = 0; t < mesh.region.length; t++) {
        if (!want.has(mesh.region[t])) continue;
        for (let k = 0; k < 3; k++) {
          const c = mesh.positions[mesh.triangles[t * 3 + k] * 3 + a];
          lo = Math.min(lo, c);
          hi = Math.max(hi, c);
        }
      }
      return hi - lo;
    };
    const byPartAxis = new Map<string, number[]>();
    entries.forEach((e, i) => {
      if (e.kind !== "size") return;
      const k = `${e.part}|${e.axis}`;
      byPartAxis.set(k, [...(byPartAxis.get(k) ?? []), i]);
    });
    const valueOf = (cmp: CompareResult, e: Entry): number | undefined => {
      if (e.kind === "sil") {
        const v = cmp.views.find((w) => `${w.picture}|silhouette` === e.key);
        return v?.silhouette?.error;
      }
      const [pic] = e.key.split("|");
      const p = cmp.views
        .find((w) => w.picture === pic)
        ?.parts.find((q) => q.part === e.part);
      const arr = e.kind === "size" ? p?.size : p?.centre;
      return arr?.[e.k];
    };
    for (const [k, idx] of byPartAxis) {
      if (idx.length < 2) continue;
      const [part, axs] = k.split("|");
      const axis = Number(axs) as Axis;
      const model = partSize(cur.mesh, part, axis);
      const values: Record<string, number> = {};
      for (const i of idx)
        values[entries[i].view] = model - (valueOf(cur.cmp, entries[i]) ?? 0);
      const vs = Object.values(values);
      if (Math.max(...vs) - Math.min(...vs) <= tol) continue;
      let took: number;
      let how: string;
      if (opts.prefer && opts.prefer in values) {
        took = values[opts.prefer];
        how = `took ${opts.prefer} (prefer)`;
        for (const i of idx)
          if (entries[i].view !== opts.prefer) weights[i] = 0;
      } else {
        took = vs.reduce((a, b) => a + b, 0) / vs.length;
        how = opts.prefer
          ? `took the mean (prefer "${opts.prefer}" does not show this size)`
          : 'took the mean (give prefer:"<view>" to follow one view)';
      }
      conflicts.push({ part, axis: AXIS_NAMES[axis], values, took, how });
      conflicted.add(part);
    }

    const resid = (cmp: CompareResult): number[] =>
      entries.map((e, i) => (valueOf(cmp, e) ?? 0) * Math.sqrt(weights[i]));
    const cost = (r: number[]) => r.reduce((a, v) => a + v * v, 0);
    const worst = (r: number[]) => Math.max(0, ...r.map(Math.abs));
    let r = resid(cur.cmp);
    const clampAt: Map<number, number> = new Map(); // handle index -> wanted value when held at a bound
    const clamp = (i: number, v: number): number => {
      const h = handles[i];
      if (!h) return v;
      let c = v;
      if (h.min !== undefined) c = Math.max(h.min, c);
      if (h.max !== undefined) c = Math.min(h.max, c);
      if (c !== v) clampAt.set(i, v);
      else clampAt.delete(i);
      return c;
    };

    // 5. direct step: numbers that map one-to-one onto an error
    const axesOf =
      (report: RebuildReport<R>) => (opId: string, part: string) => {
        const v = report.results.get(opId) as unknown as
          | {
              kind?: string;
              result?: { parts: { name: string; axes: [V3, V3, V3] }[] };
            }
          | undefined;
        if (v?.kind !== "placed") return undefined;
        return v.result?.parts.find((p) => p.name === part)?.axes;
      };
    const meanings: (Meaning | undefined)[] = handles.map((h) =>
      typeof h.meaning === "function"
        ? h.meaning({ axesOf: axesOf(cur.report) })
        : h.meaning,
    );
    // a size the views disagree about is settled by the direct step (mean or preferred view)
    const held = new Set<number>();
    meanings.forEach((m, i) => {
      if (
        m?.what === "size" &&
        conflicts.some(
          (c) => c.part === m.part && c.axis === AXIS_NAMES[m.axis],
        )
      )
        held.add(i);
    });
    let direct = 0;
    if (worst(r) > tol / 2) {
      const xd = [...x];
      handles.forEach((_, i) => {
        const m = meanings[i];
        if (!m) return;
        let sum = 0;
        let wsum = 0;
        entries.forEach((e, j) => {
          if (e.part !== m.part || e.axis !== m.axis || !weights[j]) return;
          if (m.what === "size" && e.kind === "size") {
            sum += (valueOf(cur.cmp, e) ?? 0) * weights[j];
            wsum += weights[j];
          }
          if (m.what === "position" && e.kind === "centre") {
            sum += (valueOf(cur.cmp, e) ?? 0) * e.dir * m.sign * weights[j];
            wsum += weights[j];
          }
        });
        if (!wsum) return;
        const d = sum / wsum;
        if (Math.abs(d) > tol / 4) xd[i] = clamp(i, x[i] - d);
      });
      if (xd.some((v, i) => v !== x[i])) {
        const next = await tryRun(xd);
        direct = 1;
        const rn = next ? resid(next.cmp) : r;
        if (next && cost(rn) < cost(r)) {
          x = xd;
          cur = next;
          r = rn;
        }
      }
    }

    // 6. damped least squares with numeric derivatives
    let iterations = 0;
    const moved = new Set<string>();
    const n = x.length;
    const nh = handles.length;
    let J: number[][] | null = null;
    const unbuildable = new Set<number>();
    let lambda = 1e-3;
    const stepOf = (i: number) =>
      handles[i].angle ? 1 : Math.max(1e-3, Math.abs(x[i]) * 0.02);
    while (worst(r) > tol / 2 && evaluations + 1 < budget) {
      if (!J) {
        if (evaluations + n + 1 > budget) break;
        J = entries.map(() => new Array(n).fill(0));
        // placement columns: an origin moved by a metre moves every part centre by a metre
        pics.forEach((p, v) => {
          entries.forEach((e, j) => {
            if (e.kind === "centre" && e.key.startsWith(`${p.picture}|`))
              (J as number[][])[j][nh + 2 * v + e.k] = Math.sqrt(weights[j]);
          });
        });
        for (let i = 0; i < nh; i++) {
          if (held.has(i)) continue;
          const h = handles[i];
          let s = stepOf(i);
          if (h.max !== undefined && x[i] + s > h.max) s = -s;
          const xp = [...x];
          xp[i] = x[i] + s;
          let probe = await tryRun(xp);
          if (!probe) {
            s = -s;
            xp[i] = x[i] + s;
            probe = await tryRun(xp);
          }
          if (!probe) {
            unbuildable.add(i);
            continue;
          }
          const rp = resid(probe.cmp);
          for (let j = 0; j < entries.length; j++) {
            J[j][i] = (rp[j] - r[j]) / s;
            if (Math.abs(J[j][i]) > 1e-6) moved.add(entries[j].part);
          }
        }
      }
      // normal equations with Levenberg-Marquardt damping
      const A: number[][] = Array.from({ length: n }, () =>
        new Array(n).fill(0),
      );
      const g = new Array(n).fill(0);
      for (let j = 0; j < entries.length; j++)
        for (let a = 0; a < n; a++) {
          g[a] += J[j][a] * r[j];
          for (let b = 0; b < n; b++) A[a][b] += J[j][a] * J[j][b];
        }
      for (let a = 0; a < n; a++) A[a][a] += lambda * (A[a][a] || 1e-9);
      for (const i of [...unbuildable, ...held]) {
        A[i] = A[i].map((_, b) => (b === i ? 1 : 0));
        for (let a = 0; a < n; a++) if (a !== i) A[a][i] = 0;
        g[i] = 0;
      }
      const dx = solve(
        A,
        g.map((v) => -v),
      );
      const xn = x.map((v, i) => clamp(i, v + dx[i]));
      if (xn.every((v, i) => Math.abs(v - x[i]) < 1e-7)) break;
      const next = await tryRun(xn);
      iterations++;
      const rn = next ? resid(next.cmp) : r;
      if (next && cost(rn) < cost(r)) {
        // Broyden update keeps the derivatives without another full probe
        const s = xn.map((v, i) => v - x[i]);
        const ss = s.reduce((a, v) => a + v * v, 0);
        if (ss > 0)
          for (let j = 0; j < entries.length; j++) {
            const pred = J[j].reduce((a, v, i) => a + v * s[i], 0);
            const corr = (rn[j] - r[j] - pred) / ss;
            for (let i = 0; i < n; i++) J[j][i] += corr * s[i];
          }
        const gain = cost(r) - cost(rn);
        x = xn;
        cur = next;
        r = rn;
        lambda = Math.max(1e-6, lambda / 3);
        if (gain < 1e-12) break;
      } else {
        lambda *= 8;
        if (lambda > 1e3) {
          if (iterations > 6) break;
          J = null; // probe again from here
          lambda = 1e-3;
        }
      }
    }

    // 7. clean numbers: lengths to a tenth of the tolerance (0.29999 -> 0.300 at 2 mm), angles to
    // 0.001 degree; moves below that are undone; one more rebuild
    const lenStep = Math.max(1e-5, cur.cmp.tolerance / 10);
    const digits = Math.max(0, Math.ceil(-Math.log10(lenStep)) + 1);
    const xr = x.map((v, i) => {
      const h = handles[i];
      if (!h) return v;
      const q = h.angle ? 1e-3 : lenStep;
      const rv =
        Math.abs(v - values0[i]) < q ? values0[i] : Math.round(v / q) * q;
      const c = Number(rv.toFixed(h.angle ? 3 : digits));
      return Math.min(h.max ?? Infinity, Math.max(h.min ?? -Infinity, c));
    });
    if (xr.some((v, i) => v !== x[i])) {
      const next = await tryRun(xr);
      if (next) {
        x = xr;
        cur = next;
      }
    }

    // 8. the reply
    const last = cur.cmp;
    const perView = (cmp: CompareResult): ViewResidual[] =>
      cmp.views
        .filter((v) => !v.skipped && v.parts.length)
        .map((v) => {
          const top = [...v.parts].sort((a, b) => b.error - a.error)[0];
          return { view: v.view, error: top.error, part: top.part };
        });
    const before = perView(first.cmp);
    const after = perView(last);
    const changes: FitChange[] = [];
    handles.forEach((h, i) => {
      if (Math.abs(x[i] - values0[i]) > 1e-9)
        changes.push({
          handle: h.name,
          op: h.op,
          paths: h.paths,
          from: values0[i],
          to: x[i],
        });
    });
    const shift = pics.map(
      (p, i) =>
        `${p.picture} ${mm(x[nh + 2 * i])} right, ${mm(x[nh + 2 * i + 1])} up`,
    );
    const handlesOfPart = (p: string) =>
      handles.map((h, i) => [h, i] as const).filter(([h]) => h.part === p);
    const notFitted: FitResult["notFitted"] = [];
    for (const p of last.parts) {
      if (p.state === "on") continue;
      notFitted.push({
        part: p.part,
        view: p.view,
        error: p.error,
        why: whyOff(p),
      });
    }
    function whyOff(p: PartResult): string {
      if (p.state === "missing")
        return "missing in the model (no region with that name)";
      const own = handlesOfPart(p.part);
      const atBound = own.filter(([, i]) => clampAt.has(i));
      if (atBound.length)
        return `bound reached: ${atBound.map(([h, i]) => `${h.name} held at ${num(x[i], h.angle)}, wanted about ${num(Math.round((clampAt.get(i) as number) * 1e4) / 1e4, h.angle)}`).join("; ")}`;
      const c = conflicts.find((q) => q.part === p.part);
      if (c) return `views disagree about its ${c.axis} size (${c.how})`;
      if (!own.length && !moved.has(p.part))
        return "number not free: no free number moves it";
      const cs = Math.max(
        ...(p.centre ?? [0]).map(Math.abs),
        ...(p.size ?? [0]).map(Math.abs),
      );
      if ((p.shape ?? 0) > tol && cs <= tol)
        return `shape differs by ${mm(p.shape ?? 0)} once centre and size match (not solved; change the section or add a statement)`;
      return `${mm(cs)} left after ${evaluations} rebuilds`;
    }
    const lines: string[] = [];
    const resLine = before
      .map((b) => {
        const a = after.find((q) => q.view === b.view);
        return `${b.view} ${mm(b.error)} (${b.part}) -> ${a ? `${mm(a.error)} (${a.part})` : "skipped"}`;
      })
      .join("; ");
    lines.push(
      `Fit: ${last.off} of ${last.total} parts off after, ${first.cmp.off} before (tolerance ${mm(tol)}). Largest part error per view, before -> after: ${resLine}.`,
    );
    lines.push(
      changes.length
        ? `Changed ${changes.length} value${changes.length > 1 ? "s" : ""}:`
        : "Changed nothing.",
    );
    for (const c of changes) {
      const h = handles.find((q) => q.name === c.handle) as Handle;
      lines.push(
        `- ${c.handle} ${num(c.from, h.angle)} -> ${num(c.to, h.angle)}`,
      );
    }
    for (const c of conflicts)
      lines.push(
        `Views disagree: ${c.part} ${c.axis} size ${Object.entries(c.values)
          .map(([v, s]) => `${mm(s)} in ${v}`)
          .join(", ")}; ${c.how}: ${mm(c.took)}.`,
      );
    if (notFitted.length) {
      lines.push("Not fitted:");
      for (const f of notFitted)
        lines.push(`- ${f.part} (${f.view}): ${mm(f.error)} off; ${f.why}.`);
    }
    for (const i of unbuildable)
      lines.push(
        `${handles[i].name}: the document does not rebuild when it moves either way; held.`,
      );
    if (failures.length)
      lines.push(`Rebuild failures on the way (steps refused): ${failures[0]}`);
    const shapes = last.parts.filter(
      (p) => p.state === "on" && (p.shape ?? 0) > tol / 2,
    );
    if (shapes.length)
      lines.push(
        `Shape gaps (not solved): ${shapes.map((p) => `${p.part} (${p.view}) ${mm(p.shape ?? 0)}`).join(", ")}.`,
      );
    const ms = performance.now() - t0;
    lines.push(
      `Rebuilds: ${evaluations} (direct step ${direct}, least squares ${iterations} step${iterations === 1 ? "" : "s"}), ${(ms / 1000).toFixed(1)} s. ${opts.place ? "Placement as given." : `Placement solved with the numbers (no place given), moved from the first compare by: ${shift.join("; ")}; positions are then relative to it.`}`,
    );
    lines.push(
      notFitted.length
        ? `Next: ${notFitted[0].why.startsWith("number not free") ? `free a number of ${notFitted[0].part}` : notFitted[0].why.startsWith("bound") ? "widen that bound or change the structure" : "read the reasons above, then compare"}; the document is returned, not written.`
        : "Next: every traced part is on the reference; keep the returned document (it was not written).",
    );
    if (opts.out) {
      writeFileSync(opts.out, JSON.stringify(cur.doc, null, 1));
      lines[lines.length - 1] = lines[lines.length - 1].replace(
        /; the document is returned, not written\.|; keep the returned document \(it was not written\)\./,
        `; written to ${opts.out}.`,
      );
    }
    return {
      doc: cur.doc,
      changes,
      before,
      after,
      conflicts,
      notFitted,
      evaluations,
      ms,
      compareBefore: first.cmp,
      compareAfter: last,
      lines,
    };
  } finally {
    rb.dispose();
  }
}

function opById(doc: AssetDoc, id: string) {
  const o = doc.ops.find((q) => q.id === id);
  if (!o) throw new FitError(`no statement "${id}"`);
  return o;
}
