#!/usr/bin/env bash
# Linux offline regression. The pseudo-terminal never answers cursor queries.
set -euo pipefail
cd "$(dirname "$0")/../.."
fixture=$(mktemp -d)
trap 'rm -f "$fixture/progress-history.json"; rmdir "$fixture"' EXIT
export PROGRESS_FIXTURE="$fixture"
export PROGRESS_TEST='
  $ErrorActionPreference="Stop"
  . ./scripts/deploy-progress.ps1
  function Write-ReleaseLog {}
  Initialize-ReleaseProgress $env:PROGRESS_FIXTURE Full 0
  Start-ReleaseProgressStage $script:ReleaseProgress.plan[0].name
  Invoke-ReleaseProgressNative /usr/bin/true @()
  try {
    Invoke-ReleaseProgressNative /usr/bin/false @()
    throw "Missing failure"
  } catch {
    if ($_.Exception.Message -notmatch "exit code 1") { throw }
  }
  Complete-ReleaseProgressStage $script:ReleaseProgress.plan[0].name 1 0
  Close-ReleaseProgress
  Write-Host finished
'
output=$(TERM=xterm-256color timeout -k 3s 12s script -qec 'pwsh -NoProfile -NonInteractive -Command "$PROGRESS_TEST"' /dev/null </dev/null)
printf '%s\n' "$output"
[[ "$output" == *Backend* && "$output" == *Frontend* && "$output" == *finished* ]]
[[ "$output" != *$'\033[6n'* ]]
