# Perf baseline

Measured 2026-11-18 on branch `wp/OPT1-harness` (from `next/core3d` at `e48a7556`), on a 24-thread machine with 48 GB. Each case ran 3 times, one at a time, each run in a fresh copy of its fixture home. Cells give the median and, in brackets, the range (min to max) when the runs differ. Made with `npm run perf`; how it works is in `docs/plans/3d-replan/handover/OPT1.md`.

Columns: wall = from the start signal to the exit of the child; node peak RSS = the measured Node process; tree peak WS = sampled working set of the whole process tree (Chromium included); tree sum of peaks = each process's own peak working set, added; heap and external = peak V8 heap used and external memory; CPU = user and system time of the Node process; GPU = peak utilisation and dedicated memory of the tree from the Windows counters (readable; 0 in every case because the look renderer uses SwiftShader). Every case gave the same outputs in all runs, and `node scripts/perf/corpus.mjs --check` passed twice in a row.

Later packages add one row per case they change, with their branch and date, below this table.

| case | ok | wall ms | node peak RSS MB | tree peak WS MB | tree sum of peaks MB | heap MB | external MB | CPU user ms | CPU sys ms | GPU peak % | GPU ded. MB | free MB at start | same outputs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| audio-sfx | yes | 193 (187-198) | 96.4 (96.2-96.5) | 79.1 (78.8-96.2) | 79.9 (78.9-96.2) | 21.1 (21-22.8) | 8.7 | 156 (125-203) | 94 (46-125) | 0 | 0 | 27311 / 27298 / 27296 | yes |
| bake-occlusion | yes | 1298 (1286-1360) | 340.1 (319.9-346.3) | 333.2 (311.9-339.6) | 340.3 (313.7-347.2) | 109.1 (107.6-112.9) | 45 (23.1-45) | 1969 (1891-2000) | 375 (296-406) | 0 | 0 | 27280 / 27246 / 27193 | yes |
| canvases200-model-list | yes | 674 (648-696) | 225.1 (224.7-225.1) | 226.4 (207.8-231.7) | 232.2 (231.7-232.2) | 15.6 (15.3-17.1) | 112.2 (112.1-147) | 609 (484-672) | 235 (156-297) | 0 | 0 | 27262 / 27287 / 27581 | yes |
| empty-model-list | yes | 187 (176-188) | 86.8 (86.8-86.9) | 77.2 (77.1-77.4) | 77.9 (77.7-77.9) | 23 | 8.2 | 125 (109-187) | 63 (63-78) | 0 | 0 | 27591 / 27610 / 27523 | yes |
| fp-kit | yes | 1570 (1442-1636) | 216.9 (216.5-217.4) | 221.6 (218.2-221.9) | 224.1 (223.7-224.5) | 71.6 (65.7-82.5) | 33.2 (33.1-33.4) | 1953 (1875-1969) | 313 (235-359) | 0 | 0 | 27558 / 27793 / 27846 | yes |
| fx-muzzle | yes | 198 (184-200) | 90.3 (90-90.4) | 78.5 (78-79.4) | 79 (78-79.7) | 21.3 (21.3-21.4) | 8.5 | 125 (94-171) | 79 (78-109) | 0 | 0 | 27838 / 27829 / 27838 | yes |
| grip-compose | yes | 10763 (10492-10956) | 224.4 (224.3-224.5) | 229.5 (226.7-230.3) | 231.5 (231.5-231.6) | 18.6 (13-32.9) | 10.2 (9.8-14.6) | 10765 (10703-11750) | 766 (359-843) | 0 | 0 | 27838 / 28038 / 28102 | yes |
| hard-build-cold | yes | 581 (568-608) | 221.2 (194.9-221.6) | 217.4 (196-226.6) | 228.3 (200.4-228.7) | 31.1 (31.1-44.3) | 28.9 (7-28.9) | 1047 (969-1125) | 250 (218-296) | 0 | 0 | 28091 / 28101 / 28071 | yes |
| hard-build-store | yes | 353 (341-368) | 197.2 (186.5-197.5) | 193.8 (180.4-193.9) | 204.3 (193.6-204.6) | 29.1 (29.1-36.9) | 29.2 (6.4-29.2) | 437 (359-500) | 219 (172-375) | 0 | 0 | 28066 / 28048 / 27952 | yes |
| hud-render | yes | 313 (288-318) | 158.3 (150.4-158.3) | 150.9 (143.2-165.4) | 151.8 (151.6-165.4) | 20.7 (20.6-20.7) | 69.9 (62-69.9) | 266 (234-296) | 141 (62-141) | 0 | 0 | 27909 / 27782 / 27668 | yes |
| kit-export-glb | yes | 263 (259-268) | 110.8 (110.5-111.1) | 110.7 (107.9-111.1) | 111.1 (110.8-118.2) | 25.8 (25.7-25.8) | 10.6 | 250 (250-344) | 94 (46-94) | 0 | 0 | 27388 / 27142 / 27077 | yes |
| kit-export-skin-glb | yes | 223 (220-225) | 98.6 (98.3-99) | 100.2 (78.8-104.3) | 102.4 (79.2-104.3) | 22.2 | 9.7 | 172 (109-188) | 78 (78-156) | 0 | 0 | 27899 / 27910 / 27909 | yes |
| kit-preview-clip | yes | 291 (287-296) | 134.6 (134-134.7) | 134.4 (129.5-136.3) | 141.7 (136.3-141.8) | 33.7 (32.3-35.8) | 12.7 | 297 (250-344) | 109 (78-234) | 0 | 0 | 27882 / 27940 / 27958 | yes |
| kit-preview | yes | 321 (281-362) | 120.8 (111.5-127.3) | 126.6 (115.1-127.4) | 127.7 (116.4-134.4) | 25.8 (25.5-33.7) | 12.8 (12.8-12.9) | 343 (250-375) | 93 (0-141) | 0 | 0 | 27974 / 27901 / 27560 | yes |
| kit-render-angles | yes | 312 (303-319) | 138 (131-139.6) | 137.1 (134.2-143.8) | 143.8 (137.6-145.1) | 35.7 (34.7-37.2) | 16.8 | 296 (296-406) | 125 (94-172) | 0 | 0 | 27324 / 27161 / 27025 | yes |
| kit-render-clip | yes | 333 (333-334) | 135.9 (134.1-137) | 139 (137.1-139.6) | 143 (141.2-144.1) | 30.6 (30.4-33.8) | 17.7 (17.7-19.4) | 297 (297-312) | 156 (125-250) | 0 | 0 | 26550 / 26553 / 26368 | yes |
| kit-render-skin | yes | 220 (214-224) | 99.9 (99.6-100.6) | 99.2 (78.9-99.3) | 100.4 (79.2-102.7) | 27.6 (27.6-27.7) | 10 | 265 (250-266) | 109 (63-110) | 0 | 0 | 26421 / 26281 / 26403 | yes |
| look-clay | yes | 714 (672-738) | 136.9 (133.2-137.4) | 502 (471.6-520) | 584.1 (480-602.7) | 42.9 (39.7-43) | 18.8 | 312 (281-453) | 125 (62-156) | 0 | 0 | 26422 / 26384 / 26238 | yes |
| look-colors | yes | 656 (636-668) | 135 (133.3-137.4) | 505.4 (502.2-596.6) | 580.9 (529.2-603.8) | 40 (37.9-43.1) | 19 | 344 (235-359) | 172 (125-265) | 0 | 0 | 26142 / 26139 / 26139 | yes |
| look-textured | yes | 2060 (2030-2406) | 310.7 (303.6-333.9) | 784.8 (774.9-808.1) | 805.6 (796.4-834.4) | 90.7 (90-91.7) | 39.7 (38.8-64.7) | 2062 (1828-2078) | 469 (375-516) | 0 | 0 | 26071 / 26029 / 25901 | yes |
| planet-ice | yes | 4830 (4745-6368) | 209 (204.2-209.7) | 209 (207-211) | 216.1 (211.4-216.8) | 21.7 (21.7-27.3) | 45.4 (37.1-45.7) | 4703 (3203-5765) | 500 (359-2046) | 0 | 0 | 27532 / 27385 / 26352 | yes |
| rig-humanoid-animate | yes | 212 (207-217) | 95.1 (92.9-95.6) | 78.7 (77.4-92.6) | 79.1 (78-93.8) | 26.1 (24.5-26.3) | 8.7 | 140 (78-203) | 125 (78-156) | 0 | 0 | 26341 / 26356 / 26401 | yes |
| wear-fit | yes | 3254 (3107-3381) | 273.6 (252.6-273.9) | 277.8 (259.6-281) | 277.8 (259.6-281) | 14.3 (14.2-37.2) | 33.7 (27.7-34.9) | 3640 (3094-3875) | 672 (406-1500) | 0 | 0 | 26404 / 26341 / 26386 | yes |

