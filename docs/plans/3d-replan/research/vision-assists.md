# Vision assists for reading reference pictures: local components for Node.js

Scope: web research only. Tags: `[read]` = source page fetched and read; `[search]` = seen only in a search snippet; "not verified" = could not confirm. Budget used: about 36 searches and fetches. Several docs.opencv.org pages returned HTTP 403 to the fetch tool, so every OpenCV.js claim here is `[search]` or not verified.

## Answer in short

- Promptable segmentation is the strongest cut-out tool. SAM (ViT-H/L/B), MobileSAM and SAM 2 are all Apache-2.0 for code and weights `[read]`. MobileSAM has documented ONNX export and a small (9.66M-parameter) pipeline `[read]`. No Node.js wrapper that runs SAM with onnxruntime-node was found; the JS packages found (miniSAM, Transformers.js) target the browser `[search]`.
- Background-matting models: BiRefNet is MIT with a documented ONNX path and a matting variant `[read]`. RMBG-1.4 is non-commercial only `[read]`, so it is out unless licensed.
- Classical: OpenCV.js (`@techstark/opencv-js`, Apache-2.0, about 10.5 MB minified) `[search]`. GrabCut and watershed tutorials exist `[search]`. Support for solvePnP, findContours, feature matching and homography in the shipped build is not verified. A custom build may be needed. Pure-JS jimp (MIT, no native deps) `[search]` covers basic I/O and processing.
- Live-wire (intelligent scissors) is a shortest-path search over a pixel graph with gradient-based costs `[search]`. Usable JS references exist (Cornerstone.js, DWV) `[search]`. A standalone library was not found.
- Depth and normals: Depth Anything V2 Small is Apache-2.0 at 24.8M parameters, but Base/Large/Giant are CC-BY-NC `[read]`. It outputs relative depth and says nothing about normals `[read]`. MoGe-2 ViT-S normal model (35M params) gives depth, points and normals, with MIT code `[read]`. CPU timings were not found for any of them.
- Image-to-3D: TripoSR is MIT for code and weights, about 6 GB VRAM by default `[read]`. SF3D needs a gated download and falls under a Stability community licence with a $1M annual-revenue threshold `[search]`. TRELLIS needs at least 16 GB of NVIDIA GPU memory `[read]`. None of the three documents a CPU timing. Mesh quality as a proportion guide is not verified.
- Camera recovery: the best-documented open method (Pautrat et al., ICCV 2023, MIT) estimates three vanishing points and focal length under a known-gravity prior, but it is a C++/CMake/Eigen/Ceres build `[read]`, which conflicts with the no-native-build rule. Depth Pro outputs metric depth and focal length in pixels, but it is GPU-first and no CPU figure was found `[read]`.
- Mirrored-text cue: Leptonica has a mirror detector (`pixMirrorDetect`) for deskewed English text `[search]`. Tesseract.js (Apache-2.0, Node 16+) `[read]` does not document mirror or OSD detection `[read]`.

## Findings

### Q1. Promptable segmentation (SAM family and successors)

