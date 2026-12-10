# Local, disposable evidence of completed builds. Never infer success from a log
# or from an unrecorded dist folder. Cache data contains hashes, not environment values.
function Get-BuildTextHash([string]$Text) {
  $sha = [Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Text)))).Replace('-', '').ToLowerInvariant() }
  finally { $sha.Dispose() }
}

function Get-BuildInputKey([string]$Scope = 'all') {
  $commit = (Invoke-NativeCapture $script:GitCommand @('-C', $repositoryRoot, 'rev-parse', 'HEAD')).Trim()
  if ($Scope -ne 'all') {
    if ($Scope -notin @('backend', 'frontend', 'smoke-tests')) { throw 'Invalid build cache scope' }
    $tree = (Invoke-NativeCapture $script:GitCommand @('-C', $repositoryRoot, 'rev-parse', "HEAD:$Scope")).Trim()
    $shared = (Invoke-NativeCapture $script:GitCommand @('-C', $repositoryRoot, 'ls-tree', 'HEAD')) -split "`n" | Where-Object { $_ -match '^100[0-9]+ blob ' -or $_ -match '\sscripts$' }
    $commit = @($tree, ($shared -join "`n")) -join "`n"
  }
  $nodeVersion = (Invoke-NativeCapture (Get-CommandName 'node') @('--version')).Trim()
  $npmVersion = (Invoke-NativeCapture $script:NpmCommand @('--version')).Trim()
  $environment = @(Get-ChildItem Env: | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join "`n"
  $localConfig = foreach ($directory in $(if ($Scope -eq 'all') { @($repositoryRoot, $backendDirectory, $frontendDirectory) } else { @($repositoryRoot, (Join-Path $repositoryRoot $Scope)) })) {
    foreach ($file in @(Get-ChildItem -LiteralPath $directory -File -Force | Where-Object { $_.Name -like '.env*' -or $_.Name -eq '.npmrc' } | Sort-Object Name)) {
      "$($file.FullName):$((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash)"
    }
  }
  return Get-BuildTextHash (@('v2', $Scope, $commit, $nodeVersion, $npmVersion, $Project, $Region, $BackendService,
    $HostingSite, $PublicApiUrl, [string][bool]$SkipLocalTests, $environment, ($localConfig -join "`n")) -join "`n")
}

function Get-BuildTreeHash([string]$Directory) {
  if (!(Test-Path -LiteralPath $Directory -PathType Container)) { return $null }
  $root = Get-Item -LiteralPath $Directory
  if ($root.Attributes -band [IO.FileAttributes]::ReparsePoint) { return $null }
  $entries = @(Get-ChildItem -LiteralPath $Directory -Recurse -Force)
  if (@($entries | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }).Count) { return $null }
  $files = @($entries | Where-Object { !$_.PSIsContainer } | Sort-Object FullName)
  if (!$files.Count) { return $null }
  $rows = foreach ($file in $files) {
    "$($file.FullName.Substring($root.FullName.Length)):$((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash)"
  }
  return Get-BuildTextHash ($rows -join "`n")
}

function Read-BuildCache([string]$Kind) {
  if ($Rebuild -or !$script:BuildCacheKey) { return $null }
  try {
    $path = Join-Path $script:BuildCacheDirectory "$Kind.json"
    if (!(Test-Path -LiteralPath $path)) { return $null }
    $record = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
    if ($record.key -ne (Get-CacheKindKey $Kind)) { return $null }
    return $record
  } catch {
    Write-ReleaseLog "Ignoring unreadable $Kind build cache"
    return $null
  }
}

function Write-BuildCache([string]$Kind, [hashtable]$Values) {
  try {
    $Values.key = Get-CacheKindKey $Kind
    New-Item -ItemType Directory -Path $script:BuildCacheDirectory -Force | Out-Null
    $path = Join-Path $script:BuildCacheDirectory "$Kind.json"
    $temp = "$path.$PID.tmp"
    $Values | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $temp -Encoding UTF8
    Move-Item -LiteralPath $temp -Destination $path -Force
  } catch { Write-ReleaseLog "Could not persist $Kind build cache; the next run will rebuild if needed" }
}

