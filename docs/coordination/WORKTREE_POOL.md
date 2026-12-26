# Reusing the seven KeepInTax worktrees

This is the binding allocation procedure for [WORKFLOW.md](WORKFLOW.md).
Reuse a directory for each new task. Give each task its own branch and owner.
The primary integration manager coordinates the pool. A worker never allocates,
switches, releases or removes a checkout.

## Capacity and ownership

| Role | Count | Use |
| --- | ---: | --- |
| main | 1 | Elazar's local review checkout. Keep development defaults 4200 / 3000. |
| integration | 1 | Primary manager on `codex/integration`. Serialize integration and governance edits. |
| W1–W5 | 5 | Up to five independent tasks. One reservation, one editing worker and one task per slot. |

Seven is the limit for this shared Git repository. Never run `git worktree add`,
`git worktree remove` or prune as part of dispatch or completion. Do not select
an app mode that creates a worktree automatically. Use an existing local
checkout. If a chat cannot access it, keep the task queued and report why.
Do not fall back to main, integration, a second clone or another worker's folder.
An inventory change needs Elazar's explicit direction. Read-only questions
need no checkout allocation. The primary manager may handle a dedicated
governance-only task directly on integration while it is idle.

## Where to look

1. From any checkout run `git worktree list --porcelain` and
   `git rev-parse --path-format=absolute --git-common-dir`. The shared local
   registry is `keepintax-pool/inventory.json` under that common directory.
   Match role, canonical top-level path and current branch. A directory name
   can differ from its branch. Do not infer ownership from either name alone.
2. Inventory maps each role once to an existing path. It is local to this
   clone. Use a JSON array of seven records. Each has `role`, `path` (absolute
   Git path with forward slashes) and `mode`. Use `fixed` for main/integration,
   `candidate` for ordinary worker use, `held` for demos or unresolved files
   and `protected` with a `branch` for owner-directed work. Add an optional
   `note` explaining a hold. Create the pool and its `history` directory once.
   Never commit absolute paths, locks, environment values or secrets.
   The primary manager sets it up once from existing worktrees and rechecks
   it on a mismatch. Missing or duplicate mappings are unavailable. A second
   developer with an independent clone maps their own paths, uses unique
   task IDs and branches, and coordinates shared files with the primary
   manager before starting. Local locks cannot coordinate different clones.
3. Check `W1.json` through `W5.json` in that directory, the active task
   records, current chats, handoffs and running processes. These files are
   local reservations. Task records carry the durable assignment and evidence.
   No reservation file means **candidate**, never proof of availability.
   A user-held branch or demo, an active chat, an unknown owner or a conflicting
   record makes the slot unavailable. Never repurpose `eharel-branch-0` or
   `eharel-branch-1` for unrelated work. Honor a hold until its owner releases it.
4. Report each slot as available, assigned, held or blocked, with the task,
   branch and reason. Count queued tasks separately. If no slot qualifies,
   keep the task `APPROVED` with allocation `QUEUED`. Recheck the queue when
   a slot returns. Do not evict a task, even if Git is clean.

## Claim and dispatch

The primary manager or one explicitly designated task manager reserves a
candidate before switching branches. A protected slot permits only an
explicit assignment to its existing branch by its owner. It cannot be
converted to a general slot without permission. Use a single exclusive create on the
shared filesystem. Two simultaneous claims must produce exactly one winner.
Example for PowerShell 7, with the five values supplied from the assignment:

