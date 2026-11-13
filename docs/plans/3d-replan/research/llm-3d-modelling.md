# Language models and VLMs making 3D models through code or tool calls (2023 to 2026)

Tags: `[read]` = source page fetched and read; `[search]` = seen only in a search snippet (not verified in full text). Snippet-only claims are treated as unverified where a number or licence is given.

## Answer in short

- The best-supported route is the LLM writing executable code (CadQuery for CAD, Blender Python for scenes/assets). Code is editable, re-runnable and diffable. CAD papers in 2025 move from command sequences to CadQuery Python; one reports top-1 exact match rising 58.8% to 69.3% after fine-tuning. [read: arxiv 2505.06507 abstract]
- Closed-loop visual feedback helps measurably. SceneCraft removing its inner visual-critic loop drops constraint score from 64.5 to 26.1. CADCodeVerify (render four views, ask yes/no questions, revise) improves GPT-4 point-cloud distance from 0.137 to 0.127 and compile rate 91.0% to 96.5% in few-shot. [read]
- Compile errors are the most reliable feedback signal; visual feedback is weaker. Refinement can also degrade (CodeLlama Refine-2 compile rate fell to 47.0%). [read]
- Reported failure modes: API mismatches, floating disconnected components, wrong layout/relations, executable code that is geometrically wrong, lost orientation. [read: 3DCodeBench, SceneCraft, CADCodeVerify]
- VLMs read coordinates and orientation poorly from a single image. DORI best model: 64.2% coarse / 42.9% granular orientation (fetched abstract). Egocentric/allocentric left-right errors are common. [read/search]
- Numbered-mark overlays (Set-of-Mark) produce large gains on grounding: GPT-4V RefCOCO-type REC 25.7 direct vs 86.4 with marks. [read]
- Parametric fitting: a structure-then-optimise approach (Garifullin et al.) fits procedural parameters to silhouettes with average IoU 0.89 to 0.97 on dishes/buildings, but only 0.51 to 0.57 on trees, and needs 10 to 30 minutes on a GPU workstation. CPU-only timing is not verified. [read]
- Tool design: Anthropic's guidance (read) favours capped/paged responses, a concise/detailed switch (206 vs 72 tokens in its example), actionable errors, few consolidated tools and clear namespacing. The post gives no numeric effect sizes.
- No benchmark found that scores agent image-to-3D reproduction with silhouette IoU specifically. Related benchmarks use Chamfer, executability, embedding similarity, pairwise human preference, or VLM judges.

## Findings

### 1. Text / image to CAD through code

| System / paper | What it is | Licence | Form | Size | Maintained | What it does for our need | Limits | Sources |
|---|---|---|---|---|---|---|---|---|
| Text-to-CadQuery (2025) | LLM writes CadQuery Python directly from text; 170k CadQuery annotations added to Text2CAD; six open LLMs fine-tuned | not verified | LLM code output | not verified | 2025 preprint | Best model top-1 exact match 69.3% (from 58.8%), Chamfer distance -48.6% [read] | Abstract only read; per-model numbers, what the baselines are, and failure modes not in abstract | https://arxiv.org/abs/2505.06507 |
| CAD-Coder (NeurIPS 2025) | CadQuery generation, SFT then GRPO with Chamfer + format reward; 110K triplets + 1.5K CoT | not verified | LLM code output | not verified | NeurIPS 2025 | Reward design for RL on code [search] | Not read | https://neurips.cc/virtual/2025/poster/118098 |
| CAD-LLM / TCADGen + CADLLM (ACL 2025) | Transformer generator for CAD command sequences, LLM refines using confidence; reported 86.4% accuracy, LCS 0.983 | not verified | command sequence | not verified | ACL 2025 | Sequence route, not code [search] | Snippet only; numbers not verified | https://arxiv.org/abs/2505.19490 |
| CAD-Llama (2025) | Pretrained LLM adapted to parametric command sequences, converted to a code-like format | not verified | code-like sequence | not verified | 2025 | Shows code-like format for LLMs [search] | Not read | https://arxiv.org/abs/2505.04481 |
| CADmium (2025) | Code LLMs fine-tuned for JSON CAD sequences; 170k+ dataset | not verified | JSON sequence | not verified | 2025 | [search] | Not read | https://arxiv.org/pdf/2507.09792 |
| FutureCAD (arXiv 2603.11831) | LLM writes CadQuery for fillet/chamfer/shell; a grounding module resolves face/edge references from natural-language queries | not verified | code + grounding | 140k models (claimed) | 2026 | Shows that topological references are the hard part [search] | Code and data not public at time of paper [search] | https://arxiv.org/html/2603.11831v1 |
| CAD-Recode (ICCV 2025) | Qwen2-1.5B with a point-cloud projector outputs CadQuery code from point clouds; 1M sketch-extrude programs | not verified | code | 1.5B parameters [search] | ICCV 2025 | Argues LLMs already know Python, so code is a natural target [search] | Not read; "consistently closer" claim is from supplement snippet | https://arxiv.org/pdf/2412.14042.pdf |
| CADCodeVerify (arXiv 2410.05340 v2) | GPT-4 writes CadQuery; compiler errors fed back; VLM asks 2 to 5 yes/no questions answered from 4 rendered views; revise | not verified | CadQuery code | CADPrompt: 200 objects | 2024 | See results below [read] | See below [read] | https://arxiv.org/html/2410.05340v2 |
| Text2CAD-Bench | 600 CadQuery examples, levels L1 to L4; executability, geometric precision and design intent reported not to correlate | not verified | benchmark | 600 | 2025 | Evaluation design [search] | Zero/few-shot single-turn only [search] | https://www.themoonlight.io/fr/review/text2cad-bench-a-benchmark-for-llm-based-text-to-parametric-cad-generation |

