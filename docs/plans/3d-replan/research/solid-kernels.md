# Solid-geometry kernels usable from Node.js for hard-surface modelling

Research date: 2026-11-13. Web research only. Tags: `[read]` = source page fetched and read; `[search]` = seen only in a search snippet; "not verified" = could not confirm.

## Answer in short

- **Manifold (manifold-3d, WASM, Apache-2.0)** is the only candidate that matches the core need: booleans guarantee manifold output for manifold input, and the API has per-triangle origin tracking (`faceID`, `originalID`, `runOriginalID`) through booleans. It also offers `Hull`, `MinkowskiSum`, `MinkowskiDifference`, `Extrude`, `Revolve`, `LevelSet` (SDF), `SmoothByNormals`, `Refine*`, `Warp`, and `CrossSection.Offset` with join types. Package is ~2.8 MB unpacked. Latest 3.5.5. No published speed numbers.
- **JSCAD (@jscad/modeling, MIT)** and **three-bvh-csg (MIT)** are BSP/BVH booleans with no face-origin tracking beyond material groups, and no guarantee of manifold output (three-bvh-csg warns results may not be fully two-manifold).
- **OpenCascade.js (B-rep, WASM, LGPL-2.1)** is the only option with real CAD operations (fillet, chamfer, shell, loft, sweep) and stable-ish topology, but the full build is ~49 MB wasm (~9 MB brotli) and the custom build 7.1 MB JS+WASM. Its fillet failures are widely reported. Topological naming is a known weakness of B-rep CAD in general.
- **replicad (MIT, on OpenCascade)** is a code-driven CAD layer. Its documented face/edge selection is limited to `FaceFinder`/`EdgeFinder` and `*Most` helpers. Its fillet/chamfer/loft/sweep are only partly verified.
- **Clipper2 ports (clipper2-ts, BSL-1.0, ~2 MB unpacked)** cover 2D offset (Round, Square, Miter, Bevel join types) and boolean. Pure TypeScript, no WASM.
- **Selector ideas**: CadQuery's string selectors (`>Z`, `|Z`, `#Z`, `%Plane`, `and`/`or`/`not`/`exc`) and replicad's finders are the reference points. Neither has an authoritative stable-name scheme.
- **Not verified**: Manifold speed numbers, Manifold JS function names (only C++ names read), Node load times for OCCT, OCCT/replicad licence exceptions, and replicad fillet/shell/draft API names.

## Findings

### 1. Mesh-based solid libraries

