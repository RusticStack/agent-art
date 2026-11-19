# OPT11d handover: CAD mesh independent of the store round trip

Branch `wp/OPT11d-planar` from `next/core3d` 9612ab7b.

## Finding, sharpened

OPT11c saw flipped diagonals on 4-sided flat faces. Tracing every part of the compact weapon (mesh in memory, after 1, 2 and 3 round trips through `cad.toBytes` / `cad.fromBytes`) showed more:

- Vertices are always the same; only connectivity moves. Besides quads, flat polygons with up to 44 border nodes, cylinder strips and the cable's torus faces (with nodes inside) flip too.
- The round trip is not idempotent: mesh after 2 round trips differs from 1, and 3 can equal 0. So "mesh the read-back shape" is no fix.
- A quad-only rule (shorter diagonal) fixed none of the weapon's differing parts: the slivers on the guard loop are thinner than any flatness tolerance in float32 output.

## Done

`cad.mesh` (`src/core3d/backends/cad.ts`) keeps the library's vertices and face borders and sets the inside edges by a fixed rule (`flipFace`, `flipFaceUV`, `flipFaces3D`, `orderFaces`, `stretchOf`, `rankOf`; stated in full in `docs/architecture/identity.md`, section "CAD mesh triangles"):

1. Curved faces with nodes inside: Lawson flips to the constrained Delaunay triangulation in the face's own (u, v) (read from the library's triangulation, scaled by the fitted stretch), before the weld. Thin corner triangles (relative 1e-9 in (u, v)) count as improper, since (u, v) moves in its last digits.
2. Every other face: flips in space on the welded positions (identical bits): the diagonal with the smaller sum of opposite-angle cotangents; never a fold or a degenerate triangle. A flat quad takes its shorter diagonal.
3. Near ties: the diagonal through the quad's first vertex (x, y, z, then u, v).
4. Each triangle starts at its first vertex, each face's triangles sorted.

Test: `test/3d/kernel/canonical-mesh.test.ts` (round trips 0/1/2 equal on four shapes at two tolerances; same result from other starts, orders and corner orders in space and in parameters; quad rule; non-manifold face left alone). The simple shapes do not show the library's flip on the unchanged code (random search of 400 prisms and booleans found none); the weapon is the reproduction, and it is private.

## Identity

- Compact weapon (private runner, outputs in `C:\dev-overflow\claude-tmp\OPT11d\private\`): before, the stored build's `high/weapon.json` and `plain/weapon.json` differed from the cold build (recipes and `tris.json` equal). After, all six files equal, in every one of 8 cold/stored pairs run (n1, n2, n4, new1-3, m1-3). The final code's weapon equals the first verified run byte for byte.
- Every part, traced inside the build: mesh after 0, 1, 2 and 3 round trips equal (352 meshes, 0 differ).
- Corpus: one update, owner approval 2026-11-19. `--write` takes case names; only these 8 rows were written, and a diff of `test/perf/corpus.json` against the copy before shows exactly these 8 changed: hard-build-cold, hard-build-store, bake-1024, bake-2048, bake-occlusion, look-textured, look-textured-2048, look-three. Why, per row, in `identity.md`. Checked on hard-cold (positions equal, 136 triangles both, 68 on the other diagonal) and bake-1024 (reply text equal, maps moved). `--check` and `--check --pow-legacy` after: see the report.

## Measures

Weapon mesh step ("meshed at 0.6 mm" lines, high / plain), ms, the same machine and session:

| run | cold high | cold plain | stored high | stored plain |
|---|---|---|---|---|
| before, 3 runs back to back | 6994 (6864-6996) | 5105 (5102-5105) | 10570 (10569-10585) | 7500 (7485-7503) |
| after, 3 runs back to back | 7495 (7388-7595) | 5455 (5356-5465) | 10969 (10946-11443) | 7821 (7815-8069) |
| alternating old/new, 3 pairs (loaded machine) | 7307 / 7749 | 5360 / 5452 | 11135 / 12005 | 7999 / 8709 |

The mesh step is about 5 % slower (cold high +7 %, stored +4 %): outside the spread. Breakdown inside `cad.mesh` over a whole stored build (292 calls, 17.9 s): library mesher 16.2 s, face lookup 0.57 s (unchanged), flips in space 0.47 s (193 thousand faces, 1.4 million triangles), parameters read and flipped 0.33 s, ranks 0.08 s, sort 0.09 s, weld 0.07 s. Already cut: tables and stacks reused, no closures per face, two-triangle faces without tables, packed numeric sort, no scope entry per (u, v). Not found: a further large cut without changing the rule. This is the one rule the brief's "not slower beyond noise" is not met by; the owner decides.

Harness, median of 3 (`PERF_DIR=C:/dev-overflow/claude-tmp/OPT11d/perf`), wall ms before / after: hard-build-cold 465 / 474, hard-build-store 233 / 221, bake-1024 4188 / 3989, look-textured 1836 / 1818 (all within spread; free memory 24.8 / 24.9 GB at start).

## Revert and fix (2026-11-19)

The first merge broke 7 tests in `test/3d/hard`. None of them fail on the base 9612ab7b (22/22 pass there). Causes and fixes:

- Flips in space on curved strips made ear chords owned by 4 faces. Curved faces now flip only in (u, v); all-border faces flip only at ties, with ear and cusp guards.
- The (u, v) stretch was fitted across the seam jump. It is now fitted on border edges.
- A cocircular floor took a diameter. Ties now take the shorter diagonal.
- A holed face was counted as having inside nodes. The border set is now counted.
- Triangles started at the lowest x, which skewed `roundFrame`. They now start at a hash of the position bits.

The corpus write was redone for the same 8 rows; every other row is unchanged. Weapon cold equals stored for all 6 files. Mesh step is now 7975 / 11669 ms cold / stored high (single run).

## Not done

- No change to `mesh.ts` or `mesh-bodies.ts` (every CAD mesh goes through `cad.mesh`).
- Workers: not built yet; they get identity for free since a worker's shape is a read-back shape.
