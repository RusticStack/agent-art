# SV spike: rebuild both hand-made fighters on a clean workspace and render their contact sheets.
# Each fighter is one benchmark run of the fighter brief (scripts/bench3d), so the workspace is a fresh
# AGENT_ART_HOME (<base>/<run>/home) and the sheet is the same sheet the baseline fighters got.
# Calls per fighter: art_model create (the definition file), art_model export, done. Then score.mjs.
# Usage (from the repository root):  pwsh docs/plans/spikes/SV/rebuild.ps1 [-Base <dir>] [-CopySheets] [-Templates]
# Measurements on the sheets: node docs/plans/spikes/SV/measure.mjs <repo> <sheet.png ...>
#                             node docs/plans/spikes/SV/sameness.mjs <repo> label=sheet.png ...
param([string]$Base = 'C:/dev-overflow/claude-tmp/sv-spike/home', [switch]$CopySheets, [switch]$Templates)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot/../../../..").Path
$env:AGENT_ART_BENCH_DIR = $Base
foreach ($f in @('twinboom', 'manta')) {
  $run = "sv-$f"
  node "$repo/scripts/bench3d/prepare.mjs" fighter --subject opus-5.5-hand --run $run --force
  if ($LASTEXITCODE) { throw "prepare $run failed" }
  $dir = "$Base/$run"
  Copy-Item "$PSScriptRoot/$f.create.json" "$dir/calls/create.json"
  '{"action":"export","name":"fighter"}' | Set-Content "$dir/calls/export.json"
  '{"models":["fighter"],"notes":"SV spike: hand-built, no ship template"}' | Set-Content "$dir/calls/done.json"
  node "$dir/aa.mjs" tool art_model --file "$dir/calls/create.json" | Out-Null
  if ($LASTEXITCODE) { throw "create $run failed" }
  node "$dir/aa.mjs" tool art_model --file "$dir/calls/export.json"
  if ($LASTEXITCODE) { throw "export $run failed" }
  node "$dir/aa.mjs" done --file "$dir/calls/done.json"
  node "$repo/scripts/bench3d/score.mjs" $dir
  if ($LASTEXITCODE) { throw "score $run failed" }
  if ($CopySheets) { Copy-Item "$dir/sheet.png" "$PSScriptRoot/$f-sheet.png" }
}
# -Templates: the untouched ship template at four seeds (for the sameness table), same brief and sheet.
if ($Templates) {
  foreach ($s in 1, 42, 99, 2026) {
    $run = "sv-tpl-s$s"
    node "$repo/scripts/bench3d/prepare.mjs" fighter --subject template --run $run --force | Out-Null
    $dir = "$Base/$run"
    "{`"action`":`"create`",`"name`":`"fighter`",`"template`":`"fighter`",`"seed`":$s,`"length`":288,`"rigged`":true}" | Set-Content "$dir/calls/create.json"
    '{"action":"export","name":"fighter"}' | Set-Content "$dir/calls/export.json"
    node "$dir/aa.mjs" tool art_model --file "$dir/calls/create.json" | Out-Null
    node "$dir/aa.mjs" tool art_model --file "$dir/calls/export.json" | Out-Null
    node "$repo/scripts/bench3d/score.mjs" $dir
    if ($CopySheets -and $s -eq 1) { Copy-Item "$dir/sheet.png" "$PSScriptRoot/template-seed1-sheet.png" }
  }
}
