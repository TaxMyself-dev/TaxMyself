# Display-only telemetry. Never authorizes a deployment or changes exit handling.
$script:ReleaseProgress = $null
function Get-ReleaseProgressPlan([string]$Target) {
  $backend = @('Backend dependencies, tests, and production build','Create clean backend source snapshot','Deploy backend candidate with zero traffic','Candidate backend readiness','Configure private smoke jobs from candidate image','Promote exact backend revision to 100% traffic')
  $frontend = @('Frontend dependencies and production build','Deploy Firebase frontend preview','Read-only browser smoke against frontend preview','Back up current Firebase live release','Promote tested Firebase preview to live')
  $order = @($backend[0],$frontend[0],'Smoke dependencies and local configuration tests') + $backend[1..5] + $frontend[1..4] + @('Full production signup, login, and cleanup smoke','Follow latest backend revision after successful smoke')
  foreach ($name in $order) {
    $component = if ($name -eq 'Follow latest backend revision after successful smoke') { 'Backend' } elseif ($name -in $backend) { 'Backend' } elseif ($name -in $frontend) { 'Frontend' } else { 'Shared' }
    if (($Target -eq 'Backend' -and $component -eq 'Frontend') -or ($Target -eq 'Frontend' -and $component -eq 'Backend')) { continue }
    [pscustomobject]@{ name=$name; component=$component }
  }
}
function Get-ProgressMedian([double[]]$Values) {
  if (!$Values.Count) { return $null }
  $sorted=@($Values | Sort-Object); $middle=[int][math]::Floor($sorted.Count/2)
  if ($sorted.Count % 2) { return $sorted[$middle] }
  return ($sorted[$middle-1]+$sorted[$middle])/2
}
function Initialize-ReleaseProgress([string]$Directory, [string]$Target, [bool]$SkipTests) {
  $plan=@(Get-ReleaseProgressPlan $Target)
  $knownStageNames=@(Get-ReleaseProgressPlan 'Full').name
  $profile="$Target|$SkipTests"
  $historyPath=Join-Path $Directory 'progress-history.json'
  $history=@()
  try {
    $saved=Get-Content -LiteralPath $historyPath -Raw -ErrorAction Stop | ConvertFrom-Json
    if ($saved.version -eq 1) { $history=@($saved.samples) }
  } catch {
    # Bootstrap only from bounded, completed stage records in existing local logs.
    foreach ($file in @(Get-ChildItem -LiteralPath $Directory -Filter 'production-release-*.log' | Sort-Object LastWriteTime -Descending | Select-Object -First 12 | Sort-Object LastWriteTime)) {
      $logTarget=''; $skip=$false; $stage=''; $mode='fresh'
      foreach ($line in [IO.File]::ReadLines($file.FullName)) {
        if ($line -match '^Target:\s*(Full|Backend|Frontend)\s*$') { $logTarget=$Matches[1] }
        if ($line -match '^Local tests:\s*(.+)$') { $skip=$Matches[1] -match 'skip' }
        if ($line -match '\[START\] Stage \d+: (.+)$') { $stage=$Matches[1]; $mode='fresh' }
        if ($line -match '^REUSE:.*locked dependencies') { $mode='dependencies' }
        elseif ($line -match '^REUSE:') { $mode='reuse' }
        if ($line -match '\[COMPLETE\] Stage \d+: (.+) \(([0-9.]+)s\)$' -and $logTarget -and $Matches[1] -in $knownStageNames) {
          $history += [pscustomobject]@{ profile="$logTarget|$skip"; name=$Matches[1]; mode=$mode; seconds=[double]::Parse($Matches[2],[Globalization.CultureInfo]::InvariantCulture) }
        }
      }
    }
  }
  $valid=@($history | Where-Object { $_.profile -match '^(Full|Backend|Frontend)\|(True|False)$' -and $_.name -in $knownStageNames -and $_.mode -in @('fresh','dependencies','reuse') -and $_.seconds -ge 0 -and $_.seconds -le 86400 } | Select-Object -Last 500)
  $script:ReleaseProgress=@{ plan=$plan; profile=$profile; history=$valid; path=$historyPath; started=[datetime]::UtcNow; index=-1; stageStarted=[datetime]::UtcNow; mode='fresh'; status='Waiting'; complete=@{}; samples=@(); lastPaint=[datetime]::MinValue; useBars=([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT); lastStatus=$null }
}
function Start-ReleaseProgressStage([string]$Name) {
  $p=$script:ReleaseProgress; if (!$p) { return }
  $p.index=-1
  for ($i=0;$i -lt $p.plan.Count;$i++) { if ($p.plan[$i].name -eq $Name) { $p.index=$i; break } }
  $p.stageStarted=[datetime]::UtcNow; $p.mode='fresh'; $p.status='Local command'; $p.lastPaint=[datetime]::MinValue
  Update-ReleaseProgress
}
function Set-ReleaseProgressMode([string]$Mode) {
  if (!$script:ReleaseProgress) { return }
  if ($Mode -in @('fresh','dependencies','reuse')) { $script:ReleaseProgress.mode=$Mode }
}
function Set-ReleaseCloudStatus([string]$Line, [string]$Command) {
  $p=$script:ReleaseProgress; if (!$p -or $p.index -lt 0) { return }
  $tool=[IO.Path]::GetFileNameWithoutExtension($Command)
  $status=$null
  if ($tool -eq 'gcloud') {
    foreach ($phase in @('Validating configuration','Uploading sources','Building Container','Creating Revision','Routing traffic','Setting IAM Policy')) {
      if ($Line -match ([regex]::Escape($phase)+'[. ]')) { $status="Cloud Run CLI: $phase"; break }
    }
  } elseif ($tool -eq 'firebase') {
    foreach ($phase in @('beginning deploy','file upload complete','finalizing version','version finalized','releasing new version','release complete')) {
      if ($Line -match ('hosting\[[a-z0-9-]+\]:\s*'+[regex]::Escape($phase))) { $status="Firebase CLI: $phase"; break }
    }
  }
  if ($status) { $p.status=$status }
}
function Get-ReleaseProgressView([datetime]$Now = [datetime]::UtcNow) {
  $p=$script:ReleaseProgress; if (!$p) { return }
  $elapsed=[math]::Max(0,($Now-$p.started).TotalSeconds)
  foreach ($component in @('Backend','Frontend')) {
    if (!@($p.plan | Where-Object {$_.component -eq $component}).Count) { continue }
    $remaining=0.0; $total=0.0; $componentRemaining=0.0; $activeElapsed=0.0; $known=$true; $overrun=$false
    for ($i=0;$i -lt $p.plan.Count;$i++) {
      $step=$p.plan[$i]; $belongs=$step.component -in @($component,'Shared'); $mode=if ($i -eq $p.index) {$p.mode} else {'fresh'}
      $values=@($p.history | Where-Object {$_.profile -eq $p.profile -and $_.name -eq $step.name -and $_.mode -eq $mode} | Select-Object -Last 7 | ForEach-Object {[double]$_.seconds})
      $estimate=Get-ProgressMedian $values
      if ($p.complete.ContainsKey($step.name)) { if ($belongs) { $total += $p.complete[$step.name]; $activeElapsed += $p.complete[$step.name] }; continue }
      if ($null -eq $estimate) {
        $known=$false
        if ($belongs -and $i -eq $p.index) { $activeElapsed += [math]::Max(0,($Now-$p.stageStarted).TotalSeconds) }
        continue
      }
      if ($belongs) { $total += $estimate }
      if ($i -eq $p.index) {
        $stageElapsed=[math]::Max(0,($Now-$p.stageStarted).TotalSeconds)
        if ($stageElapsed -ge $estimate) { $overrun=$true }
        $remaining += [math]::Max(0,$estimate-$stageElapsed)
        if ($belongs) { $componentRemaining += [math]::Max(0,$estimate-$stageElapsed); $activeElapsed += $stageElapsed }
      } else { $remaining += $estimate; if ($belongs) { $componentRemaining += $estimate } }
    }
    $done=$p.complete.ContainsKey($p.plan[$p.plan.Count-1].name)
    $percent=if ($done) {100} elseif ($known -and $total -gt 0) {[int][math]::Min(99,100*($total-$componentRemaining)/$total)} else {-1}
    $eta=if ($done) {'Complete'} elseif ($overrun) {'ETA unavailable: longer than recent runs'} elseif (!$known) {'ETA unavailable: learning timings'} else { 'Estimated remaining: ~{0}-{1} min' -f [math]::Max(1,[math]::Floor($remaining*0.8/60)),[math]::Max(1,[math]::Ceiling($remaining*1.3/60)) }
    $status=if ($p.index -ge 0 -and $p.plan[$p.index].component -notin @($component,'Shared')) { 'Waiting for '+$p.plan[$p.index].component } elseif ($p.index -ge 0) {$p.status} else {'Waiting / recovery'}
    [pscustomobject]@{ component=$component; elapsed=$elapsed; activeElapsed=$activeElapsed; percent=$percent; eta=$eta; status=$status; done=$done }
  }
}
function Update-ReleaseProgress {
  $p=$script:ReleaseProgress; if (!$p) { return }
  $now=[datetime]::UtcNow
  # Unix Write-Progress can wait indefinitely for a cursor-position reply
  # when a native child restores canonical terminal input. Never query the TTY.
  $interval=if ($p.useBars) { 1 } else { 15 }
  if (($now-$p.lastPaint).TotalSeconds -lt $interval -and $p.status -eq $p.lastStatus) { return }
  $p.lastStatus=$p.status
  $p.lastPaint=$now
  try {
    foreach ($view in @(Get-ReleaseProgressView $now)) {
      $id=if ($view.component -eq 'Backend') {7401} else {7402}
      $elapsed=[timespan]::FromSeconds($view.elapsed).ToString('hh\:mm\:ss')
      if (!$p.useBars) {
        $percent=if ($view.percent -ge 0) { " ~$($view.percent)%" } else { '' }
        Write-Host "[$($view.component)$percent] $($view.status) | elapsed $elapsed | $($view.eta)"
        continue
      }
      Write-Progress -Id $id -Activity "$($view.component) release (estimated progress)" -Status "$($view.status) | elapsed $elapsed | $($view.eta)" -PercentComplete $view.percent
    }
  } catch { } # Telemetry never changes the deployment's outcome.
}
function Complete-ReleaseProgressStage([string]$Name, [double]$Seconds, [bool]$Succeeded) {
  $p=$script:ReleaseProgress; if (!$p) { return }
  if ($p.index -ge 0 -and $Succeeded) {
    $p.complete[$Name]=$Seconds
    $p.samples += [pscustomobject]@{profile=$p.profile; name=$Name; mode=$p.mode; seconds=$Seconds}
  }
  $p.lastPaint=[datetime]::MinValue
  Update-ReleaseProgress
}
function Close-ReleaseProgress {
  $p=$script:ReleaseProgress; if (!$p) { return }
  try {
    if ($p.useBars) {
      foreach ($id in @(7401,7402)) { Write-Progress -Id $id -Activity 'Release' -Completed }
    }
    $samples=@($p.history)+@($p.samples)
    $bounded=@($samples | Group-Object profile,name,mode | ForEach-Object {$_.Group | Select-Object -Last 7})
    $temp="$($p.path).$PID.tmp"
    @{version=1; samples=$bounded} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $temp -Encoding UTF8
    Move-Item -LiteralPath $temp -Destination $p.path -Force
  } catch { } finally { $script:ReleaseProgress=$null }
}

# A separate runspace keeps the terminal heartbeat responsive even when a native
# command is silent. Arguments remain an array, never a shell-built command string.
function Invoke-ReleaseProgressNative([string]$Command, [string[]]$Arguments, [switch]$Capture) {
  if ($script:ReleaseProgress -and $script:ReleaseProgress.index -ge 0) {
    $tool=[IO.Path]::GetFileNameWithoutExtension($Command)
    if ($tool -in @('gcloud','firebase')) { $script:ReleaseProgress.status="$tool CLI: waiting for a cloud status report" }
  }
  $worker=[powershell]::Create(); $output=New-Object 'System.Management.Automation.PSDataCollection[psobject]'
  $lines=[System.Collections.Generic.List[string]]::new(); $exitCode=$null; $fatal=$null
  try {
    [void]$worker.AddScript({param($exe,$argv,$directory)
      Set-Location -LiteralPath $directory
      $ErrorActionPreference='Continue'
      $PSNativeCommandUseErrorActionPreference=$false
      try {
        & $exe @argv 2>&1 | ForEach-Object {
          [pscustomobject]@{ kind='line'; text=[string]$_; stderr=($_ -is [System.Management.Automation.ErrorRecord]) }
        }
        [pscustomobject]@{kind='exit'; code=$LASTEXITCODE}
      } catch { [pscustomobject]@{kind='exit'; code=1} }
    }).AddArgument($Command).AddArgument($Arguments).AddArgument((Get-Location).Path)
    $inputStream=New-Object 'System.Management.Automation.PSDataCollection[psobject]'; $inputStream.Complete()
    $method=[powershell].GetMethods() | Where-Object {$_.Name -eq 'BeginInvoke' -and $_.IsGenericMethodDefinition -and $_.GetGenericArguments().Count -eq 2 -and $_.GetParameters().Count -eq 2} | Select-Object -First 1
    $callArguments=New-Object object[] 2
    $callArguments[0]=$inputStream.PSObject.BaseObject
    $callArguments[1]=$output.PSObject.BaseObject
    $async=$method.MakeGenericMethod([psobject],[psobject]).Invoke($worker,$callArguments)
    do {
      foreach ($record in @($output.ReadAll())) {
        if ($record.kind -eq 'exit') { $exitCode=$record.code; continue }
        Write-ReleaseLog $record.text
        Set-ReleaseCloudStatus $record.text $Command
        if ($record.text -match '^\[SMOKE FATAL\]\s+(.+)$') {$fatal=$Matches[1]}
        if ($Capture -and !$record.stderr) {$lines.Add($record.text)}
      }
      Update-ReleaseProgress
      if (!$async.IsCompleted) { Start-Sleep -Milliseconds 200 }
    } while (!$async.IsCompleted -or $output.Count)
    $null=$worker.EndInvoke($async)
    if ($null -eq $exitCode) { throw 'Native command ended without an exit status' }
    if ($exitCode -ne 0) {
      if ($fatal) { throw $fatal }
      throw "$Command failed with exit code $exitCode"
    }
    if ($Capture) { return ($lines -join "`n") }
  } finally {
    if ($worker.InvocationStateInfo.State -eq 'Running') { $worker.Stop() }
    $worker.Dispose(); $output.Dispose()
  }
}