```powershell
$common = git rev-parse --path-format=absolute --git-common-dir
if ($LASTEXITCODE -ne 0 -or $slot -cnotmatch '^W[1-5]$') { throw 'Invalid pool' }
$pool = Join-Path $common 'keepintax-pool'
$inventory = Get-Content -LiteralPath (Join-Path $pool 'inventory.json') -Raw -ErrorAction Stop | ConvertFrom-Json
$entry = @($inventory | Where-Object { $_.role -ceq $slot })
if ($entry.Count -ne 1 -or $entry[0].path -ne $path) { throw 'Wrong checkout' }
if (!$task -or !$owner -or !$branch -or !$path) { throw 'Incomplete assignment' }
if ($entry[0].mode -eq 'protected') {
    if ($entry[0].branch -cne $branch) { throw 'Protected branch' }
} elseif ($entry[0].mode -ne 'candidate') { throw 'Unavailable slot' }
$actual = git -C $path rev-parse --show-toplevel
if ($LASTEXITCODE -ne 0 -or $actual -ne $path) { throw 'Check actual path' }
$claim = Join-Path $pool "$slot.json"
$record = @{ task=$task; owner=$owner; branch=$branch; path=$path; token=[guid]::NewGuid().ToString(); utc=[datetime]::UtcNow.ToString('o') }
$stream = [IO.File]::Open($claim, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
try {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($record | ConvertTo-Json -Compress))
    $stream.Write($bytes, 0, $bytes.Length)
} finally { $stream.Dispose() }
```

A collision, incomplete file or write error means stop. Never overwrite a
claim or expire one based on age. A crashed session requires primary-manager
review of ownership and all outstanding work before recovery. Keep the token
in the local handoff, outside Git. Recheck the claim after acquiring it.

- Verify the exact path with `git -C <path> rev-parse --show-toplevel`, check
  `git -C <path> status --porcelain=v1 --untracked-files=all`, inspect ignored
  paths by name and check for an unfinished Git operation, lock, editor, server
  or watcher. Review local configuration, untracked reports and backups.
  Never print secrets. Never reset, clean, stash, delete a branch, stop a
  user's server or discard files to free a slot.
- Verify the old tip is preserved and its task is released. A detached tip,
  unpublished commits, local edits or a pending decision require review.
  Do not silently import an old feature. Keep a failed claim blocked until
  reviewed. Fetch origin, verify the approved base SHA, then use
  `git -C <path> switch -c codex/<task-id> <base-sha>` in the same directory.
  Never force a switch or reset an existing branch. Resume an existing branch
  only for its own recorded task. For owner-directed work on a protected
  branch, preserve the checkout, verify its current branch and use its
  explicitly agreed SHA. Never silently merge it into main.
- Confirm path, branch, HEAD and clean status again. Record slot, task, owner,
  branch, base, scope and any local ports in the task file. Pass the absolute
  path and claim token directly to the worker. Include these rules in dispatch
  even if a stale checkout predates this document. Read current coordination
  rules from main via `git show main:docs/coordination/WORKTREE_POOL.md` first.
- The worker validates the assignment before editing, on resume and before
  commit. A changed token, task, path or branch means stop and notify the
  manager. An old chat cannot resume work after release. Do not share
  dependencies. Reuse the slot's own installation only if compatible with the
  lockfile and runtime. Check available ports including IPv4 and IPv6, use
  distinct local ports and confirm the frontend points at its own backend.
  A separate directory does not isolate databases or external services.

## Return without deletion

1. Worker commits locally, reports the final SHA, tests, remaining changes and
   processes, and stops editing. `WORKER_COMPLETE` still holds the slot during
   review, corrections and integration.
2. Primary manager verifies the actual delivered change on `origin/main`.
   For a cherry-pick record both SHAs and compare the result. For a task kept
   off main, record the owner's explicit disposition and verify its retained
   branch or recoverable archive. A blocked or unreviewed task stays reserved.
3. Verify no pending work or live writer, stop only task-owned temporary
   servers, and recheck status and ignored paths. Preserve local configuration,
   dependencies, the directory and the branch. A demo requested by Elazar
   stays held. Record the return checks before closing the task.
4. Only the primary manager returns a slot. Compare the current token, owner,
   path and task with the original claim. Move that one matching claim into
   the pool's local `history/` as `<slot>-<token>.json` without overwrite.
   On mismatch or failure keep it blocked. Never move an unrelated claim.
   A released claim leaves the existing inventory mode intact. Mark the slot
   released in the task closure and check the next queued task.
   The next assignment starts a new branch at its approved base.
