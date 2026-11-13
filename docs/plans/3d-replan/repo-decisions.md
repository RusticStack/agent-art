# Whole-repository decisions

Part of the 3D toolset replan. Written 2026-11-13 by the orchestrator, who owns these decisions for the project (owner: "you should be the one looking out for the best decisions for the whole repo and project, I don't care if we end up doing major reworks"). The owner can overrule any of them. Where this file and an older file in this folder disagree, this file wins; the older files have been corrected to match.

## 0. The fact that changes the plan

Checked in git on 2026-11-13:

- `main` is the released product, version 1.0.1. Its `art_model` already has 30 actions: the pixel-style kit, a smooth style in metres, skeleton and skin, materials, boolean, re-mesh, decimate, cluster levels of detail, kits, livery, ship generation, damage, fracture, unwrap, a renderer option.
- `next/3d` is 572 commits and about 161,000 added lines ahead of `main`, none of it released or pushed. It adds: all of `src/model/` (26,000 lines), `packages/three` (17,000), archetypes, scenes, asset critique, buildings, the GPU preview, HUD, places, ground, plants, 3D effects, eight new `art_model` actions (blueprint, build_layers, linework, compare, figure, build_place, form, refs), two new tools (`art_asset`, `art_hud`), 148 test files, 43 scripts, 819 plan and evidence files (114 MB of images).
- Everything the replan drops or parks lives only on `next/3d`. Everything the replan must keep byte-identical is already on `main`.

The first version of this plan cut the new work from `next/3d` and then spent a whole phase splitting tests, cutting helpers, freezing islands and deleting. That is the wrong starting point.

## 1. Decisions

### W1. The new 3D line starts from `main`. `next/3d` becomes a read-only archive to port from.

- `next/3d` is tagged as an archive and never merged anywhere. Nothing is lost: any file can be read with `git show`.
- The new integration branch `next/core3d` is cut from `main`.
- Code is brought over from the archive only when a package needs it, and it lands in the new folders on the new kernel, with its test, not as a copy of the old file layout. The seven surveys in `migration/` are the catalogue of what is worth taking and what each piece assumes.
- Consequences:
  - The released `art_model` on `main` is the legacy tool. It is not edited at all, so its output cannot change. No frozen islands, no fork-or-edit question, no pixel-hash safety net beyond the tests `main` already has.
  - There is no removal phase. Figures, generators' unreleased extensions, places, scene critique, sets and looks, slab layers, the old sculpt and hull skin simply do not come over.
  - There are no mixed tests to split and no help route to prune.
  - The three biggest entanglement risks the surveys found (one build pipeline for everything, kept code calling parked code on every build, stored presentation in exports) do not exist on `main` in that form.
- Cost, stated plainly: things that work on `next/3d` today (joined bodies, features, housings, limbs, reference sets, the GPU preview, wrapped decals, vector lettering) are not available until their package ports them. That is acceptable because the surveys showed they need rework to sit on one kernel anyway.

### W2. Three zones with one-way imports (see `architecture.md` section 9)

`base`, the 2D tools, the 3D core and tools; plus the legacy `art_model` as its own untouched island. 2D and 3D never import each other. Enforced by an import-boundary test and by contract tests on `base`. On `main` this starts small: create `src/base/`, move in what both sides need with a re-export left at the old path.

### W3. The kernel is two proven libraries, tested; everything stays inside the MCP; the zero-dependency rule ends for 3D

Decided 2026-11-13 after the trials in `technology.md` section 3, and after the owner's statement that the target comes before speed, size, dependencies and languages ("i don't mind more dependencies or more packages or more languages being sidecar or anything else").

- Exact solid modelling: OpenCascade through `replicad` (WebAssembly). Mesh solid modelling: `manifold-3d` (WebAssembly). Both tested in Node on the weapon-receiver case; results in `technology.md`.
- Simplification `meshoptimizer`; unwrap `xatlas`; glTF `gltf-transform` and the official validator.
- Everything is inside the MCP (owner, 2026-11-13: "I want everything inside our MCP not extra tools having to be installed"). No 3D editor beside us. Skin weights, weight transfer, shrink-fit and bakes are our own implementations. Reference models run through a model runtime for Node and are fetched by our own setup.
- The released product's rule of zero runtime dependencies is withdrawn for the 3D profile. The 2D install stays as it is: the 3D dependency set is installed by `agent-art setup 3d`.
- Before a package writes an algorithm, it checks `technology.md`. Writing our own boolean, chamfer, unwrap, skin weights or outline finder again is a defect.
- Every shipped piece is recorded in `THIRD-PARTY.md` with licence and source.

The text below is the first version of this decision, kept for the record.

#### First version: a proven library if a trial confirms it

The surveys found the hardest missing piece is a boolean that keeps region names, and that chamfers on round bodies are slow and fragile. Robust solid booleans with face-origin tracking are a solved problem in open-source libraries that ship as WebAssembly. Writing our own again is the kind of mistake this replan exists to stop.

