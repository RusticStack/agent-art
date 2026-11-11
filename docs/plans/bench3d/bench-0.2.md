# 3D benchmark 0.2

Package Q2, branch `wp/Q2-bench02` (from `next/3d`). Fixes what undersold and mismeasured assets in
baseline 0.1 (`baseline-0.1.md`) and adds the briefs plan version 3 needs for the environments track. The
harness is `scripts/bench3d/` (see its `README.md` for every option). No subject and no judge ran for this
package: the numbers below are the harness measured on the baseline 0.1 runs, nothing was re-scored and no
baseline run directory was touched.

Baseline 0.1 scores stay comparable with each other. Scores and judgements made with 0.2 are a new
basis: the sheets, the judging rubric and the scorer checkout all differ, so the report keeps them in
separate rows and does not compute deltas across them.

## What changed

### 1. Readable sheets (`sheet.mjs`, `renderers/lit.mjs`, `glbscene.mjs`)

The default sheet layout is now `lit`. It draws the delivered `.glb` itself (colour and emissive textures,
blended and double-sided materials, flat normals where the file has none) with the engine's software
rasterizer and its own lighting:

- a neutral mid-value backdrop, brighter even light and a mild tone lift, instead of the dark field;
- a ground disc with a soft shadow for objects (no disc for scenes), a ground line in side views;
- every orthographic view fitted so the asset fills about 75% of the cell;
- a 1.8 m figure labelled `1.8 M` beside the asset in the iso and side views, for assets with a real-world
  size (`sheet.figure` of the brief; the six old briefs keep their flags in `sheet.mjs`, so their JSON and
  brief hash did not change: crate, fighter and corridor show the figure, rifle, glove and terminal do not);
- interior briefs (`interior`): three cameras inside at 1.7 m eye height, looking along the space
  (`inside A`, `B`, `C`); the close-up is pulled inside the walls;
- scene briefs (`scene`): an aerial view and three eye-level views from standing points with clear space
  around them; when most of the scene lies away from the floor (the terrace) the eye-level views look out
  toward it;
- deterministic: the same file gives the same bytes.

`--layout classic` (score.mjs, resheet.mjs) renders the baseline 0.1 layout, so old sheets can be reproduced.
One consequence of the figure: beside a 1.8 m person a 0.9 m crate fills only about half of the iso and side
cells (the other views fill about 75%). Terrace-like scenes whose far structures are 50 m away make the
terrace itself small in the orthographic views; the eye-level views are where it reads.

### 2. Judging rubric (decision D14)

The reference is now "a shipped stylised low-poly sci-fi game". A judge gives six marks per sheet, each an
integer 1-10, and an overall: silhouette, proportion, originality, detail hierarchy, colour, cohesion. The
pairwise items are unchanged. The judgement file takes the six marks; the old `{"score": n}` still ingests
(it counts as an overall without marks). The report shows per-criterion means and the overall.

### 3. Several judges

`judge.mjs ingest --judge <id>` keeps each judge's marks and pairwise decisions side by side in the run's
`visual.json` (schema 2, `judges.<id>`). It never overwrites another judge; ingesting the same id again
replaces only that judge's answers for the items of that packet. A baseline 0.1 file (schema 1) is read as
the judge `legacy`. The report shows the mean across judges, the mean absolute difference between judges
on the same item, and the number of judges.

### 4. Sameness across runs (`sameness.mjs`, a report column)

Binary silhouettes of each delivered `.glb` from the front, the side and the top, on a 64 x 64 grid after
normalising to the bounding box (turned so the longer horizontal side is x; scaled so the longest side
spans the grid, so proportions stay part of the silhouette). Two runs are compared by the intersection
over union of their silhouettes, averaged over the three views, taking the best of the four horizontal
flips. The sameness of a brief is the mean over every pair of runs, across subjects and within one.

Baseline 0.1, six runs per brief (Haiku 5.5 and Sonnet 5.5, three each), tool `a507e1d`:

| Brief | Sameness 0-1 | Near-identical pairs (overlap 0.95 or more) | Within a subject | Across subjects | Front / side / top |
|---|---:|---:|---:|---:|---|
| corridor | 0.912 | 10 of 15 | 0.912 | 0.912 | 0.958 / 0.845 / 0.933 |
| fighter | 0.899 | 4 of 15 | 0.910 | 0.891 | 0.881 / 0.901 / 0.915 |
| crate | 0.879 | 0 of 15 | 0.889 | 0.872 | 0.886 / 0.861 / 0.889 |
| terminal | 0.858 | 0 of 15 | 0.893 | 0.835 | 0.905 / 0.841 / 0.829 |
| glove | 0.634 | 0 of 15 | 0.613 | 0.647 | 0.630 / 0.556 / 0.715 |
| rifle | 0.611 | 0 of 15 | 0.616 | 0.608 | 0.561 / 0.585 / 0.688 |