**Representations.** The Text-to-CadQuery abstract says prior work generated "task-specific command sequences" that must be converted to CAD vectors, and argues the direct-code route avoids that step. [read: 2505.06507] CAD-Recode argues CadQuery is chosen over a custom format because it is Python and LLMs know Python. [search] CADCodeVerify chose CadQuery over OpenSCAD for Python-based concision on complex objects. [read] Text-based mesh tokens (LLaMA-Mesh) are a third route: vertices and faces as text, LLaMA-3.1-8B fine-tuned, 8k max tokens in its model card; quality claimed "on par" with models trained from scratch. [search: arxiv 2411.09595; github nv-tlabs/LLaMA-Mesh] Its licence is reported as NSCLv1 (non-commercial) in a search summary; not verified against the licence file.

**CADCodeVerify results (GPT-4, best refine) [read].**

| Setting | Feedback | Point cloud dist. | Compile rate |
|---|---|---|---|
| Zero-shot | Generated | 0.153 | 92.0% |
| Zero-shot | CADCodeVerify | 0.132 | 94.0% |
| Few-shot | Generated | 0.155 | 96.0% |
| Few-shot | 3D-Premise | 0.137 | 91.0% |
| Few-shot | CADCodeVerify | 0.127 | 96.5% |

Other models: Gemini few-shot CADCodeVerify 0.147 / 85.0%; CodeLlama zero-shot 0.211 / 70.0%, and Refine-2 dropped its compile rate to 47.0%. Answer accuracy for the yes/no questions was 64.6% (Refine-1) and 68.2% (Refine-2); "Unclear" answers 26.6% and 19.3%. Gold human feedback gave 0.120 vs 0.137 for CADCodeVerify on a 50-item subset.

**Failure modes (reported).**
- Wrong or invalid code: compile errors dominate the early failures; compile repair is a cheap loop. [read: 2410.05340]
- Refinement can make things worse for weaker models (CodeLlama). [read]
- Structural errors missed by metrics: the authors say point-cloud and Hausdorff distance miss issues such as small gaps between a desk's legs and top. [read]
- Prompt framing changes the result (functional vs geometric wording). [read]
- Text2CAD-Bench: executability, geometric precision and design intent do not correlate. [search]
- 3DCodeBench: most failures come from API mismatches; successful renders still have disconnected or floating components. [read: arxiv 2606.01057]

**Number of iterations.** CADCodeVerify runs two refinement passes. [read] SceneCraft does not state its iteration counts. [read]

### 2. LLMs driving general 3D editors (scripts, tool calls)