| Model | What it is | Licence (code / weights) | Form | Size | ONNX | Node runtime / speed | Source |
|---|---|---|---|---|---|---|---|
| SAM ViT-H / L / B | Meta SAM, `segment-anything` | Apache-2.0 / Apache-2.0 (README states it for the model) `[read]` | PyTorch; decoder export to ONNX | Checkpoint sizes not stated on the page; not verified | Mask decoder export via `scripts/export_onnx_model.py` `[read]`; image encoder ONNX not documented on the page | No CPU timing on the page `[read]` | https://github.com/facebookresearch/segment-anything |
| MobileSAM | Distilled SAM, ViT-Tiny encoder | Apache-2.0 code `[read]`; weights licence not stated separately `[read]` | PyTorch; ONNX export supported `[read]` | Checkpoint size not stated on page `[read]`; packaged ONNX bundle (encoder+decoder) about 36.7 MB `[search]` | Yes, script `scripts/export_onnx_model.py --model-type vit_t`; tested with onnx 1.12.0 and onnxruntime 1.13.1 `[read]` | "On our own Mac i5 CPU, it takes around 3s" (unclear whether per image) `[read]`; GPU 12 ms per image `[read]` | https://github.com/ChaoningZhang/MobileSAM ; https://huggingface-proxy.pages.dev/vietanhdev/segment-anything-onnx-models |
| SAM 2.1 (Hiera) | Video and image segmentation; image mode supports automatic mask generation `[read]` | Apache-2.0 for checkpoints and code `[read]`; demo fonts SIL OFL 1.1; `cc_torch` has its own licence `[read]` | PyTorch; no ONNX on the page `[read]` | Parameters: tiny 38.9M, small 46M, base+ 80.8M, large 224.4M `[read]`. File sizes from a blog: 149 / 176 / 309 / 856 MB `[search]`, not checked against the checkpoint files | Not on the official page `[read]`; community ONNX builds exist (not verified) | FPS on A100 (torch 2.5.1, CUDA 12.4): 91.2 / 84.8 / 64.1 / 39.5 `[read]`. Per-image CPU not verified | https://github.com/facebookresearch/sam2 ; https://blog.roboflow.com/what-is-segment-anything-2 |
| EfficientSAM (Ti, S) | Masked-image-pretraining distilled SAM | Apache-2.0 `[read]`; weights licence not separately stated `[read]` | PyTorch; ONNX export scripts in repo and ONNX on a Hugging Face Space `[read]` | No file sizes on page `[read]` | Yes (export_to_onnx.py, onnx_models.py) `[read]` | No runtime numbers `[read]` | https://github.com/yformer/EfficientSAM |
| miniSAM | npm package, ONNX SAM | Not checked | ONNX; peer dependency `onnxruntime-web` (browser) `[search]` | Not verified | Yes | Browser-oriented; Node use not verified | https://cdn.jsdelivr.net/npm/minisam@0.2.0/README.md |
| Transformers.js SAM (Xenova/sam-vit-base) | ONNX conversion of SAM for Transformers.js | Not checked on the card | ONNX `[search]` | Not verified | Yes | Node support of Transformers.js not verified | https://huggingface.co/Xenova/sam-vit-base/raw/main/README.md |

Node wrapper answer: no Node.js package wrapping a SAM-family model on onnxruntime-node was found. The SAM ONNX example found is a Python notebook `[search]`. A port of the pre- and post-processing from that notebook would be custom work.

Prompt types and quality on fine structures and through-holes: not verified from the pages read. SAM-family models take point, box and mask prompts per the SAM docs, but I did not read that text in this session. Quality on thin parts and holes: no evidence found.

### Q2. Classical tools in WebAssembly

| Tool | Licence | Form | Size | Maintained | What it does for us | Limits | Source |
|---|---|---|---|---|---|---|---|
| `@techstark/opencv-js` | Apache-2.0 `[search]` | wasm + JS (bundles OpenCV.js 4.12.0 downloaded from OpenCV docs site per README) `[search]` | About 10.5 MB minified, 3.4 MB gzipped `[search]` | Version 4.12.0-release.1 listed `[search]`; release date not verified | Single package with OpenCV.js for Node or browser `[search]` | Function coverage not verified (see below); docs site returned 403 | https://www.npmjs.com/package/@opencvjs/node ; https://depscope.dev/pkg/npm/@techstark/opencv-js |
| jimp | MIT `[search]` | Pure JS | Not verified | v1.6.x listed `[search]` | Read/write JPEG, PNG, BMP, TIFF, GIF; crop, resize, pixel ops `[search]` | No vision algorithms (no GrabCut, contours) | https://npmjs.com/package/jimp |
| image-js | Not verified | Pure JS | Not verified | Not verified | Image processing, scientific focus `[search]` | Not verified | Socket.dev overview only |

OpenCV.js function coverage:
- GrabCut: an OpenCV.js tutorial exists `[search]` (the topic index lists it). Input format and behaviour on low-contrast subjects: not verified (docs page returned 403).
- Watershed: tutorial exists `[search]`.
- Canny, findContours, approxPolyDP, solvePnP, calibrateCamera, feature matching, homography: not verified in the shipped build. One fork note says solvePnP and projectPoints were "not exposed to OpenCV.js v3.4.5" and had to be added `[search]`. Treat these as needing a check of the shipped build's bindings, or a custom build using the project's `build_js.py` `[search]`.
- Stated build command in a fork: `python ./platforms/js/build_js.py build_js --disable_wasm` `[search]`. This needs Python, which the brief rules out for runtime; it applies only to a one-time build.

What GrabCut needs and how it does on low contrast: not verified. Expected input (rectangle or mask) and performance on dark-on-dark subjects must be read from the OpenCV docs before relying on it. Treat GrabCut as an unknown for this use case.

