# Keepintax parallel delivery workflow

This is the binding runbook for every task manager, the primary integration
manager, and every delegated worker chat. `main` is the version Elazar runs.
`codex/integration` is the primary integration manager's staging branch.
The [seven-worktree procedure](WORKTREE_POOL.md) is mandatory for all
managers and workers. Keep main and integration separate from the fixed worker slots.
Reuse the same directory and branch for every assignment of that slot.
Identify each change by task ID, owner and exact base and result commits.

## Roles

An approved task moves through all phases below without repeated approval
prompts. The manager pauses only for a stop condition or an explicit approval
boundary in `AUTHORITY.md`; routine Git, worktree, dependency, test, build, and
documentation operations are part of the standing workflow authorization.

### Task manager

The task manager owns requirements, its task file, delegation, task-level
review, correction loops, and a complete handoff to the primary integration
manager. It does not push or update shared governance files.

### Primary integration manager

The primary integration manager owns cross-task conflict resolution, combined
testing, shared documentation, integration, pushing, slot release, and the final
user status report. It is the only role allowed to update the user's `main`
checkout or push `main`.

### Worker

A worker owns exactly one task and one worktree. It may investigate, edit, test,
document task-local behavior, and create local commits. It must not push, merge,
rebase shared branches, deploy, modify another worktree, or broaden the approved
business behavior.

## Technical permission discipline

Operating-system and Codex sandbox prompts are technical boundaries, not new
product approvals. Managers and workers must minimize them as follows:

1. Do not request elevated execution pre-emptively for work inside the current
   writable worktree. Run the ordinary command first and escalate only after a
   real sandbox or network denial.
2. Run one direct command from its intended `workdir`. Do not wrap routine Git,
   npm, Node, test, or build commands in a full `pwsh -Command` string merely to
   request permission, and do not combine unrelated commands in one approval.
3. When escalation is technically required, propose the narrowest reusable
   command-prefix rule. The rule must end at a stable operation boundary (for
   example npm `ci`, npm `run build`, or a manager-owned Git fetch/push target),
   never include a commit hash, commit message, changing file list, or complete
   generated shell script.
4. Workers never request push, merge, cross-worktree, or cleanup permission;
   those operations belong to the manager. Workers install, test, build, and
   commit only inside their own worktree.
5. When Git reports dubious ownership for an existing pool worktree, the
   manager registers that exact existing path as `safe.directory` during
   worktree setup. Never disable the Git ownership check globally. Workers then
   use direct `git add` and `git commit` commands without per-task shell wrappers.
6. The manager batches remote refresh and delivery operations and uses the same
   canonical command shape every time. Manager verification should run on the
   manager's writable integration tree after integration rather than by writing
   build output into a worker's worktree.
7. If a supposedly remembered approval appears again, continue with `Allow
   once` only when needed to avoid blocking, then report to the primary manager:
   the source task, a screenshot after expanding the dialog, and the complete
   displayed command. The manager compares it with the saved rule and corrects
   the invocation shape before repeating the operation.

Broad rules for an entire shell, arbitrary scripts, destructive commands,
production access, credentials, live external callbacks, or force-pushes are
forbidden. They are not a workaround for approval friction.

## Worker chat lifecycle

Keep the primary manager chat. Give each distinct feature or independently
deliverable task a fresh worker chat. Research, approved implementation,
review and corrections for one task can stay together. Queue the next task
in its own record, even when it concerns the same screen. Do not start it in
the outgoing chat or use a fork carrying the previous history.

1. Record the handoff, verification, outstanding decisions and delivered SHA.
   Complete Phase D and the pool return checks before retiring a coding worker.
   For research-only work record the accepted deliverable and disposition.
   Keep unfinished, blocked or explicitly retained work reserved and unarchived.
2. After the worker confirms it stopped, verify release and archive the finished
   worker chat in the app. Preserve its history and the task record. If an app
   action is unavailable, record the pending step and report it accurately.
3. Open a fresh local chat in the same project with a title containing the assigned worker identifier, slot,
   task ID and short title. If an ID is needed before claiming, send a wait-only
   prompt. Follow Phase A and the pool procedure with the new chat as owner.
   Never let two chats act on one reservation.
4. Give the new worker a concise brief with the task record, relevant decisions,
   dependencies, acceptance criteria, test scope and approval boundaries.
   Include only the new claim details privately. Confirm receipt and report the
   new chat title and task ID to Elazar. A design-only brief stops at review.

## Phase A — intake and dispatch

1. Write acceptance criteria before opening a worker. Create one task file from
   `docs/tasks/TEMPLATE.md` under `docs/tasks/active/` with status `APPROVED`.
2. Identify affected modules, shared files, database/external-service risk, and
   whether the redesign master plan must be read.
3. Confirm both the manager worktree and the user's `main` checkout are clean.
   A dirty checkout is a blocker; never overwrite or hide user changes.
4. Refresh remote state when network access is available. Base the worker on
   current `origin/main` or on a reviewed integration commit explicitly named
   in the task file. Record the exact base commit there.