**SceneCraft (ICML 2024, arXiv 2403.01248) [read].** Blender code for multi-asset scenes. Loop: Decomposer (LLM splits query into sub-scenes) -> LLM-Planner (builds relation graph: proximity, alignment, parallelism) -> LLM-Coder (writes Blender code and constraint-function arguments, runs constraint layout search, renders) -> Critic (GPT-4V reviews render against query, revises graph/scoring/args) -> outer loop merges patterns into a reusable skill library. Ablation, synthetic queries (Table 1, constraint score / CLIP similarity): full 88.9 / 69.8; without learned library 64.5 / 48.3; without inner loop 26.1 / 32.8; without relation graph 3.2 / 19.4; BlenderGPT baseline 5.6 / 24.7. The text describes removing the inner loop as a 38.4 drop, taken from the 64.5 row. Limits: the synthetic benchmark has 40 human-annotated queries; the layout often is not correct outright; BlenderGPT lists stacked boxes in a line and places trees perpendicular to a road.

**LL3M (arXiv 2508.08228, Aug 2025) [read abstract only].** Multi-agent team that plans, retrieves (BlenderRAG from Blender API docs), writes, debugs and refines Blender Python, with a shared code context across agents and self-critique "using code and visuals." No iteration count, numeric results or stated limits in the abstract. The full text was not read, so the planner/coder/critic split and the claim about visual feedback missing spatial artifacts are not verified.

**VIGA / BlenderBench (arXiv 2601.11109, Jan 2026) [read abstract only].** "Tightly coupled code-render-inspect loop": synthesise symbolic programs, render, inspect discrepancies against the input image; skills library and multimodal memory; training-free. Reported BlenderGym 35.32%, SlideBench 117.17%, BlenderBench 124.70% (gain basis not stated in abstract). Iterations and metric definitions not verified.

**3DCodeBench (arXiv 2606.01057, 31 May 2026) [read abstract only].** VLM agents turn text and image references into procedural code; 12 VLMs; test-time scaling (more thinking, multi-turn refinement) improves results; failures mostly API mismatches; floating components. Released dataset, protocol and a pairwise-human-preference arena (3DCodeArena). Snippet says 212 categories with Blender 5.0 scripts [search].

**3DHarnessBench (arXiv 2609.06535) and BlenderWorld (arXiv 2610.23986), IR3D-Bench** [search only]: frontier VLMs recovering geometry as Blender Python at graded tool-access levels; gains from richer tool access depend on model. BlenderWorld: 223 tasks; models "profoundly struggle" with fine-grained 3D spatial coherence.

**Fidelity reach.** The evidence found is for low-to-medium complexity scenes and assets. Reported weaknesses are structural (floating parts, wrong relations, placement) more than surface detail. No source found reports a fidelity level for stylised low-poly panels with many small features. "Not found."

### 3. Visual grounding limits of VLMs

- Direct coordinate prediction is poor. Set-of-Mark (arXiv 2310.11441 v2) reports GPT-4V RefCOCOg-style REC at 25.7 (direct coordinates) vs 86.4 with marks; RES mIoU 75.6 with SoM and MaskDINO masks, 90.1 with ground-truth masks. Small evaluation subsets (about 100 images, 177 instances for RefCOCO). [read]
- Mark types: the only quantitative mark-type comparison is Flickr30K Recall@1, numbers+masks 84.4 vs numbers+masks+boxes 89.2. Letters vs numbers vs masks are not compared quantitatively. [read]
- Mark placement: no quantitative test. The paper says central marks "do not necessarily bring the best performance" and gives a qualitative example where a centred mark pointed at the wrong object. [read]
- Failure cases in SoM: numeric marks confuse counting or arithmetic images; alphabetic marks unsuitable for document screenshots. [read]
- Mark-Grid (arXiv 2509.11548): grid/coordinate-scale overlay on GUI screens, Gemini-2.5-Flash on ScreenSpot-v2 from 5.50% direct to 72.09% with the overlay. Ablations reportedly favour explicit coordinate references, combined axes plus grids, and balanced grid granularity. [search only; not verified]
- Zoom: R-VLM two-stage crop-and-re-predict raised a ScreenSpot baseline from 53.4 to 61.7. [search only; not verified]
- Depth: in BLINK's relative-depth items (two marked points, which is closer), models do better with labelled points; exact counts are hard when multiple choice is removed. [search only]

What helps, per these sources: explicit labelled marks or grid lines instead of raw coordinates, crops/zoom at a second pass, side-by-side difference images, and giving numbers in text (from tools) rather than asking the model to read them. Side-by-side and text-numbers mitigations for our case are inferred from these; no source here measures them for 3D.

