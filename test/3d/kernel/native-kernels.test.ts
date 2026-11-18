// Differential tests of the kernel library: TypeScript against WASM against native, bit for bit,
// on seeded random inputs. A mode whose file is not built (node scripts/build-native.mjs) is
// skipped with its reason; AGENT_ART_KERNELS_REQUIRE=1 turns a skip into a failure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import {
  checkMesh,
  crossingHits,
  selfCrossings,
  weldMap,
} from "../../../src/core3d/kernel/mesh/validity.ts";
import type { Kernels } from "../../../src/core3d/backends/kernels.ts";
import {
  KERNEL_ABI,
  loadKernels,
  useKernels,
} from "../../../src/core3d/backends/kernels.ts";
import type { Corrective } from "../../../src/core3d/rig/corrective.ts";
import {
  skinCorrectedAt,
  skinLinear,
  withCorrectives,
} from "../../../src/core3d/rig/corrective.ts";
import type { Weights } from "../../../src/core3d/rig/weights.ts";
import type { Posed } from "../../../src/core3d/rig/pose.ts";
import type { Quat, V3 } from "../../../src/core3d/rig/math.ts";

const rnd = (seed: number) => {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

const require = process.env.AGENT_ART_KERNELS_REQUIRE === "1";
const modes: { name: "native" | "wasm"; k: Kernels | string }[] = (
  ["native", "wasm"] as const
).map((name) => ({ name, k: loadKernels(name) }));

/** Runs `fn` with the TypeScript path, then with each built kernel; returns the results. */
function each<R>(fn: () => R): { name: string; r: R }[] {
  const out: { name: string; r: R }[] = [];
  const prev = useKernels(null);
  try {
    out.push({ name: "ts", r: fn() });
    for (const m of modes) {
      if (typeof m.k === "string") continue;
      useKernels(m.k);
      out.push({ name: m.name, r: fn() });
    }
  } finally {
    useKernels(prev);
  }
  return out;
}

/** Exact text of a result: every number by its bits (-0 and NaN kept). */
const bits = (v: unknown): string =>
  JSON.stringify(v, (_, x) => {
    if (typeof x === "number") return `${x}|${Object.is(x, -0) ? "-0" : ""}`;
    if (ArrayBuffer.isView(x) && !(x instanceof DataView))
      return Buffer.from(x.buffer, x.byteOffset, x.byteLength).toString("hex");
    return x;
  });

function sameEverywhere<R>(label: string, fn: () => R): R {
  const rs = each(fn);
  const want = bits(rs[0].r);
  for (const { name, r } of rs.slice(1))
    assert.equal(bits(r), want, `${label}: ${name} differs from TypeScript`);
  return rs[0].r;
}

test("kernel files load and report the interface version", (t) => {
  for (const m of modes) {
    if (typeof m.k === "string") {
      if (require) assert.fail(`${m.name}: ${m.k}`);
      t.diagnostic(`${m.name} skipped: ${m.k}`);
      continue;
    }
    assert.equal(m.k.mode, m.name);
  }
  assert.equal(KERNEL_ABI, 1);
});

test("a missing folder gives a reason, not a crash", () => {
  const prev = process.env.AGENT_ART_NATIVE_DIR;
  process.env.AGENT_ART_NATIVE_DIR = "Z:/no/such/folder";
  try {
    for (const mode of ["native", "wasm"] as const) {
      const k = loadKernels(mode);
      assert.equal(typeof k, "string");
      assert.match(k as string, /no (native|WASM) kernel file/);
    }
  } finally {
    if (prev === undefined) delete process.env.AGENT_ART_NATIVE_DIR;
    else process.env.AGENT_ART_NATIVE_DIR = prev;
  }
});

/** A seeded soup of triangles with shared corners, coplanar overlaps and near-welds. */
function soup(seed: number): RegionMesh {
  const r = rnd(seed);
  const n = 40 + Math.floor(r() * 300);
  const P = new Float64Array(n * 9);
  const spread = seed % 3 === 0 ? 0.05 : 0.3;
  for (let t = 0; t < n; t++) {
    const c = [r(), r(), r()];
    for (let k = 0; k < 3; k++)
      for (let a = 0; a < 3; a++)
        P[t * 9 + k * 3 + a] = c[a] + (r() - 0.5) * spread;
  }
  for (let t = 1; t < n; t += 7)
    for (let a = 0; a < 3; a++) P[t * 9 + a] = P[(t - 1) * 9 + a];
  // corners within the weld distance, and signed zeros
  for (let t = 3; t < n; t += 11)
    for (let a = 0; a < 3; a++) P[t * 9 + 3 + a] = P[(t - 2) * 9 + a] + 4e-10;
  if (n > 5) {
    P[0] = 0;
    P[9] = -0;
  }
  // flat triangles in one plane (z = 0.5), some overlapping, some touching
  for (let t = 5; t < n; t += 13) {
    const x = r(),
      y = r();
    const s = 0.1 + r() * 0.2;
    const q = [x, y, x + s, y, x, y + s];
    for (let k = 0; k < 3; k++) {
      P[t * 9 + k * 3] = q[k * 2];
      P[t * 9 + k * 3 + 1] = q[k * 2 + 1];
      P[t * 9 + k * 3 + 2] = 0.5;
    }
  }
  const T = Uint32Array.from({ length: n * 3 }, (_, i) => i);
  return makeMesh({ positions: P, triangles: T });
}

/** A closed grid sphere pushed into itself: a real mesh with welded shared vertices. */
function dentedSphere(seed: number): RegionMesh {
  const r = rnd(seed);
  const nu = 24,
    nv = 12;
  const P: number[] = [];
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i < nu; i++) {
      const th = (Math.PI * j) / nv,
        ph = (2 * Math.PI * i) / nu;
      let rad = 1 + (r() - 0.5) * 0.1;
      if (i > 4 && i < 9 && j > 3 && j < 8) rad = -0.4; // folded through the far side
      P.push(
        rad * Math.sin(th) * Math.cos(ph),
        rad * Math.sin(th) * Math.sin(ph),
        rad * Math.cos(th),
      );
    }
  const T: number[] = [];
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = j * nu + i,
        b = j * nu + ((i + 1) % nu),
        c = a + nu,
        d = b + nu;
      T.push(a, c, b, b, c, d);
    }
  return makeMesh({ positions: P, triangles: T });
}

