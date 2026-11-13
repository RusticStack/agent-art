# Mesh processing libraries usable from Node.js

Tags: `[read]` = the cited page was fetched and its text states the claim. `[search]` = seen only in a search snippet. "not verified" = could not confirm from a source.
npmjs.com returned HTTP 403 to every fetch; npm metadata below comes from the jsDelivr copy of each `package.json` `[read]`. Blender manual and the Garland-Heckbert paper could not be read (see Not verified).

## Answer in short

- Simplification: `meshoptimizer` 1.3.0 (MIT) ships a JS/WASM build with `simplify`, `simplifyWithAttributes`, `simplifySloppy`, a per-vertex lock array, a `LockBorder` flag, attribute weights and absolute/relative error modes. It has no named "planar" or "hard edge" mode; those must be built from locks, split vertices and attribute weights.
- Planar vs collapse decimation (what general editors do) could not be verified from a primary source. Blender's manual page would not load.
- Level of detail and meshlets: `meshoptimizer` JS exposes `buildMeshlets`, `buildMeshletsFlex`, `buildMeshletsSpatial`, `computeClusterBounds` `[read]`. No other JS/WASM LOD library was found.
- UV unwrap: `xatlas-wasm` 0.2.0 (MIT) is a WASM build of xatlas `[read]`. `watlas` 1.0.1 (MIT) is another. xatlas's README documents no hard-edge or chart-boundary option `[read]`, so hard-edge-respecting charts must be enforced by splitting vertices before unwrapping (our own step, not verified as xatlas behaviour).
- Spatial queries: `three-mesh-bvh` 0.9.18 (MIT) needs `three` >= 0.159 as a peer `[read]`. Its README documents no Node.js usage and no `closestPointToPoint` signature `[read]`. A CPU AO/curvature bake in Node is feasible with it only if `three` is loaded in Node; not verified.
- Remeshing: no JS/WASM isotropic or quad remesher was found. `@meshinspector/meshlib` 3.2.0-3 is a WASM geometry SDK for Node >= 18 `[read]`, with a `remesh` function listed only in a search snippet `[search]`. `manifold-3d` 3.5.5 (Apache-2.0) is WASM CSG `[read]`. `isosurface` 1.0.0 (MIT) gives surface nets and marching cubes but was last updated in 2014 `[search]`.
- glTF: `@gltf-transform/core` 4.5.1 (MIT) runs in Node and the Web `[read]`. It has the transforms weld, dedup, flatten, simplify, unwrap, meshopt, draco, prune, textureCompress and others `[read]`. `gltf-validator` 2.0.0-dev.3.10 (Apache-2.0) is a Dart-to-JS validator `[read]`.
- glTF extensions usable for the target look are ratified: `KHR_materials_emissive_strength`, `KHR_materials_transmission` (thin surfaces only, no refraction) and `KHR_texture_transform` `[read]`.
- Flat shading in glTF: when NORMAL is absent the spec says the primitive has "implicit flat normals" `[read]`. This allows faceted parts with no normals and no vertex split. Whether any game uses extra tricks was not verified.

## Findings

### 1. Simplification / decimation

**meshoptimizer (JS/WASM)** `[read]` from https://unpkg.com/meshoptimizer/README.md and https://raw.githubusercontent.com/zeux/meshoptimizer/master/js/README.md

| Item | Value |
|---|---|
| What | C/C++ library with a JS/WASM interface (npm `meshoptimizer`) |
| Licence | MIT `[read]` https://github.com/zeux/meshoptimizer |
| Form | JS/WASM. README: "JavaScript/WebAssembly modules"; `ready` promise must resolve before calls `[read]` |
| npm version | 1.3.0 `[read]` https://cdn.jsdelivr.net/npm/meshoptimizer/package.json |
| Maintained | No release date found in readable sources. Not verified |

Exposed simplifier functions `[read]`:
- `simplify(indices, vertex_positions, vertex_positions_stride, target_index_count, target_error, flags?) -> [Uint32Array, number]`
- `simplifyWithAttributes(indices, vertex_positions, vertex_positions_stride, vertex_attributes, vertex_attributes_stride, attribute_weights, vertex_lock, target_index_count, target_error, flags?) -> [Uint32Array, number]`
- `simplifyWithUpdate(...)` (same arguments as `simplifyWithAttributes`; updates buffers in place; returns `[number, number]`)
- `simplifySloppy(indices, vertex_positions, vertex_positions_stride, vertex_lock, target_index_count, target_error)`; the docs say it "ignores attribute seams and borders", so it simplifies further with lower quality
- `simplifyPrune(indices, vertex_positions, vertex_positions_stride, target_error)`: removes isolated components
- `simplifyPoints`, `getScale`, `compactMesh`

