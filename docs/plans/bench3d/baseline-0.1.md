# 3D benchmark baseline 0.1

Taken 2026-11-11 on `next/3d` at `a507e1d` (pixel style only; no smooth style, no critique tool, software
preview). Six briefs, Haiku 5.5 and Sonnet 5.5 as subjects, three independent runs per cell (36 runs).
Raw data: `results/2026-11-11-baseline-0.1.json`, sheets in `sheets/`.

## Completion (mechanical, 0-100)

| Brief | Haiku 5.5 mean (min-max) | Sonnet 5.5 mean |
|---|---|---|
| crate | 97 (91-100) | 100 |
| rifle | 100 | 100 |
| terminal | 100 | 100 |
| glove | 69 (7-100) | 100 |
| fighter | 100 | 100 |
| corridor | 80 (39-100) | 100 |

Completion is saturated: it can only show Haiku's failure rate from here on.

## Visual (blind, 1-10)

Two independent Opus judges rated each anonymised contact sheet against "a finished asset in a modern
commercial 3D game". Values are the mean of both judges over the three runs. Judge agreement: mean
absolute difference 0.31, correlation 0.90. No sheet scored above 7.

| Brief | Haiku 5.5 | Sonnet 5.5 |
|---|---:|---:|
| crate | 4.50 | 6.33 |
| rifle | 3.17 | 5.67 |
| terminal | 4.00 | 6.00 |
| glove | 3.33 | 4.00 |
| fighter | 5.33 | 5.83 |
| corridor | 4.00 | 6.00 |
| **all** | **4.06** | **5.64** |

Judges' recurring reasons: low-poly blocky shapes, simple detail, toy-like rifle proportions, optics
with no readable lens, crude glove fingers and forearms, fighters sharing one template silhouette,
corridors that read as a plain box from outside.

## Process

About 9-24 tool calls and 18-41k estimated tokens of tool traffic per asset; runs took 1-3.5 minutes.
Mean triangles: rifle 331 (Haiku) / 615 (Sonnet); fighter about 8-9k (ship template).

## Findings for the tool

- Sockets get a `socket_` prefix in the export, so a subject cannot produce an exact requested socket
  name (two Haiku fighter runs reported it).
- Nearly every Sonnet run saw the export's texture-cohesion warning (seam on the visible front, score
  0-75) and left it unfixed although the message names the fix.
- `walk_check` reports no problems when it finds no walkable areas at all.
- Subjects judge from external previews only; none looked inside the corridor.

## Notes on method

- `judge.mjs ingest` keeps one judge per run (a second ingest overwrites the first). The two-judge
  means above were computed from the two judgement files and the key outside the harness. Follow-up:
  multi-judge ingest.
- The 54 pairwise items were not judged: there is only one tool version so far.
