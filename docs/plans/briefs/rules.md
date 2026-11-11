# Standing rules for every Agent Art work package (read fully before starting)

Repository: Agent Art, a plain Node ESM MCP server (zero runtime dependencies for the pixel path) with tools
art_model, art_asset, art_fp, art_planet and others; three.js 0.187 runtime package in `packages/three`;
Svelte web UI in `web/`. Integration branch: `next/3d`. Your worktree starts from `main`: your first command is
`git switch -c <your branch> next/3d`. Run `npm ci` in the worktree (background, with a log) if `node_modules`
is missing, so three 0.187 is used.

Context to read: `docs/plans/3d-fidelity.md` sections 2.7, 4 (decisions D1-D17), 6.3, your package's row in
section 7, and the spike verdicts `docs/plans/spikes/SV.md` (ships) and `docs/plans/spikes/SE.md` (places) when
your package touches those areas. The target user is a mid-tier model (Sonnet 5.5, Haiku 5.5) making assets for
a clean, designed, low-poly sci-fi game: "Star Citizen design language in low poly", not rusty, not pixelated.

Product rules
- Improve, never remove: every existing option, output and reply keeps working. `style:"pixel"` output stays
  byte-identical; golden digests are never re-recorded.
- Templates and archetypes are overridable starting points, never fixed restrictions and never finished assets.
- In `style:"smooth"` every agent-typed length is metres. New options that are lengths must be classified in
  `src/model/style.js` (DEF_LENGTHS / ACTION_ARGS / DEF_FIELDS); the static scan and twin tests in
  `test/style.test.js` must stay green and cover your new lengths.
- Deterministic output: same input, same bytes. Seeds explicit.
- Replies are read by weak models: short, numbers with units, the next action stated, errors say the fix.
- Tool-list size: the cap in `test/quality.test.js` is tight. Put detail in help topics (`src/docs.js`), not in
  tool descriptions or schemas. If your package must grow the tool list, keep the growth under 150 characters,
  raise the cap by exactly your measured growth, and report the number.
- Optional dependencies are lazy; nothing new is added to `dependencies` without the orchestrator's approval.

Process rules
- You own only the files your brief lists. Other packages are in flight in the same repository. If you need a
  change in a file you do not own, make the smallest possible edit and list it in your report, or report the
  need instead.
- Before your final report: `git merge next/3d` into your branch (a merge, not a rebase), resolve conflicts
  keeping both sides' behaviour, regenerate `llms-full.txt` with `npm run docs:llms` rather than hand-merging,
  and re-run the validation.
- Validation every package runs: your own tests; `test/style.test.js`, tokens / quality / llms tests; the limits
  golden BY NAME ONLY (`node --test --test-name-pattern="limits corpus" test/limits.test.js`; never run that
  file whole in the foreground, it takes over ten minutes); every other `test/*.test.js` in the background with
  output to a log file; `npm run check:ui`, `test:ui`, `check:build` when `web/` or `packages/three/` changed.
  Known flaky under load: three timing tests in `test/preview3-browser.test.js` (orphan kill, idle shutdown,
  broken-page timing), "ui token: source user ..." and "fracture: total work budget with a clear error; unchanged
  groups come from the cache" in `test/damage.test.js` (it failed once under load on `next/3d` and passes alone);
  rerun alone before reporting a failure there.
- Use `AGENT_ART_HOME` pointing at a fresh directory under `C:\dev-overflow\claude-tmp\<package id>\` for
  anything that runs the tool. Never touch `~/.agent-art`. Scratch files go under that same directory.
- Visual work: produce before and after contact sheets (PNG) in `docs/plans/evidence/<package id>/`, look at
  them yourself with the Read tool, and describe honestly what they show.
- Shell: every call has a timeout; anything over about 2 minutes runs in the background with a log; nothing
  interactive; `git --no-pager`; search with `rg`; do not assume head / tail / sed exist outside Git Bash.
- Git: commit only files you changed, by explicit path (never `git add -A` or `git add .`). Identity is the
  machine's global git config, `KelpHect <kellhect@gmail.com>`; never pass `-c user.email=...`, never set
  GIT_AUTHOR_* or GIT_COMMITTER_* variables, never use another name or address. End commit messages with a
  `Co-Authored-By:` trailer naming your model (`Claude Opus 5.5 <noreply@anthropic.com>` or
  `Claude Sonnet 5.5 <noreply@anthropic.com>`). Do not push. Do not change machine settings or permissions,
  do not clean, reset or delete anything you did not create. Stop and report on failures you did not cause.
- Writing (help text, docs, replies, commit messages): plain English, short sentences, no em dashes, no filler.

Final report: what changed; what you verified and how (commands, counts); the before and after sheets' paths
and what they show; tool-list size before and after; what was not done; anything another package must know.
