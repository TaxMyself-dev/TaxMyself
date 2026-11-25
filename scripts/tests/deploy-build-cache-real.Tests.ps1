$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot '../deploy-build-cache.ps1')
function Write-ReleaseLog { param($Message) }
function Get-CommandName { param($Name) return $Name }
$script:installs = 0
function Invoke-NativeCapture {
  param($Command, $Arguments)
  $previousPreference = $ErrorActionPreference
  try { $ErrorActionPreference = 'Continue'; $output = & $Command @Arguments 2>&1; $code = $LASTEXITCODE }
  finally { $ErrorActionPreference = $previousPreference }
  if ($code -ne 0) { throw "Fixture command failed: $Command $($Arguments[0])" }
  return ($output -join "`n")
}
function Invoke-Native {
  param($Command, $Arguments)
  if ($Arguments[0] -eq 'ci') { $script:installs++ }
  $null = Invoke-NativeCapture $Command $Arguments
}
function Check([bool]$Condition, [string]$Message) { if (!$Condition) { throw $Message } }
$tempRoot = Join-Path ([IO.Path]::GetTempPath()) ('deploy-cache-real-' + [guid]::NewGuid().ToString('N'))
$oldAudit = $env:npm_config_audit; $oldOffline = $env:npm_config_offline
try {
  $env:npm_config_audit = 'false'; $env:npm_config_offline = 'true'
  New-Item -ItemType Directory -Path $tempRoot | Out-Null
  Push-Location $tempRoot
  $repositoryRoot = $tempRoot; $backendDirectory = Join-Path $tempRoot 'backend'; $frontendDirectory = Join-Path $tempRoot 'frontend'
  New-Item -ItemType Directory -Path $backendDirectory, $frontendDirectory, (Join-Path $tempRoot 'scripts'), (Join-Path $tempRoot 'vendor') | Out-Null
  Set-Content (Join-Path $tempRoot '.gitignore') "node_modules/`ndist/`ncache/"
  Set-Content (Join-Path $tempRoot 'package.json') '{"private":true}'
  Set-Content (Join-Path $tempRoot 'vendor/package.json') '{"name":"cache-fixture-dep","version":"1.0.0"}'
  Set-Content (Join-Path $tempRoot 'vendor/index.js') 'module.exports = 1;'
  Set-Content (Join-Path $backendDirectory 'main.ts') 'backend-v1'
  Set-Content (Join-Path $frontendDirectory 'main.ts') 'frontend-v1'
  Set-Content (Join-Path $tempRoot 'scripts/build.ps1') '# shared build script'
  $script:GitCommand = 'git'; $script:NpmCommand = 'npm.cmd'
  $Project='fixture'; $Region='fixture'; $BackendService='fixture'; $HostingSite='fixture'; $PublicApiUrl='https://fixture.invalid'
  $SkipLocalTests=$false; $Rebuild=$false; $script:BuildCacheDirectory=Join-Path $tempRoot 'cache'
  Push-Location (Join-Path $tempRoot 'vendor')
  try { $null = Invoke-NativeCapture 'npm.cmd' @('pack', '--ignore-scripts') } finally { Pop-Location }
  Set-Content (Join-Path $backendDirectory 'package.json') '{"name":"cache-fixture","version":"1.0.0","dependencies":{"cache-fixture-dep":"file:../vendor/cache-fixture-dep-1.0.0.tgz"}}'
  Push-Location $backendDirectory
  try { $null = Invoke-NativeCapture 'npm.cmd' @('install', '--package-lock-only', '--ignore-scripts') } finally { Pop-Location }
  $null = Invoke-NativeCapture 'git' @('init', '--quiet')
  function Commit-Fixture { $null = Invoke-NativeCapture 'git' @('add', '.'); $null = Invoke-NativeCapture 'git' @('-c','user.name=Cache Fixture','-c','user.email=fixture@example.invalid','commit','--quiet','-m','fixture') }
  Commit-Fixture
  $script:BuildCacheKey = Get-BuildInputKey
  $frontOutput=Join-Path $frontendDirectory 'dist'; New-Item -ItemType Directory $frontOutput | Out-Null
  Set-Content (Join-Path $frontOutput 'index.html') 'verified frontend'
  Save-CompletedBuild 'frontend' $frontOutput
  $backendKey=Get-CacheKindKey 'image'
  Set-Content (Join-Path $backendDirectory 'main.ts') 'backend-v2'; Commit-Fixture
  $script:BuildCacheKey = Get-BuildInputKey
  Check (Test-CachedBuild 'frontend' $frontOutput) 'Real backend commit invalidated unchanged frontend'
  Check ((Get-CacheKindKey 'image') -ne $backendKey) 'Real backend edit failed to invalidate image'
  Set-Content (Join-Path $tempRoot 'scripts/build.ps1') '# changed shared script'; Commit-Fixture
  $script:BuildCacheKey = Get-BuildInputKey
  Check (!(Test-CachedBuild 'frontend' $frontOutput)) 'Shared release script failed to invalidate frontend'
  Push-Location $backendDirectory
  try {
    Install-LockedDependencies 'backend'; Install-LockedDependencies 'backend'
    Check ($script:installs -eq 1) 'Real unchanged installation was not reused'
    Remove-Item (Join-Path $backendDirectory 'node_modules/cache-fixture-dep/package.json')
    Install-LockedDependencies 'backend'
    Check ($script:installs -eq 2) 'Damaged installed dependency was not reinstalled'
  } finally { Pop-Location }
  Write-Output 'real Git and offline npm cache tests passed'
} finally {
  if ((Get-Location).Path -like "$tempRoot*") { Pop-Location }
  $env:npm_config_audit=$oldAudit; $env:npm_config_offline=$oldOffline
  $resolved=[IO.Path]::GetFullPath($tempRoot)
  $allowed=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
  if (!$resolved.StartsWith($allowed,[StringComparison]::OrdinalIgnoreCase) -or (Split-Path $resolved -Leaf) -notlike 'deploy-cache-real-*') { throw 'Unsafe fixture cleanup' }
  if (Test-Path -LiteralPath $resolved) { Remove-Item -LiteralPath $resolved -Recurse -Force }
}
