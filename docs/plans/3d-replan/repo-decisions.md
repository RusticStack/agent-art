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
- Hand-written code is kept where no library fits: sculpt operations, facet control, features, the recipe, and the finishing operations in `technology.md` section 5a.
- Not yet tested by hand, and so proven by a phase 0 package before anything is built on it: the unwrap library, our own finishing operations, the reference models beyond the two segmentation variants tried, and the human source data.

### W4. TypeScript for the new 3D code

Changed 2026-11-13 after the owner asked whether to move to TypeScript (the first version was JSDoc types on JavaScript). A kernel built on ids and regions is exactly where untyped code breaks silently, and all of this code is still to be written, so this is the moment.

- `src/core3d/` and `src/tools3d/` are TypeScript, strict. Only syntax that can be erased is used (no enums, no namespaces, no parameter properties), so the files run as they are under Node and under Bun during development. There is no build step while working; the compiler only checks.
- `src/base/` stays JavaScript with JSDoc types, checked by the same compiler. It is released code that moves there and the 2D tools import it; keeping it JavaScript means the 2D side needs no build and cannot change.
- The released 2D tools and the legacy tool are not converted. Converting about 100,000 lines of working code risks the output that must stay identical and brings nothing toward the targets.
- The published package carries JavaScript: the 3D folders are compiled at publish, where the web UI is already built. P0.3 sets this up and proves it with a packed package.

### W5. Tool profiles on the server

The server offers its tools in groups (2D, audio, legacy 3D, new 3D, all). An agent doing pixel art should not carry ten 3D tool descriptions in its context, and the reverse. The default keeps what 1.0.1 offers; new 3D tools are added to the default only when the owner releases them. The tool-list size guard is per profile.

### W6. Tests live with their zone and are named by subject

`test/base/`, `test/3d/<layer or tool>/`. No more files named after work-package ids. The existing 2D and legacy tests on `main` stay where they are.

### W7. Plans and evidence

