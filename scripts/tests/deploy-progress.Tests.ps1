$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
foreach ($file in @('deploy-progress.ps1','deploy.ps1')) {
  $errors=$null
  [void][System.Management.Automation.Language.Parser]::ParseFile((Join-Path $root "scripts/$file"),[ref]$null,[ref]$errors)
  if ($errors.Count) { throw ($errors | Out-String) }
}
. (Join-Path $root 'scripts/deploy-progress.ps1')
function Check([bool]$Condition,[string]$Message) { if (!$Condition) {throw $Message} }
$script:log=[System.Collections.Generic.List[string]]::new()
$script:paints=[System.Collections.Generic.List[object]]::new()
function Write-ReleaseLog {param($Record) $script:log.Add([string]$Record)}
function Write-Progress {param($Id,$Activity,$Status,$PercentComplete,[switch]$Completed) $script:paints.Add(@{id=$Id; status=$Status; percent=$PercentComplete; completed=[bool]$Completed})}
$temp=Join-Path ([IO.Path]::GetTempPath()) ('deploy-progress-test-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp | Out-Null
try {
  Initialize-ReleaseProgress $temp 'Full' $false
  Check (@(Get-ReleaseProgressView).Count -eq 2) 'Full target needs two progress bars'
  Check ((@(Get-ReleaseProgressView)[0]).percent -eq -1) 'Unknown history must be indeterminate'
  $p=$script:ReleaseProgress
  Check ($p.useBars -eq ([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT)) 'Cursor-based rendering is Windows-only'
  $p.useBars=$false
  $display=Start-ReleaseProgressStage $p.plan[0].name 6>&1
  Check (@($display).Count -eq 2 -and "$display" -match 'Backend' -and "$display" -match 'Frontend') 'Plain progress must report both components'
  Check ($null -eq (Update-ReleaseProgress 6>&1)) 'Suppress repeated lines during the heartbeat interval'
  $p.lastPaint=[datetime]::UtcNow.AddSeconds(-16)
  Check (@(Update-ReleaseProgress 6>&1).Count -eq 2) 'Silent Unix commands must still report elapsed time'
  Close-ReleaseProgress
  Check ($script:paints.Count -eq 0) 'Unix must never query the cursor, even on close'
  Initialize-ReleaseProgress $temp 'Full' $false
  $p=$script:ReleaseProgress
  $p.useBars=$true
  $p.history=@($p.plan | ForEach-Object {[pscustomobject]@{profile='Full|False'; name=$_.name; mode='fresh'; seconds=60}})
  Start-ReleaseProgressStage $p.plan[0].name
  Set-ReleaseCloudStatus 'Building Container........' 'gcloud.cmd'
  Check ($p.status -eq 'Cloud Run CLI: Building Container') 'Cloud status must reflect an allowlisted CLI phase'
  Set-ReleaseCloudStatus 'SECRET arbitrary raw output' 'gcloud.cmd'
  Check ($p.status -notmatch 'SECRET') 'Never expose arbitrary cloud output in progress'
  Check ((@(Get-ReleaseProgressView)[1]).status -eq 'Waiting for Backend') 'Inactive component must show waiting'
  Check ((@(Get-ReleaseProgressView)[0]).eta -match 'Estimated remaining') 'Historical timing needs explicit estimate label'
  Check ((@(Get-ReleaseProgressView ([datetime]::UtcNow.AddMinutes(2)))[0]).eta -match 'longer than') 'Overrun must not count down to a false zero'
  Set-ReleaseProgressMode 'reuse'
  Check ((@(Get-ReleaseProgressView)[0]).percent -eq -1) 'Fresh durations must not predict cached stages'
  Complete-ReleaseProgressStage $p.plan[0].name 2 $true
  Check ($p.samples[0].mode -eq 'reuse') 'Cached timings need a separate history bucket'
  $before=$p.samples.Count
  Start-ReleaseProgressStage $p.plan[1].name
  Complete-ReleaseProgressStage $p.plan[1].name 100 $false
  Check ($p.samples.Count -eq $before) 'Failed work is never completion evidence'
  Set-ReleaseCloudStatus 'hosting[test-site]: file upload complete' 'firebase.cmd'
  Check ($p.status -eq 'Firebase CLI: file upload complete') 'Frontend needs actual CLI phase reporting'
  Close-ReleaseProgress
  Check (Test-Path (Join-Path $temp 'progress-history.json')) 'Successful timing samples must persist'
  Initialize-ReleaseProgress $temp 'Backend' $true
  Check (@(Get-ReleaseProgressView).Count -eq 1) 'Backend target must omit frontend bar'
  Check ((@(Get-ReleaseProgressView)[0]).percent -eq -1) 'Do not mix target or skip-test policies'
  $script:ReleaseProgress.useBars=$true # Exercise the mocked Windows renderer on all platforms.
  Start-ReleaseProgressStage 'Backend dependencies, tests, and production build'
  $fixture=Join-Path $temp 'native.ps1'
  @'
param([string]$Value)
Write-Output $Value
[Console]::Error.WriteLine('harmless stderr diagnostic')
Start-Sleep -Seconds 3
Write-Output 'finished'
exit 0
'@ | Set-Content -LiteralPath $fixture
  $shell=(Get-Process -Id $PID).Path
  $before=$script:paints.Count
  $captured=Invoke-ReleaseProgressNative $shell @('-NoProfile','-File',$fixture,'argument with spaces & punctuation') -Capture
  Check ($captured -match 'argument with spaces & punctuation') 'Native arguments must survive without shell interpolation'
  Check ($captured -notmatch 'harmless stderr') 'Capture must keep stderr out of JSON/stdout'
  Check (($script:log -join ' ') -match 'harmless stderr') 'Diagnostic stderr must remain in detailed log'
  Check ($script:paints.Count -ge $before+2) 'Silent commands must keep ticking the heartbeat'
  $npm=if ([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT) { 'npm.cmd' } else { 'npm' }
  $npmVersion=Invoke-ReleaseProgressNative (Get-Command $npm -CommandType Application | Select-Object -First 1).Source @('--version') -Capture
  Check ($npmVersion -match '^\d+\.\d+\.\d+') 'Native npm launchers must work under the progress runner'
  Set-Content -LiteralPath $fixture 'Write-Output "[SMOKE FATAL] exact smoke failure"; exit 7'
  $caught=''
  try { Invoke-ReleaseProgressNative $shell @('-NoProfile','-File',$fixture) } catch {$caught=$_.Exception.Message}
  Check ($caught -eq 'exact smoke failure') 'Preserve safe smoke failure and nonzero status'
  Set-Content -LiteralPath $fixture 'exit 9'
  $caught=''
  try { Invoke-ReleaseProgressNative $shell @('-NoProfile','-File',$fixture) } catch {$caught=$_.Exception.Message}
  Check ($caught -match 'exit code 9') 'Native failures must retain exact exit code'
  # Cancelling the UI/runner must stop its own native child, not leave background work.
  $cancelMarker=Join-Path $temp 'cancelled-child-wrote.txt'
  $pidFile=Join-Path $temp 'child.pid'
  Set-Content -LiteralPath $fixture ('Set-Content -LiteralPath '''+$pidFile+''' -Value $PID; Start-Sleep -Seconds 5; Set-Content -LiteralPath '''+$cancelMarker+''' -Value completed')
  $originalUpdate=(Get-Command Update-ReleaseProgress).ScriptBlock
  function Update-ReleaseProgress { if (Test-Path -LiteralPath $pidFile) { throw [OperationCanceledException]::new('cancel fixture') } }
  try {
    $caught=''
    try { Invoke-ReleaseProgressNative $shell @('-NoProfile','-File',$fixture) } catch {$caught=$_.Exception.Message}
    Check ($caught -match 'cancel fixture') 'Cancellation must escape the runner'
    $childPid=[int](Get-Content -LiteralPath $pidFile -Raw)
    $stillAlive=Get-Process -Id $childPid -ErrorAction SilentlyContinue
    if ($stillAlive) { Stop-Process -Id $childPid; throw 'Cancelled fixture child was left running' }
    Check (!(Test-Path -LiteralPath $cancelMarker)) 'Cancelled native child must not continue to completion'
  } finally { Set-Item Function:Update-ReleaseProgress $originalUpdate }
  Close-ReleaseProgress
  Set-Content -LiteralPath (Join-Path $temp 'progress-history.json') '{broken'
  Initialize-ReleaseProgress $temp 'Frontend' $false
  Check (@(Get-ReleaseProgressView).Count -eq 1) 'Corrupt history must degrade to unknown, not abort deployment'
  Check ((Get-ProgressMedian @(4,1,9)) -eq 4) 'Use robust historical median'
  Close-ReleaseProgress
  Remove-Item -LiteralPath (Join-Path $temp 'progress-history.json')
  @('Target: Full','Local tests: required',
    '[12:00:00] [START] Stage 4: Backend dependencies, tests, and production build',
    '[12:02:00] [COMPLETE] Stage 4: Backend dependencies, tests, and production build (120.5s)',
    '[12:02:00] [START] Stage 5: Frontend dependencies and production build',
    '[12:03:00] [FAILED] Stage 5: Frontend dependencies and production build (60s) - failure') |
    Set-Content -LiteralPath (Join-Path $temp 'production-release-fixture.log')
  Initialize-ReleaseProgress $temp 'Full' $false
  Check ($script:ReleaseProgress.history.Count -eq 1) 'Bootstrap must ignore failed stages'
  Check ($script:ReleaseProgress.history[0].seconds -eq 120.5) 'Bootstrap must read actual fractional seconds'
  $Project='fixture-project'; $HostingSite='fixture-site'; $frontendDirectory=Join-Path $temp 'frontend'; $repositoryRoot=$temp
  $script:ReleaseId='r-fixture'; $script:FrontendBuildHash='hash'; $script:FirebaseCommand='firebase-stub'
  function Assert-BuildInputsUnchanged {}
  function Get-BuildTreeHash {param($Directory) return 'hash'}
  function Write-ReleaseStatus {param($State,$Message,$Color)}
  function Invoke-NativeCapture {
    param($Command,$Arguments)
    Check ($Arguments -notcontains '--json') 'Human progress output must remain enabled'
    return 'Hosting URL: https://fixture-site.web.app Channel URL: https://fixture-site--r-fixture-abc.web.app'
  }
  $ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $root 'scripts/deploy.ps1'),[ref]$null,[ref]$null)
  $stage=$ast.Find({param($n) $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Invoke-Stage' -and $n.CommandElements[1].Value -eq 'Deploy Firebase frontend preview'},$true)
  & $stage.CommandElements[-1].ScriptBlock.GetScriptBlock()
  Check ($script:PreviewUrl -eq 'https://fixture-site--r-fixture-abc.web.app') 'Preview smoke must never use live URL'
  Set-Location $root
  Write-Output 'deployment progress tests passed'
} finally {
  Set-Location $root
  Close-ReleaseProgress
  $resolved=[IO.Path]::GetFullPath($temp)
  $separator=[IO.Path]::DirectorySeparatorChar
  $allowed=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd($separator)+$separator
  if (!$resolved.StartsWith($allowed,[StringComparison]::OrdinalIgnoreCase) -or (Split-Path $resolved -Leaf) -notlike 'deploy-progress-test-*') {throw 'Unsafe fixture cleanup'}
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
