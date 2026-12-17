# Local integration check. Requires locked smoke dependencies and Chrome.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$smokeDirectory = Join-Path $root 'smoke-tests'
$logDirectory = Join-Path $root 'deployment-logs'
$BrowserChannel = 'chrome'
$SkipLocalTests = $true
$ast = [Management.Automation.Language.Parser]::ParseFile((Join-Path $root 'scripts/deploy.ps1'), [ref]$null, [ref]$null)
$stage = $ast.Find({ param($n)
  $n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Invoke-Stage' -and
    $n.CommandElements[1].Value -eq 'Preflight: clean main branch and required tools'
}, $true)
if ($stage.Extent.Text -notmatch '(?m)^    Invoke-SmokePreflight\s*$') { throw 'Missing deployment video gate' }
$platform = $ast.Find({ param($n)
  $n -is [Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -eq '$linuxVideoPreflight'
}, $true)
. ([scriptblock]::Create($platform.Extent.Text))
$hostLinux = $linuxVideoPreflight
foreach ($name in @('Initialize-ReleaseBuildCache','Invoke-SmokePreflight','Invoke-LocalReleaseVerification','Invoke-Native')) {
  $definition = $ast.Find({ param($n)
    $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name
  }, $true)
  . ([scriptblock]::Create($definition.Extent.Text))
}
function Get-BuildInputKey { 'fixture' }
function Get-CommandName($Name) { if ($Name -ne 'node') { throw 'Unexpected tool' }; return $Name }
function Install-LockedDependencies($Kind) {
  if ($Kind -ne 'smoke-tests' -or $PWD.Path -ne $smokeDirectory) { throw 'Wrong package' }
  $script:installed = $true
}
function Write-ReleaseLog($Line) { $script:lines += $Line }
$script:lines = @()
$script:installed = $false
$original = $PWD.Path
# Exercise the original non-Linux path without running application builds.
function Initialize-ReleaseProgress {}
function Invoke-Stage($Name, [scriptblock]$Action) { & $Action }
$deployBackend = $deployFrontend = $false
$Target = 'Full'
$linuxVideoPreflight = $false
$script:BuildCacheKey = $null
Invoke-SmokePreflight
if ($script:installed -or $script:BuildCacheKey) { throw 'Non-Linux preflight prepared smoke dependencies' }
Invoke-LocalReleaseVerification | Out-Null
if (!$script:installed -or $script:BuildCacheKey -ne 'fixture') { throw 'Missing non-Linux setup' }
Write-Output 'Non-Linux path deferred smoke setup until local verification'
if (!$hostLinux) { return }
$linuxVideoPreflight = $true
$script:installed = $false
Invoke-SmokePreflight
if (!$script:installed -or $PWD.Path -ne $original) { throw 'Dependency setup or location restore failed' }
$previous = $env:PLAYWRIGHT_BROWSERS_PATH
try {
  $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
  try {
    Invoke-SmokePreflight
    throw 'Missing FFmpeg did not block release'
  } catch {
    if ($_.Exception.Message -notmatch 'npx playwright install ffmpeg' -or
        ($script:lines -join ' ') -notmatch 'Executable doesn.+ffmpeg') { throw }
  }
} finally { $env:PLAYWRIGHT_BROWSERS_PATH = $previous }
if ($PWD.Path -ne $original) { throw 'Location leaked after failure' }
Write-Output 'Video preflight passed with FFmpeg and blocked an empty browser cache'