test("weldMap: the same first-vertex map in every mode", () => {
  for (let seed = 1; seed <= 20; seed++) {
    const m = soup(seed);
    const w = sameEverywhere(`weld seed ${seed}`, () => weldMap(m));
    assert.ok(
      w.some((x, i) => x !== i),
      "some vertices weld",
    );
  }
});

test("self-intersections: the same pairs, flags and points in every mode", () => {
  let total = 0,
    coplanar = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const m = seed % 5 === 0 ? dentedSphere(seed) : soup(seed);
    const h = sameEverywhere(`hits seed ${seed}`, () => crossingHits(m));
    total += h.coplanar.length;
    coplanar += h.coplanar.filter(Boolean).length;
  }
  assert.ok(total > 200, `enough crossings (${total})`);
  assert.ok(coplanar > 0, `coplanar overlaps hit (${coplanar})`);
});

test("checkMesh and selfCrossings: the same reports in every mode", () => {
  for (let seed = 1; seed <= 12; seed++) {
    const m = seed % 4 === 0 ? dentedSphere(seed) : soup(seed);
    sameEverywhere(`checkMesh seed ${seed}`, () =>
      checkMesh(m, { listLimit: 100000 }),
    );
    sameEverywhere(`selfCrossings seed ${seed}`, () => selfCrossings(m, 5));
  }
});

