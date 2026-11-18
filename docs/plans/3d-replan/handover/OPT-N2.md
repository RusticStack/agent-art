# OPT-N2 handover: dispose scopes in the backends

manifold-3d frees a `Manifold` only through `delete()` (R24). The mesh backend never called it, so every boolean leaked its WASM memory for the life of the process: 200 unions and differences grew the WASM memory from 19 MB to 1957 MB. With scopes it stays at 16 MB.

## What changed

- `src/core3d/backends/scope.ts` (new): `ScopeStack` and `Scope`. A scope adopts every object made while it is the innermost open scope and releases each one exactly once when it closes (`using scope = lib.scope()`), later objects first, through a `DisposableStack` so one failing release does not stop the others. `scope.keep(x)` hands an object to the enclosing scope (or to the caller). `create()` plus `enter()` give a scope that can be entered again (the CAD `run`). Objects made with no scope open are not tracked: the old behaviour.
- `src/core3d/backends/mesh.ts`: `MeshLib.scope()`. Every method that returns a solid adopts it. Temporaries are now freed at once whether or not a scope is open: the raw level set, the curvature copy, the `CrossSection` of `slice` and `project`, and a solid refused for its status.
- `src/core3d/kernel/mesh/index.ts`: every `MeshKernel` method that reaches the library opens a scope (results are plain `RegionMesh` data).
- `src/core3d/human/hair/build.ts`, `cover.ts`, `motion.ts`: `buildHair`, `coverHair` and `hairMotionCheck` open a scope after `loadMesh`. Their bodies are synchronous from there, so two async calls cannot share a scope.
- `src/core3d/backends/cad.ts`: the hand-made stack (`scopes`, `T`, `drop`, `local`, `scope()`) now uses `ScopeStack`. `local` is `using`, `drop` is forget plus release, the public `Scope` (`run`, `absorb`, `free`, `size`) works as before. A failing OpenCascade delete still counts as already gone.

## Not covered (still leak as before)

Direct `MeshLib` callers outside the kernel class and the three hair entries: `kernel/named-solid.ts` (it keeps its solid on purpose), `soft/blend.ts:333` and `soft/field-body.ts:142,163` (they now free the raw level set, but not the solid made from it), `standInCap` in `hair/cover.ts`, `backends/lod.ts` (simplifier only, no solid). Each can take `using _scope = lib.scope()` at its entry.

## Proof

- `test/3d/kernel/dispose-scope.test.ts`: the scope rules, and a counted manifold-3d (every `Manifold` handed out and every `delete()` recorded) over every kernel operation: each handle deleted exactly once, no delete on an unknown handle. With one `using` removed it fails ("6 of 38 not deleted exactly once").
- Corpus `--check` and `--check --pow-legacy`; the new `mesh-boolean-loop` row was recorded on the unchanged code.

## Dependencies

None added.