### Q3. Interactive boundary tracing

- Intelligent scissors (live-wire): Mortensen and Barrett, SIGGRAPH 1995 `[search]`; the 1998 Graphical Models paper, DOI 10.1006/gmip.1998.0480 `[search]`. The method is a shortest-path search on a pixel graph (8 neighbours) with edge costs from gradient and edge features, typically with a Dijkstra-style priority queue `[search]`. Each user click defines a seed; the path to the cursor is the boundary.
- JS implementations found: Cornerstone.js live-wire utility (TypeScript, header says based on MIT-licensed `livewire-javascript`) `[search]` at https://www.cornerstonejs.org/coverage/tools/src/utilities/livewire/livewirescissors.ts ; DWV `Scissors` class (`src/tools/livewire.js`) `[search]` at https://codeclimate.com/github/ivmartel/dwv/src/tools/livewire.js/source . Licences of these were not checked.
- Snapping a rough polygon with a residual (design inference, not from a source): for each polygon edge, run the live-wire between its endpoints on the cost map; report the mean and max distance between the traced path and the polygon edge, and the mean edge-cost along the path. This is an assumption to test.
- Active contours (snakes): not researched; not verified.

### Q4. Monocular depth and surface normals

| Model | Licence (weights) | Size / params | Outputs | CPU / ONNX | Source |
|---|---|---|---|---|---|
| Depth Anything V2 Small | Apache-2.0 `[read]` | 24.8M params `[read]`; file size not verified | Relative depth `[read]`; no normals statement `[read]` | ONNX community exports listed as Apache-2.0 `[search]`; CPU timing not found | https://github.com/DepthAnything/Depth-Anything-V2 |
| Depth Anything V2 Base / Large / Giant | CC-BY-NC-4.0 `[read]` | 97.5M / 335.3M / 1.3B params `[read]` | Relative depth | Not for commercial use | Same |
| Marigold (v1) | Apache-2.0 `[search]` | Not verified | Depth | Not verified | https://huggingface.co/prs-eth/marigold-depth-v1-0/raw/main/README.md |
| Marigold V2 | Apache-2.0 for weights; base model Qwen-Image-Edit-2509 keeps its own licence `[search]` | Not verified | Depth, see-through depth, surface normals, albedo; normals trained on Hypersim `[search]` | Diffusion; CPU not feasible in practice (not verified) | https://huggingface.co/huawei-bayerlab/marigold-v2-0 |
| MoGe-2 (normal variants) | Code MIT; DINOv2 part Apache-2.0 `[read]`. ONNX mirror licence not confirmed `[search]` | vits-normal 35M, vitb-normal 104M, vitl-normal 331M `[read]`; ONNX file ~141 MB (ViT-S), ~419 MB (ViT-B) `[search]` | Depth, point map, normals (optional), metric scale; `.ply`/`.glb` export via CLI `[read]` | ONNX documented in docs/onnx.md (not read); CPU latency not found; the 60 ms figure is A100/RTX3090 FP16 ViT-L `[read]` | https://github.com/microsoft/moge |
| MoGe-3 | Not checked | vitl 370M, vitg 1.25B `[read]` | Same as MoGe-2 | Not verified | https://github.com/microsoft/moge |
| Depth Pro (Apple) | Licence "LICENSE terms" (type not named on page) `[read]` | Checkpoint size not stated `[read]` | Metric depth in m and focal length in pixels, without intrinsics `[read]` | Stated 0.3 s for 2.25 MP on a "standard GPU" `[read]`; ONNX port exists (Jens-Duttke) `[search]`, hardware unspecified | https://github.com/apple/ml-depth-pro |

Reliability on renders of vehicles and weapons: not tested by any source found. Not verified.

### Q5. Image-to-3D and multi-view reconstruction