## Cases

- `empty-model-list`, `canvases200-model-list`: `art_model list` on an empty home and on 200 seeded canvases (startup and workspace load).
- `kit-*`: `art_model` render (clip, angle sweep, skinned), export glb (rigged 50-part model, skinned model), preview (views, clip) on the `kit` fixture.
- `rig-humanoid-animate`, `fp-kit`, `planet-ice`, `fx-muzzle`, `audio-sfx`, `hud-render`: one call of each other tool family.
- `look-clay`, `look-colors`, `look-textured`: one look sheet per mode, browser launch included.
- `hard-build-cold`, `hard-build-store`: a small hard part built cold and from the build store.
- `bake-occlusion`, `wear-fit`, `grip-compose`: occlusion bake (24 rays, 512 px), trousers fit check on the female base, support-hand grip compose on the test carbine.

## OPT2 + OPT3 (branch `wp/OPT2-workspace`, 2026-11-18)

Before = this branch's base code, after = lazy workspace; each 3 runs, median (range), one case at a time, same machine, same session. New cases `canvases2000-model-list`, `kit2000-render-clip`, `kit-render-after-40` have their first row here. The after pass ran while the machine was busier: cases this package does not touch (3D, planet, audio) also moved 30 to 80 ms or more, and an eager-against-lazy rerun in one session gave equal times within the spread (see `docs/plans/3d-replan/handover/OPT2.md`).

| case | wall ms before | wall ms after | node peak RSS MB before | after | CPU user ms before | after |
|---|---|---|---|---|---|---|
| audio-sfx | 197 (190-202) | 248 (244-314) | 96.7 (96.6-97) | 97.2 (97.1-97.5) | 187 (172-250) | 156 (140-219) |
| bake-occlusion | 1353 (1334-1372) | 1423 (1419-1452) | 318.5 (318.4-322.6) | 322.9 (321.6-344.8) | 2125 (1953-2219) | 2062 (2000-2172) |
| canvases200-model-list | 675 (644-687) | 233 (231-239) | 224.4 (218.8-225.4) | 87.2 (87.2-87.6) | 594 (516-688) | 125 (78-188) |
| canvases2000-model-list | 5825 (5625-5853) | 270 (269-276) | 1257.8 (1256.3-1263.6) | 96.2 (96-96.5) | 6078 (6047-6125) | 219 (140-219) |
| empty-model-list | 167 (166-178) | 226 (219-240) | 87.1 (86.8-87.4) | 87.1 (87-87.2) | 188 (156-203) | 110 (78-172) |
| fp-kit | 1541 (1378-1617) | 1473 (1457-1475) | 218.5 (218.4-219.3) | 228.9 (226.8-229.8) | 1953 (1797-2031) | 1860 (1781-2000) |
| fx-muzzle | 181 (175-187) | 237 (237-250) | 90.7 (90.3-90.8) | 90.9 (90.7-91) | 140 (110-219) | 110 (47-156) |
| grip-compose | 11057 (10980-11153) | 14016 (13968-14911) | 220.8 (206.9-234.1) | 226 (210.5-234.6) | 11875 (11578-12110) | 14625 (14406-15375) |
| hard-build-cold | 584 (581-595) | 633 (633-670) | 218.5 (196-222.2) | 221.6 (215.2-221.8) | 1062 (906-1156) | 1094 (1047-1296) |
| hard-build-store | 352 (336-355) | 405 (402-412) | 197.2 (175.4-197.7) | 175.9 (172.2-176.1) | 562 (516-594) | 500 (485-500) |
| hud-render | 256 (255-257) | 338 (334-417) | 158.5 (150.6-159.2) | 158.8 (158.6-159.3) | 234 (219-265) | 234 (187-297) |
| kit-export-glb | 241 (238-249) | 322 (318-330) | 110.9 (110.9-111.9) | 106.8 (106.7-111) | 281 (219-297) | 297 (219-344) |
| kit-export-skin-glb | 213 (213-219) | 272 (264-307) | 99.1 (98.8-99.4) | 96.3 (95.9-96.4) | 171 (156-234) | 187 (141-219) |
| kit-preview | 298 (297-318) | 333 (321-338) | 120.6 (120.5-121.1) | 111.5 (111.4-130.3) | 266 (219-328) | 250 (188-344) |
| kit-preview-clip | 276 (269-290) | 373 (363-385) | 134.1 (133.9-134.8) | 133.4 (129.9-133.6) | 265 (234-313) | 390 (328-391) |
| kit-render-after-40 | 545 (539-559) | 394 (388-397) | 180.3 (180-180.3) | 132.8 (131.2-132.8) | 546 (531-609) | 297 (296-313) |
| kit-render-angles | 293 (286-320) | 376 (354-463) | 130.9 (130.9-132.2) | 137.9 (135-139) | 296 (281-297) | 313 (297-485) |
| kit-render-clip | 314 (310-321) | 394 (379-415) | 133 (132.7-133.8) | 133 (132.2-137.1) | 375 (297-390) | 375 (312-391) |
| kit-render-skin | 212 (207-219) | 267 (255-277) | 100 (100-100.5) | 98.7 | 156 (109-281) | 125 (109-125) |
| kit2000-render-clip | 5857 (5660-5876) | 478 (454-509) | 1290 (1289.7-1291.5) | 134.2 (133.8-134.6) | 6203 (5937-6250) | 344 (343-453) |
| look-clay | 692 (689-730) | 785 (725-827) | 134.1 (133.9-137.2) | 133.5 (132.6-134.2) | 312 (235-360) | 344 (281-344) |
| look-colors | 674 (657-787) | 758 (754-901) | 137 (135.5-137.1) | 137.1 (135.5-137.8) | 312 (266-407) | 344 (344-360) |
| look-textured | 2032 (2008-2093) | 2396 (2286-2437) | 308.1 (300.5-309.1) | 306 (304.1-309.9) | 1859 (1781-1954) | 2234 (1890-2359) |
| planet-ice | 4650 (4598-4895) | 6380 (4850-6541) | 208.7 (199.3-211.1) | 210.6 (204.6-218.6) | 4703 (4688-5062) | 6156 (5015-6281) |
| rig-humanoid-animate | 187 (185-196) | 284 (271-585) | 93.2 (93-95.1) | 97.1 (96.7-97.4) | 187 (140-203) | 188 (125-406) |
| wear-fit | 3104 (3052-3116) | 5123 (3603-6027) | 248.9 (247.8-256.5) | 259.5 (252.2-266.8) | 3656 (3609-3671) | 6109 (4125-6375) |

