# Reusing the seven KeepInTax worktrees

This is the binding allocation procedure for [WORKFLOW.md](WORKFLOW.md).
Each worker slot keeps its directory and branch. Give each task a unique
ID and owner. Include the ID in commits, the handoff and the archive.
The primary integration manager coordinates the pool. A worker never allocates,
switches, releases or removes a checkout.

## Capacity and ownership

| Role | Count | Use |
| --- | ---: | --- |
| main | 1 | Elazar's local review checkout. Keep development defaults 4200 / 3000. |
| integration | 1 | Primary manager on `codex/integration`. Serialize integration and governance edits. |
| W1–W5 | 5 | Up to five independent tasks. One reservation, one editing worker and one task per slot. |

Elazar's five local pairs are permanent. The folder below is a location
hint. Verify the full path and actual branch in Git and the local inventory.

| Slot | Fixed branch | Current folder identifier |
| --- | --- | --- |
| W1 | `eharel-branch-0` | `catalog0` |
| W2 | `eharel-branch-1` | `eharel-branch-1` |
| W3 | `eharel-branch-2` | `10e1` |
| W4 | `eharel-branch-3` | `eharel-branch-0` (folder name only) |
| W5 | `eharel-branch-4` | `webinar-dev` |

These are local worker branches. Only the primary integration manager
publishes integration and main. Never publish or overwrite a worker branch
as an automatic side effect. Retain previous branch names and history.
A different developer uses an agreed personal prefix in their own clone.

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
   Git path with forward slashes), `branch` and `mode`. Use `fixed` for main
   and integration, `candidate` for workers and `held` with a `note` for any
   unresolved work or demo. Only the primary manager changes holds after
   verifying the owner's disposition. Create the pool and its `history`
   directory once.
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
   record makes the slot unavailable. Honor holds until the owner releases them.
4. Report each slot as available, assigned, held or blocked, with the task,
   branch and reason. Count queued tasks separately. If no slot qualifies,
   keep the task `APPROVED` with allocation `QUEUED`. Recheck the queue when
   a slot returns. Do not evict a task, even if Git is clean.

## Status report

When asked for a status report, run the following from the current main or
integration checkout in PowerShell 7. Run `git fetch origin` first when online.
[The report](worker-status.ps1) reads the last fetched origin/main, never
switches branches and does not inspect secrets or query production.

```powershell
./docs/coordination/worker-status.ps1 | Format-Table Slot,Branch,State,Owner,Task,Ahead,Behind,Changes
```

Use `Format-List *` to include paths, actual branches and reasons. Reserved
shows the owner and task from the claim. Held and Blocked require review.
NeedsSync is behind with no unique commits. Candidate still requires the
live checks below. Compare with task status for review/testing/queue stages.
An absent owner is not proof that a developer has stopped working.

## Chat changes on a fixed pair

Apply the [worker chat lifecycle](WORKFLOW.md#worker-chat-lifecycle) on return.
After verified delivery, release the old claim and archive the completed worker
chat before opening the next one. Reuse the same slot, directory and fixed
branch. Use the existing project in local mode and give the worker the exact
checkout path. Do not create a worktree or switch the project default checkout.
Require a new owner ID and fresh claim token even on the same pair. Keep the
new chat idle until it verifies its own assignment. Record the transition in
the task files without tokens. A restored old chat has no authority to edit.

## Claim and dispatch

The primary manager or a designated task manager claims the pair before
any synchronization. Use one exclusive create. Only one manager can win.
Supply `$slot`, `$task`, `$owner`, `$branch` and `$path` from the assignment:

```powershell
$common = git rev-parse --path-format=absolute --git-common-dir
if ($LASTEXITCODE -ne 0 -or $slot -cnotmatch '^W[1-5]$') { throw 'Invalid pool' }
$pool = Join-Path $common 'keepintax-pool'
$inventory = Get-Content -LiteralPath (Join-Path $pool 'inventory.json') -Raw -ErrorAction Stop | ConvertFrom-Json
$entry = @($inventory | Where-Object { $_.role -ceq $slot })
if ($entry.Count -ne 1 -or $entry[0].path -ne $path) { throw 'Wrong checkout' }
if (!$task -or !$owner -or !$branch -or !$path) { throw 'Incomplete assignment' }
if ($entry[0].mode -ne 'candidate' -or $entry[0].branch -cne $branch) { throw 'Unavailable or wrong branch' }
$actual = git -C $path rev-parse --show-toplevel
if ($LASTEXITCODE -ne 0 -or $actual -ne $path) { throw 'Check actual path' }
$current = git -C $path branch --show-current
if ($LASTEXITCODE -ne 0 -or $current -cne $branch) { throw 'Branch mismatch' }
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
  reviewed. Fetch origin and record the approved SHA. Check that HEAD is
  an ancestor using `git -C <path> merge-base --is-ancestor HEAD <base-sha>`.
  Only if it succeeds, use `git -C <path> merge --ff-only <base-sha>` and
  verify HEAD equals that SHA. Do not create or switch branches. If the
  branch has unique commits, hold it for review. Resume a prior task only
  under its matching reservation and original base.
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
4. While still reserved, verify the delivered worker tip is an ancestor of
   fetched `origin/main`. Fast-forward the clean fixed branch to that SHA and
   verify zero ahead, zero behind and a clean status before release. If
   a cherry-pick, squash or archive left local-only history, keep the slot
   held. A matching patch is not ancestry. Never force-reset or merge old
   work just to clear a slot. Record the blocker and obtain an explicit
   preservation and realignment decision.
5. Only the primary manager returns a slot. Compare the current token, owner,
   path and task with the original claim. Move that one matching claim into
   the pool's local `history/` as `<slot>-<token>.json` without overwrite.
   On mismatch or failure keep it blocked. Never move an unrelated claim.
   A released claim leaves the existing inventory mode intact. Mark the slot
   released in the task closure and check the next queued task.
   The next assignment reuses this same branch.