5. Follow [claim and dispatch](WORKTREE_POOL.md#claim-and-dispatch). Reserve
   one fixed worker pair and fast-forward its fixed branch to that exact base.
   A divergent or held branch stays blocked. Never repoint it to free space.
   Record ownership before dispatch. If full, leave the task queued. The
   primary manager handles dedicated governance edits on idle integration.
6. Include the task ID, assigned slot, absolute path, branch, base SHA, local
   reservation token and owner in the private worker prompt. Include the
   current pool rules, scope, acceptance criteria, required tests,
   documentation, forbidden actions and this mandatory final handoff format:

```text
Result: complete | blocked
Task ID, slot, branch and owner:
Local ports, running processes and remaining changes:
Base commit:
Commit hash(es):
Changed files:
Tests run and exact results:
Known pre-existing failures:
Risks / manual checks:
Documentation updated:
```

## Phase B — worker execution

1. Read root and nearest topic `AGENTS.md` files before editing. Read the full
   redesign master plan before touching categories, booking accounts, journal
   entries, or reports.
2. Verify the local reservation token, task ID, actual root, branch and owner.
   On first use require clean status and the recorded base commit. On resume
   confirm all changes belong to this assignment. Stop on any mismatch.
3. Investigate first. If reality conflicts with an approved decision or the
   requested behavior is ambiguous, stop and report the exact question.
4. Change only files required for the acceptance criteria. Preserve unrelated
   user changes and avoid opportunistic refactors.
5. Use the repository package manager indicated by its lockfile. This repository
   uses npm where `package-lock.json` exists. Never run pnpm in that package.
6. Dependencies belong to the current worktree. Never point `node_modules` at
   another worktree with a junction, symlink, shared path, or package-manager
   conversion. If dependencies are missing, use `npm ci` in the current
   worktree; do not install into the user's `main` checkout.
7. Classify the staged change with the risk-based matrix in
   `QUALITY_GATES.md`, then run the smallest focused checks required by that
   tier and the relevant build. Record the tier, commands, counts, exit codes,
   warnings, and why broader suites are not applicable. Do not describe a test
   as passed if it did not execute.
8. Distinguish failures:
   - changed-code failure: fix it; this blocks completion;
   - pre-existing failure: reproduce on the recorded base and document it;
   - environment/tool failure: repair the isolated environment and rerun.
9. Update nearest topic documentation when behavior or a development invariant
   changed. Do not append to shared `docs/redesign/worklog.md`, governance files,
   task indexes, or another worker's files unless explicitly assigned.
10. Commit locally and send the handoff. The commit must contain no dependency
    directories, build output, caches, secrets, `.env` files, or temporary data.

## Phase C — manager review and integration

Show Elazar the worker change, commit, checks, risks and how to preview it first.
Before integration obtain his explicit approval for that revision. Record scope and SHA.
Material changes require another review. Scheduled runs stop at review.

1. The task manager marks its task file `WORKER_COMPLETE`; capture worktree path
   and commit hashes.
2. Inspect the full diff, `git show --check`, security boundaries, business
   behavior, tests, documentation, and unintended files. A worker's green report
   is evidence, not a substitute for manager review.
3. Before integration, bring `codex/integration` forward to current `main` with
   fast-forward when possible. If `main` advanced after dispatch, apply the
   worker commit onto the new base; never discard the newer main commits.
4. Review only the assigned base-to-tip range. Prefer a fast-forward or a
   reviewed merge preserving the worker tip in main's ancestry. Serialize
   integrations. Never include another task to make a branch reusable.
   If cherry-picking is necessary, record equivalent SHAs and follow the
   pool's divergence rule before reuse. After each commit, verify status and
   inspect the resulting diff. Resolve additive documentation conflicts by
   preserving both entries. A code conflict requires renewed semantic review.
5. The primary integration manager adds the shared redesign worklog entry when
   required and updates `MANAGER_STATE.md`. Workers never edit either file.
6. Run the checks required by the risk-based matrix in `QUALITY_GATES.md` on
   the integrated tree. Depending on the selected tier this includes:
   - focused backend tests for changed modules;
   - Nest build for backend changes;
   - focused frontend tests where the changed tier requires them and the
     repository runner can isolate them;
   - Angular build for frontend changes;
   - extra regression or baseline checks required by topic instructions.
   Do not broaden a local presentation-only change into unrelated feature
   suites solely because they share an umbrella test configuration.
7. A repository-wide legacy test failure is not silently ignored. It may be
   classified as pre-existing only after comparison with the base; record the
   exact failure and require the changed modules' focused checks plus build to
   pass.

## Phase D — reviewed main delivery

Only after Elazar reviews the exact candidate and explicitly approves integration and push, when every gate in `QUALITY_GATES.md` passes and the action is within
`AUTHORITY.md` and `PRODUCTION_POLICY.md`:

1. Confirm `codex/integration` and the user's `main` checkout are clean.
2. Require current `main` to be an ancestor of `codex/integration`.
3. Fast-forward the local `main` checkout. Do not create an avoidable merge
   commit and never force-push.
4. Push `codex/integration` and `main`.
5. Verify local `main`, `origin/main`, and `codex/integration` resolve to the
   intended commit.
6. Mark the task `PUSHED`, update `MANAGER_STATE.md`, report what Elazar can run,
   and state clearly that a Git push is not a production deployment.
7. Follow [return without deletion](WORKTREE_POOL.md#return-without-deletion).
   Record delivery, verify the handoff and release the reservation. Retain the
   directory and branch. Archive the task record and check the queue.

## Stop conditions

Stop integration and notify Elazar when a stop condition from
`AUTHORITY.md`, `QUALITY_GATES.md`, or `PRODUCTION_POLICY.md` applies.