Flags (string literals) `[read]`:
- `'LockBorder'`: "locks the vertices that lie on the topological border of the mesh in place"
- `'ErrorAbsolute'`: switches input limit and returned error from relative to absolute units
- `'Sparse'`, `'Prune'`, `'Regularize'` / `'RegularizeLight'` ("more regular triangle sizes and shapes ... at some cost to geometric quality")
- `'Permissive'`: "allows collapses across attribute discontinuities, except for vertices that are tagged with `2` via `vertex_lock`"

Locks and weights `[read]`:
- `vertex_lock`: Uint8Array, "where `1` means that the vertex is locked and `0` means that it is free to move"; `null` means no locking. In permissive mode `2` "can be used to protect seams while allowing vertices to collapse along them".
- `attribute_weights`: "a weight around 1.0 is usually appropriate" for normalised attributes; unnormalised attributes need the weight divided by their scale.
- Return value: "the new index buffer as well as the resulting appearance error". Target error is "an approximate measure of the deviation from the original mesh", relative to mesh extent by default.

Border and hard-edge handling, derived from the above: the simplifier has no hard-edge flag. A hard edge is protected by (a) splitting the vertex so the attribute seam exists and keeping it in the attribute stream, with a high normal weight, or (b) locking its vertices via `vertex_lock`. Sloppy mode ignores seams, so it must not be used where edges must stay. The README does not say how the attribute error is measured beyond the weights.

**Other JS/WASM quadric decimators**: none verified. `@meshinspector/meshlib` lists decimation on its site (see Remeshing) `[search]`; its JS API page did not name a decimate function `[read]`.

**Planar vs collapse decimation (what general editors do)**
- Blender Decimate modifier: modes Collapse, Un-Subdivide, Planar (Dissolve). Snippets say Collapse "merges vertices together progressively, taking the shape of the mesh into account" and Planar "reduces details on forms comprised of mainly flat surfaces" `[search]` https://docs.blender.org/manual/nl/4.5/modeling/modifiers/generate/decimate.html (search snippet only).
- Planar Angle Limit: the manual snippet and the API snippet disagree on whether faces are dissolved above or below the angle `[search]` https://docs.blender.org/api/4.3/bpy.types.DecimateModifier.html. Not resolved. Blender manual and API pages were fetched but truncated before the relevant section, so their text is not read.
- Collapse algorithm: the Garland-Heckbert quadric error metric is the usual basis. The PDF https://www.cs.cmu.edu/~garland/Papers/quadrics.pdf could not be read (binary returned). Quadric details are not verified here.
- Planar decimation as an algorithm (merge adjacent faces whose normals are within an angle, then re-triangulate the merged region) is not described in any source read. Not verified.

### 2. Level of detail and meshlets / clusters

`meshoptimizer` JS `[read]`:
- `buildMeshlets(indices, vertex_positions, vertex_positions_stride, max_vertices, max_triangles, cone_weight?)`; limits "max_vertices must not be greater than 256 and max_triangles must not be greater than 512"
- `buildMeshletsFlex(... min_triangles, max_triangles, cone_weight?, split_factor?)`
- `buildMeshletsSpatial(... min_triangles, max_triangles, fill_weight?)`
- `extractMeshlet`, `computeMeshletBounds`, `computeClusterBounds`, `computeSphereBounds`

Discrete LOD chains are not provided by the JS README; the simplifier functions above can produce LOD levels by calling with increasing `target_error`. Other JS/WASM LOD libraries: not found in search. glTF-Transform `simplify` (below) is the pipeline entry point.

### 3. UV unwrapping