- This folder is the one plan. The older plan files and the known-limits list stay on the archive; they are not carried to the new line. Open items are tracked in `status.md` here.
- Evidence renders are not committed. They go to a git-ignored folder at the repository root (`evidence/<package id>/`) or, for anything made from the private reference pictures, to `C:\dev-overflow\claude-tmp\`. Only handover notes are committed, as `handover/<package id>.md` in this folder. The archive holds 114 MB of committed images; the new line holds none.

### W8. Release line

`main` stays releasable. `next/core3d` is merged into `main` at phase gates when the owner says so, with the new tools behind their profile. No second mega-branch: if `next/core3d` cannot be merged at a gate, that is a finding to fix before the next phase.

### W9. The game-side runtime package is not carried over

`packages/three` (unreleased) is mostly scene and look helpers for a game. It stays on the archive. The look service uses the renderer inside its own preview page only. Checked on 2026-11-13: the owner's game does not depend on that package (it uses the renderer library directly and exported model files), so nothing is carried over (`README.md` Q4).

### W10. Finished unreleased work that is not 3D

The only sizeable case is the HUD tool. It is 2D-zone work, complete, and unrelated to this replan. It is brought to the new line as its own package if it comes across without pulling 3D code (the survey shows the dependency runs the other way: 3D decal code used the HUD's rasterizer). Image codecs and vector fonts from the archive go into `base` when the reference and decal packages need them.

### W11. Repository hygiene

Approved by the owner and done on 2026-11-13, after the archive tag `archive/next-3d-2026-11-13`.

- Removed: 104 clean agent worktrees under `.claude/worktrees/`, and every local branch already merged into `next/3d` (the `wp/*` and `worktree-agent-*` branches). Log: `C:\dev-overflow\claude-tmp\replan\cleanup.log`.
- Dropped later the same day with the owner's go-ahead: the last three agent worktrees (on `wp/X8-camera-trace`, on `wp/X12-light-surface-2`, and one detached) and those two branches. Their "modified" files were line-ending differences only (empty diffs), the branches were fully contained in `next/3d`, and the one stray render was copied to `C:\dev-overflow\claude-tmp\replan\dropped-worktrees\`.
- Kept, unmerged: `feat/fp2d-v2`, `feat/gun-realism`, `wp/A2-weapons`, `wp/A2b-weapons`, `wp/V2-ship-archetype`. Kept, other worktrees: the `-v1`, `-uv`, `-ui`, `-fp2d` checkouts and two under the temp folder.
- Left: 11 local branches, 8 worktrees (from 206 and 114).

### W12. The legacy smooth style

Once a new tool covers a job, the legacy tool's help points smooth-style work to the new tool. The legacy actions keep working (released features are not removed). Whether the legacy tool is one day re-hosted on the new kernel or retired is decided after the new tools are released, not now.

### W13. Kept cheap: running on a server

Not planned work. The owner wants it only much later. The note is `future/remote-service.md`. The new line keeps three habits so a hosted service stays a small step: storage behind an interface that never assumes a local path; no new call that only works with a local path; long work as a job.

### W14. Runtime, build and tooling: one neutral code base, built at the end, Bun used where it helps

Asked by the owner on 2026-11-13 ("move to TypeScript and Bun 1.4.4, which should end up making it faster and lighter to run"; then: the single executable "was mainly what I was thinking about and their formatting and linting too, but we can likely even use those without having to make it bun only"). Tried the same day; the numbers are in `technology.md` section 3.5.

- The source stays runtime-neutral: nothing that only Node or only Bun has. It runs unbuilt under both during development.
- Built at the end. The publish step compiles the TypeScript and bundles the server into one file. Measured on the present program: start on Node drops from 424 ms to 236 ms with identical output.
- A standalone executable per platform is a second way to install, with no runtime to install at all. Proven today on Windows: the whole present program as one executable (start 101 ms), and the CAD kernel packed inside one. Not yet proven: the mesh kernel inside it, the native picture and model runtime (failed to load from inside; expected to sit beside the executable, brought by `agent-art setup 3d`), the browser, macOS and Linux. Package P0.10 proves these; after it the orchestrator decides with the owner whether the executable becomes the main way to install.
- The npm route on the user's own Node stays. Requiring Bun as an installed runtime is not planned: inside the executable Bun is simply part of what we ship.
- Known cost, accepted under the target-first rule: an executable runs on Bun's engine, where the CAD kernel was about a third slower and used more memory than on Node. Each executable is 110 to 145 MB and one is needed per platform.
- What only an executable needs (embedded file imports) lives in a build-only entry file, so the source stays neutral.
- Tooling for the new code: `bun fmt` formats and `bun check` type-checks `src/core3d/`, `src/tools3d/` and their tests. Released files are not reformatted (a 100,000-line diff for nothing). Bun has no linter; strict TypeScript and the formatter come first, and P0.3 may add a separate fast linter as a development tool if it catches real mistakes.

### W15. The showcase is its own later project

Owner, 2026-11-13: the showcase is "a separate later future thing, not part of this plan but it will happen prior to the remote plan". The note is `future/showcase.md`. Order of the things after this plan: the showcase first, the hosted service after it.

## 2. What the surveys are now

They were written as a map of what to cut out of `next/3d`. Under W1 they are read as a catalogue of what to bring in:

- Rows marked `core` and `tool`: candidates to port, with their limits listed under "Reusable for the core".
- Rows marked `split`: the named functions are candidates; the rest is not carried.
- Rows marked `remove` and `park`: not carried. For plants, rocks, ground and 3D effects, `domains.md` says what is worth re-making later.
- Rows marked `keep`: check whether the file already exists on `main`. If it does, it is untouched. If it exists only on the archive (a few codecs, fonts, HUD), W10 applies.
- "Entanglements" sections matter only to tell a porting package which helpers a piece drags with it.

`migration-map.md` sections 3 and 5 are rewritten on this basis.
