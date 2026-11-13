# Artist workflow research: hard-surface and stylised low-poly in a general 3D editor

Scope: web research only, ~29 searches and fetches. Tags: `[read]` = the page stating the claim was fetched and read; `[search]` = seen only in a search result snippet or summary (not opened); "not verified" = not confirmed from any source read. Blender is the reference editor.

## Answer in short

- Blender's core hard-surface operations are Boolean, Bevel (with Limit Method and Harden Normals), Weighted Normal, Mirror, Array, Solidify, Shrinkwrap, Decimate and Triangulate. Their stacks are linear, and order matters. `[search]` for most, `[read]` for Bevel and the Boolean solver caveats (via search).
- Boolean is fast but fragile. The Fast solver does not support overlapping geometry; the Exact solver with Hole Tolerant is slower and needed for non-manifold input. `[search]`
- Decimate has three modes (Collapse, Un-Subdivide, Planar). Planar with an Angle Limit and Delimit options is the mode that suits faceting flat-plane forms. `[search]`
- Blender 4.1 replaced Auto Smooth with a Smooth by Angle modifier; older scripts and files behave differently. `[search]`
- Cutter add-ons (BoxCutter, Hard Ops) do the drawing and modifier management that a script would otherwise have to reproduce. BoxCutter's own manual lists limits (inaccurate precision cuts, no reverse bevel). `[read]`
- Texture work in Substance-style tools is driven by baked curvature, AO, position and world normal maps feeding generator masks (Dirt, Edge Wear). Blender's own bake-to-mask workflow was not read. `[search]`
- Per-face colour variation and triangle budgets for faceted low-poly assets were not found in any source read. Not verified.
- Existing MCP bridge (ahujasid/blender-mcp) exposes a Python `execute_blender_code` tool, a viewport/scene `look` tool, and scene info, over an unauthenticated local TCP socket. MIT licence. `[read]`
- Research on language models driving Blender (BlenderGym, CVPR 2025) reports that VLMs fail to produce executable code in more than 75% of procedural geometry task instances for several open models, and that the best VLMs remain well behind humans on geometry edits. `[read]`
- Camera matching from a single image: three mutually orthogonal vanishing points are needed to solve focal length and principal point together; two-point methods usually fix the principal point at the image centre. `[search]`

## Findings

### 1. Hard-surface modelling workflow

Blender modifier-based steps (general practice):

| Step | Operation / name | Key parameters | What goes wrong |
|---|---|---|---|
| Block-out from orthographic images | Image Empties / background images on ortho views (not read) | Reference scale, axis-aligned views | Not verified |
| Mirror | Mirror modifier | Axis, Clipping, Merge, Mirror object | Seams at the mirror plane if vertices are not on it |
| Boolean cut | Boolean modifier, operations Intersect / Union / Difference | Solver Fast or Exact; Operand Type Object or Collection; Hole Tolerant (Exact) | Fast solver "lacks support for overlapping geometry". Only manifold meshes are guaranteed. Non-manifold, open meshes "might give odd glitches and artifacts". Exact with Hole Tolerant "costs" time. `[search]` from Blender 4.2 booleans manual snippet `https://docs.blender.org/manual/en/4.2/modeling/modifiers/generate/booleans.html` |
| Bevel | Bevel modifier | Width Type (Offset, Width, Depth, Percent, Absolute); Width; Segments; Limit Method (Angle, Weight, Vertex Group); Harden Normals; Clamp Overlap | Limit Method Angle "only bevels edges whose angle ... is less than 180 degrees" (plus the Angle); Harden Normals "adjusted to match the surrounding faces" only when enabled; Clamp Overlap "limits the width ... so that edges cannot cause overlapping intersections". `[read]` `https://docs.blender.org/manual/en/4.2/modeling/modifiers/generate/bevel.html` |
| Weighted normals | Weighted Normal modifier (modes Face Area, Corner Angle, Face Area With Weight Factor; Weight; Threshold; Keep Sharp) | Requires smooth shading or face-corner split | Not verified: the manual page read gave navigation only. Stack order matters: BoxCutter/Hard Ops guides say weighted normals go last. `[search]` |
| Smooth shading | Smooth by Angle modifier (replaces Auto Smooth in 4.1+) | Angle; Ignore Sharp | Older Blender ignores the 4.1 node group; files from before 4.1 get a hidden Auto Smooth modifier with no Ignore Sharpness option; instancing breaks because each object needs its own modifier. `[search]` `https://blenderartists.org/t/blender-4-1-auto-smooth-is-now-a-modifier-only/1488922`, `https://projects.blender.org/blender/blender/issues/119633` |
| Insets and panel cuts | Inset Faces, Extrude, Loop Cut and Slide, Knife; BoxCutter (see below) | Thickness, depth, offset | Inset struggles with complex geometry and multiple bevel levels; reverse bevel is not possible on an edge (BoxCutter). `[read]` `https://boxcutter-manual.readthedocs.io/en/latest/faq/` |
| Arrays and patterns | Array modifier | Count, relative/constant offset, merge | Not read. |
| Solidify | Solidify modifier | Thickness, offset | Not read. |
| Shrinkwrap | Shrinkwrap modifier | Target, wrap method, offset | Not read. |
| Edge clean-up | Merge by Distance, Dissolve Degenerate, Triangulate, Apply booleans | | Not read in detail. A BoxCutter-side guide advises applying unneeded booleans, then scan, repair, rescan, and aggressive repair only if n-gons remain `[search]` (`https://www.blenderbros.com/blog/boolean-workflow-blender-hard-surface-modeling-tutorial` and related) |

