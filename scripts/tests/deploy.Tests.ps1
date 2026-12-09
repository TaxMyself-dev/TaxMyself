$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$releaseScript = Join-Path $repositoryRoot 'scripts/deploy.ps1'
$validFixture = Join-Path $PSScriptRoot 'production-release-state.json'
$invalidFixture = Join-Path $PSScriptRoot 'production-release-state-invalid.json'
$configureJobsScript = Join-Path $repositoryRoot 'smoke-tests/configure-cloud-run-jobs.ps1'
$inspectSourceScript = Join-Path $repositoryRoot 'smoke-tests/inspect-cloud-run-source.ps1'
$cloudRunFixture = Join-Path $repositoryRoot 'smoke-tests/tests/fixtures/cloud-run-service.json'
$plainCloudRunFixture = Join-Path $repositoryRoot 'smoke-tests/tests/fixtures/cloud-run-service-plain-env.json'
$gitignore = Join-Path $repositoryRoot '.gitignore'
$deployCommand = Join-Path $repositoryRoot 'scripts/deploy.cmd'

function Invoke-FixtureScriptWithStrictMode([string]$ScriptPath, [string]$FixturePath) {
  Set-StrictMode -Version Latest
  return (& $ScriptPath -SourceJsonPath $FixturePath | Out-String)
}

function Get-NamedFunctionInvoker([string]$ScriptPath, [string]$FunctionName) {
  $tokens = $null
  $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile(
    $ScriptPath,
    [ref]$tokens,
    [ref]$errors
  )
  if ($errors.Count) { throw "$ScriptPath has PowerShell parse errors" }
  $functionAst = $ast.Find({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
      $node.Name -eq $FunctionName
  }, $true)
  if ($null -eq $functionAst) { throw "Function $FunctionName was not found in $ScriptPath" }
  return [scriptblock]::Create(
    "param([hashtable]`$Values)`n$($functionAst.Extent.Text)`n$FunctionName `$Values"
  )
}