## OPT7: grip, skin and crossing search shape

Median of 3, one case at a time, same machine. Outputs identical (corpus check same).

| case | before wall ms | after wall ms | speed-up | before / after node peak RSS MB |
|---|---|---|---|---|
| grip-compose | 11081 (10577-11510) | 4147 (4063-4231) | 2.67 x | 217.4 / 207.7 |
| grip-compose-male | 11108 (10668-11446) | 4239 (4214-4327) | 2.62 x | 215.6 / 216.1 |
| pistol-two-compose | 23479 (22689-24047) | 8819 (8643-9488) | 2.66 x | 225 / 208.5 |
| wear-fit | 3051 (2985-3149) | 2750 (2744-2778) | 1.11 x | 257.6 / 248.8 |

New cases: `grip-compose-male` (the male support-hand compose), `pistol-two-compose` (the proof pistol in two hands, female, pose and both hands' reports hashed).

## OPT-N1 (Node 26 floor, compile cache), 2026-11-18, branch `wp/OPT-N1-node26`

Same machine, 3 runs each, one case at a time. "Before" was measured the same day on `next/core3d` at `1040e093` right before the edits (the machine was slower than in the OPT1 table). "After" runs with a warm compile cache (`<PERF_DIR>/compile-cache`); the one cold run (empty cache) is shown on its own. Free memory at start was 9 to 23 GB (other work on the machine).

| case | before wall ms | after wall ms (warm) | after node peak RSS MB | allocated MB |
|---|---|---|---|---|
| empty-model-list | 231 (230-238) | 100 (98-103) | 84 | 100.5 |
| kit-export-skin-glb | 271 (267-277) | 161 (160-162) | 92 | 135.3 |
| hard-build-store | 398 (376-439) | 247 (230-440) | 166.4 | 159.1 |
| cold first run (audio-sfx, empty cache) | | 206 | 98.3 | |

Every other case: not slower than the OPT1 table (full after-table in `C:\dev-overflow\claude-tmp\OPT-N1\measure-after.log`; for example grip-compose 4549, wear-fit 2551, look-textured 2002 ms). Allocated MB for the grip compose: 18,677.

Pack proof (installed package, spawn to `tools/list`): first start 117 ms with an empty cache, warm starts 68, 73, 70 ms (40% less). Unbuilt sources: 225, 163, 131 ms.

Corpus: `--check` passed twice (cold, then warm cache) and `--check --pow-legacy` passed twice: 25 of 25 same each time.

## OPT8: kernel crate (branch `wp/OPT8-kernels`, 2026-11-18)

Median of 3, one case at a time. "js" = same code with `AGENT_ART_KERNELS=js`, run right after native. Outputs identical in native, WASM and js (corpus same).

| case | wall ms before | after native | after js | node peak RSS MB before | native | js | allocated MB before | native | js |
|---|---|---|---|---|---|---|---|---|---|
| wear-fit | 2408 (2407-2673) | 1786 (1779-1813) | 2634 (2552-2773) | 227.5 | 180 | 204.7 | 7801 | 1903 | 7763 |
| grip-compose | 4770 (4524-5065) | 4294 (4263-4396) | 4398 (4338-4599) | 199.9 | 127.8 | 190.1 | 18703 | 15249 | 18674 |

## OPT5: `art_model` render path (branch `wp/OPT5-render`, 2026-11-18)

Median of 3, one case at a time, same machine, free memory 12.6 to 13.1 GB. Before = the code at `a5614126` (cases recorded there first). Outputs identical (corpus `--check` and `--check --pow-legacy`: 33 of 33 same).

| case | wall ms before | after | node peak RSS MB before | after | allocated MB before | after |
|---|---|---|---|---|---|---|
| kit-render-owner (new: 16 frames 520 x 480) | 787 (763-806) | 666 (666-754) | 230.5 | 210.2 | 2451 | 2011 |
| kit-render-clip | 284 (271-289) | 273 (272-280) | 129.6 | 131.8 | 382 | 319 |
| kit-render-angles | 266 (263-275) | 298 (238-410) | 127 | 123.6 | 368 | 268 |
| kit-render-skin | 160 (155-175) | 182 (181-185) | 96.8 | 97.6 | 135 | 131 |
| kit-render-lit (new) | 170 (169-187) | 191 (180-192) | 107.8 | 99.2 | 163 | 157 |
| kit-render-quant (new) | 237 (217-241) | 221 (221-238) | 127 | 129 | 234 | 203 |
| kit-render-near (new) | 201 (195-203) | 213 (202-216) | 108.5 | 100.1 | 188 | 166 |
| kit-preview-mood (new) | 314 (300-321) | 321 (317-335) | 121.4 | 124.8 | 532 | 542 |
| kit-preview | 255 (230-286) | 260 (249-261) | 122.2 | 125.3 | 267 | 275 |
| kit-preview-clip | 253 (243-256) | 259 (245-275) | 129.5 | 130.2 | 311 | 300 |
| kit-render-after-40 | 290 (274-292) | 286 (272-304) | 130.1 | 132.1 | 388 | 316 |

Rerun back to back later (old, then new): skin 180 / 202, lit 190 / 192, near 235 / 210 ms. The small cases move with machine load in both directions.

Target (owner call under 0.6 s and 160 MB) not reached. In the owner call the render itself now takes about 65 ms; the rest is `packImages` in `src/sheet.js` (about 240 ms and most of the 2 GB allocated: arrays per pixel), PNG deflate of the contact sheet and the canvas (about 130 ms), and the canvas save. Those files are outside this package.
## OPT10 step 1: grip search on packed frames, in TypeScript (branch `wp/OPT10-grip`, 2026-11-18)

Median of 3, one case at a time, `PERF_DIR=C:/dev-overflow/claude-tmp/OPT10/perf`. Wall time is the whole child process: about 1.4 s of it is loading the base and building the rig (`baseRig`, mesh validity), which this package does not touch. The compose and report alone (the `[run3d] compose + report` line): grip 2484 to 1147 ms, pistol in two hands 5388 to 2657 ms.

| case | wall ms before | after | node peak RSS MB before | after | allocated MB before | after | CPU user ms before | after |
|---|---|---|---|---|---|---|---|---|
| grip-compose | 4087 (3970-4540) | 2547 (2534-2572) | 203.4 | 196.2 | 18641 | 7326 | 4641 | 2937 |
| grip-compose-male | 4102 (4093-4159) | 2726 (2715-2820) | 205.3 | 209.7 | 18887 | 7903 | 4641 | 3313 |
| pistol-two-compose | 8084 (8067-8087) | 3970 (3958-4031) | 202.8 | 203.7 | 47500 | 11450 | 8547 | 4563 |

Corpus: `--check` and `--check --pow-legacy` passed on every case except the two 2000-canvas ones (not touched): all same.

## OPT-N2 (dispose scopes in the backends), 2026-11-18, branch `wp/OPT-N2-dispose`

Same machine, 3 runs each, one case at a time. "Before" on `next/core3d` at `3b0c5fbd` before the edits (24 GB free). "After" had 11 GB free (other agents on the machine). WASM memory is the size of the manifold-3d memory, read inside the run (stderr of `run3d.mjs mesh-boolean-loop`).

| case | before wall ms | after wall ms | before / after node peak RSS MB | WASM memory at iteration 1 / 200, MB |
|---|---|---|---|---|
| mesh-boolean-loop | 16865 (16187-20295) | 16959 (16727-17277) | 2041.7 / 231.3 | before 19.4 / 1956.9, after 16.2 / 16.2 |
| wear-fit | 2500 (2402-2747) | 2610 (2526-2699) | 198.8 / 229.4 | |
| hard-build-cold | 552 (498-574) | 506 (475-511) | 213.5 / 215.5 | |

wear-fit does not load the mesh or CAD backend. Its pair, rerun back to back at the same free memory: old 2510 (2485-2519) ms and 237.2 MB, new 2525 (2451-2564) ms and 231.9 MB. The gap in the first table is machine load.

New case: `mesh-boolean-loop` (a box and a level-set ball, 200 x union + difference through the mesh kernel; triangle counts and the first positions of iterations 1 and 200 are hashed).

## OPT10b grip search step 2: packed base per call, data depth, native cost (branch `wp/OPT10c-grip-native`, 2026-11-18)

Median of 3, one case at a time, `PERF_DIR=C:/dev-overflow/claude-tmp/OPT10b/perf`. The machine was shared and loaded: free memory moved between 8 and 16 GB, and the same build's compose moved by up to 20 % between runs an hour apart.

| case | wall ms before | after | node peak RSS MB before | after | allocated MB before | after | CPU user ms before | after |
|---|---|---|---|---|---|---|---|---|
| grip-compose | 2482 (2431-2522) | 2047 (2023-2093) | 132.4 | 133.0 | 3885 | 2092 | 2765 | 2343 |
| grip-compose-male | 3180 (2510-3505) | 2155 (2142-2217) | 127.3 | 128.3 | 3821 | 2072 | 3453 | 2531 |
| pistol-two-compose | 4159 (3930-4767) | 4631 (4503-4697) | 130.0 | 130.5 | 8066 | 4530 | 4531 | 4906 |

The compose alone (run3d's `compose + report` line, median of 3 or 5), pairs run back to back:

| step | grip ms | grip-male ms | pistol two-hand ms |
|---|---|---|---|
| before (next/core3d) | 1336 | 1203 | 2818 |
| step 1 (one packed base) | 1184 | 1310 | 2682 |
| step 2 (data depth), and step 1 again right after it | 1137 / 1135 | 1138 / 1143 | 3077 / 3081 |
| step 4 native | 856 to 917 | 873 to 925 | 2627 to 2910 |
| last pair: `AGENT_ART_KERNELS=js` / native | 1197 / 1099 | 1180 / 1132 | 3720 / 3857 |

The pistol's wall-time row is worse: that run was under the heavier load. In the back-to-back pair the pistol's native and js runs are within noise, and the grip gains 8 to 25 %. Allocation (independent of load) halved on every case. The native step gives the pistol under 20 % over step 3. That is the brief's stop rule: stopped there.

Corpus: `--check` and `--check --pow-legacy` all same (2000-canvas cases not run).

## OPT6 broker per home (branch `wp/OPT6-broker`, 2026-11-19)

`node scripts/perf/pipelines.mjs --mode in-process|broker [--pipelines 4]`, `PERF_DIR=C:/dev-overflow/claude-tmp/OPT6/perf`. Four (or eight) pipelines of 20 `art_model render` calls each (`kit_rig`, clip `sway`, 16 frames, 160x120) run at the same time on one home: `canvases-200` plus the kit models. Each call is a fresh `agent-art tool` process. "Total" is the sum over pipelines of each pipeline's largest client peak RSS (the clients alive at one time) plus the broker's own peak RSS (`process.resourceUsage().maxRSS`, all its threads). Before = `next/core3d` 7f4b9a53 in a side worktree; after = this branch with its defaults (2 threads on 24 logical cores, young generation 8 MB per thread). Runs alternated before / after, back to back, 31 to 33 GB free.

Rerun on the merge with `next/core3d` 16416c3e (OPT12 and OPT4 in), after the demand-scaled threads (one thread per two calls running or waiting, up to one per 3 logical cores and the budget: at most 8 on 24 cores). Before = 16416c3e in a side worktree. Median of 3 (range), before and after alternated back to back, 10.6 to 11.4 GB free (other agents running).

| pipelines | wall ms before | after | total peak MB before | after | client peak MB before | after | broker peak MB |
|---|---|---|---|---|---|---|---|
| 4 x 20 | 7399 (7346-7566) | 4939 (4889-5034) | 542 (539-543) | 520 (506-520) | 131.6 | 64.6 | 260 (246-260) |
| 8 x 20 | 11893 (11757-11913) | 8750 (8687-8757) | 1090 (1089-1093) | 915 (908-953) | 132.1 | 64.7 | 395 (389-433) |

Replies (paths normalised) and every file of the home are the same bytes in both modes, in every run (`replies_sha`, `files_sha`).

Thread scan on 8 x 20 (one run each, fixed count through `AGENT_ART_BROKER_THREADS`): 4 threads 8380 ms / 919 MB; 5 threads 7826 ms / 1015 MB; 6 threads 8203 ms / 1093 MB (before 11693 ms / 1088 MB). The first measure (fixed 2 threads, on 7f4b9a53) had 4 x 20 at 7300 ms / 504 MB but 8 x 20 at 14332 ms against 11723 ms before, 22 % slower: the calls queued behind 2 threads. Each thread holds its own copy of the program, so a fixed high count costs memory with few callers (4 threads on 4 x 20: 678 MB against 539 MB); scaling with demand keeps both rows below before.

Corpus: `--check`, `--check --pow-legacy` and `--check --broker` (every tool case through a broker started by the call) all same, 38 of 38 cases on the merge with OPT12.

## OPT9: occlusion bake kernel

Median of 3, one case at a time, `PERF_DIR=C:/dev-overflow/claude-tmp/OPT9/perf`, about 31 GB free. "before" is next/core3d with the new cases only. After: default (native, 24 threads), then `AGENT_ART_KERNELS=wasm` and `=js`, run back to back.

| case | before ms | native ms | wasm ms | js ms | allocated MB before / native / wasm / js | node peak RSS MB before / native |
|---|---|---|---|---|---|---|
| bake-1024 | 5922 (5746-5936) | 932 (930-938) | 3532 (3524-3581) | 5801 (5657-5856) | 972 / 566 / 566 / 994 | 274.0 / 273.0 |
| bake-2048 | 25730 (25639-26631) | 2395 (2357-2445) | 16493 (16378-16516) | 25644 (25191-25689) | 2657 / 963 / 971 / 2656 | 466.4 / 471.9 |
| bake-occlusion | 1220 (1210-1246) | 848 (844-852) | 1064 (1050-1070) | 1171 (1167-1178) | 713 / 537 / 536 / 705 | 304.3 / 325.0 |
| look-textured | 1848 (1829-2082) | 1775 (1774-1856) | 1787 (1763-1788) | 1763 (1762-1828) | 647 / 657 / 650 / 639 | 306.5 / 318.6 |
## OPT5b contact-sheet packer (branch `wp/OPT5b-sheet`, 2026-11-19)

`packImages` in `src/sheet.js` on typed arrays, no array per pixel, same bytes. PNG encode unchanged. Median of 3, one case at a time, about 31.9 GB free. Before / after.

| case | wall ms | node peak RSS MB | allocated MB |
|---|---|---|---|
| kit-render-owner | 679 (666-690) / 491 (462-496) | 202.1 (201.8-202.3) / 204.4 (204.3-204.6) | 2018.4 (2009.9-2018.6) / 369.9 (341.3-374) |
| kit-render-lit | 186 (182-195) / 181 (181-183) | 91.9 (90.2-100.1) / 92.1 (91.2-92.3) | 157.7 (157.5-159.9) / 142.1 (142-144.1) |
| kit-render-quant | 229 (228-230) / 226 (221-237) | 120.6 (120.5-121) / 113.1 (108.4-113.4) | 201.5 (198.4-202.5) / 183.6 (180.5-184.4) |
| kit-render-near | 197 (196-200) / 198 (197-199) | 91.8 (91.5-91.9) / 92.1 | 166.5 (163.7-170.9) / 162.7 (155.8-163.2) |
| kit-render-angles | 302 (300-390) / 269 (231-272) | 116.3 (116-117.6) / 116.5 (114.7-116.7) | 268 (267.7-272.4) / 191.4 (191.1-195.5) |
| kit-render-clip | 271 (271-284) / 254 (249-269) | 122.6 (119.4-123.1) / 125.2 (121.1-126.1) | 302.8 (301.9-304.1) / 208.4 (205-211.7) |
| kit-render-skin | 177 (173-178) / 177 (171-189) | 89.1 (89-89.7) / 90.5 (90.5-90.6) | 128.2 (125.3-130.6) / 121.6 (120.3-128.9) |
| kit-render-after-40 | 276 (273-277) / 255 (251-260) | 122.8 (118.5-123.4) / 124.6 (120.8-126) | 313.9 (311.6-314.4) / 214.7 (212.3-216.2) |
| kit-preview | 260 (259-276) / 244 (226-247) | 118.4 (117.5-118.5) / 117.3 (115.2-117.5) | 269.9 (269.6-274.3) / 188.6 (177.8-192.9) |
| kit-preview-clip | 286 (249-287) / 264 (261-265) | 122.4 (111.8-122.5) / 122.9 (122.5-123.3) | 299.9 (296.3-300.9) / 210.7 (204.8-211.1) |
| kit-preview-mood | 358 (300-370) / 321 (308-349) | 113 (112.6-113.5) / 113.5 (113.5-117.4) | 510.3 (507.8-511.7) / 431.6 (428.5-483.7) |
| kit-export-glb | 220 (219-230) / 218 (217-218) | 101.4 (101.3-101.6) / 102 (101.8-102.6) | 192.3 (192.1-197.4) / 190.9 (188.9-196.6) |
| kit-export-skin-glb | 173 (172-174) / 173 (171-186) | 87.5 (87-87.7) / 87.6 (87.5-87.8) | 133.4 (128.9-137.4) / 131.1 (128.3-133.3) |
| fx-muzzle | 162 (162-163) / 160 (159-173) | 82.9 (82.8-82.9) / 83.4 (83.1-83.5) | 118.8 (112.9-119.4) / 115.5 (113-116.5) |
| fp-kit | 1544 (1353-1637) / 1514 (1389-1570) | 209.3 (199.6-211.4) / 204.1 (199.8-209.2) | 1877.8 (1858.4-1893) / 1875.6 (1872.3-1891.7) |
| rig-humanoid-animate | 171 (165-180) / 166 (165-177) | 89.5 (89.3-90.1) / 89.9 (89.2-90) | 126.2 (123-127.3) / 129.4 (121.3-132.3) |

Corpus: `--check` and `--check --pow-legacy` all same, 32 of 32 (2000-canvas cases not run).

## OPT12: renderer as a warm service, binary transport (branch `wp/OPT12-renderer`, 2026-11-19)

Before / after, median (min-max) of 3, one case at a time, about 33 GB free. New cases `look-textured-2048` (2048 px maps with a raised decal: normal and height maps) and `look-three` (clay, colors and textured one-shot sheets in one process; after the change the run holds the renderer warm with `holdRenderer`, as a long-lived host would) were recorded in the corpus on the unchanged code.

| case | wall ms | node peak RSS MB | tree peak WS MB | tree sum of peaks MB | launches | MB to page / back / page files |
|---|---|---|---|---|---|---|
| look-clay | 541 (529-547) / 536 (525-591) | 125.6 / 126.2 | 131.5 (131.4-186.5) / 186.6 (131.7-360.5) | 132.7 / 193.3 | 1 / 1 | 0 / 0.19 / 1.97, same |
| look-colors | 548 (536-557) / 528 (526-544) | 127.2 / 128.4 | 186.4 (131.8-187.5) / 187.9 (186.7-349.1) | 193.6 / 194.3 | 1 / 1 | 0 / 0.25 / 1.97, same |
| look-textured | 1801 (1793-1802) / 1754 (1745-1788) | 320.5 / 319.3 | 720.5 (719.4-833.5) / 723.9 (718.9-741.5) | 741.5 / 745.2 | 1 / 1 | 0.03 / 0.28 / 1.97, same |
| look-textured-2048 | 4578 (4485-4634) / 4449 (4414-4562) | 687.8 / 677.7 | 950.7 (945.8-1006.5) / 921.1 (905.1-940.7) | 1343.6 / 1311.3 | 1 / 1 | 0.13 / 0.29 / 1.97, same |
| look-three | 2547 (2541-2590) / 2087 (2076-2111) | 334.1 / 330.6 | 732.3 (731.2-752.4) / 826.2 (823.4-837.6) | 1216.5 / 861.1 | 3 / 1 | 0.03 / 0.71 / 5.92 -> 1.98 |

- Bytes are counted at Playwright's client API (`C:\dev-overflow\claude-tmp\OPT12\bytes.mjs`), binary as its base64 text, because both `evaluate` and `route.fulfill` carry binary as base64 on the DevTools pipe (R12). The wire bytes do not change; what goes is the page's own base64 decode and encode loops (`atob` and `charCodeAt`, `toDataURL` text) and the base64 strings in Node.
- Short cases: the tree monitor often misses the short-lived browser (look-clay min 131 MB is node alone), so their tree peaks spread widely.
- look-three: one browser instead of three saves 460 ms and 355 MB of summed peaks, but the single warm browser peaks about 90 MB higher than any one of the three short-lived ones did (its GPU process keeps memory from the earlier sheets). Reloading the page between users did not lower it (819 MB, and 100 ms slower), so it is not done.
- No textured weapon fixture exists in the harness; `look-textured-2048` is the heavy textured case. Its maps are small PNGs (0.13 MB), so transport is not where its time goes.

Corpus: `--check` and `--check --pow-legacy` all same for the five look cases.

## OPT4: saves and undo (2026-11-19)

Before (unchanged code) / after, median of 3, `PERF_DIR=C:/dev-overflow/claude-tmp/OPT4/perf`.

| case | wall ms | node peak RSS MB | tree peak WS MB | allocated MB | CPU user ms | free MB at start |
|---|---|---|---|---|---|---|
| layer-edits-50 | 284098 (272887-303949) / 59794 (59700-59949) | 542.7 (538.3-545.7) / 297.4 (267.7-300.1) | 516.2 / 302.7 | 3145.2 / 3006.7 | 271688 / 58906 | 11503-9193 / 14687-14933 |
| kit-render-owner (pair, back to back) | 481 (477-493) / 492 (487-500) | 208.3 / 208.6 | 215.0 / 215.5 | 371.6 / 379.2 | 485 / 469 | ~14700 / ~14750 |

- A save writes the stored or last written PNG of every layer whose pixels hash (sha1) to what was encoded; only edited layers are deflated. Undo snapshots share one frozen pixel array per unchanged layer; the history byte limit still counts every snapshot in full, so trimming is unchanged.
- What remains in layer-edits-50 is one level-9 deflate of the edited 512 x 512 layer per save.
- kit-render-owner peak is unchanged (no doc.js lever: frames live in `src/modelops.js` and the encode copy in `src/base/png.js`, both outside OPT4).

Corpus: `--check` and `--check --pow-legacy` all same, including layer-edits-50.

## OPT14: fixture cache and test runs that fit in memory (2026-11-19)

Harness and test tooling only; no product file changed. `PERF_DIR=C:/dev-overflow/claude-tmp/OPT14/perf-*`.

| measure | before | after |
|---|---|---|
| full `corpus.mjs --check`, cold (no fixture built) | 1507 s | 411 s |
| full `corpus.mjs --check`, warm (fixtures cached) | 1507 s (every invocation rebuilt every fixture) | 158 s |
| canvases-2000 fixture build | about 16 min (in the cold check) | 155 s (worker threads, workers' index entries kept) |
| look folder, whole, tree peak WS | 10,208 MB in 29.5 s (`npm run t`) | 6,171 MB in 37.6 s (`npm run t3d`, default budget); 2,868 MB in 73.8 s with `--memory-mb 3000` |

- Fixture homes now come from a shared cache, `C:/dev-overflow/claude-tmp/perf-fixtures` (`PERF_FIXTURE_CACHE`), one folder per key (`scripts/perf/fixture-cache.mjs`): built in a temp folder and renamed into place, with a lock folder so a second builder waits for the first. Each run still copies its home into its own folder, now `PERF_DIR/runs/<pid>-<t>/<case>-<i>`, removed when the run passes (`PERF_KEEP_RUNS=1` keeps it). `PERF_FIXTURE_REBUILD=1` forces a build.
- canvases-2000: the calls are planned from the same seed sequence, each batch of 100 runs in a worker thread in its own side home with a fresh engine (as the sequential build did), and the workers' canvas-index entries are merged, so the final start on the full home reads nothing again (that pass alone was 285 s). `PERF_FIXTURE_WORKERS=0` is the old sequential build.
- Identity of the homes: every one of the 2,006 canvas, model and other files of canvases-2000 (and the 200 of canvases-200) is byte-equal to the old builder's; only `cache/canvas-index.json` and `cache/model-index.json` differ, by their `mtimeMs` fields (they differ between any two builds); with those zeroed and the entries sorted they are equal. `hashTree` of the homes is equal.
- Look folder: see `docs/perf/test-memory.md`.

Corpus: `--check` all same cold and warm; `--check --pow-legacy` all same cold (own fresh cache) and warm; both 2000-canvas cases included.

## OPT11a: CAD weld, packed stores, store key and pruning (branch `wp/OPT11-cad`, 2026-11-19)

Before (unchanged code) / after, median of 3, `PERF_DIR=C:/dev-overflow/claude-tmp/OPT11/perf`.

| case | wall ms | node peak RSS MB | tree peak WS MB | allocated MB | free MB at start |
|---|---|---|---|---|---|
| hard-build-cold | 474 (467-499) / 488 (461-498) | 212.2 / 190.0 | 201.5 / 190.2 | 215.7 / 220.6 | ~12100 / ~10870 |
| hard-build-store | 225 (222-229) / 227 (226-240) | 164.8 (164-187.4) / 187.5 (187.5-188); 5 runs after 189.2 (165.6-189.6) | 153.4 / 142.7 | 163.3 / 173.1 | ~12150 / ~10900 |

- The store case's node RSS is bimodal (about 165 or 188 MB per run) before and after.
- Weapon store (P2.38, private): 2156 MB plain, 284 MB packed (zstd 3). Decode is 771 MB/s for build records and 1027 MB/s for surface records.
- Store after two code edits (perf hard build, edits an hour apart): 28 KB in 11 files, against 443 KB in 33 files before.
- Weapon statement graph: width 2.51 detailed and 1.62 plain. The best 8-worker speed-up is 2.1 and 1.6 times (handover OPT11).

Corpus: `--check` and `--check --pow-legacy` all same (every case but the two 2000-canvas ones).

## B1: renderer seam, sheet corpus, renderer delta, shadow cost (branch `wp/B1-render`, 2026-11-19)

Browser backend, before (unchanged `renderer.ts`) / after (seam added), median of 3, `PERF_DIR=C:/dev-overflow/claude-tmp/B1/perf`. Renderer delta as `render-spec.md` defines it (new harness column). Free memory about 21,000 MB before and 25,000 MB after; another job was running during the before runs, so the before walls are high.

| case | wall ms | node peak RSS MB | tree peak WS MB | renderer delta MB |
|---|---|---|---|---|
| look-clay | 719 (707-758) / 620 (591-668) | 129.5 / 127.5 | 536.7 (427.4-561.8) / 557.4 (429.4-566.5) | 472.0 (362.7-497.0) / 492.7 (364.9-502.0) |
| look-colors | 679 (665-810) / 603 (584-618) | 129.9 / 129.9 | 553.0 (507.3-565.9) / 423.0 (421.4-427.1) | 488.2 (442.5-500.9) / 358.5 (356.8-362.5) |
| look-textured | 2278 (2119-2551) / 1877 (1855-1884) | 300.4 / 282.0 | 715.4 (688.9-725.6) / 689.8 (688.2-731.2) | 448.0 (421.8-457.5) / 443.5 (401.2-445.8) |
| look-textured-2048 | 5052 (4920-5166) / 4363 (4356-4562) | 682.8 / 684.8 | 941.5 (915.8-991.0) / 910.2 (907.0-996.3) | 562.6 (547.0-625.9) / 545.1 (541.8-629.6) |
| look-glass (new) | 2862 (2651-3113) / 2437 (2415-2440) | 132.6 / 132.5 | 788.8 (779.7-839.4) / 801.7 (783.2-874.7) | 723.9 (715.0-774.6) / 736.8 (718.4-809.9) |
| look-weapon (new) | 921 (894-962) / 727 (715-778) | 130.8 / 130.9 | 570.8 (549.9-686.6) / 546.9 (545.9-571.1) | 505.9 (484.9-621.8) / 482.1 (481.0-506.3) |
| look-head (new) | 1074 (1014-1312) / 890 (876-898) | 139.1 / 138.8 | 749.2 (678.9-778.3) / 679.5 (675.8-698.7) | 684.4 (613.9-713.5) / 614.7 (610.9-633.8) |
| look-place (new) | 1718 (1592-1963) / 1336 (1327-1339) | 131.6 / 132.5 | 667.4 (610.2-830.7) / 610.0 (609.6-612.4) | 602.5 (545.3-765.5) / 545.1 (544.7-547.5) |

- With the series on, the tree monitor refreshes its process list every 100 ms instead of 300 ms, so short sheets no longer miss Chromium (look-clay's tree peak was 129.5 to 532 MB before that). The monitor's extra CIM queries cost wall time; compare walls only within this table.
- The renderer delta includes Chromium's start inside `lookSheet`; the bimodal spread (about 360 or 500 MB on clay) is the sampler catching the GPU process or not.

Shadow rays through `native/kernels/src/occl.rs` (unchanged), bench `native/bench` (not shipped), `node scripts/perf/shadow-bench.mjs`. 1024 x 1024 orthographic view (az 45, el 30); p50 of 5 runs, ms per covered megapixel; i7-13700KF, 24 logical CPUs, rustc 1.100.0.

| mesh | covered px | rays | S=4: 1 / 4 / 24 threads | S=16: 1 / 4 / 24 | S=64: 1 / 4 / 24 | Mrays/s at 24 threads (S=4/16/64) |
|---|---|---|---|---|---|---|
| weapon, 212,411 tris | 141,571 (62,623 lit) | shadow | 1018 / 372 / 151 | 3712 / 1409 / 388 | 18890 / 4485 / 1220 | 11.7 / 18.3 / 23.2 |
| weapon | | occlusion | 3056 / 833 / 265 | 10411 / 3188 / 830 | 32560 / 8670 / 2470 | 15.1 / 19.3 / 25.9 |
| generated, 300,800 tris | 286,325 (216,876 lit) | shadow | 929 / 258 / 92.7 | 3091 / 918 / 265 | 11394 / 3160 / 942 | 32.7 / 45.7 / 51.5 |
| generated | | occlusion | 1768 / 482 / 141 | 6217 / 1675 / 462 | 21022 / 5748 / 1559 | 28.4 / 34.7 / 41.0 |

Corpus: `--check` all same and `--check --pow-legacy` all same (43 cases each, including the four new look cases recorded on the unchanged code).

## B2: raster core and measured numbers (branch `wp/B2-render`, 2026-11-19)

Median of 3, `PERF_DIR=C:/dev-overflow/claude-tmp/B2-render/perf`, free memory about 26,200 MB before and 28,000 MB after. Wall ms / renderer delta MB. Browser before (unchanged code) / browser after / `cpu` backend after.

| case | browser before | browser after | cpu after |
|---|---|---|---|
| look-clay | 653 / 358.6 | 639 / 424.9 | 675 / 411.7 |
| look-colors | 613 / 382.0 | 638 / 426.6 | 727 / 431.8 |
| look-weapon | 757 / 481.1 | 745 / 512.3 | 846 / 621.9 |
| look-head | 898 / 616.0 | 1008 / 590.6 | 947 / 605.3 |
| look-place | 1361 / 550.1 | 1477 / 575.3 | 1438 / 545.5 |

Head and place looked slower after, so old and new ran back to back twice (wall ms, old / new): colors 673 / 639, 656 / 643; head 934 / 972, 953 / 908; place 1416 / 1430, 1429 / 1376. The pairs overlap: the gap was machine load. Renderer delta stays bimodal on short sheets (B1). The corpus sheets run no measuring pass, so the `cpu` column draws the same bytes and only adds start-up.

Raster rate (`scripts/perf/raster-bench.mjs`, i7-13700KF, 24 logical, Windows, rustc 1.100.0, x86-64 baseline, 1 sample per pixel, p50 of 5, covered samples). M samples/s, tile 32 / 64:

| workload | 1 thread | 4 threads | 24 threads |
|---|---|---|---|
| fillrate 20000 x 8 px | 82.5 / 93.2 | 119.7 / 133.5 | 116.3 / 147.8 |
| fillrate 4000 x 32 px | 235.5 / 244.0 | 558.2 / 585.8 | 685.4 / 770.5 |
| fillrate 400 x 128 px | 373.3 / 357.4 | 927.6 / 1017.8 | 1462.1 / 1314.3 |
| sheet weapon, 8 x 700 px (ms) | 12.27 / 12.46 | 10.24 / 9.02 | 11.72 / 12.45 |
| sheet female body, 8 x 700 px (ms) | 14.47 / 12.60 | 9.57 / 8.99 | 15.85 / 13.33 |

Tile fixed at 64 px. Sheets do not scale past 4 threads (121 tiles of about 2 ms per view; thread start and copies dominate).

Browser against cpu passes (`scripts/perf/raster-compare.mjs`, every measuring pass on, 40 rows): largest border shift 1.00 px, largest overlay gap change 0.22 px (head 178.54 / 178.32), box overlay gaps 1.00 / 1.00 and 14.00 / 14.00 sheet px, fit counts within 8 pixels of tens of thousands, means within 0.13. No number moved more than one pixel.

## B4 (textures and environment on the cpu backend)

Median of 3, one case at a time, about 23.8 GB free. Before: browser backend (the default, unchanged by B4). After: `AGENT_ART_RENDERER=cpu`, where these sheets now draw on the CPU (before B4 they went to the browser on both backends).

| case | backend | wall ms | node peak RSS MB | tree peak WS MB | renderer delta MB |
|---|---|---|---|---|---|
| look-textured | browser | 2010 (1987-2084) | 286.7 | 699.3 | 449.9 (415.5-452.4) |
| look-textured | cpu | 1959 (1949-2221) | 371.3 | 355.9 | 76.7 (64.8-88.1) |
| look-textured-2048 | browser | 4449 (4346-4493) | 671.5 | 912 | 547.7 (537.2-553.7) |
| look-textured-2048 | cpu | 5046 (4971-5056) | 683.8 | 677.1 | 131.4 (-143.9-136.4) |
| look-glass | browser | 2386 (2377-2445) | 131.3 | 771.4 | 705.9 (701.1-741.5) |
| look-glass | cpu | 1094 (1083-1111) | 247.7 | 213.7 | 150.2 (123.3-160.2) |
| look-place | cpu | 1369 (1313-1376) | 238.2 | 202.9 | 139.4 (116-155.5) |
| look-clay | cpu | 451 (440-501) | 178.1 | 119.2 | 51.8 (42.9-55.6) |

Gate (OPT18 plan B4): `look-textured-2048` renderer delta at most 300 MB native: 131 MB. Sheet call (PERF_MARKS) 1980 ms cpu against the 3.0 s budget (browser 1218 ms). Cold prefilter, 24 threads, p50 of 5: studio 49 ms, reflect 51 ms (base cube in JS 25 to 31 ms); budget 300 ms.

## B5: cpu renderer as default (median of 3, one case at a time)

| case | browser wall ms | cpu wall ms | browser tree peak MB | cpu tree peak MB |
|---|---|---|---|---|
| look-clay | 614 | 476 | 473 | 120 |
| look-colors | 607 | 502 | 481 | 115 |
| look-textured | 1970 | 1911 | 730 | 367 |
| look-textured-2048 | 4191 | 5006 | 905 | 670 |
| look-glass | 2317 | 1143 | 784 | 216 |
| look-weapon | 709 | 783 | 616 | 130 |
| look-head | 873 | 941 | 742 | 214 |
| look-place | 1301 | 1279 | 639 | 220 |
| look-maps | 1226 | 1311 | 565 | 190 |

CPU time is several times higher on the cpu backend (all cores shade); memory falls by 2 to 5 times (no browser process).

## OPT11d: canonical CAD triangles

Median of 3, `PERF_DIR=C:/dev-overflow/claude-tmp/OPT11d/perf`, before = `next/core3d` 9612ab7b. Wall ms before / after: hard-build-cold 465 (456-495) / 474 (462-485); hard-build-store 233 (223-237) / 221 (217-228); bake-1024 4188 (4183-4197) / 3989 (3988-4006); look-textured 1836 (1800-1860) / 1818 (1799-1827). Compact weapon mesh step (private runner, cold high / stored high): 6994 / 10570 ms before, 7975 / 11669 ms after the fixed rule (single run; about 14 / 10 % slower). The harness rows above were measured on the first version.

## OPT11b2: CAD worker pool

Compact weapon cold build (private runner, fresh store), 3 runs alternated, `next/core3d` 7d2db756 export against the branch export: wall 198.4 s (198.2-200.3) / 115.5 s (115.2-116.2), 1.72x; tree peak WS 2633 MB (2622-2637) / 3203 MB (3151-3205) with 8 workers. Every output file byte-equal in all three pairs.

Harness, median of 3, `PERF_DIR=C:/dev-overflow/claude-tmp/OPT11b2/perf`, after: hard-build-cold 481 ms (476-491), tree 207.8 MB (no pool: fewer than 24 statements; OPT11d's row 474 (462-485)); pool-start (new) 427 ms (415-689) to 8 ready workers, node peak RSS 692 MB.

Corpus: `--check` and `--check --pow-legacy` all same; `pool-start` row recorded new.

## A4: web UI start-up per project (`scripts/perf/ui-projects.mjs`)

Fixture: flat home 400 canvases, `spaces/a` 200, `spaces/b` 200 (32x32, a link every 4th). Fresh server per run, Chromium, median of 3, `PERF_DIR=C:/dev-overflow/claude-tmp/A4/perf`, under the bench lock, probes 50/54 ms before and 52/48 ms after (fast state, agree), free memory 24.1 / 22.4 GB. "Opened" = distinct canvas files the server opened.

| case | start requests | start KB | start ms | graph requests | graph KB | graph nodes | canvases opened (flat/a/b) |
|---|---|---|---|---|---|---|---|
| before, `/` | 56 | 429.4 | 1238 | 152 | 775.4 | 400 | 400/0/0 |
| before, `/?project=a` | 56 | 429.4 | 1223 | 152 | 775.4 | 400 | 400/0/0 |
| after, `/` | 58 | 431.6 | 1387 | 154 | 777.6 | 400 | 400/0/0 |
| after, `/?project=a` | 58 | 389.5 | 1210 | 113 | 675.5 | 200 | 0/200/0 |

Unbound gains one request (`/api/projects`, the picker, sent after mount and in parallel); everything else it fetches is the same list. The separate-session unbound ms above (1238 vs 1387) did not hold up when the pair was rerun:

### A4 rerun: alternated pairs, and `/api/assets` + graph from the canvas index

Base = `next/core3d` export with its own UI build, new = this branch (canvas index version 2: assets, graph and cleanup lists read canvas views, no file). Alternated base/new, 3 pairs, one run each, own fixture copy each, under the lock; probes 47-60 ms on every run (fast state), free memory 24.8 GB. Start = page shell to network quiet; paint = top bar visible. Opened = canvas files opened after the server was up; thumbs = canvases whose PNG the page requested.

| case | start ms median (3) | paint ms median (3) | start req / KB | start opened (flat/a/b) / thumbs | graph req / KB / nodes | graph opened / thumbs |
|---|---|---|---|---|---|---|
| base `/` | 1222 (1212-1226) | 158 (146-160) | 56 / 429.4 | 400/0/0 / 31 | 152 / 775.4 / 400 | 400/0/0 / 119 |
| new `/` | 1201 (1193-1203) | 132 (128-136) | 58 / 431.6 | 31/0/0 / 31 | 154 / 777.6 / 400 | 119/0/0 / 119 |
| base `/?project=a` | 1391 (1237-1446) | 158 (156-162) | 56 / 429.4 | 400/0/0 / 31 | 152 / 775.4 / 400 | 400/0/0 / 119 |
| new `/?project=a` | 1209 (1191-1365) | 131 (127-133) | 58 / 389.5 | 0/31/0 / 31 | 113 / 675.5 / 200 | 0/78/0 / 78 |

Every canvas file opened is one whose thumbnail is shown. The unbound row is not slower (1201 vs 1222 ms, ranges do not overlap). Corpus `--check`, `--pow-legacy`, `--broker`: all cases same.

## B6: look folder test run (`npm run t3d -- test/3d/look`, scripts/perf/treepeak.mjs, one run each)

| run | wall s | tree peak WS MB | free MB at start |
|---|---|---|---|
| before (B5 with next/core3d merged) | 36.0 | 7,368 | 29,684 |
| after (cameras, shadow length, marks, faults, fit, hard edges, seams on the cpu) | 34.5 | 5,686 | 29,519 |

These are single runs, and the scheduler's parallelism makes the peak noisy. The browser is still started for the kinds left on the page (chrome-headless-shell sum of process peaks 10.4 GB after).

## B7: look folder test run under 1 GB (branch `wp/B7-render`, 2026-11-19)

`npm run t3d -- test/3d/look` under scripts/perf/treepeak.mjs, 3 runs each, alternated, about 29.6 GB free. Before: `wp/B6c-render`. Breakdown and method: `docs/plans/3d-replan/handover/B7.md`.

| run | wall s | tree peak WS MB | sum of own peaks MB |
|---|---|---|---|
| before | 31.5 (31.4-31.5) | 2,124 (2,052-2,135) | 3,419 (3,388-3,565) |
| before, runner cap only (`--jobs 2`) | 33.8 (33.7-33.9) | 1,016 (1,011-1,070) | 3,485 (3,416-3,603) |
| after (per-process cuts, at most 2 look chunks at once) | 28.5 (28.4-28.5) | 808 (806-829) | 2,916 (2,874-2,919) |

Single sheet processes, median of 3, one case at a time (before / after):

| case | wall ms | node peak RSS MB | tree peak WS MB | renderer delta MB |
|---|---|---|---|---|
| look-glass | 1567 / 1096 | 306.3 / 169.4 | 222.2 / 164.8 | 167.9 / 110.4 |
| look-textured-2048 | 4794 / 4747 | 675.0 / 676.9 | 667.3 / 668.1 | 140.8 / 104.5 |

## NB: textured build memory (branch `wp/NB-surface`, 2026-11-19)

Median of 3, alternated before / after, one case at a time, `PERF_DIR=C:/dev-overflow/claude-tmp/NB/perf`. Before: `wp/B7-render`. Breakdown: `docs/plans/3d-replan/handover/NB.md`.

| case | wall ms before / after | node peak RSS MB before / after | tree peak WS MB before / after |
|---|---|---|---|
| look-textured | 1818 (1774-1949) / 1802 (1777-1805) | 313.0 / 312.4 | 319.5 / 315.9 |
| look-textured-2048 | 4659 (4633-4726) / 4537 (4507-4584) | 681.6 / 583.1 | 673.4 / 584.8 |
| bake-1024 | 935 (933-951) / 946 (943-950) | 269.9 / 266.6 | 276.4 / 269.9 |
| bake-2048 | 2339 (2315-2405) / 2375 (2350-2453) | 466.1 / 423.3 | 468.9 / 421.9 |

`npm run t3d -- test/3d/look` tree peak median 829.7 / 822.6 MB, wall 28.4 / 28.3 s.

## A6: bound against unbound (project folders, branch `wp/A6-projects`, 2026-11-20)

Median of 3 (min-max), one case at a time, under the benchmark lock; probe 47 ms before and 47 ms after (fast state); free memory about 25.6 GB. `PERF_COUNT_OPENS=1` on every case here, so both sides carry the same open-counting wrapper. A bound case runs in a project folder whose `.agent-art.json` names a store under `spaces/` (`p0`: empty; `p20`: the `canvases-20` fixture) beside the flat home of its fixture. Flat-home opens = files the call opened outside `spaces/`.

| case | wall ms | node peak RSS MB | tree peak WS MB | allocated MB | flat-home opens | store opens |
|---|---|---|---|---|---|---|
| empty-model-list | 103 (103-104) | 79 (78.7-79.2) | 78.6 (77.1-78.8) | 104.3 | 3 | 0 |
| empty-model-list-bound | 104 (102-104) | 79.2 (78.4-79.2) | 85.5 (78.8-86) | 101.2 | 0 | 3 |
| canvases2000-model-list | 143 | 86.9 (86.6-87.1) | 91.9 (91.5-92.5) | 120.3 | 3 | 0 |
| canvases2000-model-list-bound | 107 (106-118) | 79.6 (79.6-80) | 85.8 (78.6-86.3) | 107 | 0 | 38 |
| canvases2000-list | 144 (144-145) | 87.8 (87.2-88) | 90.2 (89.8-91.6) | 123.6 | 2 | 0 |
| canvases2000-list-bound | 105 (105-108) | 79.7 (79.7-80) | 79 (78.7-85.8) | 107.3 | 0 | 37 |

The bound call in the 20-canvas store beside the 2000-canvas home opens 0 files of the flat home (`test/perf/project-bound.check.mjs`); unbound calls open 2-3 (its index files). New corpus rows: `empty-model-list-bound`, `canvases2000-model-list-bound`, `canvases2000-list-bound`, `canvases2000-list` (its reply key `updated` is the engine start time, hashed as `<T>` through the case's `untime`).
