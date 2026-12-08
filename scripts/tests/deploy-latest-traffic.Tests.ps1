# Exercise real traffic assertions with mocked cloud responses; never call gcloud.
$ErrorActionPreference = 'Stop'
$path = Join-Path $PSScriptRoot '../deploy.ps1'
$ast = [System.Management.Automation.Language.Parser]::ParseFile($path,[ref]$null,[ref]$null)
foreach ($name in @('Get-OptionalProperty','Get-TrafficPercent','Assert-BackendTraffic')) {
  $node = $ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
  . ([scriptblock]::Create($node.Extent.Text))
}
function Invoke-NativeCapture { return ($script:state | ConvertTo-Json -Depth 8) }
$script:state = @{spec=@{traffic=@(@{latestRevision=$true;percent=100})};status=@{latestCreatedRevisionName='tested';latestReadyRevisionName='tested';traffic=@(@{revisionName='tested';percent=100})}}
function Reject([scriptblock]$Action,[string]$Expected) {
  try { & $Action } catch { if ($_.Exception.Message -notlike "*$Expected*") { throw }; return }
  throw "Expected rejection: $Expected"
}
Assert-BackendTraffic 'tested' -RequireLatestCandidate
Assert-BackendTraffic 'tested' -RequireLatest
$state.status.latestCreatedRevisionName='concurrent'
Reject { Assert-BackendTraffic 'tested' -RequireLatestCandidate } 'differs from the tested'
Reject { Assert-BackendTraffic 'tested' -RequireLatest } 'differs from the tested'
$state.status.latestCreatedRevisionName='tested'
$state.status.latestReadyRevisionName='old'
Reject { Assert-BackendTraffic 'tested' -RequireLatestCandidate } 'differs from the tested'
$state.status.latestReadyRevisionName='tested'
$state.spec.traffic=@(@{revisionName='tested';percent=100})
Reject { Assert-BackendTraffic 'tested' -RequireLatest } 'does not follow'
Assert-BackendTraffic 'tested'
$state.spec.traffic=@(@{latestRevision=$true;percent=100})
$state.status.traffic=@(@{revisionName='other';percent=100})
Reject { Assert-BackendTraffic 'tested' -RequireLatest } 'not 100%'
$state.status.traffic=@(@{revisionName='tested';percent=90},@{revisionName='other';percent=10})
Reject { Assert-BackendTraffic 'tested' -RequireLatest } 'not 100%'
Write-Output 'Latest traffic tests passed (9 assertions; no cloud calls)'
