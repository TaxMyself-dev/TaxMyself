# Process lessons and prevention rules

These rules come from failures observed while integrating the first parallel
Keepintax tasks on 2026-09-04.

## 1. Workers started from an older integration base

`main` advanced from `2e94b7e6` to `ff206d60` while three workers were based on
the older integration commit. Their changes were valid, but integration first
had to fast-forward to new `main` and replay each worker commit.

Prevention: synchronize and record the exact base before dispatch. At
integration, always compare current `main` with the recorded base and preserve
newer main commits before applying worker work.

## 2. Every worker appended to the same redesign worklog

Parallel commits all appended at the end of `docs/redesign/worklog.md`, causing
predictable cherry-pick conflicts even though code files were independent.

Prevention: workers do not edit shared append-only logs. They return a handoff;
the primary integration manager writes one integration entry. Each task manager
updates only its own file under `docs/tasks/active/`. If a worker is explicitly
assigned a redesign plan item, the integration manager must reserve the shared
file to that worker or serialize integration.

## 3. A package manager was run through another worktree's node_modules

A temporary junction pointed the integration worktree at the user's frontend
`node_modules`. Running pnpm in an npm-managed package moved npm-installed
dependencies into `.ignored`. The command was stopped, npm restored the
dependencies, `.ignored` was removed, and `package-lock.json` was restored; the
main checkout was clean afterward.

Prevention: never share or junction dependency directories. Never infer the
package manager from tool availability; use the lockfile. Install only inside
the active worktree. The user's main dependency tree is read-only during
manager verification.

## 4. Broad Angular tests compile unrelated legacy specs

An `ng test --include` run still compiled old unrelated specs and third-party
declarations, producing known failures even though the requested specs and
Angular application build were valid.

Prevention: workers record focused test execution precisely. The manager
reproduces suspected pre-existing failures on the base when needed, requires a
successful Angular build, and never reports the broad suite as green. Legacy
test debt is tracked separately rather than fixed opportunistically inside an
unrelated feature.

## 5. Builds are slow and silence can look like a hang

Combined Nest/Jest/Angular verification ran for several minutes with long gaps
in output. Killing valid jobs early would waste time and hide the performance
problem being investigated.

Prevention: run independent checks in parallel only when machine capacity
allows, retain process/session IDs, poll without restarting, and provide a short
manager update at least once per minute. Use the backend performance report to
optimize the underlying startup/build path separately.

## 6. A worker commit is not delivery

Three correct commits existed in detached worker worktrees but were absent from
both integration and main until the manager explicitly reviewed and
cherry-picked them.

Prevention: `WORKER_COMPLETE` and `PUSHED` are different states. Completion is
reported to Elazar only after remote ref verification, unless the status report
explicitly says the task is waiting for integration.

## 7. One shared task dashboard becomes a merge hotspot

`docs/coordination/TASKS.md` mixed live state, acceptance criteria, and history.
With multiple managers it would require unrelated tasks to edit the same file.

Prevention: keep one file per active task under `docs/tasks/active/`. Only the
task manager edits that file. The primary integration manager moves completed
entries into the annual archive after remote verification.

## 8. Remembered approvals were too specific to be reusable

Repeated use of `Always allow commands like this` created dozens of rules, but
the approved pattern often contained an entire PowerShell command, a specific
worktree path, commit hash, commit message, or file list. The approval was saved
correctly yet did not match the next semantically identical operation.

Prevention: do not escalate routine work in the current writable worktree.
When escalation is required, invoke one direct command and request a narrow,
stable command-prefix rule. Workers never request push or cross-worktree
permission; the manager batches those operations using canonical command
shapes. The manager registers the exact assigned worktree path with Git when
ownership differs; the global ownership check is never disabled. Repeated
dialogs are reported with the source task, expanded screenshot, and full
displayed command so the invocation can be corrected.

## 9. One checkout per task accumulated 46 worktrees

A clean checkout can still contain a running demo, ignored local files or
a detached commit. Repeated creation duplicated dependencies and caches.
Directory names also drifted from the branches checked out inside them.
A permanent branch may retain older work. Check its ancestry and the actual
base-to-tip range before reuse. Never assume an empty diff means delivered.

Prevention: follow [the pool procedure](WORKTREE_POOL.md). Match the path,
branch, owner and reservation before work. Release the claim after verification,
keep the directory and preserve the branch. Queue when all five slots are busy.