| Package | Licence | Form | Version | Source |
|---|---|---|---|---|
| `xatlas-wasm` | MIT | WASM. "xatlas UV atlas generation library compiled to WebAssembly" | 0.2.0 | `[read]` https://cdn.jsdelivr.net/npm/xatlas-wasm/package.json |
| `watlas` | MIT | WASM wrapper, `main: dist/watlas.js` | 1.0.1 | `[read]` https://cdn.jsdelivr.net/npm/watlas/package.json |
| `xatlasjs`, `xatlas-three`, `xatlasjs-esm`, `uv-map-xatlas` | not read | JS wrappers (search snippets) | 0.2.0 / 0.2.0 / 0.1.3 / 0.0.2 | `[search]` https://npmjs.com/package/xatlas-three and https://cdn.jsdelivr.net/npm/uv-map-xatlas@0.0.2/README.md |
| xatlas C++ (upstream) | MIT `[read]` | C++ source; WASM builds above | not verified | https://raw.githubusercontent.com/jpcy/xatlas/master/README.md |

Maintenance: no release dates were readable. Not verified for any package. The search snippet for `xatlas.js` notes that the WASM file must be served from the root or a `locateFile` hook is needed `[search]`.

xatlas options `[read]` (upstream README): "meshes are segmented into charts, which are parameterized and packed into an atlas"; packing can be tuned by calling `PackCharts` again with "unit to texel scale and resolution". The README documents no hard-edge, chart-normal-deviation, texel-stretch or padding option, and no statement on whether charts split at hard edges. Not verified.

Quality on hard-surface models: not verified (no benchmark read). Expected behaviour from the library design: it creates seams from its own segmentation. To keep chart boundaries on hard edges, the mesh should be pre-split at those edges (vertex duplication) before unwrapping, and the result checked. That pre-split step is our code, not a documented xatlas feature.

glTF-Transform also has an `unwrap` transform `[read]` (see section 6); the simplifier/unwrapper it wraps is not verified.

### 4. Spatial queries for baking and projection

**three-mesh-bvh** `[read]` https://raw.githubusercontent.com/gkjohnson/three-mesh-bvh/master/README.md, https://cdn.jsdelivr.net/npm/three-mesh-bvh/package.json, https://raw.githubusercontent.com/gkjohnson/three-mesh-bvh/master/LICENSE

| Item | Value |
|---|---|
| Licence | MIT, "Copyright (c) 2018 Garrett Johnson" |
| Version | 0.9.18 |
| Peer dependency | `three` >= 0.159.0 |
| API in README | `new MeshBVH(geometry)`, `bvh.raycastFirst(ray)`, `bvh.intersectsSphere(sphere)`; "Each BVH type implements a core API including shapecast & raycastObject3D". Full API at docs site, not read |
| Frame | "all shapes and geometry are expected to be specified in the local frame of the BVH"; results "are returned in local space" |
| Browser/DOM/WebGL | README does not state. Examples import `three` and use `THREE.Raycaster`. Not verified |
| Node.js | No Node text in README. Not verified |
| Workers | "requires support for SharedArrayBuffer" for the parallel build |

`closestPointToPoint` is not documented in the read README; the docs site was not read. Not verified.

Alternative: `@meshinspector/meshlib` exposes `ml.findProjection(point, mesh)` returning `{ valid, distSq }` `[read]` https://meshlib.io/documentation/MeshLibJsSetupGuide.html. Its semantics for signed distance are not stated. No other Node-usable spatial library was searched.

Baking AO and curvature on CPU (what is needed): a BVH of the high-poly mesh (three-mesh-bvh or meshlib), per-texel ray casts in a hemisphere (AO) or local neighbourhood sampling of normals/positions (curvature), and a UV-to-surface mapping from the atlas. No ready Node-only baker was found. Not verified.

### 5. Re-meshing

