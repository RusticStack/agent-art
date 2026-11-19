# Technology: what the 3D toolset is built on

Part of the 3D toolset replan. Written 2026-11-13 by the orchestrator after eight web-research reports (`research/`) and after testing the main candidates by hand in a scratch folder (`C:\dev-overflow\claude-tmp\replan\trial-kernel\`). Where a line says "tested", I ran it on this machine and read the output or opened the picture. Where it says "not tested", nobody has.

## 1. The rule that decides everything here

Owner, 2026-11-13: reaching the targets comes first; speed, size, number of dependencies and number of languages come later or never. A step that takes eleven seconds, a 300 MB runtime, a program in another language running beside the server, a model that needs a graphics card or a remote server: all accepted when they buy fidelity.

So a technology is chosen by one question: does it get the asset closer to the owner's pictures. The earlier rule "zero runtime dependencies" is withdrawn for the 3D profile. The 2D tools keep their light install because the 3D parts are installed only when the 3D profile is used (section 7).

Second rule, added by the owner the same day: everything is inside our MCP. No separate application has to be installed by the user (no 3D editor running beside us), and the tools are our own. Libraries, native code and model files are fine when our own install brings them; a job no library covers is implemented by us. So the headless 3D editor that the first version of this document used as a finishing helper is removed, and its jobs (skin weights, weight transfer, shrink-fit, bakes) are our own implementations (section 5a).

Third rule: use what the craft already has. Hard-surface artists reach this look with a CAD-style kernel or with cutters and bevels; character artists start from a base mesh, not from a sphere; texture artists use baked masks and layers. Before any package writes an algorithm, it checks whether a proven library or program already does the job. The old line wrote its own boolean, its own chamfer, its own outline tracer, its own figure, and each was the weak point.

## 2. Services and backends

The core (`architecture.md` section 4) is a set of services. Each service has one interface and one or more backends behind it. Tools call services; no tool calls a backend. This is what keeps many technologies from becoming the old mix of builders.

| Service | Backend chosen | State | Fallback / addition |
|---|---|---|---|
| Solid modelling, exact (sketch, extrude, revolve, loft, sweep, cut, chamfer, fillet, shell, draft) | OpenCascade through `replicad` (WebAssembly, in process) | tested, works in Node | per-edge fallback in the mesh kernel |
| Solid modelling, mesh (boolean between any closed meshes, face origin, hull, level set from a distance field, slice, project, ray cast, curvature) | `manifold-3d` (WebAssembly, in process) | tested | none needed |
| Simplify, facet budget, levels of detail | `meshoptimizer` (WebAssembly) | tested for simplify | our own planar merge (join neighbouring faces within an angle) where a cleaner flat is wanted |
| UV unwrap | `xatlas` (WebAssembly build) | not tested | our own chart cutting along hard edges, then packing |
| Finishing work on meshes (automatic skin weights, weight transfer, shrink-fit, voxel re-mesh, bakes of occlusion and curvature, projection of an image onto a texture) | our own implementation in the core, on a ray-casting library and the mesh kernel (section 5a) | to be built; each is a known method | none: no outside program |
| Reading references (cut-out, part masks, depth and normals, camera, a rough 3D scaffold, clean views drawn from a perspective picture) | models run inside the MCP through a model runtime for Node (ONNX), fetched by our own setup: promptable segmentation, matting, depth and normal estimation; heavier ones (image-to-3D, image editing) where an export exists and the machine can run it | one piece tested (segmentation in Node); the rest not tested | classical image tools; the agent's own tracing |
| Rendering for the look sheet | the Rust CPU renderer `native/render` (OPT18 section B; the headless Chromium page with three.js was removed in B6c) | exists | none needed |
| glTF reading, writing, checking | our exporter + `gltf-transform` + the official validator | not tested together | none needed |
| Human bases | our own two base bodies (male, female) in the target look, made once by us; open CC0 human data is the source we shape them from and is not shipped | licence of the source read; files not yet inspected | CC0 rigged characters as an alternative source |

## 3. What I tested, and what it showed

Scratch folder, not product code. Machine: 24-thread desktop processor, 48 GB memory, an AMD graphics card with 16 GB.

### 3.1 Mesh solid library (`manifold-3d` 3.5.5, Apache-2.0, 2.8 MB)

- Loads in 8 ms.
- A weapon-receiver test body with 41 cuts (12 through slots, 16 blind holes, 12 vents, 1 recessed panel made from an inset outline): 16 ms, closed solid, genus as expected.
- Face origin: every triangle of the result belongs to a run that names the solid it came from. All 42 inputs (body and 41 cutters) were found again by id in the result. This is the missing thing the old line never had: after a cut, the walls and floor of each pocket are known as "made by that cut", so region names survive.
- A smooth organic body from a distance field (three blended capsules): 79 ms, 19,452 triangles, closed. Simplified to 600 triangles in 10 ms: still a closed solid. A hard box cut into that faceted body afterwards: works, and the cut faces are named.
- It also has: outline offset with join types (for inset panels), slice at a height and projected silhouette as outlines (for comparing against a traced reference), ray cast, minimum gap between two solids (for clearance checks), curvature per vertex (for wear masks), convex hull, split by plane.
- Its own way to chamfer everything at once (shrink then grow the solid) took 11 s and turned 1,278 triangles into 139,958 with every edge rounded off the same. Rejected because of the result (no choice of edges, no crisp chamfer, a mesh too heavy to continue on), not because of the eleven seconds.

### 3.2 CAD kernel (`replicad` 1.2.1 MIT on `replicad-opencascadejs` 1.2.1, LGPL-2.1-only, 23 MB WebAssembly)

- Runs in plain Node. Loads in 126 ms. Memory about 360 MB after the whole test.
- The same receiver with 40 cuts: about 0.6 s.
- Chamfer of every edge of the fully cut part (1,540 edges after): about 1 s, at 0.3 and 0.8 mm. Chamfer of a chosen set ("edges along Z", "edges longer than 30"): 0.3 s. Fillet of every edge at 0.5 mm: 1 s.
- Failures, all of one kind: asking for a chamfer or fillet larger than a neighbouring face allows (0.8 mm on the rim of a 1.5 mm deep pocket, 1.5 mm fillets on 6 mm slots). The kernel's own error is useless ("frozen shape"). So our layer must check sizes before calling, and on a failure find and name the edges that are too short, with the largest value that would work.
- Shell (hollow with a wall, one face open): 40 ms. Loft through sections of different shape (rounded rectangles to a circle, six-sided to eight-sided, ruled or smooth): 3 to 15 ms. Sweep of a profile along a path: 10 ms. A box cut out of a lofted body and the cut edges chamfered: works.
- Turning the exact shape into triangles keeps a group per face (150 faces gave 150 groups), so every flat face and every chamfer is addressable after meshing.
- Face and edge selection by query works: in a plane, along a direction, by length, inside a box, containing a point.

### 3.3 What the two together mean

- A hard-surface part is modelled exactly: drawn sections, extrusions, lofts, cuts, then chamfers on the edges chosen by name or query. This is how the small even chamfers and crisp planes of the weapon pictures are made, and it is one operation, not hand-built strips.
- A curved skin is made smooth (loft, distance field, or a sculpted mesh), turned into fine triangles, then reduced to a facet budget with the hard edges locked, and shaded flat. That is the "large irregular facets" of the fighter and the seat cushion.
- Hard features in a faceted skin (an intake, a recessed panel, a canopy frame) are cut in the mesh kernel, which keeps the names.
- Both end in the mesh kernel, where parts are welded or kept as separate solids with joints, and from where the export is written.

### 3.4 Promptable segmentation in Node (`@huggingface/transformers` 4.3.2, Apache-2.0, with a 290 MB runtime)

- Works from Node on the processor. A small model: 1.6 s per picture. A medium model: 2.6 s per picture after a first load of 80 s (one-time download).
- On the compact-weapon picture (dark weapon on a dark red patterned mat), twelve clicks: the upper outline, the muzzle end and the trigger-guard opening are found; the mask is ragged where the weapon sits in its own shadow, the butt pad is partly lost, a piece of a magazine is wrongly included. One click on the grip gave grip and stock frame together.
- The owner looked at the same result: not good enough. Agreed. It is better than the old outline finder and it is not a reference the build can trust.

Conclusion for references, which is the largest change in this document: the reference step gets the heaviest machinery of the whole toolset (section 4), and its output is always shown to the agent over the picture for correction before anything is built on it.

### 3.5 A second runtime: Bun 1.4.4 beside Node 26

The owner asked on 2026-11-13 whether to move to TypeScript and Bun 1.4.4 to make the toolset faster and lighter. Run on this machine (Windows, Bun 1.4.4, Node 26.13) with the same scripts as 3.1 to 3.4:

| Case | Node 26.13 | Bun 1.4.4 |
|---|---|---|
| Command-line start (listing the tools, archive checkout) | 820 ms | 465 ms |
| CAD kernel: chamfer all 1,540 edges after 40 cuts | 917 ms | 1,258 ms |
| CAD kernel: chamfer all 804 edges (slots only) | 306 ms | 420 ms |
| CAD kernel: memory held at the end of the script | 337 MB | 1,143 MB |
| Mesh kernel script, whole | 11.1 s | 11.0 s |
| Segmentation of one picture (native model runtime) | 1,846 ms | 2,039 ms, same scores |
| Headless Chromium through Playwright, a WebGL 2 page | works | works |
| Three existing test files (tokens, llms, quality) | pass with `node --test` | pass with `bun test` |

Each case was run once; this is a compatibility check, not a benchmark. What it shows:

- Everything we depend on runs under both runtimes, including the native model runtime and the browser.
- Bun starts faster. That helps the command line; the MCP server is started once and stays up.
- Our heavy work is not JavaScript. It is WebAssembly, native model code and the browser, and there Bun was equal or behind: the CAD kernel ran about a third slower and held three times the memory.
- Read on Bun's own pages, not tested: Node's `--test` runner mode is not implemented (test files run through `bun test` instead); single-file executables exist, but whether large WebAssembly files and native model files can be packed into one was not stated.

Building at the end, tried the same day after the owner asked whether a final build would make it much better. Start of the command-line program (listing the tools, the archive checkout's 427 modules), ten runs each, median:

| How it is started | Start | Needs |
|---|---|---|
| Node, source files as today | 424 ms | Node |
| Node, one bundled file (`bun build --target=node`, 7.6 MB) | 236 ms | Node |
| Bun, source files | 246 ms | Bun |
| Standalone executable with bytecode (`bun build --compile --bytecode`, 142 MB) | 101 ms | nothing |

- The bundled file and the executable give byte-identical output to the source run. The executable also ran from an unrelated folder with no project files near it.
- The CAD kernel was packed into a standalone executable (135 MB with its 23 MB WebAssembly file embedded) and built, chamfered and meshed a part from an unrelated folder. It needed a three-line change in how the file is located.
- Did not work out of the box inside an executable: the mesh kernel (its loader looked for its WebAssembly file by path; the same fix is expected to work, not yet done) and the native picture and model runtime (failed to load). The browser was not tried. Only Windows was tried.
- So a final build is a real gain for start time and for installing (an executable needs no runtime at all). It is not a gain for the heavy work itself, which runs at the speed measured in the first table.

There is no lint command in Bun 1.4.4 (checked: `bun fmt` and `bun check` exist, `bun lint` does not).

The decisions that follow are `repo-decisions.md` W4 (TypeScript) and W14 (runtime, build, tooling).

### 3.6 Tracing a reference myself (the orchestrator as the agent, 2026-11-13)

The whole plan stands on one claim: the agent can read a reference picture down to its parts and state where they are. I tried it on myself, with a scratch script (`C:\dev-overflow\claude-tmp\replan\trial-kernel\trace.mjs`) that serves a crop with a grid in the picture's own pixel coordinates, draws a stated outline over the crop, and measures how far each stretch of the outline lies from the strongest edge in the picture. Subject: the compact weapon's side view (1568 x 766 px).

What worked:

- Reading parts. In one crop of 380 x 240 px shown at three times its size I could name about fifteen separate parts (the port with the cylinder and its label, the selector, the handle, fasteners, cables, a warning mark). Which parts exist, and roughly where, is readable. This part of the claim holds.
- A rough outline. My eight points for the foregrip's through-opening, read from one gridded crop, were close everywhere.

What did not:

| Attempt | Median distance to the edge | 90th percentile | Share within 2 px |
|---|---|---|---|
| Eight points read from the grid | 2.0 px | 9.0 px | 51% |
| The same after moving the points by the reported offsets | 2.0 px | 8.5 px | 50% |

- Two sides stayed 5 to 6 px off after the correction. The overlay showed why: the opening has a rim about 10 px wide made of three nested contours, my line changed from one contour to another along the way, and the measure followed whichever was strongest. The number could not tell me that. The picture could.
- The real corners are rounded. Eight sharp points cannot follow them.

What follows for the design:

1. The agent does not state final coordinates. It states rough points and which contour it means; the tool follows that contour in the picture, fits straight lines and arcs, and draws the result over the picture.
2. Where contours are nested (rims, chamfer highlights, shadow lines) the tool shows the candidates with numbers and the agent chooses. A residual number alone is not accepted as proof of an outline. The overlay is.
3. The 2 px aim of the reference service is reachable only with that snapping. It is not reachable by raw points, even from the strongest model.
4. This was one part, traced once, by one model. Whether a weaker model reaches the same with the snapping is not known. Package P0.12 finds out before the reference service is built (`work-packages.md`).

## 4. Reading references: the heavy pipeline

Every earlier round failed first at the reference: outlines that followed shadows, parts not separated, a perspective picture treated as a side view. A build cannot be better than what it is compared against. Owner, 2026-11-13: a proper image model or small language model is welcome here, on this machine or on a server.

The reference service runs inside the MCP. The models are files fetched by our own setup and run through a model runtime for Node (tested for segmentation, section 3.4); the user installs no other program. A model that exists only for another runtime is converted once by the package that adopts it; one that cannot be converted or is too heavy for the user's machine waits for the hosted service (`future/remote-service.md`) and the tools work without it. It offers:

| Job | First candidates (to be tried in the trial package, judged on all ten targets and the multi-view originals) | What it gives the build |
|---|---|---|
| Cut the subject out | the large promptable segmentation models (second and third generation of the family tried above, with box, click and text prompts); a matting model for clean edges (BiRefNet, MIT) | the silhouette per view |
| Split into parts | the same models prompted per part by the agent's clicks or boxes; automatic "all parts" proposals as a first guess | named regions per view: the parts ledger (section 5) |
| Sharpen an outline | live-wire edge following between the agent's points; polygon simplification that keeps corners | outlines with straight edges and true corners, which hard surfaces need |
| Depth, surface direction, camera | a geometry model that returns a point map, normals and the field of view from one picture (MoGe-2 class, MIT code) | the camera of a perspective picture; which faces point where; relative depth of parts |
| A rough 3D scaffold from one picture | open image-to-3D models (TRELLIS class, MIT; needs a strong graphics card) | proportions in three dimensions for the targets that exist only as one perspective picture; never used as the model, only as a guide to measure against |
| Clean views from a perspective picture | an image-editing model asked for a flat side, top and front drawing of the same object | a design sheet where the owner gave only one angle; marked as "drawn by a model", lower trust than a real view |
| Reading lettering and marks | text spotting, including mirrored text as a sign of a flipped picture | decal text, view sanity |
| Naming and listing parts | a vision-language model run on crops with numbered marks | a first parts list the agent corrects |

Rules for all of it:

1. Nothing from a model is the truth. Every result is drawn over the picture and returned to the agent, who accepts it, corrects it with more clicks or points, or replaces it by tracing. The stored reference records who made each outline (agent, model, model corrected by agent).
2. Where the owner supplied real multiple views (`original-reference`), those outrank anything a model drew.
3. Reference pictures are private and stay on this machine; nothing goes to a third-party service.
4. Hardware: this machine's graphics card is not the kind most of these models are written for. The model runtime can use it through the system's own graphics interface (not tested) and always runs on the processor. The trial package finds out which models run here and how; slow is acceptable, not running is not, and a model that does not run is left out rather than replaced by a guess. Quality on the targets decides; when two models reach the same quality, the one that runs on a processor is chosen, because that keeps a small processor-only server possible later (`future/remote-service.md`).
5. Licences are read before a model is adopted: several of the best-known ones are not free for commercial use or exclude regions. The research report `research/vision-assists.md` lists what was read.

## 5. Things the plan gains from the research

These are design decisions, each traced to a finding. They are written into `architecture.md` and `work-packages.md`.

1. Parts ledger. For every reference view, the list of traced parts with a state: not built, built, off by how much. The build is finished when the ledger is, not when the silhouette agrees. Research on agents doing 3D found floating and missing parts and "compiles but is wrong" as the main failures, and distance-style scores that miss them (`research/llm-3d-modelling.md`).
2. Numbered marks on every picture the agent is shown. Agents read coordinates from pictures badly and pick numbered marks well (measured: 26% against 86% on a grounding task). So crops and look sheets carry numbered marks on parts, landmarks and edges, and calls take the numbers or the names.
3. Relations, not coordinates. The largest single effect in the scene-building research came from placing by stated relation and letting a solver find the numbers. Kept from the earlier plan and now with evidence.
4. A fit solver. The agent decides the structure (this body has six sections, this panel sits here); the tool adjusts the numbers (section sizes, positions, angles) to the traced outlines of all views at once, and reports what it changed. Silhouette fitting of a parametric model is known to work for simple families; here the family is whatever the recipe says. It runs on the mesh kernel's projection, which took under a millisecond per view in the test.
5. Errors from the kernel are the best feedback an agent gets, so they must be good. Every kernel failure is translated into: what, where (region, edge, metres), and the call that would work.
6. A look is a fixed set of named views with the same light, and questions with "unclear" allowed. The research found two thirds of an agent's yes/no answers about a render correct; so the compare service gives numbers per part, and the picture is for what numbers cannot say.
7. Hard-surface order of work, as artists do it: big forms, then cuts, then chamfers last (a chamfer before a cut is destroyed by the cut; a chamfer larger than a later feature fails). The recipe keeps features and finishing as separate stages so the order cannot be got wrong.
8. Texture by baked masks and layers: curvature for edge wear, occlusion for dust in recesses, region ids for colour blocking, then layers with masks. Decals in texture space with sharp vector lettering. Flat shading by leaving normals out of the export (the format defines that as faceted), tone per facet in vertex colour or texture.
9. The reference picture as paint. With the camera of a reference known, the picture is projected onto the model as a guide layer: colour per region is sampled from it, marks and lettering are located by it. It is a guide and a palette, not the final texture.
10. Our two human bases are shaped from open base data once, by us, not sculpted from a sphere and not shipped as someone else's system (`human-system.md`). The same holds for animation: a standard skeleton naming and a starter set of clips taken from an open library come first, hand-made clips second.
11. Skinning is linear with four influences per vertex, because that is what the export format and the viewers play. Mechanical motion is exported as plain keyframes on parts; constraints and drivers are solved by us and baked.

## 5a. What we implement ourselves

The owner's rule: these are our tools, inside our MCP. Each is a known method; none needs an outside program. Ray casting against a mesh comes from a small library (`three-mesh-bvh`, MIT) or the mesh kernel's own ray cast.

| Job | Method | Used by |
|---|---|---|
| Automatic skin weights | heat spread over the mesh surface from each bone (a sparse linear solve), with a distance-based fallback; smoothing; four influences per vertex, normalised | humans, creatures, any skinned asset |
| Weight transfer | for each vertex of the new mesh, the closest point on the source surface and its blended weights; then smoothing; rigid pieces take one bone | wearables, hair, levels of detail |
| Shrink-fit | move a shell onto a target surface along its normals or to the nearest point, with an offset, a push-out where it cuts through, and smoothing that keeps marked edges | cloth, armour liners, hair caps |
| Bakes | occlusion by rays from each texel; curvature from the angles between faces; region id, position and normal maps; padding at chart borders | wear, dust, colour blocking |
| Projection of a picture onto a texture | draw the model from the reference camera, keep only what that camera sees, fade at steep angles | guide layers, palette sampling |
| Voxel re-mesh | distance field to solid in the mesh kernel | joining sculpted masses, cleaning input meshes |
| Posing and clips | two-bone and chain solvers for hands and feet on targets; keyframes with easing; retarget by bone map and rest-pose correction | `art_rig3d` |

## 6. Licences

| Piece | Licence | Consequence |
|---|---|---|
| `manifold-3d`, `@huggingface/transformers` | Apache-2.0 | none beyond notices |
| `meshoptimizer`, `replicad`, `gltf-transform`, `xatlas` | MIT | none beyond notices |
| OpenCascade WebAssembly build | LGPL-2.1-only | used as an unmodified separate package that the user can replace; our own code stays MIT; the notice and the source link are shipped |
| Human source data (base mesh, shape targets, poses and expressions of the open human-maker project) | CC0 1.0 (read in the project's licence file, 2026-11-13); its program and interface are AGPL and are not used at all | used once, by us, as the source for our two bases; what ships is our own reshaped mesh, which CC0 allows without conditions; rigs and skins are not named in the licence file and are checked file by file before any use |
| CC0 rigged base characters and CC0 animation library (120+ clips) | CC0 (read on the author's pages by the research agent) | may be shipped |
| Vision models | each read before adoption | several well-known ones are non-commercial or region-limited and are excluded |
| Well-known online animation service | redistribution of its files inside a tool not confirmed | not used |

A file `THIRD-PARTY.md` on the new line records every shipped piece with its licence and source.

## 7. Installing and running

- One product, one install route. The 3D profile has its own dependency set and model files, brought by our own command (`agent-art setup 3d`) or on first use with consent, so the released 2D install does not grow.
- Nothing outside the MCP has to be installed by the user: no 3D editor, no separate runtime, no account.
- The product runs on the Node the user already has. The new code is TypeScript that also runs on Bun unchanged (`repo-decisions.md` W4, W14); the published package carries plain JavaScript.
- Each library or model is spoken to through one small interface file in `src/core3d/backends/`. A model that is missing or cannot run on the machine is a clear message, never a silent worse result.

## 8. Running the toolset on a server

Not for now (owner, 2026-11-13: "only much later"). The note is in `future/remote-service.md`. Three habits are kept from the start because they cost nothing: storage behind an interface that never assumes a local path; no new call that only works with a local path; long work as a job.
