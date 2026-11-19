# OPT12 handover: the renderer as a warm service, binary transport

## What changed

- `src/core3d/backends/renderer.ts`: one browser per process, launched on first use and shared by every `Renderer`. A closed `Renderer` gives its page back warm, and the next one takes it. The browser closes when the last `Renderer` closes, unless a hold is open: `holdRenderer()` returns an `AsyncDisposable` (`await using h = holdRenderer()`, or `h.release()`) that keeps the browser and a warm page open between users. That hold is how a long-lived host keeps the renderer warm. The broker (OPT6) can take one later. One-shot scripts need none, and they still exit, because the browser closes with the last user. `rendererState()` reports launched, users, holds and warm pages, for tests.
- Transport: every `Uint8Array` in a call's arguments is swapped for `{ $blob: url }`, and the route that already serves the page's files serves those bytes at `/blob/<id>`. The page fetches them as `ArrayBuffer`s (`unwire` and `call` in `look/page/studio.js`). The PNG, the decoded RGBA and the glb mesh arrays come back as `Uint8Array`s, through Playwright's typed-array serializer. `sheet.ts` now sends bytes instead of base64 text, and the page still accepts base64 text from older callers.
- PNG out: `canvas.toBlob` in place of `toDataURL`. It uses the same encoder: every corpus hash is the same.
- Set-up: `agent-art setup 3d` has a `browser` step that runs the set-up folder's `playwright install --only-shell chromium` with `PLAYWRIGHT_BROWSERS_PATH=<home>/setup3d/browsers`. `--check` lists it. `src/setup3d.json` has a `browser` entry. The renderer resolves `playwright` and `three` from `<home>/setup3d` with `createRequire` when the normal import fails, and it uses `<home>/setup3d/browsers` when `PLAYWRIGHT_BROWSERS_PATH` is not set. renderer.ts cannot import `src/setup3d.js` (zone rule), so it uses `createRequire` directly and does not call `load3d()`.
- chrome-headless-shell: Playwright already runs it today: a headless launch with no channel picks it, and the perf tree monitor shows `chrome-headless-shell` processes. So the browser did not change, and the set-up step installs only the shell.

## Findings

- R12 holds: `route.fulfill` and `evaluate` both carry binary as base64 on the DevTools pipe. The wire bytes are the same before and after. What goes is the page's own JavaScript base64 loops and Node's base64 strings.
- The look cases send very little: 0 to 0.13 MB to the page, and about 0.2 to 0.3 MB back per sheet. The gain is the warm browser: in look-three, three launches become one, which saves 460 ms and 355 MB of summed peaks. The cost is that the one warm browser peaks about 90 MB higher than a single short-lived one. Reloading the page did not lower that.
- A sheet on a reused page, and on a page reused across Studios, is byte-equal to a first-launch sheet (`test/3d/look/renderer-warm.test.ts`: five cases, both orders). So no reset is needed between users.

## Not done or not proven

- The resolution from `<home>/setup3d` is not tested end to end, because the checkout always has `playwright` and `three` installed, and the normal import wins.
- The browser step was not run (it downloads about 132 MB). Only its command and check are tested.
- `THIRD-PARTY.md` has no row for the headless shell. That file is outside this package's list.
- No textured weapon fixture exists in the harness. `look-textured-2048` stands in for it.

## Dependencies

None added.