### 4. Spatial reasoning limits and mitigations

- DORI (arXiv 2505.21649, CC BY-SA 4.0; dataset on Hugging Face) [read]: 33,656 MCQs over 13,652 images; 26 VLMs. Best model 64.2% coarse and 42.9% granular orientation. Models strong on general spatial benchmarks stay near random on object-centric orientation. Attributed to "categorical heuristics rather than geometric reasoning." Largest drops from compound rotations and inter-object reference-frame shifts. (A search snippet quoted 54.2% / 33.0% for an earlier version; the fetched version is the one used here.)
- FlipSet (2602.15892) [search]: isolated 2D mental rotation 26.1% (near chance); theory-of-mind 90.4%; combined 10.3%. Compositional deficit.
- SpinBench (MERL TR2025-168) [search]: most open models near chance on mental rotation and perspective taking; egocentric bias; for a left turn seen from the subject's position, models often answer "right" (viewer frame).
- LRR-Bench (2507.20174) [search]: near-zero scores on multiple left/right/rotate tasks.
- Mitigations found in the tool papers [read]: SceneCraft's relation graph (proximity, alignment, parallelism) with constraint solving is the single largest ablation effect (constraint score 3.2 without it vs 88.9 with it). Explicit relations in code and constraints avoid asking the model for raw coordinates. DORI's explicit standardised reference frames were used in the benchmark's own design to isolate orientation.

### 5. Fitting parameters automatically

**Garifullin, Maiorov, Frolov (Symmetry 2024; arXiv 2310.13373 v1) [read].**
- Method: procedural generator parameters (and camera) fitted by minimising MSE silhouette loss against a reference mask. Differentiable path: memetic search (genetic + gradient) for up to 5000 iterations, then Adam for 200 to 300 iterations per stage, 3 or 4 stages, resolution doubling from 128x128. Non-differentiable path (trees): genetic algorithm with tree similarity over 20 to 30 horizontal stripes.
- Custom edge-sampling differentiable silhouette renderer; authors say it "almost doubles" speed vs Mitsuba 3 without quality loss.
- Generators: dishes and buildings (differentiable, CppAD), trees (non-differentiable, after Yi et al. 2018).
- Runtime: differentiable 10 to 20 min; trees up to 30 min. Hardware: Ryzen 7 3700X + RTX 3070; i7-7700HQ + GTX 1060. CPU-only timing not reported.
- Average IoU (Table 1): dish cup_1 0.940, cup_2 0.967, building 0.886, tree_1 0.509, tree_2 0.573. Comparators: diffSDF 6 views 0.960 / 0.502 / 0.967 / 0.876 / 0.911; Pixel2Mesh single view 0.788 / 0.513 / 0.626 (non-tree only). The authors state their method is on average worse than diffSDF and InstantNGP by IoU.
- Limits: quality capped by the generator; GA "struggles to find local minimum precisely" on trees; tiny parameter changes change tree structure; discrete parameters get zero gradient; window masks drawn by hand; the method works only for classes the generator can express. The Discussion section is still a template in v1 [read].

Other inverse-procedural work [search only]: NNProc (learned neural surrogate of procedural model, then optimisation from silhouettes); Nishida, Bousseau, Aliaga (Eurographics 2018; CNN predictions + optimisation for building mass grammars); DiffProxy (SIGGRAPH 2022; neural differentiable proxies for non-differentiable material-graph nodes). None reports CPU timings found.

### 6. Tool-interface design lessons

Anthropic, "Writing effective tools for agents" (anthropic.com/engineering/writing-tools-for-agents) [read]:
- Paginate, range-select, filter, or truncate any tool that can return much. Claude Code caps tool output at 25,000 tokens by default.
- Offer `response_format` "concise" or "detailed". Example: a Slack response was 206 tokens detailed vs 72 concise (about one-third). Detailed mode carries IDs for follow-up calls.
- Errors must say what to change and show the correct input format, not return opaque codes or tracebacks.
- "More tools don't always lead to better outcomes." Consolidate multi-step operations (for example one `schedule_event` instead of list/list/create). Avoid overlapping tools because they "distract agents from pursuing efficient strategies."
- Namespacing by service/resource; the post says prefix vs suffix choice has "non-trivial effects" on evals.
- Descriptions written for a new hire; unambiguous parameter names (`user_id` not `user`); strict data models; return high-signal fields.
- Measured results: held-out accuracy charts for two MCP servers, no numeric values in the text. The post does not show a controlled comparison of error-message wording or of tool count.
- Re-readable state vs one-shot scripts: CADCodeVerify and VIGA both keep a code file and re-render after each edit (iterative patch loop) [read]; SceneCraft keeps a reusable skill library across scenes [read]. No source here compares patch-loop and one-shot scripts directly.

