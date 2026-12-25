<#
.SYNOPSIS
Executes a guarded full, backend-only, or frontend-only KeepInTax production
release.

.DESCRIPTION
The script verifies a clean main branch, builds and tests all relevant
packages, deploys a zero-traffic Cloud Run candidate, checks its real
production readiness, configures the private smoke jobs from the exact
candidate image, promotes backend traffic, tests the frontend in a Firebase
preview channel, promotes that exact version to live, and runs full signup
smoke coverage. Post-promotion failures trigger best-effort frontend and
backend rollback while preserving the original failed stage and reason.

Target defaults to Full. SkipLocalTests omits only the local backend Jest and
smoke configuration test suites. Production builds, candidate readiness,
browser smoke, full live signup/login/cleanup smoke, and rollback protections
remain mandatory.

.NOTES
Authentication:
No password is accepted or stored by this script. The first stage checks existing sessions and opens
interactive login only when a required session cannot access the project:

  gcloud auth login
  firebase login --reauth

Git uses the machine's existing Git Credential Manager/session. After login,
preflight performs read-only authorization checks and stops before build/deploy
if a session is missing, expired, or lacks access to taxmyself-prod.
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [ValidateSet('Full', 'Backend', 'Frontend')]
  [string]$Target = 'Full',
  [switch]$VerifyOnly,
  [switch]$SkipLocalTests,
  [switch]$Rebuild,
  [Alias('h')]
  [switch]$Help,
  [string]$Project = 'taxmyself-prod',
  [string]$Region = 'me-west1',
  [string]$BackendService = 'taxmys16elf-prod',
  [string]$HostingSite = 'taxmyself-prod',
  [string]$PublicApiUrl = 'https://taxmys16elf-prod-tau7bgxb3q-zf.a.run.app',
  [string]$BrowserChannel = 'chrome',
  [Parameter(DontShow)]
  [string]$TestStatePath
)

if ($Help) {
  @'
KeepInTax production deployment

Usage:
  .\scripts\deploy [full|backend|frontend] [-SkipLocalTests] [-Rebuild]
  .\scripts\deploy [full|backend|frontend] -VerifyOnly [-Rebuild]
  .\scripts\deploy -Help

Target (optional; default: full):
  full       Deploy backend and frontend.
  backend    Deploy only the backend, then run live compatibility smoke.
  frontend   Deploy only the frontend, then run live compatibility smoke.

Options:
  -VerifyOnly     Run the SAME local release gates without login, cloud access,
                  deployment or production smoke. Requires a clean checkout.
                  Saves successful checks/builds for reuse by deployment.
                  Checks Docker source imports; does not build a Docker image.
  -SkipLocalTests  Skip local backend Jest and smoke configuration tests.
                   Builds and all production safety checks still run.
  -Rebuild         Ignore recorded builds and rebuild locally and in the cloud.
  -Help, -h        Show this help without starting a deployment.

Examples:
  .\scripts\deploy
  .\scripts\deploy backend
  .\scripts\deploy frontend
  .\scripts\deploy backend -SkipLocalTests
'@ | Write-Output
  return
}

if ($VerifyOnly -and ($SkipLocalTests -or $TestStatePath)) {
  throw 'VerifyOnly requires all local release checks and cannot use TestStatePath'
}

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$script:StageNumber = 0
$script:StageResults = [System.Collections.Generic.List[object]]::new()
$script:CurrentStage = 'initialization'
$script:BackendPromoted = $false
$script:FrontendDeploymentStarted = $false
$script:FrontendBackupCreated = $false
$script:OldBackendRevision = $null
$script:CandidateRevision = $null
$script:CandidateUrl = $null
$script:CandidateImage = $null
$script:PreviewUrl = $null
$script:ReleaseDirectory = $null
$script:ReleaseId = $null
$script:BackupChannel = $null
$script:GitCommand = $null
$script:GcloudCommand = $null
$script:FirebaseCommand = $null
$script:NpmCommand = $null
$script:PowerShellCommand = $null
$script:QuietConsole = $false
$script:LogWriter = $null
$script:LogPath = $null
$script:SmokeStatePath = $null
. (Join-Path $PSScriptRoot 'rollback-smoke-cleanup.ps1')
$script:BuildCacheKey = $null
$script:BuildCacheDirectory = $null
$script:ReusableBackendImage = $null
$script:FrontendBuildHash = $null
. (Join-Path $PSScriptRoot 'deploy-build-cache.ps1')
. (Join-Path $PSScriptRoot 'deploy-progress.ps1')

function Write-ReleaseLog([object]$Record) {
  if ($null -eq $script:LogWriter) { return }
  $text = if ($Record -is [System.Management.Automation.ErrorRecord]) {
    $Record | Format-List * -Force | Out-String -Width 4096
  } else {
    [string]$Record
  }
  foreach ($line in @($text -split "`r?`n")) {
    $script:LogWriter.WriteLine($line)
  }
}

function Write-ReleaseStatus([string]$State, [string]$Message, [ConsoleColor]$Color) {
  $timestamp = Get-Date -Format 'HH:mm:ss'
  $line = "[$timestamp] [$State] $Message"
  Write-ReleaseLog $line
  if (!$script:QuietConsole) {
    Write-Host $line -ForegroundColor $Color
  }
}

function Invoke-Stage([string]$Name, [scriptblock]$Action, [switch]$InteractiveOutput) {
  $script:StageNumber++
  $script:CurrentStage = $Name
  $started = Get-Date
  try { Start-ReleaseProgressStage $Name } catch { }
  Write-ReleaseStatus 'START' "Stage $($script:StageNumber): $Name" Cyan
  try {
    $script:QuietConsole = $true
    try {
      if ($InteractiveOutput) {
        # Login must inherit the terminal, without a pipeline or redirection.
        & $Action
      } else {
        & $Action | ForEach-Object { Write-ReleaseLog $_ }
      }
    } finally {
      $script:QuietConsole = $false
    }
    $duration = [math]::Round(((Get-Date) - $started).TotalSeconds, 1)
    $script:StageResults.Add([ordered]@{ stage = $Name; status = 'ok'; seconds = $duration })
    try { Complete-ReleaseProgressStage $Name $duration $true } catch { }
    Write-ReleaseStatus 'COMPLETE' "Stage $($script:StageNumber): $Name (${duration}s)" Green
  } catch {
    $script:QuietConsole = $false
    $duration = [math]::Round(((Get-Date) - $started).TotalSeconds, 1)
    $reason = $_.Exception.Message
    Write-ReleaseLog $_
    $script:StageResults.Add([ordered]@{ stage = $Name; status = 'failed'; seconds = $duration; reason = $reason })
    try { Complete-ReleaseProgressStage $Name $duration $false } catch { }
    Write-ReleaseStatus 'FAILED' "Stage $($script:StageNumber): $Name (${duration}s) - $reason" Red
    throw
  }
}

