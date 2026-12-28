# Read-only pool snapshot. Runs from any checkout. No fetch or edits.
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
function Read-PoolGit([string]$Directory, [string[]]$Arguments) {
    $result = git --no-optional-locks -C $Directory @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Git inspection failed in $Directory" }
    $result
}

$common = Read-PoolGit $PSScriptRoot @('rev-parse', '--path-format=absolute', '--git-common-dir')
$pool = Join-Path $common 'keepintax-pool'
$inventory = @(Get-Content -Raw -LiteralPath "$pool/inventory.json" | ConvertFrom-Json)
$workers = @($inventory | Where-Object { $_.role -cmatch '^W[0-9]+$' } | Sort-Object role)
foreach ($key in 'role','path','branch') {
    if ($inventory.Count -ne 7 -or @($inventory | Group-Object $key).Count -ne 7) {
        throw "Expected seven unique values for $key in the pool inventory"
    }
}
if ($workers.Count -ne 5 -or @($inventory.role | Where-Object { $_ -in 'main','integration' }).Count -ne 2) {
    throw 'Missing worker or manager role'
}
$base = Read-PoolGit $PSScriptRoot @('rev-parse','--verify','refs/remotes/origin/main')
foreach ($entry in $workers) {
    $path = $entry.path
    $branch = $entry.branch
    $slot = $entry.role
    $owner = $task = $actual = $ahead = $behind = $dirty = $null
    $reason = $null
    $state = 'Blocked'
    try {
        if (!$branch -or !$path) { throw 'Incomplete slot mapping' }
        $top = Read-PoolGit $path @('rev-parse','--show-toplevel')
        $shared = Read-PoolGit $path @('rev-parse','--path-format=absolute','--git-common-dir')
        $actual = Read-PoolGit $path @('branch','--show-current')
        $counts = (Read-PoolGit $path @('rev-list','--left-right','--count',"$base...HEAD")) -split '\s+'
        $behind = [int]$counts[0]
        $ahead = [int]$counts[1]
        $dirty = @(Read-PoolGit $path @('status','--porcelain','--untracked-files=normal')).Count
        $claim = "$pool/$slot.json"
        $reserved = Test-Path -LiteralPath $claim
        if ($reserved) {
            $record = Get-Content -Raw -LiteralPath $claim | ConvertFrom-Json
            $owner = $record.owner
            $task = $record.task
            if (!$owner -or !$task -or !$record.token -or $record.branch -cne $branch -or $record.path -ne $path) {
                throw 'Invalid or stale reservation'
            }
        }
        if ($top -ne $path -or $shared -ne $common -or $actual -cne $branch) {
            throw 'Checkout, branch or repository mismatch'
        }
        $dir = Read-PoolGit $path @('rev-parse','--absolute-git-dir')
        foreach ($marker in 'locked','index.lock','rebase-merge','rebase-apply','MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','BISECT_LOG') {
            if (Test-Path -LiteralPath (Join-Path $dir $marker)) { throw "Pending $marker" }
        }
        if ($entry.mode -eq 'held') { $state = 'Held'; $reason = $entry.note }
        elseif ($entry.mode -ne 'candidate') { throw 'Unrecognized or restricted mode' }
        elseif ($reserved) { $state = 'Reserved' }
        elseif ($dirty -or $ahead) { $reason = 'Review local work before assignment' }
        elseif ($behind) { $state = 'NeedsSync' }
        else { $state = 'Candidate' }
    } catch { $reason = $_.Exception.Message }
    [pscustomobject]@{
        Slot = $slot
        Branch = $branch
        State = $state
        Owner = $owner
        Task = $task
        Ahead = $ahead
        Behind = $behind
        Changes = $dirty
        ActualBranch = $actual
        Path = $path
        Reason = $reason
    }
}