test("two-set crossings equal the joined mesh's", () => {
  for (const m of modes) {
    if (typeof m.k === "string") continue;
    for (let seed = 1; seed <= 10; seed++) {
      const a = soup(seed),
        b = soup(seed + 100);
      const P = new Float64Array(a.positions.length + b.positions.length);
      P.set(a.positions);
      P.set(b.positions, a.positions.length);
      const na = a.positions.length / 3;
      const T = new Uint32Array(a.triangles.length + b.triangles.length);
      T.set(a.triangles);
      for (let i = 0; i < b.triangles.length; i++)
        T[a.triangles.length + i] = b.triangles[i] + na;
      const prev = useKernels(null);
      const want = crossingHits(makeMesh({ positions: P, triangles: T }));
      useKernels(prev);
      const k: Kernels = m.k;
      const h = k.crossingsTwo(
        a.positions,
        a.triangles,
        b.positions,
        b.triangles,
      );
      assert.equal(
        bits({
          pairs: Array.from(h.pairs),
          coplanar: Array.from(h.coplanar, (x) => x === 1),
          at: Array.from(h.at),
        }),
        bits(want),
        `${m.name} seed ${seed}`,
      );
    }
  }
});

/** A random rig: weights over B bones (some empty slots), rest-to-posed frames, correctives. */
function rig(seed: number) {
  const r = rnd(seed);
  const nv = 200 + Math.floor(r() * 400),
    B = 3 + Math.floor(r() * 30),
    K = Math.floor(r() * 5);
  const rest = Float64Array.from({ length: nv * 3 }, () => (r() - 0.5) * 2);
  const joints = new Int16Array(nv * 4);
  const shares = new Float64Array(nv * 4);
  for (let v = 0; v < nv; v++) {
    let left = 1;
    for (let k = 0; k < 4; k++) {
      const empty = k > 0 && r() < 0.3;
      joints[v * 4 + k] = empty ? -1 : Math.floor(r() * B);
      const s = k === 3 ? left : left * r();
      shares[v * 4 + k] = empty ? 0 : s;
      if (!empty) left -= s;
    }
  }
  const skin = Array.from({ length: B }, () => {
    const q = [r() - 0.5, r() - 0.5, r() - 0.5, r() - 0.5];
    const l = Math.hypot(...q);
    return {
      q: q.map((x) => x / l) as Quat,
      t: [r() - 0.5, r() - 0.5, r() - 0.5] as V3,
    };
  });
  const list = Array.from(
    { length: K },
    (_, k) =>
      ({
        name: `c${k}`,
        offsets: Float64Array.from({ length: nv * 3 }, () =>
          r() < 0.6 ? 0 : (r() - 0.5) * 0.01,
        ),
      }) as unknown as Corrective,
  );
  const weights = list.map((_, k) => (k === 1 ? 0 : k === 2 ? NaN : r()));
  const verts = Array.from({ length: Math.floor(nv / 3) }, () =>
    Math.floor(r() * nv),
  );
  return {
    rest,
    w: { joints, shares } as Weights,
    posed: { world: skin, skin } as Posed,
    list,
    weights,
    verts,
  };
}

test("skinning: subset with correctives and whole-mesh linear blend, same bits in every mode", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const g = rig(seed);
    sameEverywhere(`skinCorrectedAt seed ${seed}`, () =>
      skinCorrectedAt(
        g.rest,
        g.list,
        g.weights,
        g.w,
        g.posed,
        new Set(g.verts),
      ),
    );
    sameEverywhere(`skinLinear seed ${seed}`, () =>
      skinLinear(withCorrectives(g.rest, g.list, g.weights), g.w, g.posed),
    );
    // number[] rest goes through the kernel too
    sameEverywhere(`skinLinear array seed ${seed}`, () =>
      skinLinear(Array.from(g.rest), g.w, g.posed),
    );
  }
});

test("subset skinning equals whole-mesh skinning at the listed vertices", () => {
  const g = rig(7);
  for (const m of modes) {
    if (typeof m.k === "string") continue;
    const prev = useKernels(m.k);
    try {
      const sub = skinCorrectedAt(
        g.rest,
        g.list,
        g.weights,
        g.w,
        g.posed,
        g.verts,
      );
      const all = skinLinear(
        withCorrectives(g.rest, g.list, g.weights),
        g.w,
        g.posed,
      );
      for (const v of g.verts)
        for (let a = 0; a < 3; a++)
          assert.ok(
            Object.is(sub[3 * v + a], all[3 * v + a]),
            `${m.name} v ${v}`,
          );
    } finally {
      useKernels(prev);
    }
  }
});
