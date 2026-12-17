$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$release = Join-Path $repo 'scripts/deploy.ps1'
$parseErrors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($release, [ref]$null, [ref]$parseErrors)
if ($parseErrors.Count) { throw 'Release script parse errors' }
function Check([bool]$Ok, [string]$Message) { if (!$Ok) { throw $Message } }
$verifyIf = $ast.Find({ param($node)
  $node -is [Management.Automation.Language.IfStatementAst] -and
  $node.Clauses[0].Item1.Extent.Text -eq '$VerifyOnly' -and
  $node.Extent.Text.Contains('Invoke-LocalReleaseVerification')
}, $true)
Check ($null -ne $verifyIf) 'Missing verification-only entry'
$bodyText = $verifyIf.Clauses[0].Item2.Extent.Text
$body = [scriptblock]::Create($bodyText.Substring(1, $bodyText.Length - 2))
$source = [IO.File]::ReadAllText($release)
Check ($verifyIf.Extent.StartOffset -lt $source.IndexOf("Invoke-Stage 'Production authorization")) 'Verification must precede all cloud authentication'
Check ($verifyIf.Extent.Text -match 'return\s*}') 'Verification must exit before deployment'
Check ($source.Contains('if ($VerifyOnly -and ($SkipLocalTests -or $TestStatePath))')) 'Verification cannot skip gates/use cloud fixtures'
$localFunction = $ast.Find({ param($node)
  $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-LocalReleaseVerification'
}, $true)
Check ($null -ne $localFunction) 'Missing shared local gate function'
Check (([regex]::Matches($source, '(?m)^\s+Invoke-LocalReleaseVerification\s*$')).Count -eq 2) 'Verify and deploy must call the same local gates'
Check ($localFunction.Extent.Text -notmatch 'gcloud|firebase|Deploy backend candidate') 'Local gates contain cloud operations'

# Execute the actual verification branch with fail-closed stubs: no npm, Git,
# login, cloud, network, database or application build runs in this fixture.
$repositoryRoot = $repo
$script:StageResults = @()
$script:seen = [Collections.Generic.List[string]]::new()
$script:dirty = $false
$script:failGates = $false
function Get-CommandName([string]$Name) {
  if ($Name -notin @('git','npm','node')) { throw "Unexpected tool: $Name" }
  $script:seen.Add("tool:$Name")
  return "$Name-stub"
}
function Invoke-NativeCapture($Command, $Arguments) {
  Check ($Command -eq 'git-stub' -and ($Arguments -join ' ') -eq 'status --porcelain') 'Unexpected external operation'
  if ($script:dirty) { return ' M fixture' }
  return ''
}
function Invoke-Stage($Name, [scriptblock]$Action) { & $Action }
function Invoke-SmokePreflight { $script:seen.Add('video') }
function Invoke-LocalReleaseVerification {
  $script:seen.Add('local-gates')
  if ($script:failGates) { throw 'Fixture test failed' }
}
function Assert-BuildInputsUnchanged { $script:seen.Add('input-check') }
function Write-ReleaseStatus($State, $Message, $Color) { $script:seen.Add($State) }
function Write-ReleaseLog($Message) {}
foreach ($linuxVideoPreflight in @($true, $false)) {
  $script:seen.Clear()
  & $body
  $expected = if ($linuxVideoPreflight) { 'video' } else { 'tool:node' }
  Check (($script:seen -join ',') -eq "tool:git,tool:npm,$expected,local-gates,input-check,SUCCESS") 'Unexpected platform preflight'
}
foreach ($failure in @('dirty','tests')) {
  $script:seen.Clear()
  $script:dirty = $failure -eq 'dirty'
  $script:failGates = $failure -eq 'tests'
  $failed = $false
  try { & $body } catch { $failed = $true }
  Check $failed 'Verification failure must propagate'
  Check (!$script:seen.Contains('SUCCESS')) 'Failure was reported as success'
  if ($script:dirty) { Check (!$script:seen.Contains('local-gates')) 'Dirty checkout ran gates' }
}
$help = & $release -Help | Out-String
Check ($help -match 'VerifyOnly' -and $help -notmatch 'Detailed log:') 'Help must document local-only mode without starting work'
Write-Output 'verification-only offline tests passed'