Cutter add-ons:

- **BoxCutter** (Hard Ops / HOPScutter family): draw a shape on a surface and it cuts in; it extrudes along the surface normal, so flipped normals cut the wrong way. Cutter types: ngon, box, circle, custom. Options: "Shift to live" keeps a cut editable in object mode; "Keep mods" keeps selected modifiers live on a cutter; the bc_transformer widget moves or duplicates booleans. Limits: "Boxcutter was not made with that emphasis [precision] due to boolean limitations"; cyclic ngons often need thickness; knife box can make materials disappear; very small drawings can trigger the repeat shape; mirror and some keymaps interfere with knife cuts. `[read]` `https://boxcutter-manual.readthedocs.io/en/latest/faq/`
- **Hard Ops**: management layer for bevels, edge sharpening, mirrors, arrays and booleans created by BoxCutter, plus bake-down. Sold separately or bundled (vendor pages). `[search]` `https://superhivemarket.com/products/hard-ops--boxcutter-ultimate-bundle`
- **Hard Ops course note**: keep the workflow non-destructive; leave the sort-modifiers step in place because order matters. `[search]` `https://blender-life.blogspot.com/2026/01/blender-school-hard-ops-and-boxcutter.html`

Not verified for step 1: Mesh decals, Shrinkwrap and Solidify settings beyond names, reference image planes (see 5), and any Blender manual text for Array, Solidify and Shrinkwrap.

### 2. Faceted low-poly stylisation

- **Decimate** modes (Blender manual, read via search snippets, not fetched): `[search]` `https://docs.blender.org/manual/en/4.3/modeling/modifiers/generate/decimate.html`
  - Collapse (default): merges vertices by shape; Ratio sets remaining faces.
  - Un-Subdivide: undoes subdivision; intended for grid-based topology; Iterations; results unexpected after edits; use even counts.
  - Planar: for mostly flat forms; Angle Limit dissolves edges whose form angle is higher than the limit; Delimit protects borders where normals flip, material boundaries, UV seams and sharp edges.
  - The Decimate page read (`https://docs.blender.org/manual/en/4.2/modeling/modifiers/generate/decimate.html`) returned navigation only: not verified from the body text.
- **Triangulate, flat shading, manual face layout**: not read. Not verified.
- **Keeping hard areas crisp while curved areas facet**: the usual split is Bevel with Limit Method Weight or Angle on hard edges, and Smooth by Angle or Weighted Normal for shading. `[read]` for Bevel Limit Method; the shading split itself is `[search]`.
- **Per-face colour variation** (random per face or per island; vertex colours; baked lighting): not found in any source read. Not verified.
- **Triangle counts** for low-poly weapons, vehicles and characters: not found. Not verified. Do not cite numbers from this report.

### 3. Detail density

- Practitioner guidance: keep greeble as separate instanced objects; allocate polygons to silhouettes and major breaks, not small detail; move very small detail into texture maps. `[search]` (commercial blog) `https://www.tripo3d.ai/uk/blog/explore/hd-model-hard-surface-greeble-design-principles`
- Trim-sheet method: paint the sheet first, model pieces to fit; one source frames it as "paint the texture first, then model pieces to fit". `[search]` `https://wiki.frozenbyte.com/index.php/3D_Asset_Workflow:_Tile_Textures_and_Trimsheets`
- Form hierarchy (large, medium, small) and rest areas: general practice, not sourced from anything read. Not verified.
- Kitbashing libraries: not found in any source read. Not verified.
- Array plus boolean and decal meshes: named by the Hard Ops / BoxCutter sources; no source read on decal-mesh practice. Not verified.