function Invoke-Native([string]$Command, [string[]]$Arguments) {
  if (Get-Variable -Name ReleaseProgress -Scope Script -ValueOnly -ErrorAction SilentlyContinue) {
    Invoke-ReleaseProgressNative $Command $Arguments
    return
  }
  # Windows PowerShell 5.1 turns native stderr into NativeCommandError when it
  # is redirected. Many successful CLIs (gcloud, Firebase, npm) write routine
  # progress to stderr, so log both streams and trust the native exit code.
  $previousErrorActionPreference = $ErrorActionPreference
  $safeFatal = [pscustomobject]@{ Reason = $null }
  try {
    $ErrorActionPreference = 'Continue'
    & $Command @Arguments 2>&1 | ForEach-Object {
      $line = [string]$_
      Write-ReleaseLog $line
      if ($line -match '^\[SMOKE FATAL\]\s+(.+)$') {
        $safeFatal.Reason = $Matches[1]
      }
    }
    $nativeExitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }
  if ($nativeExitCode -ne 0) {
    if ($safeFatal.Reason) {
      throw $safeFatal.Reason
    }
    throw "$Command failed with exit code $nativeExitCode"
  }
}

function Invoke-NativeCapture([string]$Command, [string[]]$Arguments) {
  if (Get-Variable -Name ReleaseProgress -Scope Script -ValueOnly -ErrorAction SilentlyContinue) {
    return Invoke-ReleaseProgressNative $Command $Arguments -Capture
  }
  # Capture stdout only. Some CLIs (notably Firebase under newer Node versions)
  # print deprecation warnings to stderr even on success; merging that stream
  # into JSON output makes valid responses impossible to parse.
  $stdout = [System.Collections.Generic.List[string]]::new()
  $previousErrorActionPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    & $Command @Arguments 2>&1 | ForEach-Object {
      if ($_ -is [System.Management.Automation.ErrorRecord]) {
        Write-ReleaseLog ([string]$_)
      } else {
        $stdout.Add([string]$_)
      }
    }
    $nativeExitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }
  if ($nativeExitCode -ne 0) {
    throw "$Command failed with exit code $nativeExitCode"
  }
  return ($stdout -join "`n")
}

function Invoke-NativeInteractive([string]$Command, [string[]]$Arguments) {
  $previousErrorActionPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    & $Command @Arguments
    $nativeExitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previousErrorActionPreference
  }
  if ($nativeExitCode -ne 0) {
    throw "$Command failed with exit code $nativeExitCode"
  }
}

function Test-DeploymentSession([string]$Provider) {
  try {
    if ($Provider -eq 'gcloud') {
      $account = (Invoke-NativeCapture $script:GcloudCommand @(
        'auth', 'list', '--filter=status:ACTIVE', '--format=value(account)'
      )).Trim()
      if (!$account) { return $false }
      $resolved = (Invoke-NativeCapture $script:GcloudCommand @(
        'projects', 'describe', $Project, '--format=value(projectId)'
      )).Trim()
      return ($resolved -eq $Project)
    }
    $json = Invoke-NativeCapture $script:FirebaseCommand @('projects:list', '--json', '--non-interactive')
    $projects = $json | ConvertFrom-Json
    return ($Project -in @($projects.result | ForEach-Object { $_.projectId }))
  } catch {
    Write-ReleaseLog "$Provider session check failed: $($_.Exception.Message)"
    return $false
  }
}

function Initialize-DeploymentSessions {
  if (!(Test-DeploymentSession 'gcloud')) {
    Write-Host 'Google Cloud session needs attention; opening interactive login.'
    Invoke-NativeInteractive $script:GcloudCommand @('auth', 'login')
    if (!(Test-DeploymentSession 'gcloud')) {
      throw "Google Cloud login completed but project access could not be verified for $Project"
    }
  }
  if ($deployFrontend -and !(Test-DeploymentSession 'firebase')) {
    Write-Host 'Firebase session needs attention; opening interactive login.'
    Invoke-NativeInteractive $script:FirebaseCommand @('login', '--reauth')
    if (!(Test-DeploymentSession 'firebase')) {
      throw "Firebase login completed but project access could not be verified for $Project"
    }
  }
}
function New-FrontendBackup {
  # Create before cloning: reusing a stale channel can fail with "channel expired".
  # Keep this channel after success or rollback; Firebase expires it after 3 days.
  Invoke-Native $script:FirebaseCommand @(
    'hosting:channel:create', $script:BackupChannel,
    '--site', $HostingSite,
    '--expires', '3d',
    "--project=$Project",
    '--non-interactive'
  )
  Invoke-Native $script:FirebaseCommand @(
    'hosting:clone', "${HostingSite}:live", "${HostingSite}:$($script:BackupChannel)",
    "--project=$Project",
    '--non-interactive'
  )
  $script:FrontendBackupCreated = $true
  Write-ReleaseLog "Frontend backup channel: $($script:BackupChannel) (expires in 3 days)"
}

function Get-CommandName([string]$Name) {
  $windowsName = "$Name.cmd"
  if ($env:OS -eq 'Windows_NT' -and (Get-Command $windowsName -ErrorAction SilentlyContinue)) {
    return $windowsName
  }
  if (Get-Command $Name -ErrorAction SilentlyContinue) { return $Name }
  throw "Required command '$Name' was not found"
}

function Assert-CloudName([string]$Name, [string]$Value) {
  if ($Value -notmatch '^[a-z][a-z0-9-]{0,62}$') {
    throw "$Name is not a valid Google Cloud resource name"
  }
}

function Get-OptionalProperty([object]$InputObject, [string]$Name, $DefaultValue = $null) {
  if ($null -eq $InputObject) { return $DefaultValue }
  $property = $InputObject.PSObject.Properties[$Name]
  if ($null -eq $property -or $null -eq $property.Value) { return $DefaultValue }
  return $property.Value
}

