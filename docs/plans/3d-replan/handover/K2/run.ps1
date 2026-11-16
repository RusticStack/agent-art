# K2 (not product code): states, runs and assembles the named materials, one after another.
#   pwsh run.ps1 <material ...>      (outputs under C:\dev-overflow\claude-tmp\K2)
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Names)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$out = 'C:/dev-overflow/claude-tmp/K2'
$env:AGENT_ART_HOME = 'C:\dev-overflow\claude-tmp\K2\home'
$root = 'C:/Users/KellHect/orca/projects/Agent-Art'
node "$here/build.mjs" "$out/calls" "$out/exports" @Names
foreach ($n in $Names) {
  $t0 = Get-Date
  node "$here/tool.mjs" $root "$out/calls/$n.json" "$out/logs/$n.log" | Out-Null
  $t1 = Get-Date
  Write-Output "$n tools: $([int]($t1 - $t0).TotalSeconds) s"
}
node "$here/assemble.ts" "$out/exports" "$out/final/kit/mat" "$out/final/sheets" @Names
