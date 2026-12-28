# Coordination

## Purpose

Defines the mandatory operating model for parallel Codex chats and Git
worktrees in Keepintax. The objective is fast parallel delivery without file
overwrites, stale-base integration, undocumented decisions, or unsafe pushes.

## Key files

- `WORKFLOW.md` — exact manager and worker procedure from intake through push.
- [WORKTREE_POOL.md](WORKTREE_POOL.md) — exclusive reservations and reuse of
  five fixed branch/worktree pairs alongside main and integration.
- [worker-status.ps1](worker-status.ps1) — local read-only assignment report.
- `AUTHORITY.md` — actions the manager may take automatically and approval gates.
- `QUALITY_GATES.md` — required evidence before integration and push.
- `PRODUCTION_POLICY.md` — production, schema, credential, and deployment rules.
- `LESSONS.md` — failures observed in real runs and the rule preventing each one.
- `MANAGER_STATE.md` — compact handoff state owned by the primary integration manager.
- `../tasks/` — one file per active task and an annual closed-task archive.

## Main flow

The task manager records the task, base and acceptance criteria. The manager
obtains an exclusive reservation for an existing slot or queues the task.
The worker verifies the assignment, implements,
tests, documents locally, and returns commit hashes without pushing. The task
manager reviews the result. The primary integration manager integrates reviewed
commits one at a time, runs combined checks, obtains explicit post-review approval from Elazar, fast-forwards clean `main`, pushes,
verifies remote refs, updates the task file and `MANAGER_STATE.md`, and releases
the reservation after verifying delivery and the local handoff.
Routine commands run in the current worktree without pre-emptive escalation.
When the platform genuinely requires permission, use a stable, narrow command
prefix rather than a full PowerShell command containing changing paths, hashes,
messages, or file lists; the exact rules and incident-report format are in
`WORKFLOW.md` under Technical permission discipline.

Quality verification is risk-based. `QUALITY_GATES.md` defines explicit tiers
for documentation, local presentation, component behavior, shared UI,
frontend services/state/routing, backend behavior, and shared infrastructure.
Managers select the smallest test set capable of detecting the staged change
and do not use an umbrella suite as the default for local HTML/CSS edits.

## Editing ownership

- Workers edit task-local code and the nearest topic `AGENTS.md` only when the
  implementation changes documented behavior.
- A task manager edits only the task file it owns.
- The primary integration manager owns this directory, annual task archives,
  and shared redesign worklogs.
- Never change governance rules opportunistically inside a feature or bug-fix
  commit.

## Related topics

- Root `AGENTS.md` — global repository and redesign constraints.
- `docs/redesign/categories-redesign-master-plan.md` — binding accounting and
  reporting redesign decisions.
- `docs/redesign/worklog.md` — shared redesign log, updated by the manager for
  delegated parallel work.
