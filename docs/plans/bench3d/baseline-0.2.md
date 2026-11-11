# Baseline 0.1 runs re-judged under benchmark 0.2

2026-11-11. The 36 baseline runs (tool at `a507e1d`, pixel style) re-rendered with the lit sheets and
judged blind by two Opus judges with the six-criterion rubric (reference: "a shipped stylised low-poly
sci-fi game"). Absolute items only; pairwise not judged. Full report: regenerate with
`node scripts/bench3d/report.mjs --dir C:/dev-overflow/claude-tmp/bench3d-02/runs`.

| Brief | Subject | Silhouette | Proportion | Originality | Detail | Colour | Cohesion | Overall | Sameness of the brief |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| corridor | Haiku 5.5 | 4.00 | 6.67 | 5.00 | 5.67 | 5.17 | 6.33 | 5.67 | 0.91 |
| corridor | Sonnet 5.5 | 4.33 | 6.50 | 5.67 | 6.50 | 6.50 | 6.67 | 6.33 | 0.91 |
| crate | Haiku 5.5 | 5.83 | 6.83 | 5.67 | 5.33 | 6.17 | 5.67 | 5.67 | 0.88 |
| crate | Sonnet 5.5 | 6.17 | 7.00 | 5.33 | 6.67 | 6.50 | 6.67 | 6.67 | 0.88 |
| fighter | Haiku 5.5 | 6.50 | 6.00 | 5.50 | 5.50 | 4.67 | 6.33 | 5.83 | 0.90 |
| fighter | Sonnet 5.5 | 6.50 | 6.00 | 5.67 | 5.33 | 5.33 | 6.00 | 5.50 | 0.90 |
| glove | Haiku 5.5 | 4.00 | 3.50 | 3.67 | 3.50 | 4.33 | 3.83 | 3.33 | 0.63 |
| glove | Sonnet 5.5 | 4.83 | 4.83 | 4.83 | 5.50 | 5.83 | 5.17 | 4.83 | 0.63 |
| rifle | Haiku 5.5 | 4.17 | 3.33 | 3.83 | 3.00 | 3.83 | 4.50 | 3.17 | 0.61 |
| rifle | Sonnet 5.5 | 7.17 | 6.33 | 6.00 | 6.33 | 6.83 | 6.83 | 6.50 | 0.61 |
| terminal | Haiku 5.5 | 4.33 | 4.67 | 3.33 | 3.67 | 4.33 | 4.33 | 3.50 | 0.86 |
| terminal | Sonnet 5.5 | 5.83 | 6.67 | 4.83 | 5.83 | 5.67 | 6.50 | 6.00 | 0.86 |

Mean overall: Haiku 4.53, Sonnet 5.97. Judges differ by 0 to 1 point per row.

## What this shows about the measure

1. **The judges still do not agree with the owner.** The owner called the fighters "god awful" and the
   Sonnet glove "great"; the judges give the fighters 5.5 to 5.8 and the Sonnet gloves 4.8. A judge that
   sees one sheet at a time cannot see that six ships are one ship (originality 5.5), and it marks a
   high-triangle template above a hand-built 740-triangle glove.
2. **Sameness is high for anything box-shaped** (corridor, crate, terminal 0.86 to 0.91) as well as for
   the fighters (0.90). It separates free-form briefs (glove, rifle 0.61 to 0.63) from the fighter, which
   should be free-form and is not; for box briefs it needs a different normalisation (interior detail,
   part layout) to mean anything.

## Follow-ups (benchmark 0.3)

- Calibrate the judge on the owner's verdicts: anchor sheets with the owner's words in the judge README
  (template fighter = poor, Sonnet glove base2 = good, Sonnet terminal base1 = good, Sonnet corridor
  interior = acceptable), and check the judge reproduces that order before any run is judged.
- Originality is judged on the set, not the sheet: show the judge all runs of a brief side by side, and
  cap the originality mark by the measured sameness for free-form briefs.
- Sameness for box-like briefs: compare part layout and interior silhouettes, or report it only for
  briefs flagged free-form.
- Render benchmark sheets with the three.js preview once smooth-style runs are in.