| Library | Licence | Form | Size / version | What it does for us | Source |
|---|---|---|---|---|---|
| `@meshinspector/meshlib` | "SEE LICENSE IN LICENSE" `[read]` | WASM ("compiled to WebAssembly (single-threaded)"); Node >= 18 `[read]` | 3.2.0-3 `[read]` | Geometry SDK: runs in Node and browser `[read]`; manual memory (`.delete()` or `using`) `[read]`; a `remesh` function "splits too long and eliminates too short edges" `[search]` only; the setup guide read did not list remesh or decimate `[read]`. Booleans, repair, decimation claimed on site `[search]` | https://cdn.jsdelivr.net/npm/@meshinspector/meshlib/package.json; https://meshlib.io/documentation/MeshLibJsSetupGuide.html |
| `manifold-3d` | Apache-2.0 `[read]` | WASM; Node CLI example `[search]` | 3.5.5 `[read]` | CSG robustness; "level set function for evaluating signed-distance functions" `[search]`; manual free of WASM objects | https://cdn.jsdelivr.net/npm/manifold-3d/package.json |
| `isosurface` | MIT `[read]` | Pure JS `[search]` | 1.0.0 `[read]` | surface nets, marching cubes, marching tetrahedra `[search]`; last update 29 Apr 2014 `[search]` | https://cdn.jsdelivr.net/npm/isosurface/package.json |
| `surface-nets`, `marching-cubes-fast`, `sdfjs` | not read | JS (search) | not verified | SDF/ndarray surface nets; sparse marching cubes from an SDF (last release over a year old per registry snippet); SDF modeller with surface nets | `[search]` https://classic.yarnpkg.com/en/package/surface-nets ; https://socket.dev/npm/package/marching-cubes-fast |
| Rust `remesh` 0.0.5 | not read | Rust crate, experimental; no WASM target found | 0.0.5 | isotropic remeshing; would need a WASM build | `[search]` https://docs.rs/crate/remesh/latest/source/src/isotropic_remesh/ |
| Rust `quadrs` 1.0.0 | not read | Rust; experimental quad remeshing based on Instant Meshes | 1.0.0 | quad remeshing; no WASM found | `[search]` https://github.com/vidstige/quadrs |

Isotropic remeshing, voxel remeshing and quad remeshing as JS/WASM: no ready library found. libigl and VCGlib have C++ sources; a WASM build would be our own work (not verified). `@goodtools/meshrepair` is a WASM STL repair package (VCGlib), repair only `[search]`.

Voxel-based watertight remeshing is available in Python/Blender tooling only `[search]`; not usable in Node.

### 6. glTF tooling in JS

**@gltf-transform/core 4.5.1** (MIT, "glTF 2.0 SDK for JavaScript and TypeScript, on Web and Node.js") `[read]` https://cdn.jsdelivr.net/npm/@gltf-transform/core/package.json, https://raw.githubusercontent.com/donmccurdy/glTF-Transform/main/README.md

Transforms (applied with `Document.transform`) `[read]` https://gltf-transform.dev/functions:
center, dedup, dequantize, draco, flatten, instance, join, meshopt, metalRough, normals, palette, partition, prune, quantize, reorder, resample, sequence, simplify, sparse, tangents, textureCompress, uninstance, unlit, unpartition, unweld, unwrap, vertexColorSpace, weld.

Functions `[read]`: `compressTexture`, `getBounds`, `joinPrimitives`, `unwrapPrimitives`, `weldPrimitive`, `compactPrimitive`, `transformMesh`, `inspect`, and others.

One-line descriptions `[read]` (from the README): `resample` "Losslessly resample animation frames."; `prune` "Remove unused nodes, textures, or other data."; `dedup` "Remove duplicate vertex or texture data, if any."; `draco` "Compress mesh geometry with Draco."; `textureCompress` "Convert textures to WebP (Requires glTF Transform v3 and Node.js)."; CLI `meshopt` "compresses geometry, morph targets, and keyframe animation"; CLI `resize` "Resize textures."; CLI `uastc / etc1s` "Compress textures with KTX2 + Basis Universal codecs".

Not verified: what `simplify`, `weld`, `flatten` and `unwrap` do internally and their option names (per-function pages returned 404 or were not read). The `meshopt` transform's codec package dependency: not verified.

**Extensions**: the glTF-Transform extensions README did not list the classes `[read, no content]`; the extension names in section below are from the Khronos specs.

**gltf-validator** 2.0.0-dev.3.10, Apache-2.0, "Library for validating glTF 2.0 assets, compiled from Dart to JS" `[read]` https://cdn.jsdelivr.net/npm/gltf-validator/package.json. The repo README gives no API or Node example `[read]` https://raw.githubusercontent.com/KhronosGroup/glTF-Validator/main/README.md. The `validateBytes`/`validateString` names come from the search index only; not verified. The version string is a dev pre-release.