### 4. Texturing

- **UV unwrapping**: Smart UV Project cuts by angle threshold; the Blender 4.3 manual and the dev manual disagree on how a higher Angle Limit changes island count and distortion. Check the live manual. `[search]` `https://docs.blender.org/manual/en/4.1/modeling/meshes/editing/uv.html`, `https://docs.blender.org/manual/en/dev/modeling/meshes/editing/uv.html`. The dev manual says Unwrap suits mechanical objects and architecture. `[search]`
- **Texel density**: no sourced figure. One informal video transcript mentions 512 px per metre as typical; single source, not verified. Forum threads say UV islands get squashed to fit trim sheets and that two UV sets can avoid density conflicts (Polycount, Roblox DevForum). `[search]`
- **Baking curvature and AO**: Substance Painter docs say the Dirt generator needs baked position, curvature, AO and world-space normal maps; Metal Edge Wear uses baked curvature and AO, and a low Curvature weight can remove all edge wear. `[search]` `https://experienceleague.adobe.com/en/docs/substance-3d-painter/using/effects/generators/dirt`, `https://experienceleague.adobe.com/en/docs/substance-3d-painter/using/effects/generators/metal-edge-wear`. Adobe's baking page says curvature is used to "damage edges" to simulate wear. `[search]` `https://helpx.adobe.com/substance-painter/using/baking.html`
- **Layer stacks and fill layers with masks**: the Painter fill-layer mask workflow was not found. Not verified. A community thread notes a missing bake is a common cause of empty edge-wear masks. `[search]`
- **Third-party Blender equivalent**: RGB Mask Master maps dirt to red (AO bake), edge wear to green (curvature bake), a patch channel to blue, with preset layers (Fill, Paint, Dirt, Edge Wear, Cavity, Grunge, Height Gradient, Top Light). Third-party. `[search]` `https://superhivemarket.com/products/rgb-mask-master/docs`
- **Projection / stencil painting from a reference, decals, lettering, emissive, glass**: not found in any source read. Not verified.

### 5. Modelling from references

- **Single-image camera calibration**: with three mutually orthogonal vanishing points, focal length and principal point can be solved together; the principal point is the orthocentre of the triangle of vanishing points; rotation then follows from the vanishing points. `[search]` `https://web.eecs.umich.edu/~fouhey/teaching/EECS442_W19/slides/17_singleview.pdf`, `https://www.isprs.org/proceedings/XXXIV/5-C7/pdf/2001-13-fv01.pdf`. Two vanishing points are not enough for full calibration; points on the ideal line are useless for focal length. `[search]`
- Principal point and focal length are tightly coupled: small principal-point errors give large focal-length errors. Many methods fix the principal point at the image centre. `[search]` (Springer and BMVC papers, not opened)
- Equations and numerical conditioning: not read in full. Verify against the originals before implementing.
- **Image planes, turntable and multi-view sheets** in Blender: not read. Not verified.

### 6. Non-destructive, re-editable modelling

- Blender's modifier stack is linear; a Geometry Nodes modifier passes geometry to the next modifier. Moving Bevel to the top of the stack is a documented-by-practice way to keep it re-editable. `[search]`
- Houdini nodes behave like a modifier stack in which any step can be revisited; locking nodes can erase the history of the chain, and users often bake a procedural base and model destructively on top. `[search]` (forum posts)
- Blender 5.0 added bundles, closures and volume grid nodes (blog claim, not checked against release notes). `[search]`
- What a "history" lets an artist change later: the parameters of each stack entry (cutter placement, bevel width, decimate ratio, angle limits) without rebuilding downstream operations. This is the stack model in the sources above. Applying a modifier ends its history. BoxCutter's "Shift to live" and "Keep mods" are examples of keeping cut history editable. `[read]` for BoxCutter

### 7. Bridges that let language models drive a 3D editor