function Test-CachedBuild([string]$Kind, [string]$Directory) {
  $record = Read-BuildCache $Kind
  if (!$record) { return $false }
  try {
    $hash = Get-BuildTreeHash $Directory
    return ($hash -and $hash -eq $record.artifactHash)
  } catch { return $false }
}

function Clear-CachedBuild([string]$Kind) {
  foreach ($entry in @($Kind, $(if ($Kind -eq 'backend') { 'image' }))) {
    if (!$entry) { continue }
    $path = Join-Path $script:BuildCacheDirectory "$entry.json"
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
  }
}

function Save-CompletedBuild([string]$Kind, [string]$Directory) {
  Assert-BuildInputsUnchanged
  $hash = Get-BuildTreeHash $Directory
  if (!$hash) { throw "$Kind build output is missing, empty, or contains links" }
  Write-BuildCache $Kind @{ artifactHash = $hash }
}

function Assert-BuildInputsUnchanged {
  $dirty = Invoke-NativeCapture $script:GitCommand @('-C', $repositoryRoot, 'status', '--porcelain')
  if ($dirty.Trim() -or (Get-BuildInputKey) -ne $script:BuildCacheKey) {
    throw 'Build inputs changed during verification; refusing to deploy'
  }
}

function Get-ReusableBackendImage {
  $record = Read-BuildCache 'image'
  if (!$record) { return $null }
  try {
    if ($record.image -notmatch '^.+@sha256:[0-9a-f]{64}$') { return $null }
    $expectedDigest = ($record.image -split '@')[1]
    $digest = (Invoke-NativeCapture $script:GcloudCommand @(
      'artifacts', 'docker', 'images', 'describe', $record.image,
      "--project=$Project", '--format=value(image_summary.digest)'
    )).Trim()
    if ($digest -eq $expectedDigest) { return [string]$record.image }
  } catch { Write-ReleaseLog 'Cached backend image is unavailable; rebuilding from verified source' }
  return $null
}

# Retain the full commit key as the in-flight mutation guard. Reuse is scoped
# to component content plus shared root files and release scripts.
function Get-CacheKindKey([string]$Kind) {
  if ($Kind -like '*-dependencies') { return Get-DependencyInputKey ($Kind -replace '-dependencies$', '') }
  if ($Kind -eq 'backend-tests') { return Get-BuildInputKey 'backend' }
  if ($Kind -eq 'smoke-tests-checks') { return Get-BuildInputKey 'smoke-tests' }
  if ($Kind -eq 'image') { return Get-BuildInputKey 'backend' }
  return Get-BuildInputKey $Kind
}

# Preserve successful tests even if a later build fails for the same inputs.
function Invoke-CachedLocalTests([string]$Kind, [scriptblock]$Tests) {
  $record = Read-BuildCache $Kind
  if ($record -and (Get-OptionalProperty $record 'passed') -eq $true) {
    Write-Host "REUSE: $Kind passed for these exact inputs."
    return
  }
  $path = Join-Path $script:BuildCacheDirectory "$Kind.json"
  if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
  $timer = [Diagnostics.Stopwatch]::StartNew()
  & $Tests
  Assert-BuildInputsUnchanged
  Write-BuildCache $Kind @{ passed = $true }
  Write-Host "CHECK: $Kind passed in $([math]::Round($timer.Elapsed.TotalSeconds, 1))s."
}