- First package of the kernel phase is a trial: candidate libraries for solid booleans with origin tracking, for mesh simplification and level-of-detail building, and for UV unwrapping, each measured on our cases (regions through a boolean, a chamfered join of round segments, time, memory, package size, licence).
- The product today has zero runtime dependencies. The trial also decides how to keep installation light: a WebAssembly file vendored into the package and loaded only when a 3D tool is first used, so 2D-only users pay nothing.
- The orchestrator decides from the measurements. Hand-written code is kept where no library fits (sculpt operations, facet control, features, the recipe).
- My knowledge of these libraries' exact abilities is not a substitute for the trial; the trial package reads their documentation and runs them.

### W4. Types on the new code

`base` and the 3D core are type-checked strictly (JSDoc types checked by the TypeScript compiler, no build step for the server). A kernel built on ids and regions is exactly where untyped code breaks silently. The 2D tools and the legacy tool are left as they are.

### W5. Tool profiles on the server

The server offers its tools in groups (2D, audio, legacy 3D, new 3D, all). An agent doing pixel art should not carry ten 3D tool descriptions in its context, and the reverse. The default keeps what 1.0.1 offers; new 3D tools are added to the default only when the owner releases them. The tool-list size guard is per profile.

### W6. Tests live with their zone and are named by subject

`test/base/`, `test/3d/<layer or tool>/`. No more files named after work-package ids. The existing 2D and legacy tests on `main` stay where they are.

### W7. Plans and evidence

- This folder is the one plan. The older plan files and the known-limits list stay on the archive; they are not carried to the new line. Open items are tracked in `status.md` here.
- Evidence renders are not committed. They go to a git-ignored folder (`evidence/`) or to `C:\dev-overflow\claude-tmp\`. Only handover notes are committed. The archive holds 114 MB of committed images; the new line holds none.

### W8. Release line

`main` stays releasable. `next/core3d` is merged into `main` at phase gates when the owner says so, with the new tools behind their profile. No second mega-branch: if `next/core3d` cannot be merged at a gate, that is a finding to fix before the next phase.

### W9. The game-side runtime package is not carried over

`packages/three` (unreleased) is mostly scene and look helpers for a game. It stays on the archive. The look service uses the renderer inside its own preview page only. If the owner's game depends on that package, it can be taken from the archive as its own project; that is the owner's call (question Q4 in `README.md`).

### W10. Finished unreleased work that is not 3D

The only sizeable case is the HUD tool. It is 2D-zone work, complete, and unrelated to this replan. It is brought to the new line as its own package if it comes across without pulling 3D code (the survey shows the dependency runs the other way: 3D decal code used the HUD's rasterizer). Image codecs and vector fonts from the archive go into `base` when the reference and decal packages need them.

### W11. Repository hygiene

Approved by the owner and done on 2026-11-13, after the archive tag `archive/next-3d-2026-11-13`.

- Removed: 104 clean agent worktrees under `.claude/worktrees/`, and every local branch already merged into `next/3d` (the `wp/*` and `worktree-agent-*` branches). Log: `C:\dev-overflow\claude-tmp\replan\cleanup.log`.
- Kept because they hold uncommitted work that is not mine to discard: three agent worktrees (`agent-a65e082ca8ae7dc69` on `wp/X8-camera-trace`, 2 modified files; `agent-ade5b63f4847197b5`, detached, one untracked image; `agent-ae3266210f380a750` on `wp/X12-light-surface-2`, 7 modified files) and the two branches they use. The owner can say to drop them.
- Kept, unmerged: `feat/fp2d-v2`, `feat/gun-realism`, `wp/A2-weapons`, `wp/A2b-weapons`, `wp/V2-ship-archetype`. Kept, other worktrees: the `-v1`, `-uv`, `-ui`, `-fp2d` checkouts and two under the temp folder.
- Left: 12 local branches, 10 worktrees (from 206 and 114).

### W13. Kept cheap: running on a server

Not planned work. The owner wants it only much later. The note is `future/remote-service.md`. The new line keeps three habits so a hosted service stays a small step: storage behind an interface that never assumes a local path; no new call that only works with a local path; long work as a job.

### W12. The legacy smooth style

Once a new tool covers a job, the legacy tool's help points smooth-style work to the new tool. The legacy actions keep working (released features are not removed). Whether the legacy tool is one day re-hosted on the new kernel or retired is decided after the new tools are released, not now.

## 2. What the surveys are now

They were written as a map of what to cut out of `next/3d`. Under W1 they are read as a catalogue of what to bring in:

- Rows marked `core` and `tool`: candidates to port, with their limits listed under "Reusable for the core".
- Rows marked `split`: the named functions are candidates; the rest is not carried.
- Rows marked `remove` and `park`: not carried. For plants, rocks, ground and 3D effects, `domains.md` says what is worth re-making later.
- Rows marked `keep`: check whether the file already exists on `main`. If it does, it is untouched. If it exists only on the archive (a few codecs, fonts, HUD), W10 applies.
- "Entanglements" sections matter only to tell a porting package which helpers a piece drags with it.

`migration-map.md` sections 3 and 5 are rewritten on this basis.