function Get-NamedFunctionTextInvoker([string]$ScriptPath, [string[]]$FunctionNames, [string]$EntryFunction) {
  $tokens = $null
  $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile(
    $ScriptPath,
    [ref]$tokens,
    [ref]$errors
  )
  if ($errors.Count) { throw "$ScriptPath has PowerShell parse errors" }
  $definitions = foreach ($functionName in $FunctionNames) {
    $functionAst = $ast.Find({
      param($node)
      $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
        $node.Name -eq $functionName
    }, $true)
    if ($null -eq $functionAst) { throw "Function $functionName was not found in $ScriptPath" }
    $functionAst.Extent.Text
  }
  return [scriptblock]::Create(
    "param([string]`$Text)`n$($definitions -join "`n")`n$EntryFunction `$Text"
  )
}

& (Get-Process -Id $PID).Path -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'deploy-progress.Tests.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Deployment progress regression tests failed' }

& (Get-Process -Id $PID).Path -NoProfile -File (Join-Path $PSScriptRoot 'deploy-latest-traffic.Tests.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Latest traffic regression tests failed' }

$cacheTests = Join-Path $PSScriptRoot 'deploy-build-cache.Tests.ps1'
& (Get-Process -Id $PID).Path -NoProfile -ExecutionPolicy Bypass -File $cacheTests
if ($LASTEXITCODE -ne 0) { throw 'Build reuse regression tests failed' }
& (Get-Process -Id $PID).Path -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'rollback-smoke-cleanup.Tests.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Rollback cleanup regression tests failed' }

$parseErrors = $null
[void][System.Management.Automation.Language.Parser]::ParseFile(
  $releaseScript,
  [ref]$null,
  [ref]$parseErrors
)
if ($parseErrors.Count) {
  throw "Release script has $($parseErrors.Count) PowerShell parse error(s)"
}

$global:LASTEXITCODE = 0
$helpOutput = (& $releaseScript -Help | Out-String)
if ($LASTEXITCODE -ne 0 -or
    $helpOutput -notmatch 'Usage:' -or
    $helpOutput -notmatch 'full\|backend\|frontend' -or
    $helpOutput -notmatch '\-SkipLocalTests' -or
    $helpOutput -match 'Detailed log:|\[START\]|Opening Google Cloud login') {
  throw 'Deploy help is incomplete or started deployment work'
}

$shortHelpOutput = (& $releaseScript -h | Out-String)
if ($shortHelpOutput -notmatch 'Usage:') {
  throw 'Deploy help alias did not produce usage output'
}

$gitignoreSource = Get-Content -LiteralPath $gitignore -Raw
if ($gitignoreSource -notmatch '(?m)^/firebase-debug\*\.log\r?$') {
  throw 'Firebase CLI debug logs must be ignored so a failed auth check does not dirty the release tree'
}
if ($gitignoreSource -notmatch '(?m)^/deployment-logs/\r?$') {
  throw 'Detailed deployment logs must be ignored so they do not dirty release preflight'
}

# The release script enables strict mode before invoking these child scripts.
# Cloud Run omits valueFrom for ordinary env entries and may omit optional
# network annotations, so both shapes must remain safe in that exact context.
$mixedPlan = Invoke-FixtureScriptWithStrictMode $configureJobsScript $cloudRunFixture | ConvertFrom-Json
if ($mixedPlan.jobs.Count -ne 2 -or $mixedPlan.securityWarnings.Count -ne 0) {
  throw 'Strict-mode smoke job plan did not preserve mixed plain/secret environment entries'
}
$plainPlan = Invoke-FixtureScriptWithStrictMode $configureJobsScript $plainCloudRunFixture | ConvertFrom-Json
if ($plainPlan.jobs.Count -ne 2 -or $plainPlan.securityWarnings.Count -ne 3) {
  throw 'Strict-mode smoke job plan did not preserve plain environment entries'
}
$plainInventory = Invoke-FixtureScriptWithStrictMode $inspectSourceScript $plainCloudRunFixture | ConvertFrom-Json
if (!$plainInventory.readyToConfigureJobs -or
    $plainInventory.network.vpcConnectorConfigured -or
    $plainInventory.network.vpcEgress -ne 'default') {
  throw 'Strict-mode source inventory did not handle omitted optional properties'
}

$dictionaryInvoker = Get-NamedFunctionInvoker $configureJobsScript 'Get-GcloudDictionary'
$encodedDictionary = & $dictionaryInvoker @{
  SECOND = 'base64-value=='
  FIRST = 'plain'
}

$cloudErrorInvoker = Get-NamedFunctionTextInvoker $releaseScript @(
  'Get-OptionalProperty',
  'Get-CloudRunErrorSummaryFromJson'
) 'Get-CloudRunErrorSummaryFromJson'
$cloudErrorFixture = @'
[
  {
    "severity": "ERROR",
    "textPayload": "Error: unrelated startup failure token=top-secret password=also-secret"
  },
  {
    "severity": "ERROR",
    "textPayload": "Error: Catalog integrity failure: 1 active booking_account row(s) have empty visibleBusinessTypes (sample codes: 61420). Run the visible-business-types backfill before startup.\n    at bootstrap (/app/dist/main.js:74:5)"
  },
  {
    "severity": "ERROR",
    "textPayload": "Default STARTUP TCP probe failed 1 time consecutively."
  }
]
'@
$cloudErrorSummary = & $cloudErrorInvoker $cloudErrorFixture
$expectedCloudError = 'Error: Catalog integrity failure: 1 active booking_account row(s) have empty visibleBusinessTypes (sample codes: 61420). Run the visible-business-types backfill before startup.'
if ($cloudErrorSummary -ne $expectedCloudError) {
  throw "Cloud Run startup summary was not the exact allowlisted message: $cloudErrorSummary"
}
$unknownCloudErrorFixture = @'
[
  {
    "severity": "ERROR",
    "textPayload": "Error: database failed token=top-secret password=also-secret"
  }
]
'@
$unknownCloudErrorSummary = & $cloudErrorInvoker $unknownCloudErrorFixture
if ($null -ne $unknownCloudErrorSummary) {
  throw "Non-allowlisted Cloud Run error leaked into the summary: $unknownCloudErrorSummary"
}
if ($encodedDictionary -ne 'FIRST=plain,SECOND=base64-value==') {
  throw "Unexpected gcloud dictionary encoding: $encodedDictionary"
}
try {
  [void](& $dictionaryInvoker @{ UNSAFE = 'contains,comma' })
  throw 'Unsafe gcloud dictionary value unexpectedly succeeded'
} catch {
  if ($_.Exception.Message -notmatch 'unsupported delimiter') { throw }
}

$source = Get-Content -LiteralPath $releaseScript -Raw
if ($source -match '(?m)^\s*\[switch\]\$(Plan|Apply)\b' -or
    $source -match 'KEEPINTAX_PRODUCTION_DEPLOY') {
  throw 'Legacy plan/apply deployment ceremony is still present'
}
if ($source -match '\$output\s*=\s*&\s*\$Command\s+@Arguments\s+2>&1') {
  throw 'Native JSON capture must not merge stderr warnings into stdout'
}
if ([regex]::Matches($source, '--to-latest').Count -ne 1) {
  throw 'Latest traffic must be enabled only once, after successful smoke'
}
$orderedMarkers = @(
  "Deploy backend candidate with zero traffic",
  "Candidate backend readiness",
  "Configure private smoke jobs from candidate image",
  "Promote exact backend revision to 100% traffic",
  "Deploy Firebase frontend preview",
  "Read-only browser smoke against frontend preview",
  "Back up current Firebase live release",
  "Promote tested Firebase preview to live",
  "Full production signup, login, and cleanup smoke",
  "Follow latest backend revision after successful smoke"
)
$lastIndex = -1
foreach ($marker in $orderedMarkers) {
  $index = $source.IndexOf($marker)
  if ($index -le $lastIndex) {
    throw "Release stage is missing or out of order: $marker"
  }
  $lastIndex = $index
}
foreach ($requiredText in @(
  '--no-traffic',
  'rollback-',
  'hosting:channel:create',
  'Assert-BackendTraffic',
  'Production authorization and interactive deployment login',
  "@('auth', 'login')",
  "@('login', '--reauth')",
  "'projects', 'describe'",
  "'projects:list'",
  'gcloud auth login',
  'firebase login --reauth',
  "'logging', 'read'"
  'resource.labels.revision_name'
  'textPayload=~'
  'jsonPayload.message=~'
  'Cloud Run revision startup failed'
)) {
  if (!$source.Contains($requiredText)) {
    throw "Release safety marker is missing: $requiredText"
  }
}

# Exercise authentication decisions without cloud access or real login.
$authAst = [System.Management.Automation.Language.Parser]::ParseFile($releaseScript, [ref]$null, [ref]$null)
$authDefinitions = foreach ($name in @('Initialize-DeploymentSessions', 'Test-DeploymentSession', 'Invoke-NativeInteractive')) {
  $authAst.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name }, $true).Extent.Text
}
& {
  foreach ($definition in $authDefinitions) { . ([scriptblock]::Create($definition)) }
  $Project = 'test-project'
  $script:GcloudCommand = 'gcloud-stub'
  $script:FirebaseCommand = 'firebase-stub'
  function Write-ReleaseLog { param($Record) }
  function Invoke-NativeCapture {
    param($Command, $Arguments)
    if ($Command -eq 'gcloud-stub') {
      if ($Arguments[0] -eq 'auth') { return 'operator@example.test' }
      return 'test-project'
    }
    return '{"result":[{"projectId":"test-project"}]}'
  }
  if (!(Test-DeploymentSession 'gcloud') -or !(Test-DeploymentSession 'firebase')) { throw 'Valid sessions were rejected' }
  function Invoke-NativeCapture { throw 'Expired session' }
  if ((Test-DeploymentSession 'gcloud') -or (Test-DeploymentSession 'firebase')) { throw 'Failed session checks were accepted' }
  function Invoke-NativeCapture { return '{"result":[{"projectId":"other-project"}]}' }
  if (Test-DeploymentSession 'firebase') { throw 'Firebase session without project access was accepted' }

  foreach ($scenario in @('valid', 'expired', 'backend', 'denied', 'login-failed')) {
    $script:checks = @{}
    $script:logins = @()
    $deployFrontend = $scenario -ne 'backend'
    function Test-DeploymentSession {
      param($Provider)
      $script:checks[$Provider] = 1 + [int]$script:checks[$Provider]
      if ($scenario -in @('valid', 'backend')) { return $true }
      if ($scenario -eq 'denied') { return $false }
      return $script:checks[$Provider] -gt 1
    }
    function Invoke-NativeInteractive {
      param($Command, $Arguments)
      $script:logins += $Command
      if ($scenario -eq 'login-failed') { throw 'login failed' }
    }
    $failed = $false
    try { Initialize-DeploymentSessions } catch { $failed = $true }
    if ($failed -ne ($scenario -in @('denied', 'login-failed'))) { throw "Unexpected authentication outcome: $scenario" }
    if ($scenario -eq 'valid' -and $script:logins.Count -ne 0) { throw 'Valid sessions prompted for login' }
    if ($scenario -eq 'expired' -and ($script:logins.Count -ne 2 -or $script:checks['firebase'] -ne 2)) { throw 'Expired sessions were not refreshed and rechecked' }
    if ($scenario -eq 'backend' -and $script:checks.ContainsKey('firebase')) { throw 'Backend deployment checked Firebase' }
  }
}
$interactiveDefinition = $authDefinitions[2]
if ($interactiveDefinition -match '2>&1|ForEach-Object|Out-Host|Invoke-NativeCapture') {
  throw 'Interactive login must not redirect native terminal streams'
}
if ($source -notmatch "Invoke-Stage 'Production authorization and interactive deployment login' -InteractiveOutput") {
  throw 'Authentication stage must bypass stage output capture'
}
# Verify backup creation/retention and fail-closed behavior without cloud writes.
$backupTokens = $null
$backupErrors = $null
$backupAst = [System.Management.Automation.Language.Parser]::ParseFile($releaseScript, [ref]$backupTokens, [ref]$backupErrors)
$backupDefinition = $backupAst.Find({ param($n)
  $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'New-FrontendBackup'
}, $true).Extent.Text
& {
  . ([scriptblock]::Create($backupDefinition))
  $Project = 'test-project'
  $HostingSite = 'test-site'
  $script:FirebaseCommand = 'firebase-stub'
  function Write-ReleaseLog { param($Record) }
  foreach ($failureAt in @(0, 1, 2)) {
    $script:BackupChannel = 'rollback-r20261104-120000-0012'
    $script:FrontendBackupCreated = $false
    $script:backupCalls = [System.Collections.Generic.List[object]]::new()
    function Invoke-Native {
      param($Command, $Arguments)
      if ($Command -ne 'firebase-stub') { throw 'Unexpected backup command' }
      $script:backupCalls.Add(@($Arguments))
      if ($failureAt -eq $script:backupCalls.Count) { throw 'Simulated Firebase failure' }
    }
    $failed = $false
    try { New-FrontendBackup } catch { $failed = $true }
    $expectedCreate = @('hosting:channel:create', $script:BackupChannel, '--site', 'test-site', '--expires', '3d', '--project=test-project', '--non-interactive')
    if (($script:backupCalls[0] -join '|') -ne ($expectedCreate -join '|')) { throw 'Backup channel must be created on the correct site with 3-day expiry' }
    if ($failureAt -eq 1 -and $script:backupCalls.Count -ne 1) { throw 'Clone ran after channel creation failed' }
    if ($failureAt -ne 1) {
      $expectedClone = @('hosting:clone', 'test-site:live', "test-site:$($script:BackupChannel)", '--project=test-project', '--non-interactive')
      if (($script:backupCalls[1] -join '|') -ne ($expectedClone -join '|')) { throw 'Live backup did not use the current release channel' }
    }
    if ($failed -ne ($failureAt -ne 0) -or $script:FrontendBackupCreated -ne ($failureAt -eq 0)) {
      throw 'Backup success must only be recorded after both Firebase commands succeed'
    }
  }
}
if (!$source.Contains('''hosting:clone'', "${HostingSite}:$($script:BackupChannel)", "${HostingSite}:live"')) {
  throw 'Rollback must restore the per-release backup channel'
}

$fixtureLines = [System.Collections.Generic.List[string]]::new()
& $releaseScript -TestStatePath $validFixture *>&1 |
  ForEach-Object { $fixtureLines.Add("$_") }
$fixtureOutput = $fixtureLines -join "`n"
if (($fixtureOutput | Select-String '\[START\]' -AllMatches).Matches.Count -ne 2 -or
    ($fixtureOutput | Select-String '\[COMPLETE\]' -AllMatches).Matches.Count -ne 2) {
  throw 'Fixture validation did not print START and COMPLETE for both read-only stages'
}
if ($fixtureOutput -notmatch 'Fixture validation completed; no production changes were made') {
  throw 'Fixture validation did not print its no-write guarantee'
}
if ($fixtureOutput -match 'Using local test-state fixture' -or
    $fixtureOutput -match 'Current backend revision' -or
    $fixtureOutput -match 'Fixture detail output' -or
    $fixtureOutput -match 'Fixture native stderr' -or
    $fixtureOutput -match 'Fixture captured stderr' -or
    $fixtureOutput -match 'Fixture native non-zero' -or
    $fixtureOutput -match 'Fixture safe smoke') {
  throw 'Fixture validation leaked detailed stage output to the terminal'
}
$fixtureLogLine = $fixtureLines | Where-Object { $_ -match '^Detailed log: ' } | Select-Object -First 1
if (!$fixtureLogLine) { throw 'Fixture validation did not print its detailed log path' }
$fixtureLogPath = $fixtureLogLine.Substring('Detailed log: '.Length)
if (!(Test-Path -LiteralPath $fixtureLogPath)) { throw 'Fixture detailed log file was not created' }
$fixtureLog = Get-Content -LiteralPath $fixtureLogPath -Raw
if ($fixtureLog -notmatch 'Using local test-state fixture' -or
    $fixtureLog -notmatch 'Fixture detail output is routed to the release log' -or
    $fixtureLog -notmatch 'Fixture native stderr is informational' -or
    $fixtureLog -notmatch 'Fixture captured stderr is informational' -or
    $fixtureLog -notmatch 'Fixture native non-zero exit was detected correctly' -or
    $fixtureLog -notmatch 'Fixture safe smoke reason was promoted correctly' -or
    $fixtureLog -notmatch 'Current backend revision' -or
    $fixtureLog -notmatch 'Install pinned backend dependencies' -or
    $fixtureLog -notmatch 'r\d{8}-\d{6}-0042') {
  throw 'Fixture detailed log is missing stage or target details'
}
if ($fixtureLog -notmatch 'Fixture backup channel: rollback-r\d{8}-\d{6}-0042 \(expires in 3 days\)') {
  throw 'Backup channel must be named for the allocated release and retained for 3 days'
}
Remove-Item -LiteralPath $fixtureLogPath -Force

foreach ($targetCase in @(
  @{ Target = 'Backend'; Required = 'Deploy a tagged backend revision'; Forbidden = 'Build the production frontend'; Skip = $false },
  @{ Target = 'Frontend'; Required = 'Build the production frontend'; Forbidden = 'Create a clean backend source snapshot'; Skip = $false },
  @{ Target = 'Full'; Required = 'builds and production gates remain required'; Forbidden = $null; Skip = $true }
)) {
  $targetLines = [System.Collections.Generic.List[string]]::new()
  $global:LASTEXITCODE = 0
  if ($targetCase.Skip) {
    & $releaseScript $targetCase.Target -TestStatePath $validFixture -SkipLocalTests *>&1 |
      ForEach-Object { $targetLines.Add("$_") }
  } else {
    & $releaseScript $targetCase.Target -TestStatePath $validFixture *>&1 |
      ForEach-Object { $targetLines.Add("$_") }
  }
  $targetLogLine = $targetLines | Where-Object { $_ -match '^Detailed log: ' } | Select-Object -First 1
  if (!$targetLogLine) { throw "Target $($targetCase.Target) did not print a log path" }
  $targetLogPath = $targetLogLine.Substring('Detailed log: '.Length)
  $targetLog = Get-Content -LiteralPath $targetLogPath -Raw
  if ($targetLog -notmatch "Target: $($targetCase.Target)" -or
      $targetLog -notmatch [regex]::Escape($targetCase.Required)) {
    throw "Target $($targetCase.Target) plan omitted its target or required stages"
  }
  if ($targetCase.Forbidden -and $targetLog -match [regex]::Escape($targetCase.Forbidden)) {
    throw "Target $($targetCase.Target) plan included an out-of-scope stage"
  }
  Remove-Item -LiteralPath $targetLogPath -Force
}

$failureLines = [System.Collections.Generic.List[string]]::new()
& $releaseScript -TestStatePath $invalidFixture *>&1 |
  ForEach-Object { $failureLines.Add("$_") }
$failureExitCode = $LASTEXITCODE
$failureOutput = $failureLines -join "`n"
if ($failureExitCode -ne 1) {
  throw "Invalid traffic fixture returned exit code $failureExitCode instead of 1"
}
if ($failureOutput -notmatch '\[FAILED\].*Read production state' -or
    $failureOutput -notmatch 'Expected exactly one backend revision') {
  throw 'Failure output did not include the exact stage and reason'
}
if ($failureOutput -match 'CategoryInfo|ScriptStackTrace|FullyQualifiedErrorId') {
  throw 'Failure output leaked the verbose PowerShell error record to the terminal'
}
$failureLogLine = $failureLines | Where-Object { $_ -match '^Detailed log: ' } | Select-Object -First 1
if (!$failureLogLine) { throw 'Failed fixture validation did not print its detailed log path' }
$failureLogPath = $failureLogLine.Substring('Detailed log: '.Length)
if (!(Test-Path -LiteralPath $failureLogPath)) { throw 'Failed fixture detailed log file was not created' }
$failureLog = Get-Content -LiteralPath $failureLogPath -Raw
if ($failureLog -notmatch 'Expected exactly one backend revision' -or
    $failureLog -notmatch 'status.*failed') {
  throw 'Failed fixture detailed log is missing its failure diagnostics or summary'
}
Remove-Item -LiteralPath $failureLogPath -Force

if (!(Test-Path -LiteralPath $deployCommand)) {
  throw 'Extensionless deploy command wrapper is missing'
}
$deployCommandSource = Get-Content -LiteralPath $deployCommand -Raw
if ($deployCommandSource -notmatch 'deploy\.ps1' -or
    $deployCommandSource -notmatch '%\*') {
  throw 'Deploy command wrapper does not forward its target/options to deploy.ps1'
}

$global:LASTEXITCODE = 0
Write-Output 'deploy tests passed'
