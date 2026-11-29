# Offline terminal demo only. No auth, installs, app tests or cloud calls.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '../deploy-progress.ps1')
$temp=Join-Path ([IO.Path]::GetTempPath()) ('deploy-progress-demo-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp | Out-Null
try {
  Write-Host 'OFFLINE DEMO: simulated statuses and timing history; no deployment.'
  Initialize-ReleaseProgress $temp 'Full' $false
  $p=$script:ReleaseProgress
  $p.history=@($p.plan | ForEach-Object {[pscustomobject]@{profile='Full|False'; name=$_.name; mode='fresh'; seconds=1}})
  foreach ($stage in $p.plan) {
    Start-ReleaseProgressStage $stage.name
    $p.status='DEMO (simulated): '+$stage.name
    $p.lastPaint=[datetime]::MinValue
    Update-ReleaseProgress
    Start-Sleep -Milliseconds 700
    Complete-ReleaseProgressStage $stage.name 0.7 $true
  }
  Write-Host 'Offline demo completed.'
} finally {
  Close-ReleaseProgress
  $resolved=[IO.Path]::GetFullPath($temp)
  $allowed=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
  if (!$resolved.StartsWith($allowed,[StringComparison]::OrdinalIgnoreCase) -or (Split-Path $resolved -Leaf) -notlike 'deploy-progress-demo-*') {throw 'Unsafe demo cleanup'}
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