| Model | Licence (code / weights) | Hardware | Output | Time | Source |
|---|---|---|---|---|---|
| TripoSR | MIT for code, pretrained model and demo `[read]` | About 6 GB VRAM for one image, default options `[read]`; CPU is possible via a CPU torchmcubes build `[read]`, no CPU timing | Reconstruction saved to output directory; vertex colours by default, `--bake-texture` for texture `[read]` | Under 0.5 s on A100 `[read]` | https://github.com/VAST-AI-Research/TripoSR |
| Stable Fast 3D | Stability AI Community License (free below $1M annual revenue; enterprise licence above) `[search]`. Weights are gated `[read]`. Licence text on GitHub not shown `[read]` | About 6 GB VRAM `[read]`; CPU backend if no GPU, `SF3D_USE_CPU=1`; Macs under 32 GB unified memory are advised to use CPU `[read]` | GLB with UV unwrapping, material parameters, quad remeshing then triangles `[read]` | No figures `[read]` | https://github.com/Stability-AI/stable-fast-3d ; https://huggingface.co/stabilityai/stable-fast-3d |
| TRELLIS | MIT for models and most code; some submodules have other licences `[read]` | At least 16 GB NVIDIA GPU `[read]`; no CPU | Gaussians, radiance field, mesh; GLB and PLY export `[read]` | No figures `[read]` | https://github.com/microsoft/TRELLIS |
| Hunyuan3D 2mini | Tencent Hunyuan community licence, HF tag "other"; excludes EU and UK `[search]` | Conflicting figures: 5 to 6 GB for shape, 12 to 16 GB for shape plus texture `[search]` | Not verified | Not verified | https://huggingface.co/tencent/Hunyuan3D-2mini |

Practicality without a high-end GPU: TripoSR and SF3D list roughly 6 GB; the CPU paths exist but have no timing in the sources read. Whether any output is usable as a proportion guide: not verified. None of the sources give a quality evaluation.

### Q6. Camera recovery from one perspective image

- Caprile and Torre (1990): recover focal length and principal point from one image of a cube; DOI 10.1007/BF00127813 `[search]`. No open-source implementation found `[search]`.
- Pautrat et al., "Vanishing Point Estimation in Uncalibrated Images with Prior Gravity Direction", ICCV 2023 `[search]`: three orthogonal vanishing points and unknown focal length from a gravity prior; assumes Manhattan world with three main directions `[read]`; MIT `[read]`; dependencies GCC>=9, CMake>=3.17, Eigen>=3.4, Ceres; installed by `pip install -Ive .` `[read]`. Principal-point assumption not stated `[read]`. Conflict: this is a native C++ build behind a Python wrapper, which the brief rules out for runtime use. It could be used as an offline tool, or re-implemented.
- Solver for uncalibrated images without gravity: the same repo includes solvers for other cases (per README) `[read]`.
- fSpy: mentioned in a Q&A snippet as a practical tool for focal length from perspective `[search]`; not verified.
- Focal length from a learned model: Depth Pro outputs focal length in pixels `[read]` (see Q4).
- PnP: solvePnP availability in OpenCV.js not verified (see Q2). Pure-JS PnP has not been researched.

### Q7. Background matting and salient-object models

| Model | Licence | Size / params | ONNX | Speed | Source |
|---|---|---|---|---|---|
| BiRefNet (main, swin_v1_large) | MIT `[read]` | 221M params (HF card) `[search]`; file size not on GitHub page `[read]` | Yes, documented; "we converted from .pth to .onnx"; ONNX ~165 ms (SwinL) and ~93.8 ms (SwinT) on A100 `[read]` | PyTorch A100 FP32 86.8 ms, FP16 69.4 ms (reference only) `[read]`; 4.8 GB FP32 and 3.5 GB FP16 memory `[read]`. CPU not verified | https://github.com/ZhengPeng7/BiRefNet |
| BiRefNet lite, swin_v1_t | MIT (repo-level) `[read]`; variant licence not checked | Not stated | Not verified | Not verified | https://huggingface.co/ZhengPeng7/BiRefNet_lite `[search]` |
| BiRefNet matting variants (BiRefNet-matting, HR-matting) | MIT repo-level `[read]` | Not stated | Not verified | Not verified | https://github.com/ZhengPeng7/BiRefNet |
| RMBG-1.4 | Non-commercial only; commercial use needs an agreement with BRIA `[read]` (two different purchase links on the card) | ONNX: 176 MB fp32, 88.4 MB fp16, 44.4 MB int8 `[search]` | Yes `[search]` | Not verified | https://huggingface.co/briaai/RMBG-1.4 |

Do they beat promptable segmentation for studio cut-outs? Not tested by any source. BiRefNet's matting variants target soft alpha (hair, fine edges), which SAM-family masks do not produce, so they are a different output. Whether they beat SAM on dark-on-dark studio shots: not verified.

