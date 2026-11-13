# Runs property-wide.ts in batches of 20 seeds, one process each (the mesh library's memory grows
# over many runs in one process). Usage: pwsh property-wide.ps1 <log file> [first] [count]
param([string]$Log, [int]$First = 1, [int]$Count = 300)
$script = Join-Path $PSScriptRoot 'property-wide.ts'
if (Test-Path $Log) { Remove-Item $Log }
for ($s = $First; $s -lt $First + $Count; $s += 20) {
  $n = [Math]::Min(20, $First + $Count - $s)
  node $script $s $n --detail *>> $Log
}
