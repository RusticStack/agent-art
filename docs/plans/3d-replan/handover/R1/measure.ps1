# One measured CLI call: measure.ps1 -Label x -HomeDir D:\tmp\home -Out results.jsonl -- tool art_model @call.json --out f.png
# Runs from the worktree root, one process at a time; appends a JSON line from memprobe.mjs to -Out.
param([string]$Label, [string]$HomeDir, [string]$Out, [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest)
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..\..')
$probe = (Join-Path $PSScriptRoot 'memprobe.mjs') -replace '\\', '/'
$env:AGENT_ART_HOME = $HomeDir
$env:AGENT_ART_PORT = '7991'
$env:MEMPROBE_OUT = $Out
$env:MEMPROBE_LABEL = $Label
Push-Location $root
try { & node --import "file:///$probe" bin/agent-art.js @Rest } finally { Pop-Location }