function Get-CloudRunErrorSummaryFromJson([string]$Json) {
  if ([string]::IsNullOrWhiteSpace($Json)) { return $null }
  try {
    $parsed = $Json | ConvertFrom-Json
    # Windows PowerShell 5.1 can return a top-level JSON array as one nested
    # pipeline object. Force explicit enumeration so each log entry is scored.
    $entries = if ($parsed -is [System.Array]) {
      @($parsed | ForEach-Object { $_ })
    } else {
      @($parsed)
    }
  } catch {
    return $null
  }

  foreach ($entry in $entries) {
    $message = [string](Get-OptionalProperty $entry 'textPayload' '')
    if ([string]::IsNullOrWhiteSpace($message)) {
      $jsonPayload = Get-OptionalProperty $entry 'jsonPayload'
      $message = [string](Get-OptionalProperty $jsonPayload 'message' '')
    }
    $firstLine = [string](@($message -split "`r?`n" | Where-Object { $_.Trim() }) |
      Select-Object -First 1)

    # Do not sanitize and forward arbitrary text. Accept only a complete,
    # known-safe shape and reconstruct it from tightly constrained captures.
    if ($firstLine -match '^Error: Catalog integrity failure: (?<count>\d+) active booking_account row\(s\) have empty visibleBusinessTypes \(sample codes: (?<codes>\d+(?:,\s*\d+){0,9})\)\. Run the visible-business-types backfill before startup\.$') {
      $count = [int]$Matches['count']
      $codes = $Matches['codes']
      return "Error: Catalog integrity failure: $count active booking_account row(s) have empty visibleBusinessTypes (sample codes: $codes). Run the visible-business-types backfill before startup."
    }
  }
  return $null
}