**ahujasid/blender-mcp** `[read]` `https://github.com/ahujasid/blender-mcp`
- Two parts: a Blender addon that runs a TCP socket server inside Blender (JSON protocol, default localhost port 9876, set via `BLENDER_HOST` / `BLENDER_PORT` or `--port`) and a Python MCP server.
- README lists 9 tools: `execute_blender_code` (run Python in the open session), `look` (viewport, camera, multi-angle sheets, animation frames, several shading modes, or a render/image file), `get_scene_info`, `generate_3d` (external generators: Tripo, Hunyuan3D, Rodin, Meshy), `generate_gaussian_world`, `search_assets` / `import_asset` (Poly Haven, Sketchfab, Poly Pizza), `get_addon_status`, telemetry controls. A search snippet from a directory site said 22 tools. The README is the primary source: the two counts conflict, and the README was taken as correct.
- Licence MIT. Blender 3.0+ with Python 3.10+; Gaussian world needs Blender 5.3+.
- Stated limits: "Complex operations might need to be broken down into smaller steps." Poly Haven downloads freeze the UI on the main thread. Poly Pizza downloads can fail behind a Cloudflare challenge.
- Safety, from the README: `execute_blender_code` "allows running arbitrary Python code in Blender"; the socket has no authentication or encryption; "anyone who can reach that port can run Python inside Blender." Optional safe mode `BLENDER_MCP_SAFE_MODE=1` blocks file access, subprocesses and network access.
- Third-party reports (not verified, mostly vendor or AI-written pages): the assistant "doesn't generate meshes" and works through Blender's API; output quality "not photorealistic"; competitor says the original lacked modifiers, animation and light control and had read-only geometry nodes. Competitor and vendor claims, not verified. A related project (Blender AI MCP) is listed as archived `[search]`.

**BlenderGym** (Gu et al., CVPR 2025; arXiv 2504.01786) `[read]` `https://arxiv.org/abs/2504.01786`, `https://arxiv.org/html/2504.01786v1`
- Benchmark for VLM systems that reconstruct a goal Blender scene from a start scene by editing Python code. 245 start-goal pairs across five categories: object placement, lighting adjustment, procedural material editing, blend shape manipulation, procedural geometry editing.
- Metrics: photometric loss, negative CLIP similarity, and Chamfer distance for 3D tasks.
- 13 VLM systems were tested (GPT-4o, Claude 3.5 Sonnet, GPT-4-Turbo, Claude-3-Haiku, Gemini-1.5-flash, Qwen2-VL-7B, and others) plus a human baseline. On procedural geometry the human baseline is better on all three metrics (CD 0.334 vs GPT-4-Turbo 1.120 as the best VLM by CD).
- Failure modes: "fail to produce any executable code scripts for more than 75% of task instances in geometry editing task" for several open models; executable proposals often do not match the visual difference, especially with scripts longer than about 80 lines. Adding a code-editor model helped some open models but not consistently.
- Abstract: "even the state-of-the-art VLM system struggles with tasks relatively easy for human Blender users." `[read]`

**VIGA** (arXiv 2601.11109, January 2026) `[search]` `https://arxiv.org/abs/2601.11109v1`
- Closed-loop write, run, render, compare, revise agent; model-agnostic. Reports gains over one-shot baselines (BlenderGym 35.32%, and a self-introduced BlenderBench 124.70%). Benchmark is authors' own; limits section not read. Not verified beyond these figures.

Other bridges, not searched: unity-mcp, Fusion, Maya and Houdini bridges. Not verified.

## What this means for the design

- A tool operation set can mirror the stack: each operation (`boolean_cut`, `bevel(limit=weight|angle, harden_normals)`, `weighted_normal`, `smooth_by_angle`, `mirror`, `array`, `solidify`, `shrinkwrap`, `decimate(mode=planar|collapse|unsubdivide)`, `triangulate`) takes explicit parameters and appends to an inspectable stack, so the agent can change a parameter later. Stack order is part of the state (Weighted Normal last; Bevel near the top).
- Boolean operations should default to a stated solver and must validate manifoldness of inputs first (Fast solver fails on overlap; Exact needs Hole Tolerant for non-manifold input), because the sources say results are not guaranteed otherwise.
- Shading must be a stated tool step (Smooth by Angle with an angle), not an implicit property, because 4.1 changed the mechanism and older files behave differently.
- Planar Decimate with Angle Limit and Delimit (keep sharp, seams, material borders) is the candidate operation for large flat facets on curved forms. Triangle budgets must come from the team's own tests, since no source gave a number.
- Curvature and AO bakes are the input to edge-wear and dirt masks. The tool should bake them as an explicit step and check for empty masks, which the forum reports as a common failure.
- Avoid free-form "run arbitrary Python" as the main interface. The public bridge's own warnings, the BlenderGym failure rate for code generation, and the unauthenticated socket all point to a fixed, typed operation set with a Python escape hatch for debugging only.
- Scene and screenshot queries (`get_scene_info`, `look`-style multi-view render) match how the BlenderGym metrics and VIGA loop check results: render, compare, revise. This is the feedback loop the tool needs.
- Single-image calibration needs three orthogonal vanishing points for focal length plus principal point; otherwise assume the principal point at the image centre and state that assumption.

