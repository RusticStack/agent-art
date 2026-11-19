# Tree monitor for the perf harness (Windows). Run by measure.mjs with -EncodedCommand.
# Input: $env:PERF_ROOT_PID. Prints "READY" after the first sample, then one JSON line
# when the root process has exited: peak working set of the whole tree (sampled every
# ~25 ms), the sum of each process's own peak working set, per-name peaks, and GPU
# utilisation / dedicated memory of the tree from the Windows "GPU Engine" and
# "GPU Process Memory" counters ("n/a" when they cannot be read).
# With $env:PERF_SERIES_OUT set, also writes every sample as "<unix ms> <tree bytes>" to that file
# (for the renderer delta: measure.mjs reads it against the sheet marks of run3d.mjs).
$ErrorActionPreference = 'SilentlyContinue'
$root = [int]$env:PERF_ROOT_PID
$members = @{}; $members[$root] = $true
$peakOwn = @{}; $names = @{}
$peakTree = 0; $samples = 0
$gpuOk = $true; $gpuErr = ''
$gpuPeakUtil = 0.0; $gpuPeakDed = 0; $gpuCounters = @{}
try {
  $null = [System.Diagnostics.PerformanceCounterCategory]::Exists('GPU Engine')
  if (-not [System.Diagnostics.PerformanceCounterCategory]::Exists('GPU Engine')) { $gpuOk = $false; $gpuErr = 'no GPU Engine category' }
} catch { $gpuOk = $false; $gpuErr = $_.Exception.Message }

function Update-Members {
  $rows = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId
  $kids = @{}
  foreach ($r in $rows) { $p = [int]$r.ParentProcessId; if (-not $kids.ContainsKey($p)) { $kids[$p] = New-Object System.Collections.ArrayList }; [void]$kids[$p].Add([int]$r.ProcessId) }
  $stack = New-Object System.Collections.Stack
  foreach ($m in @($members.Keys)) { $stack.Push($m) }
  while ($stack.Count) { $p = $stack.Pop(); if ($kids.ContainsKey($p)) { foreach ($k in $kids[$p]) { if (-not $members.ContainsKey($k)) { $members[$k] = $true; $stack.Push($k) } } } }
}

function Read-Gpu {
  if (-not $script:gpuOk) { return }
  try {
    $util = 0.0
    $cat = New-Object System.Diagnostics.PerformanceCounterCategory('GPU Engine')
    foreach ($inst in $cat.GetInstanceNames()) {
      if ($inst -notmatch '^pid_(\d+)_') { continue }
      if (-not $members.ContainsKey([int]$Matches[1])) { continue }
      if (-not $script:gpuCounters.ContainsKey($inst)) { $c = New-Object System.Diagnostics.PerformanceCounter('GPU Engine', 'Utilization Percentage', $inst, $true); $null = $c.NextValue(); $script:gpuCounters[$inst] = $c; continue }
      $util += $script:gpuCounters[$inst].NextValue()
    }
    if ($util -gt $script:gpuPeakUtil) { $script:gpuPeakUtil = $util }
    $ded = 0
    $mcat = New-Object System.Diagnostics.PerformanceCounterCategory('GPU Process Memory')
    foreach ($inst in $mcat.GetInstanceNames()) {
      if ($inst -notmatch '^pid_(\d+)_') { continue }
      if (-not $members.ContainsKey([int]$Matches[1])) { continue }
      $c = New-Object System.Diagnostics.PerformanceCounter('GPU Process Memory', 'Dedicated Usage', $inst, $true)
      $ded += $c.RawValue; $c.Dispose()
    }
    if ($ded -gt $script:gpuPeakDed) { $script:gpuPeakDed = $ded }
  } catch { $script:gpuOk = $false; $script:gpuErr = $_.Exception.Message }
}

$seriesOut = $env:PERF_SERIES_OUT
$series = New-Object System.Text.StringBuilder
$lastTree = [Environment]::TickCount - 1000; $lastGpu = 0; $ready = $false
while ($true) {
  $now = [Environment]::TickCount
  if ($now - $lastTree -ge $(if ($seriesOut) { 100 } else { 300 })) { Update-Members; $lastTree = $now }
  if ($now - $lastGpu -ge 400) { Read-Gpu; $lastGpu = [Environment]::TickCount }
  $sum = 0; $rootAlive = $false
  foreach ($id in @($members.Keys)) {
    $p = $null; try { $p = [System.Diagnostics.Process]::GetProcessById($id) } catch {}
    if ($null -eq $p) { continue }
    try {
      $ws = $p.WorkingSet64; $pk = $p.PeakWorkingSet64
      if ($id -eq $root -and -not $p.HasExited) { $rootAlive = $true }
      if (-not $p.HasExited) { $sum += $ws; if (-not $peakOwn.ContainsKey($id) -or $pk -gt $peakOwn[$id]) { $peakOwn[$id] = $pk }; $names[$id] = $p.ProcessName }
    } catch {}
    $p.Dispose()
  }
  $samples++
  if ($seriesOut) { [void]$series.Append([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()).Append(' ').Append($sum).Append("`n") }
  if ($sum -gt $peakTree) { $peakTree = $sum }
  if (-not $ready) { [Console]::Out.WriteLine('READY'); [Console]::Out.Flush(); $ready = $true }
  if (-not $rootAlive) { break }
  Start-Sleep -Milliseconds 20
}
if ($seriesOut) { [System.IO.File]::WriteAllText($seriesOut, $series.ToString()) }
$byName = @{}
foreach ($id in $peakOwn.Keys) { $n = $names[$id]; if (-not $byName.ContainsKey($n)) { $byName[$n] = 0 }; $byName[$n] += $peakOwn[$id] }
$mb = { param($x) [math]::Round($x / 1048576, 1) }
$by = @{}; foreach ($k in $byName.Keys) { $by[$k] = & $mb $byName[$k] }
$sumOwn = 0; foreach ($v in $peakOwn.Values) { $sumOwn += $v }
$out = [ordered]@{
  tree_peak_ws_mb = & $mb $peakTree
  tree_sum_own_peak_mb = & $mb $sumOwn
  processes = $peakOwn.Count
  by_name_peak_mb = $by
  samples = $samples
  gpu_util_peak_pct = $(if ($gpuOk) { [math]::Round($gpuPeakUtil, 1) } else { 'n/a' })
  gpu_dedicated_peak_mb = $(if ($gpuOk) { & $mb $gpuPeakDed } else { 'n/a' })
  gpu_note = $gpuErr
}
[Console]::Out.WriteLine(($out | ConvertTo-Json -Compress))