### 7. Benchmarks for image-conditioned 3D reproduction by agents

| Benchmark | Input | Metrics (as read) | Status |
|---|---|---|---|
| 3DCodeBench (2606.01057) [read] | text and image to procedural code | automated metrics (not named in abstract; Chamfer and executability per snippet [search]) plus pairwise human preference (3DCodeArena) | 2026 |
| VIGA / BlenderBench (2601.11109) [read abstract] | single image to Blender scene | numbers reported; metric definitions not in abstract | 2026 |
| IR3D-Bench [search] | image to Blender Python recreation | not read | not verified |
| BlenderWorld (2610.23986) [search] | 223 tasks (text, image, video, structured) | not read | not verified |
| CADPrompt / CADCodeVerify (2410.05340) [read] | text to CadQuery | point cloud distance, Hausdorff, compile rate | 2024 |
| Text2CAD-Bench [search] | text to CadQuery | executability, geometric precision, design intent | 2025 |

No source found uses silhouette IoU as the headline metric for agent image-to-3D reproduction. Garifullin et al. use silhouette IoU for procedural fitting [read] but not for agents. Human rating appears in 3DCodeBench (pairwise) and CADCodeVerify (gold human feedback comparison) [read].

## What this means for the design

1. Make the primary authoring surface executable code (JS on Node, with a small set of tool verbs), not a free-form mesh token stream. Evidence: Text-to-CadQuery, CAD-Recode, CADCodeVerify, 3DCodeBench, VIGA. Mesh-as-text (LLaMA-Mesh) is a weaker option for the stated 8k-token limit and licence; the licence must be checked before any reuse.
2. Put compile/execution errors first in the feedback loop. They are the most reliable signal in CADCodeVerify; a second pass with rendered views adds accuracy (0.137 to 0.127 point cloud; 91.0% to 96.5% compile in few-shot) but not free of degradation for weaker models.
3. Design a verification step that answers yes/no questions from fixed reference views (0/90/180/270), and keep "unclear" as an option. The paper reports only about two-thirds of answers correct, so treat the verifier as a noisy signal.
4. Use relations, not coordinates, for placement: named relations (on top of, aligned with, symmetric about a plane) resolved by a solver. SceneCraft's ablation makes this the largest single effect. This directly addresses the orientation and left/right weaknesses in DORI, SpinBench and FlipSet.
5. Give the model numbers and labelled references instead of asking it to read them from pictures: labelled marks or grid lines on renders (Set-of-Mark, Mark-Grid: large gains reported), crops for detail, and text-stated dimensions. Verify the mark-placement and mark-type effects on our own renders; the literature does not measure them for 3D.
6. Expect and design for floating or disconnected parts and API mismatches (3DCodeBench). Add a connectivity check (single connected component per named part, or an explicit allowed list) and an API-doc lookup tool.
7. Procedural fitting: the silhouette-IoU approach works only inside a generator's expressible family (IoU 0.89 to 0.97 for simple dishes/buildings; 0.51 to 0.57 for trees). Use it for a few parameters on a structure the agent picks; expect 10 to 30 minutes per fit on a GPU machine. CPU-only feasibility is not verified.
8. Tool surface: few consolidated verbs, paged or concise responses with a detailed switch, errors that state the fix, and a named-view camera tool so the model does not have to infer frames.
9. Benchmarking our own output: silhouette IoU against a reference mask from fixed views, plus a pairwise human judgement for the look; there is no published agent benchmark using silhouette IoU to copy.

## Not verified / open

