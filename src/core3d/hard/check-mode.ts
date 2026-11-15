// Check mode: a build that runs every statement's placement and size checks but not the costly
// solid work. While it is on, features and patterns stop after their checks (the body is left as
// it was), and the build (`build.ts`) skips unions and finishes. One build at a time sets it.
//
// Footprints: while it is on, features and patterns note where their outline stands (each site:
// its frame, its outline, how far it reaches under and over the face), by statement id. The build
// measures the gap between a statement's footprint and the footprints of the earlier changes on
// its body that check mode did not cut: a statement no uncut change comes near is checked as the
// full build checks it; one that an uncut change comes near (or whose near change's footprint is
// not known), or that names a face of one, is checked again on its body as the build makes it
// (the build runs that body's statements with check mode off, `withoutChecking`), and is a
// caution ("cannot tell without a build") only when that body cannot be made there (a union in
// its chain).

type P3 = [number, number, number];
type P2 = [number, number];

/** Where one copy of a feature stands: its frame, its outline in that frame, its reach. */
export interface PrintSite {
  o: P3;
  x: P3;
  y: P3;
  n: P3;
  poly: P2[];
  /** Metres it reaches under the face (a cut's depth) and over it (a raised height). */
  below: number;
  above: number;
}

let on = false;
const prints = new Map<string, PrintSite[]>();

/** True while a check build runs. */
export const checking = (): boolean => on;

/** Runs `fn` with check mode on; it is off again after, also when `fn` throws. */
export async function withChecking<T>(fn: () => Promise<T>): Promise<T> {
  const was = on;
  on = true;
  try {
    return await fn();
  } finally {
    on = was;
  }
}

/**
 * Runs `fn` with check mode off inside a check build (a body that check mode builds for real so a
 * statement that stands on it is checked as the build checks it); on again after.
 */
export async function withoutChecking<T>(fn: () => Promise<T>): Promise<T> {
  const was = on;
  on = false;
  try {
    return await fn();
  } finally {
    on = was;
  }
}

/** Sets statement `id`'s footprint (check mode only). */
export function notePrint(id: string, sites: PrintSite[]): void {
  if (!on || !sites.length) return;
  prints.set(id, sites);
}

/** Forgets statement `id`'s footprint (before it runs again). */
export const dropPrint = (id: string): void => {
  prints.delete(id);
};

/** True when statement `id` noted a footprint in check mode. */
export const hasPrint = (id: string): boolean => prints.has(id);

const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const world = (s: PrintSite, q: P2, h = 0): P3 => [
  s.o[0] + s.x[0] * q[0] + s.y[0] * q[1] + s.n[0] * h,
  s.o[1] + s.x[1] * q[0] + s.y[1] * q[1] + s.n[1] * h,
  s.o[2] + s.x[2] * q[0] + s.y[2] * q[1] + s.n[2] * h,
];

function inside(poly: P2[], q: P2): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (
      a[1] > q[1] !== b[1] > q[1] &&
      q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      c = !c;
  }
  return c;
}
function segPoint(a: P2, b: P2, q: P2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L = dx * dx + dy * dy;
  const t = L
    ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L))
    : 0;
  return Math.hypot(a[0] + dx * t - q[0], a[1] + dy * t - q[1]);
}
const crossZ = (o: P2, a: P2, b: P2) =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
/** Distance between two polygons in one plane (0 when they overlap). */
function polyGap(A: P2[], B: P2[]): number {
  if (A.some((q) => inside(B, q)) || B.some((q) => inside(A, q))) return 0;
  let g = Infinity;
  for (let i = 0; i < A.length; i++) {
    const a0 = A[i]!;
    const a1 = A[(i + 1) % A.length]!;
    for (let j = 0; j < B.length; j++) {
      const b0 = B[j]!;
      const b1 = B[(j + 1) % B.length]!;
      if (
        crossZ(a0, a1, b0) * crossZ(a0, a1, b1) < 0 &&
        crossZ(b0, b1, a0) * crossZ(b0, b1, a1) < 0
      )
        return 0;
      g = Math.min(g, segPoint(a0, a1, b0), segPoint(b0, b1, a0));
    }
  }
  return g;
}
/** World points of a site: its outline at its lowest and highest reach. */
const reach = (s: PrintSite): P3[] =>
  s.poly.flatMap((q) => [world(s, q, -s.below), world(s, q, s.above)]);
function boxGap(A: P3[], B: P3[]): number {
  let s = 0;
  for (let k = 0; k < 3; k++) {
    const al = Math.min(...A.map((p) => p[k]));
    const ah = Math.max(...A.map((p) => p[k]));
    const bl = Math.min(...B.map((p) => p[k]));
    const bh = Math.max(...B.map((p) => p[k]));
    const g = Math.max(0, al - bh, bl - ah);
    s += g * g;
  }
  return Math.sqrt(s);
}
/** Gap between two sites: in A's plane when they face alike or opposite, else between their boxes. */
function siteGap(A: PrintSite, B: PrintSite): number {
  if (Math.abs(dot(A.n, B.n)) < 0.7) return boxGap(reach(A), reach(B));
  const pts = reach(B);
  const q = B.poly.map((p): P2 => {
    const d = sub(world(B, p), A.o);
    return [dot(d, A.x), dot(d, A.y)];
  });
  const hs = pts.map((p) => dot(sub(p, A.o), A.n));
  const hg = Math.max(0, Math.min(...hs) - A.above, -A.below - Math.max(...hs));
  return Math.hypot(polyGap(A.poly, q), hg);
}

/**
 * Gap in metres between two statements' footprints (0 when they meet), or null when either is
 * not known.
 */
export function printGap(a: string, b: string): number | null {
  const A = prints.get(a);
  const B = prints.get(b);
  if (!A || !B) return null;
  let g = Infinity;
  for (const s of A) for (const t of B) g = Math.min(g, siteGap(s, t));
  return g;
}