function Get-DependencyInputKey([string]$Kind) {
  if ($Kind -notin @('backend', 'frontend', 'smoke-tests')) { throw 'Invalid dependency cache scope' }
  $directory = Join-Path $repositoryRoot $Kind
  $rows = foreach ($path in @((Join-Path $directory 'package.json'), (Join-Path $directory 'package-lock.json'),
      (Join-Path $directory '.npmrc'), (Join-Path $repositoryRoot '.npmrc'))) {
    if (Test-Path -LiteralPath $path -PathType Leaf) { "$path`:$((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash)" }
  }
  $localConfig = foreach ($folder in @($repositoryRoot, $directory)) {
    foreach ($file in @(Get-ChildItem -LiteralPath $folder -File -Force | Where-Object { $_.Name -like '.env*' } | Sort-Object Name)) {
      "$($file.FullName):$((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash)"
    }
  }
  $environment = @(Get-ChildItem Env: | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join "`n"
  return Get-BuildTextHash (@('dependencies-v1', (Invoke-NativeCapture (Get-CommandName 'node') @('--version')),
    (Invoke-NativeCapture $script:NpmCommand @('--version')), $environment, ($localConfig -join "`n"), ($rows -join "`n")) -join "`n")
}

function Get-InstalledDependencyManifestHash([string]$PackageDirectory) {
  try {
    $modules = Join-Path $PackageDirectory 'node_modules'
    $prefix = [IO.Path]::GetFullPath($modules).TrimEnd('\') + '\'
    $lock = Get-Content -LiteralPath (Join-Path $modules '.package-lock.json') -Raw | ConvertFrom-Json
    $rows = foreach ($entry in @($lock.packages.PSObject.Properties | Sort-Object Name)) {
      $directory = [IO.Path]::GetFullPath((Join-Path $PackageDirectory $entry.Name))
      if (!$directory.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { return $null }
      $manifest = Join-Path $directory 'package.json'
      if (!(Test-Path -LiteralPath $manifest -PathType Leaf)) { return $null }
      "$($entry.Name):$((Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash)"
    }
    return Get-BuildTextHash ($rows -join "`n")
  } catch { return $null }
}

function Install-LockedDependencies([string]$Kind) {
  # Called from the package directory. Dependencies are never shared between worktrees.
  $packageDirectory = Join-Path $repositoryRoot $Kind
  if ((Get-Location).Path -ne $packageDirectory) { throw 'Dependency install must run from its package directory' }
  $modules = Join-Path $packageDirectory 'node_modules'
  $record = Read-BuildCache "$Kind-dependencies"
  $lock = Join-Path $modules '.package-lock.json'
  if ($record -and (Test-Path -LiteralPath $lock -PathType Leaf) -and
      !((Get-Item -LiteralPath $modules).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    try {
      $manifestHash = Get-InstalledDependencyManifestHash $packageDirectory
      if ($manifestHash -and $manifestHash -eq $record.manifestHash -and
          (Get-FileHash -LiteralPath $lock -Algorithm SHA256).Hash -eq $record.lockHash) {
        $null = Invoke-NativeCapture $script:NpmCommand @('ls', '--all', '--parseable')
        if (Get-Command Set-ReleaseProgressMode -ErrorAction SilentlyContinue) { Set-ReleaseProgressMode 'dependencies' }
        Write-Host "REUSE: $Kind locked dependencies are already installed and valid."
        return
      }
    } catch { Write-ReleaseLog "$Kind dependency validation failed; reinstalling" }
  }
  $path = Join-Path $script:BuildCacheDirectory "$Kind-dependencies.json"
  if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
  $key = Get-DependencyInputKey $Kind
  Invoke-Native $script:NpmCommand @('ci', '--no-audit', '--no-fund')
  if ((Get-DependencyInputKey $Kind) -ne $key) { throw 'Dependency inputs changed during installation' }
  if (Test-Path -LiteralPath $lock -PathType Leaf) {
    $manifestHash = Get-InstalledDependencyManifestHash $packageDirectory
    if ($manifestHash) {
      Write-BuildCache "$Kind-dependencies" @{ lockHash = (Get-FileHash -LiteralPath $lock -Algorithm SHA256).Hash; manifestHash = $manifestHash }
    }
  }
}
