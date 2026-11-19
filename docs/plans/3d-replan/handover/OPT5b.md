# OPT5b handover: contact-sheet packer

No output changed. Corpus `--check` and `--check --pow-legacy`: 32 of 32 same (2000-canvas cases not run). Numbers are in `docs/perf/baseline.md` (OPT5b section).

## What changed

- `src/sheet.js` `packImages`: the background is filled by doubling copies, the two `blendOver` steps per pixel (checker under the image, then the result onto the sheet) are done in scalars with the same arithmetic (`blendInto`), and `fitImage` copies four bytes instead of making a subarray per pixel. Rows and columns outside the sheet are skipped, as the old `put` did. Signature and result are unchanged.
- `src/base/png.js`: not changed. The encode time is `deflateSync` at level 9; any change there that keeps the bytes (level, filter, chunk order) saves only the row and chunk copies, which were not worth a change.

## Proof

`test/sheet-pack.test.js` compares against `test/fixtures/sheet-ref.js` (the frozen old code): 60 random sheets (sizes, cell fit, columns, padding, checker, labels and subs, opaque / clear / partial alpha) plus an owner-sized sheet and the errors. Changing one checker colour makes it fail.

## Open

`kit-render-owner` is 491 ms (target 600 ms reached) but node peak RSS is 204 MB (target 160 MB not reached; allocation went from 2018 to 370 MB). The peak is the 16 frames plus the sheet and the PNG buffers, not the packer's garbage. Next: release frames before the encode, or encode without the full-size `raw` copy (OPT4 owns `src/doc.js`).