function Get-CloudRunRevisionErrorSummary([string]$Revision) {
  $filter =
    "resource.type=`"cloud_run_revision`" AND " +
    "resource.labels.service_name=`"$BackendService`" AND " +
    "resource.labels.revision_name=`"$Revision`" AND severity>=ERROR AND " +
    "(textPayload=~`"^Error: Catalog integrity failure:`" OR " +
    "jsonPayload.message=~`"^Error: Catalog integrity failure:`")"
  try {
    # Cloud Logging can trail the failed deploy response briefly. Retry only
    # an empty result; authorization/CLI failures fall through immediately.
    foreach ($attempt in 1..3) {
      $json = Invoke-NativeCapture $script:GcloudCommand @(
        'logging', 'read', $filter,
        "--project=$Project",
        '--limit=50',
        '--order=asc',
        '--format=json'
      )
      $summary = Get-CloudRunErrorSummaryFromJson $json
      if ($summary) {
        Write-ReleaseLog "Cloud Run startup cause: $summary"
        return $summary
      }
      if ($attempt -lt 3) { Start-Sleep -Seconds 2 }
    }
    Write-ReleaseLog "No allowlisted startup diagnostic was available for revision $Revision"
  } catch {
    Write-ReleaseLog "Could not read ERROR logs for revision ${Revision}: $($_.Exception.Message)"
  }
  return $null
}

function Get-TrafficPercent([object]$TrafficTarget) {
  return [int](Get-OptionalProperty $TrafficTarget 'percent' 0)
}

function Get-NextReleaseSequence([string[]]$RevisionNames) {
  $escapedService = [regex]::Escape($BackendService)
  $numbers = @(
    $RevisionNames | ForEach-Object {
      if ($_ -match "^${escapedService}-r\d{8}-\d{6}-(\d+)$") {
        [int]$Matches[1]
      }
    }
  )
  if ($numbers.Count -eq 0) { return 1 }
  return (($numbers | Measure-Object -Maximum).Maximum + 1)
}

function Assert-BackendTraffic([string]$ExpectedRevision, [switch]$RequireLatest, [switch]$RequireLatestCandidate) {
  $json = Invoke-NativeCapture $script:GcloudCommand @(
    'run', 'services', 'describe', $BackendService,
    "--project=$Project",
    "--region=$Region",
    '--format=json'
  )
  $state = $json | ConvertFrom-Json
  if ($RequireLatest -or $RequireLatestCandidate) {
    if ((Get-OptionalProperty $state.status 'latestCreatedRevisionName') -ne $ExpectedRevision -or
        (Get-OptionalProperty $state.status 'latestReadyRevisionName') -ne $ExpectedRevision) {
      throw 'Latest backend revision differs from the tested candidate; refusing automatic latest traffic'
    }
  }
  if ($RequireLatest) {
    $targets = @($state.spec.traffic | Where-Object { (Get-TrafficPercent $_) -gt 0 })
    if ($targets.Count -ne 1 -or (Get-TrafficPercent $targets[0]) -ne 100 -or
        (Get-OptionalProperty $targets[0] 'latestRevision') -ne $true) {
      throw 'Backend traffic does not follow the latest revision at 100%'
    }
  }
  $active = @($state.status.traffic | Where-Object { (Get-TrafficPercent $_) -gt 0 })
  if ($active.Count -ne 1 -or
      (Get-TrafficPercent $active[0]) -ne 100 -or
      (Get-OptionalProperty $active[0] 'revisionName') -ne $ExpectedRevision) {
    throw "Backend traffic is not 100% on expected revision $ExpectedRevision"
  }
}

function Remove-ReleaseDirectory {
  if (!$script:ReleaseDirectory -or !(Test-Path -LiteralPath $script:ReleaseDirectory)) { return }
  $resolved = (Resolve-Path -LiteralPath $script:ReleaseDirectory).Path
  $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\', '/')
  if (!$resolved.StartsWith("$tempRoot$([IO.Path]::DirectorySeparatorChar)keepintax-release-")) {
    throw "Refusing to remove unexpected release directory: $resolved"
  }
  Remove-Item -LiteralPath $resolved -Recurse -Force
}

function Initialize-ReleaseBuildCache {
  $script:BuildCacheDirectory = Join-Path $logDirectory 'build-cache'
  $script:BuildCacheKey = Get-BuildInputKey
}

function Invoke-SmokePreflight {
  if (!$linuxVideoPreflight) { return }
  Initialize-ReleaseBuildCache
  Push-Location $smokeDirectory
  try {
    Install-LockedDependencies 'smoke-tests'
    Invoke-Native (Get-CommandName 'node') @('check-video.js', $BrowserChannel)
  } finally { Pop-Location }
}

function Invoke-LocalReleaseVerification {
  # Install exactly the locked backend dependencies, run the full Jest suite,
  # and prove the Nest production bundle compiles before touching the cloud.
  if (!$linuxVideoPreflight) { Initialize-ReleaseBuildCache }
  try { Initialize-ReleaseProgress $logDirectory $Target ([bool]$SkipLocalTests) } catch { Write-ReleaseLog 'Progress history unavailable; deployment continues' }

  if ($deployBackend) { Invoke-Stage 'Backend dependencies, tests, and production build' {
    $output = Join-Path $backendDirectory 'dist'
    if (Test-CachedBuild 'backend' $output) {
      Set-ReleaseProgressMode 'reuse'
      Write-Host 'REUSE: backend dependencies, tests and build already completed for these inputs.'
      return
    }
    Clear-CachedBuild 'backend'
    Push-Location $backendDirectory
    try {
      Install-LockedDependencies 'backend'
      Invoke-Native (Get-CommandName 'node') @('scripts/check-agent-build-context.cjs')
      if ($SkipLocalTests) {
        Write-Output 'Skipping backend Jest suite by explicit operator request'
      } else {
        Invoke-CachedLocalTests 'backend-tests' { Invoke-Native $script:NpmCommand @('test', '--', '--runInBand') }
      }
      Invoke-Native $script:NpmCommand @('run', 'build')
      Save-CompletedBuild 'backend' $output
    } finally { Pop-Location }
  } }

  # Build the Angular production output that will later be uploaded to a
  # preview channel and, only after browser verification, cloned to live.
  if ($deployFrontend) { Invoke-Stage 'Frontend dependencies and production build' {
    $output = Join-Path $frontendDirectory 'dist/app'
    if ((Test-Path -LiteralPath (Join-Path $output 'index.html')) -and (Test-CachedBuild 'frontend' $output)) {
      $script:FrontendBuildHash = Get-BuildTreeHash $output
      Set-ReleaseProgressMode 'reuse'
      Write-Host 'REUSE: frontend production build already completed for these inputs.'
      return
    }
    Clear-CachedBuild 'frontend'
    Push-Location $frontendDirectory
    try {
      Install-LockedDependencies 'frontend'
      Invoke-Native $script:NpmCommand @('run', 'build', '--', '--configuration', 'production')
      if (!(Test-Path -LiteralPath (Join-Path $frontendDirectory 'dist/app/index.html'))) {
        throw 'Frontend production build did not create dist/app/index.html'
      }
      Save-CompletedBuild 'frontend' $output
      $script:FrontendBuildHash = Get-BuildTreeHash $output
    } finally { Pop-Location }
  } }

  # Validate the external Playwright package and its guarded configuration.
  # Browser tests against production do not run yet.
  Invoke-Stage 'Smoke dependencies and local configuration tests' {
    Push-Location $smokeDirectory
    try {
      if (!$linuxVideoPreflight) { Install-LockedDependencies 'smoke-tests' }
      if ($SkipLocalTests) {
        Write-Output 'Skipping smoke configuration unit tests by explicit operator request'
      } else {
        Invoke-CachedLocalTests 'smoke-tests-checks' { Invoke-Native $script:NpmCommand @('test') }
      }
    } finally { Pop-Location }
  }

}

# Windows PowerShell 5.1 has no automatic IsLinux variable under strict mode.
$linuxVideoPreflight = (Get-Variable -Name IsLinux -ValueOnly -ErrorAction SilentlyContinue) -eq $true
$deployBackend = $Target -in @('Full', 'Backend')
$deployFrontend = $Target -in @('Full', 'Frontend')

foreach ($item in @{
  Project = $Project
  Region = $Region
  BackendService = $BackendService
  HostingSite = $HostingSite
}.GetEnumerator()) {
  Assert-CloudName $item.Key $item.Value
}
$parsedPublicApiUrl = $null
if (![uri]::TryCreate($PublicApiUrl, [UriKind]::Absolute, [ref]$parsedPublicApiUrl) -or
    $parsedPublicApiUrl.Scheme -ne 'https') {
  throw 'PublicApiUrl must be an absolute HTTPS URL'
}
$PublicApiUrl = $parsedPublicApiUrl.AbsoluteUri

$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$testFixtureRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'tests')).TrimEnd('\', '/') +
  [IO.Path]::DirectorySeparatorChar
if ($TestStatePath) {
  $resolvedTestStatePath = (Resolve-Path -LiteralPath $TestStatePath).Path
  if (!$resolvedTestStatePath.StartsWith($testFixtureRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'TestStatePath is restricted to repository deployment fixtures'
  }
  $TestStatePath = $resolvedTestStatePath
}
$backendDirectory = Join-Path $repositoryRoot 'backend'
$frontendDirectory = Join-Path $repositoryRoot 'frontend'
$smokeDirectory = Join-Path $repositoryRoot 'smoke-tests'
$configureJobsScript = Join-Path $smokeDirectory 'configure-cloud-run-jobs.ps1'
$candidateReadinessScript = Join-Path $smokeDirectory 'run-candidate-readiness.ps1'
$productionSmokeScript = Join-Path $smokeDirectory 'run-production-smoke.ps1'
$logDirectory = Join-Path $repositoryRoot 'deployment-logs'
New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
$logTimestamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$script:LogPath = Join-Path $logDirectory "production-release-$logTimestamp-$PID.log"
$utf8WithoutBom = New-Object System.Text.UTF8Encoding($false)
$script:LogWriter = New-Object System.IO.StreamWriter($script:LogPath, $false, $utf8WithoutBom)
$script:LogWriter.AutoFlush = $true
$script:PowerShellCommand = (Get-Process -Id $PID).Path
Write-ReleaseLog "KeepInTax production release log"
Write-ReleaseLog "Started: $((Get-Date).ToString('o'))"
Write-ReleaseLog "Mode: $(if ($VerifyOnly) { 'VerifyOnly' } else { 'Deploy' })"
Write-ReleaseLog "Target: $Target"
Write-ReleaseLog "Local tests: $(if ($SkipLocalTests) { 'skipped by operator' } else { 'required' })"
Write-ReleaseLog "Project: $Project"
Write-Host "Detailed log: $($script:LogPath)" -ForegroundColor DarkGray

try {
  if ($VerifyOnly) {
    Invoke-Stage 'Local release verification preflight' {
      $script:GitCommand = Get-CommandName 'git'
      $script:NpmCommand = Get-CommandName 'npm'
      Set-Location $repositoryRoot
      $dirty = Invoke-NativeCapture $script:GitCommand @('status', '--porcelain')
      if ($dirty.Trim()) { throw 'Local release verification requires a clean committed checkout' }
      if ($linuxVideoPreflight) { Invoke-SmokePreflight } else { $null = Get-CommandName 'node' }
    }
    Invoke-LocalReleaseVerification
    Assert-BuildInputsUnchanged
    Write-ReleaseStatus 'SUCCESS' 'Local release verification passed; no cloud access or deployment. Docker image and live readiness are checked during deployment.' Green
    Write-ReleaseLog ($script:StageResults | Format-Table -AutoSize | Out-String -Width 4096)
    return
  }
  # Reuse valid deployment sessions; interactively authenticate only when needed for the
  # deployment. The CLIs manage their own tokens; this script never receives
  # or stores a password. Fixture-backed regression tests skip cloud access.
  if (!$TestStatePath) {
    Invoke-Stage 'Production authorization and interactive deployment login' -InteractiveOutput {
      $script:GcloudCommand = Get-CommandName 'gcloud'
      if ($deployFrontend) {
        $script:FirebaseCommand = Get-CommandName 'firebase'
      }

      Initialize-DeploymentSessions
    }
  }

  # Fail early unless the operator, repository, and CLI sessions are
  # safe for a production release. This stage performs read-only checks only.
  Invoke-Stage 'Preflight: clean main branch and required tools' {
    if ($TestStatePath) {
      if (!(Test-Path -LiteralPath $TestStatePath)) { throw 'Test state fixture was not found' }
      Write-ReleaseStatus 'INFO' 'Using local test-state fixture; no cloud command will run' DarkGray
      Write-Output 'Fixture detail output is routed to the release log'
      Invoke-Native $script:PowerShellCommand @(
        '-NoProfile',
        '-Command',
        "[Console]::Error.WriteLine('Fixture native stderr is informational'); exit 0"
      )
      $fixtureCapture = Invoke-NativeCapture $script:PowerShellCommand @(
        '-NoProfile',
        '-Command',
        "[Console]::Out.WriteLine('fixture-stdout'); [Console]::Error.WriteLine('Fixture captured stderr is informational'); exit 0"
      )
      if ($fixtureCapture.Trim() -ne 'fixture-stdout') {
        throw 'Native stdout-only fixture capture was contaminated by stderr'
      }
      try {
        Invoke-Native $script:PowerShellCommand @('-NoProfile', '-Command', 'exit 7')
        throw 'Native non-zero fixture unexpectedly succeeded'
      } catch {
        if ($_.Exception.Message -notmatch 'failed with exit code 7') { throw }
        Write-Output 'Fixture native non-zero exit was detected correctly'
      }
      try {
        Invoke-Native $script:PowerShellCommand @(
          '-NoProfile',
          '-Command',
          "[Console]::Error.WriteLine('[SMOKE FATAL] Fixture safe smoke reason'); exit 9"
        )
        throw 'Native safe-fatal fixture unexpectedly succeeded'
      } catch {
        if ($_.Exception.Message -ne 'Fixture safe smoke reason') { throw }
        Write-Output 'Fixture safe smoke reason was promoted correctly'
      }
      return
    }
    $script:GitCommand = Get-CommandName 'git'
    $script:GcloudCommand = Get-CommandName 'gcloud'
    if ($deployFrontend) {
      $script:FirebaseCommand = Get-CommandName 'firebase'
    }
    $script:NpmCommand = Get-CommandName 'npm'
    Set-Location $repositoryRoot
    $branch = (Invoke-NativeCapture $script:GitCommand @('branch', '--show-current')).Trim()
    if ($branch -ne 'main') { throw "Production deployment requires main; current branch is $branch" }
    $dirty = Invoke-NativeCapture $script:GitCommand @('status', '--porcelain')
    if ($dirty.Trim()) {
      throw 'Uncommitted changes found. Commit or stash them, then retry'
    }
    Invoke-Native $script:GitCommand @('fetch', 'origin')
    $head = (Invoke-NativeCapture $script:GitCommand @('rev-parse', 'HEAD')).Trim()
    $originMain = (Invoke-NativeCapture $script:GitCommand @('rev-parse', 'origin/main')).Trim()
    if ($head -ne $originMain) { throw 'Local main must exactly match origin/main' }

    Invoke-SmokePreflight
    $activeAccount = (Invoke-NativeCapture $script:GcloudCommand @('auth', 'list', '--filter=status:ACTIVE', '--format=value(account)')).Trim()
    if (!$activeAccount) {
      throw "No active gcloud account was found. Run 'gcloud auth login'"
    }
    Write-ReleaseStatus 'INFO' "Authenticated gcloud account: $activeAccount" DarkGray

    try {
      $authorizedProject = (Invoke-NativeCapture $script:GcloudCommand @(
        'projects', 'describe', $Project,
        '--format=value(projectId)'
      )).Trim()
    } catch {
      throw "gcloud authentication/authorization check failed for $Project. Run 'gcloud auth login' and verify project access"
    }
    if ($authorizedProject -ne $Project) {
      throw "gcloud did not resolve the expected project $Project"
    }

    if ($deployFrontend) {
      try {
        $firebaseProjectsJson = Invoke-NativeCapture $script:FirebaseCommand @(
          'projects:list',
          '--json',
          '--non-interactive'
        )
        $firebaseProjects = $firebaseProjectsJson | ConvertFrom-Json
        $firebaseProjectIds = @($firebaseProjects.result | ForEach-Object { $_.projectId })
      } catch {
        throw "Firebase authentication/authorization check failed for $Project. Run 'firebase login --reauth' and verify project access"
      }
      if ($Project -notin $firebaseProjectIds) {
        throw "Firebase CLI is authenticated but cannot access project $Project"
      }
    }
  }

  # Read the currently serving backend revision and calculate the next release
  # identity. Script-created revision names are the durable sequence source.
  Invoke-Stage 'Read production state and allocate release tag' {
    if ($TestStatePath) {
      $testState = Get-Content -LiteralPath $TestStatePath -Raw | ConvertFrom-Json
      $revisionNames = @($testState.revisionNames)
      $serviceState = $testState.serviceState
    } else {
      $revisionText = Invoke-NativeCapture $script:GcloudCommand @(
        'run', 'revisions', 'list',
        "--service=$BackendService",
        "--project=$Project",
        "--region=$Region",
        '--format=value(metadata.name)'
      )
      $revisionNames = @($revisionText -split "`r?`n" | Where-Object { $_.Trim() })
      $serviceJson = Invoke-NativeCapture $script:GcloudCommand @(
        'run', 'services', 'describe', $BackendService,
        "--project=$Project",
        "--region=$Region",
        '--format=json'
      )
      $serviceState = $serviceJson | ConvertFrom-Json
    }
    $sequence = [int](Get-NextReleaseSequence $revisionNames)
    $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $script:ReleaseId = "r$timestamp-$($sequence.ToString('D4'))"
    $script:BackupChannel = "rollback-$($script:ReleaseId)"

    $activeTraffic = @($serviceState.status.traffic | Where-Object { (Get-TrafficPercent $_) -gt 0 })
    if ($activeTraffic.Count -ne 1 -or
        (Get-TrafficPercent $activeTraffic[0]) -ne 100 -or
        !(Get-OptionalProperty $activeTraffic[0] 'revisionName')) {
      throw 'Expected exactly one backend revision receiving 100% traffic'
    }
    $script:OldBackendRevision = [string](Get-OptionalProperty $activeTraffic[0] 'revisionName')
    Write-ReleaseStatus 'INFO' "Release tag: $($script:ReleaseId)" DarkGray
    Write-ReleaseStatus 'INFO' "Current backend revision: $($script:OldBackendRevision)" DarkGray
  }

  if ($TestStatePath) {
    Write-ReleaseStatus 'TEST' 'Fixture validation completed; no production changes were made' Yellow
    $plannedStages = [System.Collections.Generic.List[string]]::new()
    if ($deployBackend) {
      $plannedStages.Add('Install pinned backend dependencies, run the selected local verification, and build')
      $plannedStages.Add('Create a clean backend source snapshot from the current commit')
      $plannedStages.Add('Deploy a tagged backend revision with zero production traffic')
      $plannedStages.Add('Run /ready against the tagged candidate URL')
      $plannedStages.Add('Create or update private verification and cleanup jobs from the exact candidate image')
      $plannedStages.Add('Move 100% backend traffic to the exact candidate revision')
    }
    if ($deployFrontend) {
      $plannedStages.Add('Build the production frontend')
    }
    $plannedStages.Add('Install smoke dependencies and run the selected local verification')
    if ($deployFrontend) {
      $plannedStages.Add('Deploy the frontend to a Firebase preview channel and run read-only browser smoke')
      $plannedStages.Add('Clone the current Firebase live release to a per-release rollback channel retained for 3 days')
      $plannedStages.Add('Promote the exact tested preview version to Firebase live')
    }
    $plannedStages.Add('Run the full production signup/login/cleanup smoke suite')
    if ($deployBackend) { $plannedStages.Add('Follow latest only after smoke succeeds and latest still matches the tested candidate') }
    $plannedStages | ForEach-Object { Write-ReleaseLog "  - $_" }
    Write-ReleaseLog "Target: $Target"
    Write-ReleaseLog "Local tests: $(if ($SkipLocalTests) { 'skipped; builds and production gates remain required' } else { 'required' })"
    Write-ReleaseLog "Fixture release: $($script:ReleaseId)"
    Write-ReleaseLog "Fixture backup channel: $($script:BackupChannel) (expires in 3 days)"
    return
  }

  Invoke-LocalReleaseVerification

  # Package backend source from the verified Git commit, never from mutable
  # working-tree files. Secrets, dependencies, and build output are excluded.
  if ($deployBackend) { Invoke-Stage 'Create clean backend source snapshot' {
    Assert-BuildInputsUnchanged
    $script:ReusableBackendImage = Get-ReusableBackendImage
    if ($script:ReusableBackendImage) {
      Set-ReleaseProgressMode 'reuse'
      Write-Host 'REUSE: immutable backend image is available; source packaging and cloud build are unnecessary.'
      return
    }
    Set-Location $repositoryRoot
    $dirty = Invoke-NativeCapture $script:GitCommand @('status', '--porcelain')
    if ($dirty.Trim()) { throw 'Working tree changed during verification; refusing to deploy' }
    $commit = (Invoke-NativeCapture $script:GitCommand @('rev-parse', 'HEAD')).Trim()
    $script:ReleaseDirectory = Join-Path ([IO.Path]::GetTempPath()) "keepintax-release-$($script:ReleaseId)"
    if (Test-Path -LiteralPath $script:ReleaseDirectory) {
      throw "Release directory already exists: $($script:ReleaseDirectory)"
    }
    New-Item -ItemType Directory -Path $script:ReleaseDirectory | Out-Null
    $archive = Join-Path $script:ReleaseDirectory 'backend.zip'
    $source = Join-Path $script:ReleaseDirectory 'backend-source'
    Invoke-Native $script:GitCommand @('archive', '--format=zip', "--output=$archive", "${commit}:backend")
    Expand-Archive -LiteralPath $archive -DestinationPath $source
    $uploadIgnore = Join-Path $source '.gcloudignore'
    if (!(Test-Path -LiteralPath $uploadIgnore -PathType Leaf)) { throw 'Backend source snapshot is missing .gcloudignore' }
    @('', '**/.npmrc', '**/*credentials*.json', '**/*ServiceAccount*.json', '**/*.p12', '**/*.pfx') |
      Add-Content -LiteralPath $uploadIgnore -Encoding ascii
  } }

  # Build/deploy a new immutable Cloud Run revision with a direct tag URL but
  # keep all public production traffic on the previously serving revision.
  if ($deployBackend) { Invoke-Stage 'Deploy backend candidate with zero traffic' {
    Assert-BuildInputsUnchanged
    if ($script:ReusableBackendImage) {
      Set-ReleaseProgressMode 'reuse'
      $imageToDeploy = $script:ReusableBackendImage
    } else {
      $source = Join-Path $script:ReleaseDirectory 'backend-source'
      $registry = "$Region-docker.pkg.dev"
      $imagePackage = "$registry/$Project/cloud-run-source-deploy/$BackendService"
      $cache = "$imagePackage-buildkit-cache:linux-amd64-v1"
      $tag = "${imagePackage}:build-$($script:ReleaseId)-$([guid]::NewGuid().ToString('N'))"
      $useCache = if ($Rebuild) { 'false' } else { 'true' }
      $config = Join-Path $repositoryRoot 'scripts/deploy-cloud-build.json'
      Invoke-Native $script:GcloudCommand @(
        'builds', 'submit', $source, "--project=$Project", "--region=$Region",
        "--config=$config", "--substitutions=_REGISTRY=$registry,_IMAGE=$tag,_CACHE=$cache,_USE_CACHE=$useCache",
        '--quiet'
      )
      $digest = (Invoke-NativeCapture $script:GcloudCommand @(
        'artifacts', 'docker', 'images', 'describe', $tag,
        "--project=$Project", '--format=value(image_summary.digest)'
      )).Trim()
      if ($digest -cnotmatch '^sha256:[0-9a-f]{64}$') {
        throw 'Cloud Build image could not be verified by sha256 digest'
      }
      $imageToDeploy = "$imagePackage@$digest"
      Assert-BuildInputsUnchanged
    }
    $expectedRevision = "$BackendService-$($script:ReleaseId)"
    try {
      Invoke-Native $script:GcloudCommand @(
        'run', 'deploy', $BackendService,
        "--image=$imageToDeploy",
        "--project=$Project",
        "--region=$Region",
        "--revision-suffix=$($script:ReleaseId)",
        "--tag=$($script:ReleaseId)",
        '--no-traffic',
        '--quiet'
      )
    } catch {
      $deployError = $_
      $startupCause = Get-CloudRunRevisionErrorSummary $expectedRevision
      if ($startupCause) {
        throw "Cloud Run revision startup failed: $startupCause"
      }
      throw $deployError
    }
    $candidateJson = Invoke-NativeCapture $script:GcloudCommand @(
      'run', 'services', 'describe', $BackendService,
      "--project=$Project",
      "--region=$Region",
      '--format=json'
    )
    $candidateState = $candidateJson | ConvertFrom-Json
    $script:CandidateRevision = [string]$candidateState.status.latestCreatedRevisionName
    if (!$script:CandidateRevision -or $script:CandidateRevision -ne $candidateState.status.latestReadyRevisionName) {
      throw 'The candidate revision was created but is not ready'
    }
    if ($script:CandidateRevision -ne $expectedRevision) {
      throw "Unexpected candidate revision: $($script:CandidateRevision)"
    }
    $candidateTraffic = @($candidateState.status.traffic | Where-Object {
      (Get-OptionalProperty $_ 'tag') -eq $script:ReleaseId
    })
    if ($candidateTraffic.Count -ne 1) { throw 'Tagged candidate traffic target is missing or ambiguous' }
    $script:CandidateUrl = [string](Get-OptionalProperty $candidateTraffic[0] 'url')
    $script:CandidateImage = [string]@($candidateState.spec.template.spec.containers)[0].image
    if (!$script:CandidateUrl.StartsWith('https://')) { throw 'Tagged candidate URL is missing' }
    if ($script:CandidateImage -notmatch '^.+@sha256:[0-9a-f]{64}$') {
      throw 'Candidate image is not an immutable sha256 reference'
    }
    $activeTraffic = @($candidateState.status.traffic | Where-Object { (Get-TrafficPercent $_) -gt 0 })
    if ($activeTraffic.Count -ne 1 -or
        (Get-TrafficPercent $activeTraffic[0]) -ne 100 -or
        (Get-OptionalProperty $activeTraffic[0] 'revisionName') -ne $script:OldBackendRevision) {
      $script:BackendPromoted = $true
      throw 'The zero-traffic deployment unexpectedly changed production traffic'
    }
    if ($script:CandidateImage -ne $imageToDeploy) {
      throw 'Candidate image differs from the verified image'
    }
    Write-BuildCache 'image' @{ image = $script:CandidateImage }
    Write-ReleaseStatus 'INFO' "Candidate revision: $($script:CandidateRevision)" DarkGray
    Write-ReleaseStatus 'INFO' "Candidate URL: $($script:CandidateUrl)" DarkGray
  } }

  # Call /ready on the candidate tag URL. This checks the candidate's actual
  # production DB connection and signup-critical schema before promotion.
  if ($deployBackend) { Invoke-Stage 'Candidate backend readiness' {
    Invoke-Native $script:PowerShellCommand @(
      '-NoProfile',
      '-ExecutionPolicy', 'Bypass',
      '-File', $candidateReadinessScript,
      '-ApiUrl', $script:CandidateUrl,
      '-BrowserChannel', $BrowserChannel
    )
  } }

  # Create/update the private Firebase verification and cleanup jobs from the
  # exact candidate image digest. Neither job is executed in this stage.
  if ($deployBackend) { Invoke-Stage 'Configure private smoke jobs from candidate image' {
    $previousGate = $env:SMOKE_CONFIGURE_JOBS
    try {
      $env:SMOKE_CONFIGURE_JOBS = $Project
      Invoke-Native $script:PowerShellCommand @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', $configureJobsScript,
        '-Project', $Project,
        '-Region', $Region,
        '-SourceService', $BackendService,
        '-Image', $script:CandidateImage,
        '-Apply'
      )
    } finally {
      $env:SMOKE_CONFIGURE_JOBS = $previousGate
    }
  } }

  # Move traffic to the explicit candidate revision, then read Cloud Run state
  # back and verify that it alone receives 100% (never promote LATEST).
  if ($deployBackend) { Invoke-Stage 'Promote exact backend revision to 100% traffic' {
    Invoke-Native $script:GcloudCommand @(
      'run', 'services', 'update-traffic', $BackendService,
      "--to-revisions=$($script:CandidateRevision)=100",
      "--project=$Project",
      "--region=$Region",
      '--quiet'
    )
    $script:BackendPromoted = $true
    Assert-BackendTraffic $script:CandidateRevision
  } }

  # Upload the already-built frontend to an expiring preview channel. Live
  # users still receive the old Firebase Hosting version at this point.
  if ($deployFrontend) { Invoke-Stage 'Deploy Firebase frontend preview' {
    Assert-BuildInputsUnchanged
    if ((Get-BuildTreeHash (Join-Path $frontendDirectory 'dist/app')) -ne $script:FrontendBuildHash) {
      throw 'Frontend build output changed after verification; refusing to deploy'
    }
    Set-Location $repositoryRoot
    $previewOutput = Invoke-NativeCapture $script:FirebaseCommand @(
      'hosting:channel:deploy', $script:ReleaseId,
      '--only', 'app',
      "--project=$Project",
      '--expires', '1d',
      '--non-interactive'
    )
    $previewMatch = [regex]::Match($previewOutput, ('https://' + [regex]::Escape($HostingSite) + '--[a-z0-9-]+\.web\.app'))
    if (!$previewMatch.Success) {
      throw 'Firebase preview deployed but its HTTPS URL could not be resolved from CLI output'
    }
    $script:PreviewUrl = $previewMatch.Value
    Write-ReleaseStatus 'INFO' "Frontend preview URL: $($script:PreviewUrl)" DarkGray
  } }

  # Open the preview with Playwright and verify registration UI/API wiring
  # without creating a user or modifying production application data.
  if ($deployFrontend) { Invoke-Stage 'Read-only browser smoke against frontend preview' {
    $previousWebUrl = $env:SMOKE_WEB_URL
    $previousApiUrl = $env:SMOKE_API_URL
    $previousBrowser = $env:SMOKE_BROWSER_CHANNEL
    try {
      $env:SMOKE_WEB_URL = $script:PreviewUrl
      $env:SMOKE_API_URL = $PublicApiUrl
      $env:SMOKE_BROWSER_CHANNEL = $BrowserChannel
      Push-Location $smokeDirectory
      try {
        Invoke-Native $script:NpmCommand @('run', 'smoke:readonly')
      } finally { Pop-Location }
    } finally {
      $env:SMOKE_WEB_URL = $previousWebUrl
      $env:SMOKE_API_URL = $previousApiUrl
      $env:SMOKE_BROWSER_CHANNEL = $previousBrowser
    }
  } }

  # Preserve the exact currently-live Hosting version in a per-release rollback
  # channel immediately before changing the live frontend.
  if ($deployFrontend) { Invoke-Stage 'Back up current Firebase live release' {
    New-FrontendBackup
  } }

  # Promote by cloning the exact preview version that passed browser smoke;
  # do not rebuild or upload a different set of frontend files.
  if ($deployFrontend) { Invoke-Stage 'Promote tested Firebase preview to live' {
    $script:FrontendDeploymentStarted = $true
    Invoke-Native $script:FirebaseCommand @(
      'hosting:clone', "${HostingSite}:$($script:ReleaseId)", "${HostingSite}:live",
      "--project=$Project",
      '--non-interactive'
    )
  } }

  # Exercise the real public flow: readiness, UI, signup, private verification,
  # login/dashboard, and guaranteed private cleanup.
  Invoke-Stage 'Full production signup, login, and cleanup smoke' {
    $previousGate = $env:SMOKE_RUN_PRODUCTION
    $previousSmokeState = $env:SMOKE_STATE_PATH
    $script:SmokeStatePath = Join-Path $logDirectory "smoke-state-$($script:ReleaseId).json"
    try {
      $env:SMOKE_STATE_PATH = $script:SmokeStatePath
      $env:SMOKE_RUN_PRODUCTION = 'app.keepintax.co.il'
      Invoke-Native $script:PowerShellCommand @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', $productionSmokeScript,
        '-ApiUrl', $PublicApiUrl,
        '-BrowserChannel', $BrowserChannel
      )
    } finally {
      $env:SMOKE_RUN_PRODUCTION = $previousGate
      $env:SMOKE_STATE_PATH = $previousSmokeState
    }
  }

  # Keep the tested candidate pinned until all live smoke checks pass.
  if ($deployBackend) { Invoke-Stage 'Follow latest backend revision after successful smoke' {
    Assert-BackendTraffic $script:CandidateRevision -RequireLatestCandidate
    Invoke-Native $script:GcloudCommand @(
      'run', 'services', 'update-traffic', $BackendService,
      '--to-latest',
      "--project=$Project",
      "--region=$Region",
      '--quiet'
    )
    Assert-BackendTraffic $script:CandidateRevision -RequireLatest
  } }

  Write-ReleaseStatus 'SUCCESS' "Production release $($script:ReleaseId) completed" Green
  Write-ReleaseLog ($script:StageResults | Format-Table -AutoSize | Out-String -Width 4096)
} catch {
  $originalError = $_.Exception.Message
  $failedStage = $script:CurrentStage

  if ($script:CandidateRevision -and !$script:BackendPromoted) {
    Write-ReleaseStatus 'SAFE' "Candidate $($script:CandidateRevision) was not promoted; existing production traffic remains unchanged" Yellow
  }

  # If live Hosting may have changed, restore the version saved immediately
  # before promotion. Report rollback failure separately from the root cause.
  if ($script:FrontendDeploymentStarted -and $script:FrontendBackupCreated) {
    try {
      Invoke-Stage 'ROLLBACK: restore previous Firebase live release' {
        Invoke-Native $script:FirebaseCommand @(
          'hosting:clone', "${HostingSite}:$($script:BackupChannel)", "${HostingSite}:live",
          "--project=$Project",
          '--non-interactive'
        )
      }
    } catch {
      Write-ReleaseStatus 'ROLLBACK FAILED' "Frontend rollback failed: $($_.Exception.Message)" Red
    }
  }

  # If backend traffic may have moved, restore the exact old revision and
  # verify Cloud Run reports it at 100% again.
  if ($script:BackendPromoted -and $script:OldBackendRevision) {
    try {
      Invoke-Stage 'ROLLBACK: restore previous backend revision' {
        Invoke-Native $script:GcloudCommand @(
          'run', 'services', 'update-traffic', $BackendService,
          "--to-revisions=$($script:OldBackendRevision)=100",
          "--project=$Project",
          "--region=$Region",
          '--quiet'
        )
        Assert-BackendTraffic $script:OldBackendRevision
      }
    } catch {
      Write-ReleaseStatus 'ROLLBACK FAILED' "Backend rollback failed: $($_.Exception.Message)" Red
    }
  }

  # Recovery is independent: always restore both versions before trying cleanup
  # again, and never replace the original deployment failure with its outcome.
  try { Invoke-SmokeCleanupAfterRollback }
  catch { Write-ReleaseStatus 'CLEANUP FAILED' "Smoke cleanup still needs attention: $($_.Exception.Message)" Red }
  Write-ReleaseLog "Original failure: $failedStage - $originalError"

  # Return a real non-zero process status without making PowerShell repeat the
  # same failure as a long stack trace. Invoke-Stage already printed the exact
  # failed stage and reason above.
  Write-ReleaseLog ($script:StageResults | Format-Table -AutoSize | Out-String -Width 4096)
  exit 1
} finally {
  try { Close-ReleaseProgress } catch { }
  Set-Location $repositoryRoot
  try { Remove-ReleaseDirectory } catch {
    Write-ReleaseStatus 'WARNING' "Temporary release cleanup failed: $($_.Exception.Message)" Yellow
  }
  if ($null -ne $script:LogWriter) {
    Write-ReleaseLog "Finished: $((Get-Date).ToString('o'))"
    $script:LogWriter.Dispose()
    $script:LogWriter = $null
  }
}