- Full text of Text-to-CadQuery, CAD-Coder, CAD-LLM/TCADGen, CAD-Llama, CADmium, CAD-Recode, FutureCAD, LL3M and VIGA not read; numbers for those are from abstracts or snippets, or unverified.
- LL3M's claim that visual feedback misses subtle spatial artifacts, and its planner/coder/critic split, are not verified.
- SceneCraft iteration counts (inner and outer loop) are not stated in the text read.
- 3DCodeBench metric names and per-model results not read (only abstract).
- Mark-Grid, R-VLM, InnerZoom, GUI-Lens and BLINK numbers are from search snippets and secondary summaries; not verified.
- SpinBench, FlipSet, LRR-Bench numbers from snippets only.
- DORI: two versions quoted with different numbers (fetched 64.2 / 42.9; snippet 54.2 / 33.0). Current version assumed to be the fetched one.
- SoM mark-type and placement effects: only one quantitative comparison (Flickr30K); letters vs numbers not compared.
- LLaMA-Mesh licence (NSCLv1, non-commercial) is from a search summary; not verified against the licence file.
- Whether any inverse-procedural fitting method runs practically on CPU only: not found.
- Anthropic tool-design post: no numeric effect sizes for error-message wording or tool count.
- No benchmark found that scores agent image-to-3D reproduction with silhouette IoU.
- Stylised low-poly target (many small formed features): no source found that measures agent fidelity at that level of detail.

## Sources

Read (fetched):
- https://arxiv.org/abs/2508.08228 (LL3M, abstract)
- https://arxiv.org/html/2403.01248v1 (SceneCraft)
- https://arxiv.org/html/2310.11441v2 (Set-of-Mark)
- https://arxiv.org/abs/2505.06507 (Text-to-CadQuery, abstract)
- https://arxiv.org/html/2410.05340v2 (CADCodeVerify)
- https://www.anthropic.com/engineering/writing-tools-for-agents (Anthropic, tool design)
- https://arxiv.org/abs/2606.01057 (3DCodeBench, abstract)
- https://arxiv.org/abs/2601.11109 (VIGA / BlenderBench, abstract)
- https://arxiv.org/abs/2505.21649 (DORI, abstract)
- https://arxiv.org/html/2310.13373v1 (Garifullin et al., inverse procedural modelling)

Search results seen (not read in full):
- https://neurips.cc/virtual/2025/poster/118098 (CAD-Coder)
- https://arxiv.org/pdf/2505.19713v3 (not used)
- https://www.themoonlight.io/fr/review/text2cad-bench-a-benchmark-for-llm-based-text-to-parametric-cad-generation (Text2CAD-Bench)
- https://arxiv.org/abs/2505.19490 (TCADGen / CADLLM)
- https://arxiv.org/abs/2505.04481 (CAD-Llama)
- https://arxiv.org/pdf/2507.09792 (CADmium)
- https://arxiv.org/html/2603.11831v1 (FutureCAD)
- https://arxiv.org/pdf/2412.14042.pdf (CAD-Recode)
- https://arxiv.org/html/2411.09595v1 (LLaMA-Mesh)
- https://github.com/nv-tlabs/LLaMA-Mesh (LLaMA-Mesh)
- https://arxiv.org/pdf/2310.11441 (Set-of-Mark PDF, too large to fetch)
- https://arxiv.org/pdf/2609.06535 (3DHarnessBench, via search: https://huggingface.co/papers/2609.06535)
- https://arxiv.org/abs/2610.23986 (BlenderWorld, via search)
- https://arxiv.org/pdf/2509.11548 (Mark-Grid, via search: https://arxiv.org/pdf/2608.03270 GUI-Lens)
- https://arxiv.org/pdf/2602.15892 (FlipSet)
- https://merl.com/publications/docs/TR2025-168.pdf (SpinBench)
- https://arxiv.org/html/2507.20174v1 (LRR-Bench)
- https://www.alphaxiv.org/abs/2604.13321.md (orientation in MLLMs)
- https://arxiv.org/pdf/2601.11109 (VIGA PDF)
- https://sotaverified.org/papers/set-of-mark-prompting-unleashes-extraordinary (SoM summary)
- https://www.emergentmind.com/papers/2310.11441 (SoM summary)
- https://www.cs.purdue.edu/cgvlab/papers/aliaga/eg18.pdf (Nishida et al.)
- https://people.scs.carleton.ca/~olivervankaick/pubs/NNProc.pdf (NNProc)
- https://par.nsf.gov/servlets/purl/10356278 (DiffProxy)
- https://orbilu.uni.lu/bitstream/10993/67036/1/CADRecode_ICCV_2025.pdf (CAD-Recode ICCV)
