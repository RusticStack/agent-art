// Dispose scopes: every library object a scope adopts is deleted exactly once, results are kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ScopeStack } from "../../../src/core3d/backends/scope.ts";
import { loadMesh } from "../../../src/core3d/backends/mesh.ts";
import { MeshKernel, box } from "../../../src/core3d/kernel/mesh/index.ts";

test("scope: adopted objects are released once, in reverse order; keep hands one to the parent", () => {
  const released: string[] = [];
  const st = new ScopeStack((x) => {
    released.push(x.n);
  });
  const o = (n: string) => ({ n });
  const kept = o("kept");
  {
    using outer = st.open();
    {
      using inner = st.open();
      st.adopt(o("a"));
      st.adopt(o("b"));
      inner.keep(st.adopt(kept));
      assert.equal(st.depth, 2);
    }
    assert.deepEqual(released, ["b", "a"]);
    assert.equal(outer.size, 1);
  }
  assert.deepEqual(released, ["b", "a", "kept"]);
  assert.equal(st.depth, 0);
  // no scope open: not tracked
  st.adopt(o("free"));
  assert.equal(released.length, 3);
});

test("scope: one failing release does not stop the others, and the error still reaches the caller", () => {
  const released: number[] = [];
  const st = new ScopeStack((x) => {
    released.push(x);
    if (x === 2) throw new Error("release 2");
  });
  assert.throws(() => {
    using _s = st.open();
    for (const x of [1, 2, 3]) st.adopt(x);
  }, /release 2/);
  assert.deepEqual(released.sort(), [1, 2, 3]);
  assert.equal(st.depth, 0);
});

/** manifold-3d with every Manifold made and every delete() counted. */
async function countedLib() {
  const made = new Set<object>();
  const deletes = new Map<object, number>();
  const real = await import("manifold-3d");
  const wrapped = {
    default: async () => {
      const w: any = await real.default();
      // setup() builds the Manifold class the library hands out: count on that one
      const setup = w.setup.bind(w);
      w.setup = () => {
        setup();
        patch(w);
      };
      return w;
    },
  };
  function patch(w: any) {
    const M: any = w.Manifold;
    // delete() lives on the binding's shared handle class: find its owner
    const sample = M.cube([1, 1, 1]);
    let owner = Object.getPrototypeOf(sample);
    while (owner && !Object.hasOwn(owner, "delete"))
      owner = Object.getPrototypeOf(owner);
    sample.delete();
    const del = owner.delete;
    owner.delete = function (this: object) {
      // the shared handle class: count Manifolds only, not the library's own vectors
      if (this instanceof M) deletes.set(this, (deletes.get(this) ?? 0) + 1);
      return del.call(this);
    };
    const note = (r: any) => {
      if (r instanceof M) made.add(r);
      else if (Array.isArray(r)) r.forEach(note);
      return r;
    };
    // every method on the way from an instance to Object, the bound ones included
    for (
      let p = Object.getPrototypeOf(sample);
      p && p !== Object.prototype;
      p = Object.getPrototypeOf(p)
    )
      for (const k of Object.getOwnPropertyNames(p)) {
        const f = Object.getOwnPropertyDescriptor(p, k)?.value;
        if (k === "constructor" || k === "delete" || typeof f !== "function")
          continue;
        p[k] = function (this: object, ...a: unknown[]) {
          return note(f.apply(this, a));
        };
      }
    w.Manifold = new Proxy(M, {
      construct: (t, a) => note(new t(...(a as [any]))),
      get: (t, k) => {
        const v = Reflect.get(t, k);
        return typeof v === "function" && k !== "prototype"
          ? (...a: unknown[]) => note(v.apply(t, a))
          : v;
      },
    });
  }
  const lib = await loadMesh({
    importer: (name) =>
      name === "manifold-3d" ? Promise.resolve(wrapped) : import(name),
  });
  const audit = () => {
    const bad = [...made].filter((m) => deletes.get(m) !== 1).length;
    const stray = [...deletes.keys()].filter((m) => !made.has(m)).length;
    return { made: made.size, bad, stray };
  };
  return { lib, audit, made, deletes };
}

test("mesh kernel: every Manifold an operation makes is deleted exactly once", async () => {
  const { lib, audit } = await countedLib();
  const k = new MeshKernel(lib);
  const a = box("a", [0, 0, 0], [1, 1, 1]);
  const b = box("b", [0.5, 0.5, 0.5], [1.5, 1.5, 1.5]);
  const c = box("c", [3, 0, 0], [4, 1, 1]);
  const ball = k.field({
    primitives: [{ kind: "sphere", name: "s", center: [0, 0, 0], radius: 0.4 }],
    smoothness: 0,
    resolution: 0.05,
    op: "ball",
  });
  const u = k.union(a, b, "u");
  k.difference(a, b, "d");
  k.intersection(a, b, "i");
  k.combineMany("union", [a, b, c], "m");
  k.hull([a, c], "h");
  k.split(a, [1, 0, 0], 0.5, "s");
  assert.equal(k.pieces(k.union(a, c, "two")).length, 2);
  k.mirrorJoin(b, "mj");
  k.slice(u, [0, 0, 1], 0.25);
  k.outline(u, [0, 0, 1]);
  k.gap(a, c, 5);
  k.curvature(ball);
  k.facet(ball, { budget: 200 });
  const r = audit();
  assert.ok(r.made > 20, `made ${r.made}`);
  assert.equal(r.bad, 0, `${r.bad} of ${r.made} not deleted exactly once`);
  assert.equal(r.stray, 0);
});

test("mesh lib: a solid kept from a scope lives on and is freed by the outer scope", async () => {
  const { lib, deletes } = await countedLib();
  let kept: ReturnType<typeof lib.box>;
  let temp: ReturnType<typeof lib.box>;
  {
    using outer = lib.scope();
    {
      using inner = lib.scope();
      temp = lib.box([0, 0, 0], [1, 1, 1]);
      kept = inner.keep(
        lib.boolean(temp, lib.box([2, 0, 0], [3, 1, 1]), "union"),
      );
    }
    assert.equal(deletes.get(temp as object), 1);
    assert.equal(deletes.get(kept as object), undefined);
    assert.ok(Math.abs(lib.volume(kept) - 2) < 1e-9);
    assert.equal(outer.size, 1);
  }
  assert.equal(deletes.get(kept as object), 1);
});