**Extensions for the target look** (Khronos specs, read from GitHub):
- `KHR_materials_emissive_strength`: ratified `[read]`. `emissiveStrength` is a multiplier, default 1.0; colour = `emissiveFactor * emissiveTexture * emissiveStrength` `[read]`. Must not be used with `KHR_materials_unlit` `[read]`. https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_materials_emissive_strength/README.md
- `KHR_materials_transmission`: ratified `[read]`. `transmissionFactor` (default 0.0) and `transmissionTexture` (R channel). The spec says it is for thin surfaces: "we will ignore macroscopic refraction". So thick glass refraction needs another extension (`KHR_materials_volume`, not read). https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_materials_transmission/README.md
- `KHR_texture_transform`: ratified `[read]`. `offset` (default [0,0]), `rotation` (radians, counter-clockwise), `scale` (default [1,1]), `texCoord` override. The spec recommends exporting a pre-transform UV set as a fallback for engines without the extension. https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_texture_transform/README.md
- Multi-material, skinned and morph-target export: core glTF 2.0 features; no library-specific detail verified here.

### 7. Flat-shaded (faceted) look in glTF

- Spec `[read]` https://raw.githubusercontent.com/KhronosGroup/glTF/main/specification/2.0/Specification.adoc: "When normals are not specified, the mesh primitive has implicit flat normals." and "Flat normals mean that there is only one normal vector value per each rendered triangle."
- Consequence (derived from the spec sentence, not a stated example): a primitive with no NORMAL attribute renders faceted without per-vertex normals. Faceted parts can therefore share vertices via indices and avoid splitting, provided they are in their own primitive (a primitive cannot mix normal and no-normal vertices).
- Cost if split (derived arithmetic): unindexed or fully split triangles store 3 vertices per triangle. For a closed triangle mesh, welded vertex count is about half the face count (Euler: V - E + F = 2 with E = 3F/2), so full splitting multiplies vertex count by about 6 over a welded mesh.
- Low-poly game tricks (other than implicit flat normals): not verified; no source read.
- Does the glTF validator or glTF-Transform `weld` respect the no-normal primitive? Not verified.

## What this means for the design

- Simplification with hard-edge protection: use `meshoptimizer` `simplifyWithAttributes` (not `simplifySloppy`) and lock border and hard-edge vertices with `vertex_lock`, or give the normal attribute a high weight. Flags `LockBorder` and `ErrorAbsolute` are available (Findings 1).
- A "planar" decimation pass for flat panels is not in meshoptimizer. It must be written in our code: merge coplanar face regions by normal angle, then re-triangulate. Editor behaviour to copy is not verified (Findings 1).
- Vertex count for faceted surfaces: store faceted parts without NORMAL in their own primitive (implicit flat normals) to avoid the roughly 6x split cost (Findings 7).
- UVs: `xatlas-wasm` (MIT) is a usable option. Pre-split the mesh at hard edges and run an unwrap check; xatlas does not document hard-edge charts (Findings 3).
- AO and curvature bake: need a BVH. `three-mesh-bvh` requires `three` in Node; test that before depending on it (Findings 4).
- No Node library for isotropic, quad or voxel remeshing was found. `@meshinspector/meshlib` (WASM, Node >= 18) is the only general geometry SDK found with remesh; its licence is unclear ("SEE LICENSE IN LICENSE") and needs reading before use (Findings 5).
- Pipeline: `@gltf-transform/core` (MIT) runs in Node and provides weld, dedup, prune, meshopt, draco, textureCompress; use `gltf-validator` (Apache-2.0) as a final check (Findings 6).
- Materials: `KHR_materials_emissive_strength` is safe for glowing strips (not with unlit). `KHR_materials_transmission` is not a thick-glass solution; canopies with real refraction need `KHR_materials_volume` (not verified) (Findings 6).

## Not verified / open