The check the brief asked for holds: the six fighters (all six have the same bounds, 6.87 x 3.01 x about
9.2 m) are at 0.90, clearly above the six gloves (0.63) and the six rifles (0.61); four of the fifteen
fighter pairs overlap by 0.95 or more.

The threshold for the plain-language note is **0.8**. It sits in the gap between the two briefs where
subjects have freedom (glove, rifle: 0.61-0.63) and the four briefs that share a silhouette (0.86-0.91). It is
a note, not a verdict: crate, terminal and corridor are boxes by their brief, so they score high for a good
reason, and a brief that is a box forces some of this. Read the number per brief and against the same
brief on another tool version; the fighter at 0.90 with no box in its brief is the real finding (a template).
The report prints the note above the threshold: "the runs share almost one silhouette (a template or a
habit; a brief that asks for a box forces some of this)". A plain-box floor (the sameness two ideal boxes
of the same proportions would get, subtracted from each brief) was tried and dropped: it gave negative
excess everywhere and told nothing the raw number did not.

### 5. Four place briefs

Written like a game developer's request, no tool hints, no brands; each has hard requirements a scorer can
check on the delivered geometry (and says so in plain words in the subject prompt) and soft criteria for
the judge. They are `scene: true` (plaza, landing_platform, terrace_vista) or `interior: true` and
`body: "floor"` (hangar).

| Brief | Asks for | Critical requirements |
|---|---|---|
| `plaza` | garden plaza on a round floating platform about 30 m across | rounded platform (`footprint_fill` at most 0.93), 300 m2 of open deck, one roof of 8 m or more at least 2.4 m up covering 10% of the deck, 5 trees of at least 2 kinds; also 4 lamps, 3 benches, 3 planters, a sign, a see-through water surface, objects spread over the deck |
| `landing_platform` | a pad about 20 m across with markings, lights, a booth, railings and a parked small ship | 150 m2 of open pad, a ship (one assembly of 6 or more pieces, 4-14 m, standing on the pad), a booth, 3 flat markings; also 6 lights and 3 railing runs |
| `hangar` | an enclosed hall about 30 x 20 x 9 m, a door piece named exactly `bay_door`, floor markings, equipment, ceiling lights | 200 m2 of open floor, a ceiling covering 80% of the floor at 5 m or more, the door piece at one end, a walkable floor end to end with the door open; also 3 floor markings, 4 pieces of equipment of 2 kinds, 4 ceiling lights |
| `terrace_vista` | a terrace about 14 x 10 m with seating and planting, looking out at distant structures | 80 m2 of open terrace, 4 seats, two distant structures in two depth layers (the first 12 m or more from the terrace edge, the next 10 m or more farther); also 3 planting pieces and a parapet |

New check kinds in `checks.mjs` (geometry in `scene.mjs`, listed in the README): `instances`,
`walkable_area`, `footprint_fill`, `overhead_cover`, `coverage`, `depth_layers`; `markings` gained
`max_height_m` and `on_floor_m`, `walkable` gained `end_margin_m`. Measuring choices worth knowing:

- Objects are connected assemblies of pieces; the floor, roof slabs and the columns that hold them up are
  structure, not objects. Everything is geometry: no names except the door of the hangar, and that name
  does not contain the model's own name (a subtree match on `hangar_door` found the model root named
  `hangar`).
- One assembly counts for one requirement, in the brief's order (a bench cannot also be a planter). Benches and
  seats need to be at least 2 (1.6) times as long as deep, planters at least 0.7 m by 0.7 m, a sign at most 0.3 m
  thick, so that one filter does not satisfy another.
- `walkable_area` does not count the cell under a solid piece's flat top (a tall block, a wall, a trunk) but does
  count the area under a shell (a dome or canopy is open underneath). A very tall block without a top
  visible in the cell is still counted as open floor: a known limit.

Honest fixtures (`fixtures.mjs`: `honestPlaza`, `honestLanding`, `honestHangar`, `honestTerrace`) pass every
requirement and score 100; one grey box of any size fails the critical requirements (plaza 4, landing 5,
hangar 12, terrace 10). Each requirement kind has a failing fixture in `selftest02.mjs`.

### 6. Baseline sheets re-rendered

`scripts/bench3d/resheet.mjs` re-rendered the 36 baseline sheets with the lit layout:

- sheets: `C:/dev-overflow/claude-tmp/bench3d-02/sheets/<run id>.png` (all in one folder);
- run records: `C:/dev-overflow/claude-tmp/bench3d-02/runs/<run id>/` (`result.json` copied with the new
  `sheet` entry, `sheet.png`, the delivered `.glb`);
- packet: `C:/dev-overflow/claude-tmp/bench3d-02/packet/` (36 absolute and 54 pairwise items, seed 2) and the
  key `C:/dev-overflow/claude-tmp/bench3d-02/packet.key.json`, outside the packet.

Nothing was judged. The baseline run directories under `C:/dev-overflow/claude-tmp/bench3d/` were not
written to.

What was fixed after looking at the sheets (one per brief, then the four new briefs from their honest
fixtures): the ground disc was larger than the frame for small assets (now sized from the asset);
the plaza's second eye-level camera stood inside a tree trunk (standing points now need clear space);
the hangar's close-up looked from outside the far wall (pulled inside); the terrace's eye-level cameras
looked at nothing (they stand on the terrace and look out); the floor level of a model with a small floor and
tall far structures was picked from a tower top (now the lowest level with at least half of the largest
level's up-facing area, the rule `scene.mjs` uses).

## Run it: orchestrator commands

Paths are the defaults (`AGENT_ART_BENCH_DIR`, else `C:/dev-overflow/claude-tmp/bench3d`); run from the
repository root. `<base>` is the results directory, `<run dir>` the directory `prepare` prints.

1. Prepare a run (one per brief and subject; at least 3 per cell, `n < 3` rows are anecdotes):

       node scripts/bench3d/prepare.mjs plaza --subject sonnet-5.5

   Briefs: `corridor crate fighter glove hangar landing_platform plaza rifle terminal terrace_vista`.
   Options: `--calls N --minutes N --port N`.

2. Launch the subject on the prompt in the run directory (it needs a shell and file access, nothing else;
   from a POSIX shell):

       claude -p --model sonnet < "<run dir>/subject-prompt.md"

   or give the text of `<run dir>/subject-prompt.md` to a subagent. Wait until it has called `done`. Which
   tool permissions the subject gets is the orchestrator's decision; the harness does not change them.

3. Score it (writes `<run dir>/result.json` and `<run dir>/sheet.png`; the sheet is the lit layout, add
   `--layout classic` for the 0.1 layout):

       node scripts/bench3d/score.mjs "<run dir>"

4. Build a blind judging packet over every scored run of `<base>` (the key lands next to the packet):

       node scripts/bench3d/judge.mjs prepare --dir "<base>" --out "<base>/packet" --seed 1

5. Two judges fill in separate copies of the answer sheet (each item needs the six marks and an overall,
   pairwise needs a winner), then ingest each under its own id:

       cp "<base>/packet/judgement.json" "<base>/packet/judgement-a.json"
       cp "<base>/packet/judgement.json" "<base>/packet/judgement-b.json"
       (judge A fills judgement-a.json, judge B fills judgement-b.json)
       node scripts/bench3d/judge.mjs ingest --packet "<base>/packet" --judgement "<base>/packet/judgement-a.json" --judge opus-a
       node scripts/bench3d/judge.mjs ingest --packet "<base>/packet" --judgement "<base>/packet/judgement-b.json" --judge opus-b

   The second ingest does not touch the first judge's marks.

6. Print the report (completion, visual mean across judges, marks by criterion, judges and their
   difference, sameness, blind pairwise); add `--baseline tool:<commit prefix>` for deltas and
   `--publish --label <name>` to write `docs/plans/bench3d/results/`:

       node scripts/bench3d/report.mjs --dir "<base>"

7. Sameness alone, over any results directory:

       node scripts/bench3d/sameness.mjs "<base>" [--brief fighter,rifle]

8. Re-render the sheets of old scored runs with the lit layout and judge them with the new rubric, without
   touching the originals (this is how `bench3d-02` was made):

       node scripts/bench3d/resheet.mjs --from C:/dev-overflow/claude-tmp/bench3d --out C:/dev-overflow/claude-tmp/bench3d-02
       node scripts/bench3d/judge.mjs prepare --dir C:/dev-overflow/claude-tmp/bench3d-02/runs --out C:/dev-overflow/claude-tmp/bench3d-02/packet --seed 2

## Validation

`node scripts/bench3d/selftest.mjs` (about 45 s) covers the scripted crate subject, then `selftest02.mjs`:
sheet options (classic against lit, flags, cell counts, determinism, scene and interior views), six-mark
ingest, multi-judge ingest without overwrite, old-format ingest, the report columns, sameness on synthetic
identical, different and turned meshes, each new check kind with a failing and a passing fixture, and each
new brief loading and running its requirements against its honest fixture.