### Q8. Text spotting and mirror detection

- Leptonica `pixMirrorDetect` and `pixMirrorDetectDwa`: left-right flip detection on deskewed 1-bpp English text, using ascender asymmetry (b, h, k extend right; d extends left) `[search]`. Leptonica also documents a rotation then flip sequence `[search]`. Source: https://metacpan.org/pod/Image::Leptonica::Func::flipdetect (a Perl binding page, `[search]`) and https://android.googlesource.com/platform/external/tesseract/+/refs/heads/main/liblept/flipdetect.c `[search]`. Not read in full.
- Tesseract's orientation module handles rotation, not mirror `[search]`.
- Tesseract.js: Apache-2.0 `[read]`; Node.js v16+ (v20+ recommended for ONNX, separate) `[read]`; more than 100 languages `[read]`; no mention of OSD or mirror detection `[read]`; language data size not stated `[read]` (English file 54% smaller in v5) `[read]`. Node cache of language data is implied but not clearly documented `[read]`.
- Replicate "flip-safe-detector" model: licence not checked `[search]`.
- Practical path: run Leptonica flip detection (if the wasm build of tesseract.js exposes it, not verified) or a text-line OCR on original and mirrored image and compare confidences `[search]` (patent approach, not a library).

### Runtime facts used above

- onnxruntime-node: MIT `[search]` (page itself points to the repo for licence, `[read]`). Node 16+, 20+ recommended; CPU provider on Windows, Linux, macOS (x64 and arm64) `[read]`. CUDA binaries are installed by default on install and can be skipped with `--onnxruntime-node-install=skip` `[read]`. Version numbers differ between sources `[search]`; check `npm view onnxruntime-node version`.

## What this means for the design

- Cut-out of a dark object on a dark patterned surface: SAM-family masks (MobileSAM for CPU, or SAM 2 tiny/small if it runs on CPU) are the first candidate, with box and point prompts from the agent. Per-image CPU time for these is not verified; MobileSAM's "around 3 s on a Mac i5" is the only CPU figure found `[read]`. Plan a timing test before choosing.
- Keep SAM as the proposal stage and use a snapping step (live-wire on a gradient cost) to tighten the polygon, reporting residuals. This is a design inference from Q3.
- OpenCV.js is usable from Node as a single package, but the required functions (solvePnP, findContours, GrabCut behaviour) must be checked in the shipped build before any design depends on them.
- Depth and normals: MoGe-2 ViT-S normal (35M, MIT code) is the smallest model that gives normals `[read]`. Its ONNX weight licence needs a check. Depth Anything V2 Small is Apache-2.0 but gives no normals `[read]`.
- Image-to-3D is not a proportion guide until a quality check exists. TripoSR (MIT, about 6 GB VRAM) is the cleanest licence; SF3D and TRELLIS have licence or GPU limits `[read]`.
- Camera recovery: the best open method is a native C++ build (Pautrat et al.). Either run it offline, or re-implement the three-vanishing-point step in JS with a numerical solver. The re-implementation is not researched here.
- Avoid RMBG-1.4 for any commercially shipped asset pipeline `[read]`. BiRefNet (MIT) is the matting option to test.
- Mirror detection: Leptonica's approach is a candidate, but it is not verified in any JS build. A simple test (OCR confidence on original versus mirrored) needs a known text sample.

## Not verified / open

- SAM-family file sizes on disk (vit_h/l/b, MobileSAM ONNX pieces separately, EfficientSAM) and any Node.js onnxruntime-node timing for them.
- Prompt types and quality on fine structures and through-holes for any SAM-family model.
- A Node.js wrapper that runs SAM or SAM 2 on onnxruntime-node (none found).
- OpenCV.js: GrabCut input format and behaviour on low contrast; whether findContours, approxPolyDP, solvePnP, calibrateCamera, Canny and feature matching are in the shipped build. docs.opencv.org returned 403.
- Live-wire and snake JS libraries: licences of Cornerstone.js and DWV live-wire code; active-contour libraries not researched.
- Depth and normal models: CPU timing and ONNX file sizes for Depth Anything V2 Small and MoGe-2; reliability on vehicle and weapon renders (no source found).
- MoGe ONNX documentation (docs/onnx.md) not read; mirror-weight licence unconfirmed.
- Image-to-3D: CPU timing for TripoSR and SF3D; mesh quality as a proportion guide; Hunyuan3D licence text and VRAM (sources conflict).
- SF3D licence text (the $1M threshold comes from a Hugging Face search snippet, not from the licence file).
- Camera: Caprile-Torre implementations (none found); fSpy licence and method; principal-point assumptions of Pautrat et al.; JS PnP libraries.
- Matting: BiRefNet ONNX file sizes and CPU time; whether any matting model beats SAM on studio cut-outs (no source).
- Mirror text: Leptonica flipdetect availability in tesseract.js wasm (not verified); Replicate flip-safe-detector licence.
- Pure-JS image libraries beyond jimp (image-js licence unverified).