- Blender Decimate algorithm details and the angle-limit direction conflict: manual and API pages were fetched but truncated before the relevant sections. Snippets disagree `[search]`.
- Garland-Heckbert paper: PDF returned as binary, not read.
- Planar (coplanar-merge) decimation algorithm in any editor: no primary source read.
- Maintenance and release dates: npmjs.com returned 403, so only versions from jsDelivr are known. No release dates were confirmed for meshoptimizer, xatlas, three-mesh-bvh or gltf-transform.
- `meshoptimizer` quality numbers and speed: not benchmarked.
- xatlas hard-edge charts, packing quality on hard-surface models: not verified.
- `three-mesh-bvh` in Node.js, its `closestPointToPoint` signature and browser requirements: not verified (docs site not read).
- `@meshinspector/meshlib` licence, JS decimation and remesh signatures, voxel support in JS: not verified.
- `isosurface` and other SDF extractors: source README not read; last update from search snippet.
- glTF-Transform `simplify`, `weld`, `flatten` and `unwrap` options and underlying algorithms: function pages not readable.
- `KHR_materials_volume` (refraction for thick glass): not read.
- `gltf-validator` JS API: not read; only package.json.
- Low-poly-specific glTF tricks beyond implicit flat normals: not searched in depth.
- Alternatives for quad remeshing and CPU AO bakers in JS/WASM: not found in searches; not exhaustive.
- Budget used: about 45 tool calls (searches plus fetches), slightly over the 40 guideline, to chase the npm and spec pages.

## Sources

Read (fetched, page text used):
- https://github.com/zeux/meshoptimizer
- https://unpkg.com/meshoptimizer/README.md
- https://raw.githubusercontent.com/zeux/meshoptimizer/master/js/README.md
- https://cdn.jsdelivr.net/npm/meshoptimizer/package.json
- https://raw.githubusercontent.com/jpcy/xatlas/master/README.md
- https://cdn.jsdelivr.net/npm/xatlas-wasm/package.json
- https://cdn.jsdelivr.net/npm/watlas/package.json
- https://raw.githubusercontent.com/gkjohnson/three-mesh-bvh/master/README.md
- https://raw.githubusercontent.com/gkjohnson/three-mesh-bvh/master/LICENSE
- https://cdn.jsdelivr.net/npm/three-mesh-bvh/package.json
- https://cdn.jsdelivr.net/npm/@meshinspector/meshlib/package.json
- https://meshlib.io/documentation/MeshLibJsSetupGuide.html
- https://cdn.jsdelivr.net/npm/manifold-3d/package.json
- https://cdn.jsdelivr.net/npm/isosurface/package.json
- https://cdn.jsdelivr.net/npm/@gltf-transform/core/package.json
- https://raw.githubusercontent.com/donmccurdy/glTF-Transform/main/README.md
- https://gltf-transform.dev/functions
- https://cdn.jsdelivr.net/npm/gltf-validator/package.json
- https://raw.githubusercontent.com/KhronosGroup/glTF-Validator/main/README.md
- https://raw.githubusercontent.com/KhronosGroup/glTF/main/specification/2.0/Specification.adoc
- https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_materials_emissive_strength/README.md
- https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_materials_transmission/README.md
- https://raw.githubusercontent.com/KhronosGroup/glTF/main/extensions/2.0/Khronos/KHR_texture_transform/README.md

Seen in search results or attempted without readable content (not read, not relied on for claims marked [read]):
- https://docs.blender.org/manual/nl/4.5/modeling/modifiers/generate/decimate.html (search snippet)
- https://docs.blender.org/api/4.3/bpy.types.DecimateModifier.html (search snippet)
- https://docs.blender.org/manual/en/4.2/modeling/modifiers/generate/decimate.html (truncated)
- https://docs.blender.org/api/4.2/bpy.types.DecimateModifier.html (truncated)
- https://www.cs.cmu.edu/~garland/Papers/quadrics.pdf (binary, unreadable)
- https://cdn.jsdelivr.net/npm/uv-map-xatlas@0.0.2/README.md (search snippet)
- https://npmjs.com/package/xatlas-three (search snippet; npm 403)
- https://classic.yarnpkg.com/en/package/surface-nets (search snippet)
- https://socket.dev/npm/package/marching-cubes-fast (search snippet)
- https://docs.rs/crate/remesh/latest/source/src/isotropic_remesh/ (search snippet)
- https://github.com/vidstige/quadrs (search snippet)
- https://www.npmjs.com/package/gltf-validator, https://www.npmjs.com/package/manifold-3d, https://www.npmjs.com/package/@meshinspector/meshlib, https://www.npmjs.com/package/isosurface (HTTP 403)
- https://gltf-transform.dev/modules/transforms/functions/simplify (HTTP 404)
- https://docs.gltf-transform.dev/ (HTTP 404)
- https://raw.githubusercontent.com/donmccurdy/glTF-Transform/main/packages/extensions/README.md and .../packages/functions/README.md (no function list in text returned)