| What it is | Licence | Form | Size | Maintained (last release) | Fit for need | Limits | Sources |
|---|---|---|---|---|---|---|---|
| manifold-3d (Manifold C++ kernel, WASM build for JS) | Apache-2.0 `[read]` (registry `license` field and GitHub header) | WASM + JS/TS | 2,788,644 bytes unpacked (`dist.unpackedSize`, 3.5.5) `[read]` | 3.5.5, published 2026-11-13 (registry `time`) `[read]` | See below | No published speed numbers; README only says "dramatically faster" than OpenSCAD and WASM "not quite as fast as our raw C++" `[read]`. Parallelism via TBB when enabled. | https://registry.npmjs.org/manifold-3d ; https://github.com/elalish/manifold ; https://manifoldcad.org/jsdocs/documents/Get_Started.html |
| @jscad/modeling | MIT `[read]` | JS (BSP trees) | not verified | version not shown on page `[read]` | Booleans, primitives, extrusions, hulls, expansions (names per the README index; not confirmed in detail) | No manifold guarantee stated; no face-origin tracking, SDF, smoothing or minkowski mentioned `[read]` | https://github.com/jscad/OpenJSCAD.org/tree/master/packages/modeling |
| three-bvh-csg | MIT `[read]` | JS (three.js) | not verified | not shown `[read]` | Booleans ADDITION, SUBTRACTION, REVERSE_SUBTRACTION, DIFFERENCE, INTERSECTION, HOLLOW_SUBTRACTION, HOLLOW_INTERSECTION `[read]`. Output groups per source material (`useGroups`, default true; `consolidateGroups`). | Not fully two-manifold possible due to precision and corner cases; open issues on triangle splitting (#73, #68) and polygon triangulation (#51) `[read]`. Only group-level origin; no per-face origin. Speed: "More than 100 times faster than other BSP-based three.js CSG libraries in complex cases" (vendor claim, no numbers) `[read]`. | https://github.com/gkjohnson/three-bvh-csg |
| clipper2-ts (2D only, see section 3) | BSL-1.0 `[read]` | TS | 2,045,284 bytes unpacked `[read]` | 2.0.1-19, published 2026-11-07 `[read]` | 2D | 2D only | https://registry.npmjs.org/clipper2-ts |

**Manifold detail (all `[read]` from https://raw.githubusercontent.com/elalish/manifold/master/include/manifold/manifold.h and the Manifold Library wiki at https://github.com/elalish/manifold/wiki/Manifold-Library unless noted):**

- Booleans: `Manifold::Boolean(const Manifold&, OpType)`, `BatchBoolean`, operators `+`, `-`, `^` (union, difference, intersection). `OpType`: "Add (Union), Subtract (Difference), and Intersect."
- Split/trim: `Split(const Manifold&)`, `SplitByPlane(vec3, double)`, `TrimByPlane(vec3, double)`.
- Hull: `Hull() const`, `static Hull(const std::vector<Manifold>&)`, `static Hull(const std::vector<vec3>&)`.
- Minkowski: `MinkowskiSum(const Manifold&)`, `MinkowskiDifference(const Manifold&)`.
- Level set / SDF: `static LevelSet(std::function<double(vec3)> sdf, Box bounds, double edgeLength, double level = 0, double tolerance = -1, bool canParallel = true)`.
- Smoothing and refinement: `SmoothByNormals(int normalIdx = 0)`, `Refine(int)`, `RefineToLength(double)`, `RefineToTolerance(double)`.
- Warp: `Warp(std::function<void(vec3&)>)`, `WarpBatch`.
- Extrude and revolve: `static Manifold Extrude(const Polygons& crossSection, double height, ...)` and `static Manifold Revolve(const Polygons& crossSection, ...)`.
- Simplify: `Simplify(double tolerance = 0)`. Decompose: `Decompose()`.
- Mesh I/O: `GetMeshGL(int normalIdx = -1)`, `GetMeshGL64`, constructor from `MeshGL` / `MeshGL64`.
- Offset of a solid (3D): **not present** in manifold.h `[read]`.
- Note: the JS/TS function names were **not read**. The jsapi docs page returned no names `[read, empty]`. The C++ names above are the reference; the JS names are assumed to follow them but are not verified.

**Face / origin tracking through booleans (the key question):** Yes, supported, at the mesh level.
- `originalID`: "Each Manifold that is constructed from scratch gets a unique, sequential `originalID`." Booleans preserve the source of each triangle; "each copy of a given input is tracked separately." `[read]` https://github.com/elalish/manifold/wiki/Manifold-Library
- `faceID`: "The `faceID` is a triangle index of the input mesh." Coplanar triangles that share vertex properties are grouped; "Input faceIDs will be maintained to the outputs, but if none are given, they will be filled in with" the coplanar face calculation. `[read]` https://github.com/elalish/manifold/wiki/Manifold-Library and https://manifoldcad.org/docs/html/structmanifold_1_1_mesh_g_l_p.html
- `MeshGL` fields (C++): `vertProperties`, `triVerts`, `mergeFromVert`, `mergeToVert`, `runIndex`, `runOriginalID` ("The OriginalID of the mesh this triangle run came from."), `runTransform`, `faceID`, `halfedgeTangent`. `[read]` https://manifoldcad.org/docs/html/structmanifold_1_1_mesh_g_l_p.html
- Output runs are sorted by `originalID`; `AsOriginal(int id = -1)` strips reference info and re-collapses coplanar faces. `[read]` wiki.
- Header methods: `OriginalID() const`, `TriID2FaceID() const` (labelled "just for internal testing"). `[read]` manifold.h.
- Caveat: the page says "It is up to the user to keep track of their meaning" for vertex properties. The JS names for `faceID`/`runOriginalID` were not read.

**Manifold guarantees and robustness `[read]` (wiki):**
- "This mesh Boolean algorithm guarantees manifold output, only requiring that all input is also manifold."
- Goal: "always produce ε-valid output from ε-valid input meshes" (stated as a goal, not proven).
- Uses floating point with symbolic perturbation for ties; "topology is exact, while geometry is inexact due to floating-point rounding."
- Boolean numbers given: O(n²) without broad phase, O(n log n) with BVH; degenerate removal "decreases the number of triangles ... by nearly an order of magnitude." No wall-clock benchmarks.

**Other mesh-library questions:** Offset of a solid, true SDF-offset, and per-face extrude/taper are **not verified** for any of the three.

### 2. B-rep (CAD) kernels in WebAssembly

| What it is | Licence | Form | Size | Maintained | Fit for need | Limits | Sources |
|---|---|---|---|---|---|---|---|
| opencascade.js (OpenCascade OCCT 7.x compiled to WASM with Emscripten) | LGPL-2.1 per the GitHub sidebar and npm `license` field for 0.1.x `[read]`. Exact exception text not read. A third-party notice says "LGPL-2.1-only" for 2.0.0-beta `[search]`. An older forum comment says LGPL has no WASM exception `[search]` (informal, conflicting). | WASM + JS | Full build: ~48.9 MB `.wasm` uncompressed, ~330 kB `.js`, brotli ~20% of wasm (~9.1 MB shipped compressed) `[read]` ocjs.org. Custom build: 7.1 MB JS+WASM, 2.4 MB compressed `[read]`. Flag `-sDISABLE_EXCEPTION_CATCHING=1` cuts the full build ~45% `[read]`. | npm 1.1.1 is latest `[read]`; publish date not confirmed. | Covers the full CAD operation set in principle (see table below) | Load time page estimate: ~9 s on slow 3G, <1 s on fast connections (browser estimate, not Node) `[read]`. Node run not verified. | https://ocjs.org/docs/getting-started/file-size ; https://github.com/donalffons/opencascade.js ; https://registry.npmjs.org/opencascade.js |
| replicad (code-driven CAD on top of OpenCascade) | MIT `[read]` (GitHub sidebar; registry 0.15.2 `license` field `MIT`) | JS + OCCT WASM | not verified | registry 1.2.1 `latest` `[read]`; date not confirmed | Documents fillet/chamfer and sketch `[read]` replicad.xyz. Listed API names: `EdgeFinder`, `FaceFinder`, `CornerFinder`, `atShapeExtremum`, `backMost`, `bottomMost`, `frontMost`, `leftMost`, `rightMost`, `topMost`, `combineFinderFilters`, `loft` (+`LoftConfig`), `genericSweep` (+`GenericSweepConfig`), `revolution`, `twistExtrude`, `complexExtrude`, `supportExtrude`, `extrudeFaceUntil`, `makeOffset`, `sketchFaceOffset` `[read]` replicad.xyz/docs/api. | Documented shell, draft, pattern, and Node support: **not verified**. `inPlane`, `ofType`, `parallelTo` not on the API index page. | Its `.nvmrc` exists but Node support not stated `[read]`. | https://replicad.xyz/ ; https://replicad.xyz/docs/api ; https://github.com/sgenoud/replicad ; https://registry.npmjs.org/replicad |
| occt-wasm (separate project, OCCT WASM) | LGPL-2.1-only per its README `[search]` | WASM | vendor claims ~4 MB brotli, "roughly 2x smaller than opencascade.js" `[search]` | 3.2.3 on docs.rs `[search]` | not evaluated | not read | https://docs.rs/crate/occt-wasm/3.0.1/source/README.md |

**Operation support per kernel (for the requested list):**
- **Fillet / chamfer on chosen edges:** OCCT has `BRepFilletAPI_MakeFillet`; replicad documents fillets and chamfers `[read]`. Reliability: failures are widely reported in OCCT's tracker (e.g., "There are no suitable edges for chamfer or fillet"; fillet works at 0.2 but fails at 0.5 on the same geometry; `IsDone()` returned true when failure was expected) `[search]` tracker.dev.opencascade.org / opencascade.com forum threads. No general workaround confirmed.
- **Shell / offset:** OCCT offers shell and offset; replicad exposes `makeOffset` and `sketchFaceOffset` `[read]`; shell in replicad not verified.
- **Loft through sections:** replicad `loft` + `LoftConfig` `[read]`.
- **Sweep along a path:** replicad `genericSweep` + `GenericSweepConfig` `[read]`.
- **Draft / taper:** not verified for either.
- **Patterns:** not verified.
- **Boolean robustness:** not verified in these sources; OCCT's fillet failures indicate B-rep edge cases remain fragile.
- **Stable names for faces and edges after operations:** not supported by OCCT or replicad by design. See topological naming below.
- **Tessellation with controlled deviation and per-face identity:** not verified for OCCT.js or replicad. A typical OCCT path is `BRepMesh_IncrementalMesh` with linear/angular deflection, but this was not read from a source.
- **Node.js support:** not verified for opencascade.js or replicad (browser-focused descriptions `[read]`).

**Topological naming (search snippets only, page read blocked):** FreeCAD's wiki describes a shape changing its internal name after a modelling operation: features attached to a face can break when the underlying solid changes, because the kernel computes a new B-rep rather than editing faces in place. The wiki recommends attaching sketches to datum planes, not to earlier faces, and notes that "most other CAD software has heuristics." `[search]` https://wiki.freecad.org/Topological_naming_problem (the page itself returned an access-denied challenge `[read, blocked]`).

### 3. 2D polygon libraries

| What it is | Licence | Form | Size | Maintained | Fit for need | Limits | Sources |
|---|---|---|---|---|---|---|---|
| Clipper2 (original C++ by Angus Johnson) | Boost Software License 1.0 `[search]` (headers point to boost.org) | C++ | n/a | n/a | reference | | https://angusj.com/clipper2/Docs/Overview.htm |
| clipper2-ts (TypeScript port) | BSL-1.0 `[read]` | TS, no WASM | 2,045,284 bytes unpacked `[read]` | 2.0.1-19, 2026-11-07 `[read]` | 2D offset with JoinType (Round used in example; Clipper2 enum has Square, Round, Miter, Bevel `[read]` clipper2 `common.h`, C++). Boolean. | Numbers rather than BigInt. Its exact JS join type list not read from the port. | https://registry.npmjs.org/clipper2-ts ; https://cdn.jsdelivr.net/npm/@countertype/clipper2-ts@1.5.4-3.9a869ba/README.md [search] |
| clipper2-js, clipper2-lib-js, clipper2-wasm | not verified (GitHub 404 on fetch) | JS / WASM | not verified | not verified | | | [search] only |
| ClipperLib (old JS, v6.4.2) | Boost licence `[search]` | JS | not verified | not verified | Offset with miter, square, round `[search]` | Older API | https://cdn.jsdelivr.net/npm/clipper-lib@6.4.2/README.md |

The C++ `CrossSection::Offset(double delta, JoinType jt = JoinType::Round, double miter_limit = 2.0, int circularSegments = 0)` is also in Manifold's `cross_section.h` `[read]`, which provides 2D offset plus `Boolean`, `Hull`, `Warp`, `Simplify`, `Square`, `Circle`. Manifold's 2D offset therefore covers the same join types without a separate library.

### 4. Code-driven CAD: feature history and face selection

- **CadQuery selectors** `[read]` https://cadquery.readthedocs.io/en/latest/selectors.html
  - Direction min/max: `>X`, `<X`, `>Y`, `>Z` (farthest in that direction).
  - Direction aligned: `+Z`, `-X` (faces/edges aligned with a direction).
  - Parallel: `|Z`. Perpendicular: `#Z`.
  - Type: `%Plane`, `%Line`. (Other types not listed on the page.)
  - Combinators: `and`, `or`, `not`, `exc[ept]`. Example: `"not(<X or >X or <Y or >Y)"`, `"|Z and >Y"`.
  - Custom vector: `">(-1, 1, 0)"`.
  - Chained feature history: `.faces(">Z").shell(-0.2).faces(">Z").edges("not(<X or >X or <Y or >Y)").chamfer(0.1)`.
  - Caveats: selectors are evaluated at the face centre of mass if the face is not planar; non-linear edges are never returned by edge filters except `%` and `>>`.
  - Also documented: `NearestToPointSelector`, `BoxSelector`, `ParallelDirSelector` (class names only in search results; not read in detail).
- **replicad finders** `[read]` replicad.xyz/docs/api: `FaceFinder`, `EdgeFinder`, `CornerFinder`, `atShapeExtremum`, `topMost`, `bottomMost`, `frontMost`, `backMost`, `leftMost`, `rightMost`, `combineFinderFilters`. Filter-function style; `inPlane`, `ofType`, `parallelTo` are **not** on that page and not verified.
- **Feature history:** neither CadQuery nor replicad page read describes a persisted parametric feature tree; both are chained-call builders. The FreeCAD wiki's feature-history issue (see section 2) is the main evidence for why names break in history-based models.
- **Two-to-three tool summary:**
  - CadQuery: query strings over direction, type and combinators, applied at selection time, relying on geometry, not names.
  - replicad: predicate-based finders (`*Most` extrema plus filter combinators), also geometry-based.
  - FreeCAD: topological names (Face6) that are not stable across edits; the wiki's advice is to avoid face-attached sketches `[search]`.

### 5. Known weaknesses

- **Mesh booleans:** Manifold guarantees manifold output only if input is manifold (wiki `[read]`). Floating-point edge cases are handled by symbolic perturbation rather than exact arithmetic. three-bvh-csg says results "may not be fully two-manifold due to numerical precision and corner cases" and lists open triangle-splitting and triangulation issues `[read]`. Workaround in these sources: use a robust kernel (the three-bvh-csg author points to Manifold for "more robust numerical solutions") `[read]`.
- **B-rep fillets:** OCCT fillet failures are reported for small edges, radii near the feature size, and equivalent-but-not-equal input shapes; `IsDone()` is not always reliable `[search]` tracker entries. Common workaround reports (not confirmed as fixes): catch `Standard_Failure`, vary the radius, fillet edges one at a time, rebuild the input `[search]` (inference from reports).
- **Topological naming:** named faces and edges change after feature edits; the kernel recomputes the B-rep rather than editing in place `[search]`. Common practice: reference geometry via datum planes or geometric queries rather than names `[search]`.
- **Exact vs. float:** exact-arithmetic booleans are slow and still fail on edge cases; Manifold argues floating point with perturbation is the practical choice `[read]` wiki.

## What this means for the design

1. **Booleans and per-face provenance: Manifold is the only candidate covering both.** Its `faceID` and `originalID` / `runOriginalID` let the toolset tag each output triangle with the input face it came from, which supports material/panel colour blocking after cuts. This is a C++ API read; confirm the JS names with the jsapi docs before relying on them.
2. **Use three-bvh-csg or JSCAD only as fallbacks.** They lack per-face origin and manifold guarantees. Their group-based material output is coarser.
3. **Keep OpenCascade out of the default path.** The full wasm is ~49 MB; a custom build is 7.1 MB JS+WASM. Its benefit (fillets, lofts, sweeps on true B-rep) is real, but the fillet failure reports and topological naming issues mean it needs its own tests on every kind of edge before the team commits to it.
4. **Plan selectors on the mesh side.** Neither Manifold nor the JS libraries provide string selectors. The CadQuery design (direction, parallel, perpendicular, type, combinators) is a reference for a small query language over triangles/faces tagged by `faceID`. Stable names must be the toolset's own IDs (from Manifold's `originalID`/`faceID`), not kernel-assigned names.
5. **2D offsets for panels and outlines:** Manifold's `CrossSection.Offset` covers the join types (Round, Square, Miter, Bevel) already, so clipper2-ts is only needed if Manifold is not used.
6. **Smooth and facet look:** Manifold's `SmoothByNormals`/`Refine` and `LevelSet` are usable for curved surfaces, but "large irregular flat-shaded facets" would be a post-process over the refined mesh; no source in this research covers faceting.
7. **Offset of a solid, draft, pattern, and tessellation with per-face identity in OCCT:** not verified; do not design around them without a test.

## Not verified / open

- Manifold JS API names (`Manifold.hull`, `minkowskiSum`, `levelSet`, `smooth`, `warp`, `faceID`, `runOriginalID`): only C++ names were read; the jsapi docs page returned no names.
- Manifold speed numbers: no wall-clock benchmarks found on the README or wiki.
- Manifold 2D to 3D `Extrude` / `Revolve` signatures in JS: C++ only.
- JSCAD, three-bvh-csg: exact latest version and date (pages do not show them); package sizes not fetched.
- OpenCascade.js: exact LGPL-2.1 exception text (the sidebar says LGPL-2.1; the comment that LGPL has no WASM exception conflicts `[search]`); latest release date; Node.js load time and Node support; tessellation options.
- replicad: MIT licence confirmed (sidebar/registry); fillet, shell, draft, pattern, Node support and `inPlane` / `ofType` / `parallelTo` names not verified.
- Topological naming: the FreeCAD wiki page was blocked (access challenge), so the content above is from search snippets only.
- OCCT fillet failure workarounds: only inferred from bug reports; no confirmed fix found.
- Clipper2 ports: join-type list of clipper2-ts's JS API not read; clipper2-js and clipper2-wasm licences not read (GitHub 404 on the repo URL tried).
- Mesh boolean failure modes in Manifold itself (beyond the input-must-be-manifold requirement): not found.
- Budget spent (about 40 calls); the items above were not pursued further.

## Sources

Read (fetched):
- https://registry.npmjs.org/manifold-3d
- https://github.com/elalish/manifold
- https://raw.githubusercontent.com/elalish/manifold/master/include/manifold/manifold.h
- https://raw.githubusercontent.com/elalish/manifold/master/include/manifold/common.h
- https://raw.githubusercontent.com/elalish/manifold/master/include/manifold/cross_section.h
- https://github.com/elalish/manifold/wiki/Manifold-Library
- https://manifoldcad.org/docs/html/structmanifold_1_1_mesh_g_l_p.html
- https://manifoldcad.org/jsdocs/documents/Get_Started.html (no API names)
- https://manifoldcad.org/docs/jsapi/ (no API names)
- https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/README.md (no API names)
- https://raw.githubusercontent.com/elalish/manifold/master/bindings/wasm/README.md (404 / no names)
- https://github.com/gkjohnson/three-bvh-csg
- https://github.com/jscad/OpenJSCAD.org/tree/master/packages/modeling
- https://ocjs.org/docs/getting-started/file-size
- https://github.com/donalffons/opencascade.js
- https://registry.npmjs.org/opencascade.js
- https://registry.npmjs.org/replicad
- https://replicad.xyz/
- https://replicad.xyz/docs/api
- https://github.com/sgenoud/replicad
- https://cadquery.readthedocs.io/en/latest/selectors.html
- https://registry.npmjs.org/clipper2-ts

Search snippets only (`[search]`):
- https://docs.rs/crate/occt-wasm/3.0.1/source/README.md
- https://wiki.freecad.org/Topological_naming_problem (fetch blocked)
- https://tracker.dev.opencascade.org/view.php?id=26778 and related OCCT tracker entries
- https://www.opencascade.com/content/brepfilletapimakefillet-crash-occt-740
- https://angusj.com/clipper2/Docs/Overview.htm
- https://cdn.jsdelivr.net/npm/clipper-lib@6.4.2/README.md
- https://cdn.jsdelivr.net/npm/@countertype/clipper2-ts@1.5.4-3.9a869ba/README.md
- https://gh.hhj520.top/countertype/clipper2-ts (mirror, not read)
