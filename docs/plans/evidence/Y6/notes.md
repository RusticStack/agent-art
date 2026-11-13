# Y6: references that carry the subject (handover)

Branch `wp/Y6-refs-2`. Scope was cut by the coordinator to items 1 and 2. Items 3 to 6 are not started.

## State per item

| Item | State | Test | Numbers |
| --- | --- | --- | --- |
| 1 subject mask on real pictures, hints, pixel outline | done on made-up pictures, partly on real ones (see limits) | `test/y6-refs.test.js` tests 1 to 3 and 6 | IoU gradient 0.996, studded mat 0.985, floor shadow 0.994; holes 4 / 3 / 4; outline on the mat: 99 points, simplify 1 px, mean error 1.36 px, 37 true corners all within 3 px; 0.5 to 1.1 s at 640 x 300, 2 to 5 s at 1600 px |
| 2 inner forms as regions, compare by region | done on made-up pictures, partly on real ones | tests 4, 6, 7 | each drawn part is one region; ids stable; compare lists the missing parts in metres and the score rises when they are added |
| 3 sheet in the real renderer | not started | | |
| 4 visual-hull first mass | not started | | |
| 5 outline_from for every part kind | not started (`outline_from` keeps its compact default: simplify 2, 64 points) | | |
| 6 parts of a whole | not started (`part_of`, `region` are accepted keys on a ref and do nothing yet) | | |
| 7 progress record | done inside compare | test 7 | `refs_history` on the model (last 12), `since_last_run` per view |
| mirrored picture by lettering | works on drawn lettering, wrong on a real picture | test 5 | see limits |

## Call shapes added

- `refs {name, refs:{<id>:{..., mask:{keep, drop, within, seed, seed_tol, bg_seed, image, pieces}}}}`
- `refs {name, outline:{id, reply?:"full", points?, simplify?}}` replies `mask`, `doubt`, `lettering`, `mirrored`, `pts_file`
- `refs {name, regions:{id, level?:1..4, crop?:[x,y,w,h], limit?, reply?:"full", path?}}`
- `compare {name, refs, level?:2, inner?:true, history?:true}` replies per view `regions`, `edges`, `since_last_run`; top level `total_regions`, `worst`
- Help: topic 3d, section "REFERENCE SETS" (eight new lines). The landing page is untouched.

## How it works (short)

- `src/model/refseg.js`: `segment` (backdrop model: light field on a grid, repeating pattern by autocorrelation, shadow rule, two colour models with a vote per small region, holes, edge snap, doubt boxes), `regionLevels` (fine regions, slivers under 2.5 px joined to the part they run along, then merged weakest edge first; four levels), `regionRecords`, `lettering`.
- `src/refops2.js`: cache, region sheet, model facet regions from a view, region and edge scores.
- `src/refops.js`, `src/model/refs.js`: wiring; outline default is 1 px with no point cap.

## Known limits (seen in the private smoke; nothing private is in the repo)

- A dark subject on a dark studded mat: the outer line follows the subject within a few pixels on most of the rim, steps are kept. It is off where a contact shadow meets a dark part (shadow kept as subject for 5 to 20 px in several places on the lower edges) and ragged for short runs at thin ends.
- Openings are found but are cut 5 to 12 px short of the rim where the subject's own shadow falls on the backdrop inside the opening. Small islands stay inside a large opening.
- Thin glowing or dark slots on the subject can be cut as false openings. They are listed in `doubt`.
- The mat of that picture is classed "smooth" (the tile model did not lower the residual by 15%).
- `doubt` boxes are coarse (up to three cells a side).
- Regions on a real picture: panels, rails, windows and housings come out as closed regions at levels 3 and 4. Rows of small features (grip ribs, gear teeth), most screws and all lettering do not. Large dark housings are split along shading, not along part edges.
- Lettering vote: wrong on the real picture (ribs and slots vote as letters). The reply words it as a guess.
- `relief` and `order` are guesses from tone and enclosure only.

## Next

1. Shadow against dark parts: needs edge evidence along the rim (a strong, continuous edge wins over colour), then the same for opening rims.
2. Region edges from part edges, not shading: weight long straight edges, drop soft gradients.
3. Rows of repeated small features as one counted group.
4. Then items 3 to 6.

## Validation

`test/y6-refs.test.js` 7 of 7, `test/y2-refs.test.js` 9 of 9 (two assertions changed: the compare sheet has a fourth column; the three-column width is checked with `inner:false`), guards `style`, `tokens`, `quality`, `k2-help` pass, cap unchanged. Tests that call compare (13 files): 96 pass, 1 fail (`x6-weapon-scene` item 8, failing before this branch).

Smoke sheets beside this file are all made-up pictures drawn by the test: `mask-*.png` (cut over truth), `outline-mat-check.png`, `regions-sheet*.png`, `compare-regions-before/after.png`.