## Not verified / open

- Blender manual body text for: Decimate (all modes and parameters, read via search only), Boolean (read via search only), Weighted Normal, Array, Solidify, Shrinkwrap, Triangulate, Mirror, Smart UV / Unwrap settings beyond the Angle Limit conflict, and Bake (curvature, AO).
- Triangle counts for low-poly weapons, vehicles and characters.
- Per-face colour variation and faceted-look techniques (random per face, vertex colours, baked lighting).
- Mesh decals, kitbash libraries, greeble libraries, trim-sheet texel density standards.
- Substance / Blender fill-layer mask workflow and projection painting from a reference image.
- Glass canopies, emissive strips and warning stripes.
- Blender 5.x release changes to modifiers (only a blog claim read).
- Single-image calibration equations and numerical conditioning (read only at abstract level).
- Other MCP bridges for 3D editors (unity-mcp, Fusion, Maya, Houdini) and their failure reports, beyond blender-mcp and BlenderGym.
- Whether blender-mcp's tool count is 9 (README) or 22 (directory listing): conflicting, README used.

## Sources

Read (`[read]`):
- https://docs.blender.org/manual/en/4.2/modeling/modifiers/generate/bevel.html
- https://boxcutter-manual.readthedocs.io/en/latest/faq/
- https://github.com/ahujasid/blender-mcp
- https://arxiv.org/abs/2504.01786
- https://arxiv.org/html/2504.01786v1

Seen in search results only (`[search]`):
- https://docs.blender.org/manual/en/4.3/modeling/modifiers/generate/decimate.html
- https://docs.blender.org/manual/en/4.2/modeling/modifiers/generate/booleans.html
- https://docs.blender.org/manual/en/4.2/modeling/modifiers/normals/smooth_by_angle.html
- https://blenderartists.org/t/blender-4-1-auto-smooth-is-now-a-modifier-only/1488922
- https://projects.blender.org/blender/blender/issues/119633
- https://superhivemarket.com/products/hard-ops--boxcutter-ultimate-bundle
- https://blender-life.blogspot.com/2026/01/blender-school-hard-ops-and-boxcutter.html
- https://www.blenderbros.com/blog/boolean-workflow-blender-hard-surface-modeling-tutorial
- https://www.tripo3d.ai/uk/blog/explore/hd-model-hard-surface-greeble-design-principles
- https://wiki.frozenbyte.com/index.php/3D_Asset_Workflow:_Tile_Textures_and_Trimsheets
- https://docs.blender.org/manual/en/4.1/modeling/meshes/editing/uv.html
- https://docs.blender.org/manual/en/dev/modeling/meshes/editing/uv.html
- https://experienceleague.adobe.com/en/docs/substance-3d-painter/using/effects/generators/dirt
- https://experienceleague.adobe.com/en/docs/substance-3d-painter/using/effects/generators/metal-edge-wear
- https://helpx.adobe.com/substance-painter/using/baking.html
- https://superhivemarket.com/products/rgb-mask-master/docs
- https://web.eecs.umich.edu/~fouhey/teaching/EECS442_W19/slides/17_singleview.pdf
- https://www.isprs.org/proceedings/XXXIV/5-C7/pdf/2001-13-fv01.pdf
- https://arxiv.org/abs/2601.11109v1
- https://openaccess.thecvf.com/content/CVPR2025/html/Gu_BlenderGym_Benchmarking_Foundational_Model_Systems_for_Graphics_Editing_CVPR_2025_paper.html

Attempted, not usable (navigation-only page text): `https://docs.blender.org/manual/en/4.2/modeling/modifiers/generate/decimate.html` (body not reached), `https://docs.blender.org/manual/en/4.2/modeling/modifiers/normals/weighted_normal.html`, `https://docs.blender.org/manual/en/4.2/modeling/modifiers/generate/booleans.html` (read as search summary only).