## Sources

Read (fetched):
- https://github.com/facebookresearch/segment-anything
- https://github.com/ChaoningZhang/MobileSAM
- https://github.com/facebookresearch/sam2
- https://github.com/DepthAnything/Depth-Anything-V2
- https://github.com/VAST-AI-Research/TripoSR
- https://github.com/microsoft/moge
- https://huggingface.co/briaai/RMBG-1.4
- https://github.com/ZhengPeng7/BiRefNet
- https://github.com/cvg/VP-Estimation-with-Prior-Gravity
- https://github.com/Stability-AI/stable-fast-3d
- https://github.com/microsoft/TRELLIS
- https://github.com/apple/ml-depth-pro
- https://github.com/naptha/tesseract.js
- https://github.com/microsoft/onnxruntime/tree/main/js/node
- https://github.com/yformer/EfficientSAM

Seen in search results only (not fetched):
- https://huggingface.co/Xenova/sam-vit-base/raw/main/README.md
- https://cdn.jsdelivr.net/npm/minisam@0.2.0/README.md
- https://huggingface.co/spaces/DoruC/Grounded-Segment-Anything/raw/434a891fb6b2299899ce4cbbfde14c3522e9b56d/segment_anything/notebooks/onnx_model_example.ipynb
- https://huggingface-proxy.pages.dev/vietanhdev/segment-anything-onnx-models
- https://blog.roboflow.com/what-is-segment-anything-2
- https://www.npmjs.com/package/@opencvjs/node
- https://depscope.dev/pkg/npm/@techstark/opencv-js
- https://mcp.depscope.dev/pkg/npm/@techstark/opencv-js
- https://npmjs.com/package/jimp
- https://socket.dev/npm/package/jimp/overview/0.1.2
- https://huggingface.co/inference4j/depth-anything-v2-small
- https://huggingface.co/Heliosoph/moge-2-vits-normal-onnx
- https://huggingface.co/huawei-bayerlab/marigold-v2-0
- https://huggingface.co/prs-eth/marigold-depth-v1-0/raw/main/README.md
- https://cloudfare-proxy.pages.dev/Jens-Duttke/DepthPro-ONNX-HighPerf
- https://github.com/fabio-sim/Depth-Anything-ONNX
- https://www.atlantis-press.com/article/126028687.pdf
- https://huggingface.co/stabilityai/stable-fast-3d
- https://huggingface.co/tencent/Hunyuan3D-2mini
- https://huggingface.co/ZhengPeng7/BiRefNet_lite
- https://arxiv.org/pdf/2308.10694
- https://openaccess.thecvf.com/content/ICCV2023/papers/Pautrat_Vanishing_Point_Estimation_in_Uncalibrated_Images_with_Prior_Gravity_Direction_ICCV_2023_paper.pdf
- https://www.cornerstonejs.org/coverage/tools/src/utilities/livewire/livewirescissors.ts
- https://codeclimate.com/github/ivmartel/dwv/src/tools/livewire.js/source
- https://insight-journal.org/pdfs/230.pdf
- https://courses.cs.washington.edu/courses/cse576/03sp/readings/mort-sigg95.pdf
- https://metacpan.org/pod/Image::Leptonica::Func::flipdetect
- https://android.googlesource.com/platform/external/tesseract/+/refs/heads/main/liblept/flipdetect.c
- https://npmjs.com/package/onnxruntime-node
- https://socket.dev/npm/package/onnxruntime-node/overview/1.24.3
- https://arxiv.org/abs/2410.02073

Failed (HTTP 403 to fetch tool):
- https://docs.opencv.org/4.x/d8/d83/tutorial_js_grabcut.html
- https://docs.opencv.org/4.8.0/d2/df0/tutorial_js_table_of_contents_imgproc.html
