$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
. (Join-Path $repo 'scripts/deploy-build-cache.ps1')
. (Join-Path $repo 'scripts/deploy-progress.ps1')
function Assert-CacheTest([bool]$Condition, [string]$Message) { if (!$Condition) { throw $Message } }
function Write-ReleaseLog { param($Record) }
function Write-ReleaseStatus { param($State, $Message, $Color) }
function Get-CommandName { param($Name) return "$Name-stub" }
$script:mockCommit = 'commit-a'
$script:mockBackendTree = 'backend-a'
$script:mockFrontendTree = 'frontend-a'
$script:mockShared = '100644 blob shared-a`tpackage.json'
$script:invalidDependencies = $false
$script:mockNode = 'v24.13.0'
$script:remoteAvailable = $true
$script:failCommand = ''
$script:calls = [System.Collections.Generic.List[object]]::new()
$digest = 'sha256:' + ('a' * 64)
$script:artifactDigest = $digest
$image = "me-west1-docker.pkg.dev/test/cloud-run-source-deploy/backend@$digest"
function Invoke-NativeCapture {
  param($Command, $Arguments)
  if ($Command -eq 'git-stub') {
    Assert-CacheTest ($Arguments[0] -eq '-C' -and $Arguments[1] -eq $repositoryRoot) 'Cache Git queries must be anchored to repository root'
    $Arguments = $Arguments[2..($Arguments.Count-1)]
    if ($Arguments[0] -eq 'rev-parse') {
      if ($Arguments[1] -eq 'HEAD:backend') { return $script:mockBackendTree }
      if ($Arguments[1] -eq 'HEAD:frontend') { return $script:mockFrontendTree }
      if ($Arguments[1] -eq 'HEAD:smoke-tests') { return 'smoke-a' }
      return $script:mockCommit
    }
    if ($Arguments[0] -eq 'ls-tree') { return $script:mockShared }
    if ($Arguments[0] -eq 'status') { return '' }
  }
  if ($Command -eq 'node-stub') { return $script:mockNode }
  if ($Command -eq 'npm-stub') {
    if ($Arguments[0] -eq 'ls') {
      if ($script:invalidDependencies) { throw 'Installed dependency missing' }
      return 'valid tree'
    }
    return '11.0.0'
  }
  if ($Arguments[0] -eq 'artifacts') {
    if (!$script:remoteAvailable) { throw 'Image deleted or access denied' }
    return $script:artifactDigest
  }
  if ($Arguments[0] -eq 'run' -and $Arguments[2] -eq 'describe') {
    return (@{
      status = @{ latestCreatedRevisionName = "backend-$($script:ReleaseId)"; latestReadyRevisionName = "backend-$($script:ReleaseId)"
        traffic = @(@{ revisionName = 'old'; percent = 100 }, @{ revisionName = "backend-$($script:ReleaseId)"; tag = $script:ReleaseId; url = 'https://candidate.example'; percent = 0 }) }
      spec = @{ template = @{ spec = @{ containers = @(@{ image = $image }) } } }
    } | ConvertTo-Json -Depth 10)
  }
  throw 'Unexpected capture command'
}
function Invoke-Native {
  param($Command, $Arguments)
  $script:calls.Add(@($Arguments))
  if ($Arguments[0] -eq $script:failCommand) { throw 'Simulated command failure' }
  if ($Command -eq 'npm-stub' -and $Arguments[0] -eq 'ci') {
    $modules = Join-Path (Get-Location).Path 'node_modules'
    New-Item -ItemType Directory -Path $modules -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $modules '.package-lock.json') '{"packages":{"node_modules/fixture":{"version":"1.0.0"}}}'
    New-Item -ItemType Directory -Path (Join-Path $modules 'fixture') -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $modules 'fixture/package.json') '{"name":"fixture","version":"1.0.0"}'
  }
  if ($Command -eq 'npm-stub' -and $Arguments[0] -eq 'run') {
    if ((Get-Location).Path -eq $backendDirectory) { Set-Content -LiteralPath (Join-Path $backendDirectory 'dist/main.js') 'compiled backend' }
    else { Set-Content -LiteralPath (Join-Path $frontendDirectory 'dist/app/index.html') 'compiled frontend' }
  }
}
function Get-TrafficPercent { param($Traffic) return [int]$Traffic.percent }
function Get-OptionalProperty { param($Object, $Name) if ($Object.PSObject.Properties[$Name]) { return $Object.$Name } }
$ast = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $repo 'scripts/deploy.ps1'), [ref]$null, [ref]$null)
function Get-BuildStage([string]$Name) {
  $node = $ast.Find({ param($n)
    $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Invoke-Stage' -and
      $n.CommandElements[1].Value -eq $Name
  }, $true)
  if (!$node) { throw "Missing stage $Name" }
  return $node.CommandElements[-1].ScriptBlock.GetScriptBlock()
}
$tempRoot = Join-Path ([IO.Path]::GetTempPath()) ('deploy-cache-test-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempRoot | Out-Null
try {
  $repositoryRoot = $tempRoot
  $backendDirectory = Join-Path $tempRoot 'backend'
  $frontendDirectory = Join-Path $tempRoot 'frontend'
  $backendOutput = Join-Path $backendDirectory 'dist'
  $frontendOutput = Join-Path $frontendDirectory 'dist/app'
  New-Item -ItemType Directory -Path $backendOutput, $frontendOutput | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $tempRoot 'smoke-tests') | Out-Null
  $script:BuildCacheDirectory = Join-Path $tempRoot 'cache'
  $script:GitCommand = 'git-stub'
  $script:NpmCommand = 'npm-stub'
  $script:GcloudCommand = 'gcloud-stub'
  $Project = 'test'; $Region = 'me-west1'; $BackendService = 'backend'; $HostingSite = 'site'; $PublicApiUrl = 'https://api.example'
  $SkipLocalTests = $false; $Rebuild = $false
  $script:BuildCacheKey = Get-BuildInputKey
  $originalKey = $script:BuildCacheKey
  Assert-CacheTest (!(Test-CachedBuild 'backend' $backendOutput)) 'Unrecorded artifacts must not be reused'
  $backendStage = Get-BuildStage 'Backend dependencies, tests, and production build'
  & $backendStage
  Assert-CacheTest ($script:calls.Count -eq 4) 'First backend attempt must install, check agent context, test and build'
  Assert-CacheTest ($script:calls[1][0] -eq 'scripts/check-agent-build-context.cjs') 'Agent context must be checked before tests and build'
  $script:calls.Clear()
  & $backendStage
  Assert-CacheTest ($script:calls.Count -eq 0) 'A completed backend stage must not rebuild on retry'
  # A build failure after green tests must retain their independent success.
  Clear-CachedBuild 'backend'
  $script:failCommand = 'run'
  $failed = $false
  try { & $backendStage } catch { $failed = $true }
  Assert-CacheTest $failed 'Simulated backend build failure must abort'
  Assert-CacheTest ($null -ne (Read-BuildCache 'backend-tests')) 'Build failure must preserve green tests'
  $script:failCommand = ''
  $script:calls.Clear()
  & $backendStage
  Assert-CacheTest ($script:calls.Count -eq 2) 'Retry must only recheck source context and build'
  Assert-CacheTest (!@($script:calls | Where-Object { $_[0] -eq 'test' }).Count) 'Retry repeated already passing tests'
  $script:calls.Clear()
  $frontendStage = Get-BuildStage 'Frontend dependencies and production build'
  & $frontendStage
  Assert-CacheTest ($script:calls.Count -eq 2) 'Frontend must build independently'
  $script:calls.Clear()
  & $frontendStage
  Assert-CacheTest ($script:calls.Count -eq 0) 'Completed frontend output must be reused'
  Set-Content -LiteralPath (Join-Path $frontendOutput 'index.html') 'changed'
  Assert-CacheTest (!(Test-CachedBuild 'frontend' $frontendOutput)) 'Modified frontend must invalidate reuse'
  & $frontendStage
  Remove-Item -LiteralPath (Join-Path $frontendOutput 'index.html')
  Assert-CacheTest (!(Test-CachedBuild 'frontend' $frontendOutput)) 'Missing frontend output must invalidate reuse'
  $script:mockCommit = 'commit-b'
  Assert-CacheTest ((Get-BuildInputKey) -ne $originalKey) 'A different commit must invalidate reuse'
  $script:mockCommit = 'commit-a'
  $script:mockNode = 'v22.0.0'
  Assert-CacheTest ((Get-BuildInputKey) -ne $originalKey) 'A different runtime must invalidate reuse'
  $script:mockNode = 'v24.13.0'
  $SkipLocalTests = $true
  Assert-CacheTest ((Get-BuildInputKey) -ne $originalKey) 'Skipped tests must not satisfy a normal deployment'
  $SkipLocalTests = $false
  Set-Content -LiteralPath (Join-Path $backendDirectory '.env') 'TEST_SECRET=not-a-real-secret'
  Assert-CacheTest ((Get-BuildInputKey) -ne $originalKey) 'Local environment file changes must invalidate reuse'
  Remove-Item -LiteralPath (Join-Path $backendDirectory '.env')
  $Project = 'other'
  Assert-CacheTest ((Get-BuildInputKey) -ne $originalKey) 'Deployment context changes must invalidate reuse'
  $Project = 'test'
  # A new commit invalidates the in-flight guard, but not unchanged components.
  $backendKey = Get-BuildInputKey 'backend'
  $frontendKey = Get-BuildInputKey 'frontend'
  $script:mockCommit = 'commit-new-backend'
  $script:mockBackendTree = 'backend-b'
  Assert-CacheTest ((Get-BuildInputKey 'backend') -ne $backendKey) 'Backend source edits must invalidate backend'
  Assert-CacheTest ($null -eq (Read-BuildCache 'backend-tests')) 'Backend edits must invalidate test success'
  Assert-CacheTest ((Get-BuildInputKey 'frontend') -eq $frontendKey) 'Backend edits must preserve frontend cache'
  $script:mockBackendTree = 'backend-a'
  $script:mockFrontendTree = 'frontend-b'
  Assert-CacheTest ((Get-BuildInputKey 'backend') -eq $backendKey) 'Frontend edits must preserve backend/image cache'
  Assert-CacheTest ((Get-BuildInputKey 'frontend') -ne $frontendKey) 'Frontend source edits must invalidate frontend'
  $script:mockFrontendTree = 'frontend-a'
  $script:mockShared = '100644 blob changed-root package.json'
  Assert-CacheTest ((Get-BuildInputKey 'backend') -ne $backendKey) 'Shared config edits must invalidate backend'
  Assert-CacheTest ((Get-BuildInputKey 'frontend') -ne $frontendKey) 'Shared config edits must invalidate frontend'
  $script:mockShared = '100644 blob shared-a`tpackage.json'
  $script:mockCommit = 'commit-a'
  $script:testRuns = 0
  Invoke-CachedLocalTests 'smoke-tests-checks' { $script:testRuns++ }
  Invoke-CachedLocalTests 'smoke-tests-checks' { $script:testRuns++ }
  Assert-CacheTest ($script:testRuns -eq 1) 'Smoke checks should reuse success'
  $Rebuild = $true
  $failed = $false
  try { Invoke-CachedLocalTests 'smoke-tests-checks' { throw 'fixture failure' } } catch { $failed = $true }
  $Rebuild = $false
  Assert-CacheTest ($failed -and $null -eq (Read-BuildCache 'smoke-tests-checks')) 'Failed tests must erase old success'
  Invoke-CachedLocalTests 'smoke-tests-checks' { $script:testRuns++ }
  Assert-CacheTest ($script:testRuns -eq 2) 'Failed tests must execute on retry'
  # Replay real stage bodies across a commit change, preserving frontend evidence.
  & $frontendStage
  $script:calls.Clear()
  $script:mockCommit = 'commit-backend-only'
  $script:mockBackendTree = 'backend-edited'
  $script:BuildCacheKey = Get-BuildInputKey
  & $frontendStage
  Assert-CacheTest ($script:calls.Count -eq 0) 'Backend-only commit must actually skip frontend stage commands'
  & $backendStage
  Assert-CacheTest ($script:calls.Count -eq 3) 'Backend-only commit must check context/test/build but reuse dependencies'
  $script:mockBackendTree = 'backend-a'
  $script:mockCommit = 'commit-a'
  $script:BuildCacheKey = Get-BuildInputKey
  # Dependency installation is independent of source code, and requires its own success proof.
  Push-Location $backendDirectory
  try {
    $script:calls.Clear()
    Install-LockedDependencies 'backend'
    Assert-CacheTest ($script:calls.Count -eq 0) 'Valid locked dependencies must skip npm ci'
    Set-Content -LiteralPath (Join-Path $backendDirectory 'package-lock.json') 'changed-lock'
    Install-LockedDependencies 'backend'
    Assert-CacheTest ($script:calls.Count -eq 1) 'Lockfile changes must reinstall'
    $script:calls.Clear()
    $script:invalidDependencies = $true
    Install-LockedDependencies 'backend'
    Assert-CacheTest ($script:calls.Count -eq 1) 'Missing installed package must reinstall'
    $script:invalidDependencies = $false
    $script:calls.Clear()
    Remove-Item -LiteralPath (Join-Path $backendDirectory 'node_modules/.package-lock.json')
    Install-LockedDependencies 'backend'
    Assert-CacheTest ($script:calls.Count -eq 1) 'Missing installed lock must reinstall'
    $script:calls.Clear()
    $Rebuild = $true
    Install-LockedDependencies 'backend'
    Assert-CacheTest ($script:calls.Count -eq 1) 'Rebuild must force npm ci too'
    $Rebuild = $false
    $script:failCommand = 'ci'
    Set-Content -LiteralPath (Join-Path $backendDirectory 'package-lock.json') 'new-failing-lock'
    $failed = $false
    try { Install-LockedDependencies 'backend' } catch { $failed = $true }
    Assert-CacheTest $failed 'Failed install must abort'
    Assert-CacheTest ($null -eq (Read-BuildCache 'backend-dependencies')) 'Failed install must not retain success proof'
    $script:failCommand = ''
  } finally { Pop-Location }
  Write-BuildCache 'image' @{ image = $image }
  Assert-CacheTest ((Get-ReusableBackendImage) -eq $image) 'Available immutable image must be reusable'
  $script:remoteAvailable = $false
  Assert-CacheTest ($null -eq (Get-ReusableBackendImage)) 'Unavailable image must fall back to a source build'
  $script:remoteAvailable = $true
  $script:ReleaseDirectory = $null
  & (Get-BuildStage 'Create clean backend source snapshot')
  Assert-CacheTest ($null -eq $script:ReleaseDirectory) 'An available image must skip source packaging'
  Assert-CacheTest ($script:ReusableBackendImage -eq $image) 'Source stage must select the verified image'
  $script:mockCommit = 'mid-build-change'
  $failed = $false
  try { Assert-BuildInputsUnchanged } catch { $failed = $true }
  Assert-CacheTest $failed 'Commit changes during a run must still abort despite component cache reuse'
  $script:mockCommit = 'commit-a'
  $Rebuild = $true
  Assert-CacheTest (!(Test-CachedBuild 'backend' $backendOutput)) 'Rebuild must bypass local output cache'
  Assert-CacheTest ($null -eq (Get-ReusableBackendImage)) 'Rebuild must bypass remote image cache'
  $Rebuild = $false
  $script:ReleaseId = 'r20261104-150000-0013'
  $script:OldBackendRevision = 'old'; $script:BackendPromoted = $false
  $script:ReusableBackendImage = $image
  $script:calls.Clear()
  & (Get-BuildStage 'Deploy backend candidate with zero traffic')
  $deployment = $script:calls[0]
  Assert-CacheTest ($deployment -contains "--image=$image") 'Retry must deploy the exact cached digest'
  Assert-CacheTest ($deployment -contains '--no-traffic') 'Image reuse must retain zero-traffic protection'
  Assert-CacheTest (!@($deployment | Where-Object { $_ -like '--source=*' }).Count) 'Image reuse must not trigger a source build'
  $script:ReusableBackendImage = $null
  $script:ReleaseDirectory = $tempRoot
  $script:calls.Clear()
  & (Get-BuildStage 'Deploy backend candidate with zero traffic')
  $build = $script:calls[0]
  $deployment = $script:calls[1]
  Assert-CacheTest ($build[0] -eq 'builds' -and $build[1] -eq 'submit') 'New source must build via Cloud Build'
  Assert-CacheTest ($build -contains (Join-Path $tempRoot 'backend-source')) 'Cloud Build must use the clean source snapshot'
  Assert-CacheTest (@($build | Where-Object { $_ -like '*_CACHE=me-west1-docker.pkg.dev/test/cloud-run-source-deploy/backend-buildkit-cache:linux-amd64-v1,_USE_CACHE=true' }).Count -eq 1) 'Normal builds must import the scoped registry cache'
  Assert-CacheTest ($deployment -contains "--image=$image" -and $deployment -contains '--no-traffic') 'Fresh image must deploy by digest without traffic'
  Assert-CacheTest (!@($deployment | Where-Object { $_ -like '--source=*' }).Count) 'Cloud Run must never rebuild the verified image'

  $Rebuild = $true
  $script:calls.Clear()
  & (Get-BuildStage 'Deploy backend candidate with zero traffic')
  Assert-CacheTest (@($script:calls[0] | Where-Object { $_ -like '*_USE_CACHE=false' }).Count -eq 1) 'Rebuild must bypass BuildKit cache import'
  $Rebuild = $false

  $script:artifactDigest = 'missing-digest'
  $script:calls.Clear()
  $failed = $false
  try { & (Get-BuildStage 'Deploy backend candidate with zero traffic') } catch { $failed = $_.Exception.Message -like '*sha256 digest*' }
  Assert-CacheTest ($failed -and $script:calls.Count -eq 1) 'An unresolved Cloud Build digest must stop before deployment'
  $script:artifactDigest = $digest

  $script:failCommand = 'builds'
  $script:calls.Clear()
  $failed = $false
  try { & (Get-BuildStage 'Deploy backend candidate with zero traffic') } catch { $failed = $true }
  Assert-CacheTest ($failed -and $script:calls.Count -eq 1) 'A failed cloud build must stop before deployment'
  # A failed new build cannot leave a reusable build or image success record.
  $script:failCommand = 'scripts/check-agent-build-context.cjs'
  $SkipLocalTests = $true
  $script:calls.Clear()
  $failed = $false
  try { & $backendStage } catch { $failed = $true }
  Assert-CacheTest $failed 'Missing agent context must abort even with SkipLocalTests'
  Assert-CacheTest ($null -eq (Read-BuildCache 'backend')) 'Failed context check must not create a completed cache record'
  Assert-CacheTest (!@($script:calls | Where-Object { $_[0] -eq 'run' }).Count) 'Context failure must stop before build'
  $SkipLocalTests = $false
  $script:failCommand = 'test'
  Set-Content -LiteralPath (Join-Path $backendOutput 'main.js') 'modified'
  $failed = $false
  try { & $backendStage } catch { $failed = $true }
  Assert-CacheTest $failed 'Failed backend tests must abort the stage'
  Assert-CacheTest ($null -eq (Read-BuildCache 'backend')) 'Failed backend stage must not be cached as complete'
  Assert-CacheTest ($null -eq (Read-BuildCache 'image')) 'Failed backend rebuild must invalidate its old image'
  Set-Content -LiteralPath (Join-Path $frontendOutput 'index.html') 'modified before failed rebuild'
  $script:failCommand = 'run'
  $failed = $false
  try { & $frontendStage } catch { $failed = $true }
  Assert-CacheTest $failed 'A failed frontend build must abort the stage'
  Assert-CacheTest ($null -eq (Read-BuildCache 'frontend')) 'Failed frontend stage must not be cached as complete'
  Set-Content -LiteralPath (Join-Path $script:BuildCacheDirectory 'frontend.json') '{broken'
  Assert-CacheTest ($null -eq (Read-BuildCache 'frontend')) 'Corrupt manifests must rebuild safely'
  Write-Output 'build reuse tests passed'
} finally {
  # Delete only the exact, newly-created test directory under the system temp root.
  $resolved = [IO.Path]::GetFullPath($tempRoot)
  $allowed = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
  if (!$resolved.StartsWith($allowed, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path $resolved -Leaf) -notlike 'deploy-cache-test-*') {
    throw 'Refusing unsafe test cleanup'
  }
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
