# Task records

Active task state remains in the repository for now. To avoid merge conflicts,
each active task has its own file under `active/`; managers do not share one
mutable dashboard.

## Rules

- Create active tasks from `TEMPLATE.md`. Follow the
  [worktree pool](../coordination/WORKTREE_POOL.md). Record the slot and owner
  in that task alone. Store live reservations in the shared local Git directory.
  Allocation is separate from task status. A queued task has no worker slot.
- The assigned task manager is the only routine editor of that task file.
- Workers report through the handoff format and do not edit task records.
- After the primary integration manager verifies delivery or the approved
  archive disposition, record release or a continuing hold. Preserve the
  worktree and branch. Move closed task summaries into the annual archive.
- Keep transient command output and chat transcripts out of the repository.

## Status vocabulary

`APPROVED` -> `DISPATCHED` -> `IN_PROGRESS` -> `WORKER_COMPLETE` ->
`MANAGER_REVIEW` -> `INTEGRATED` -> `VERIFIED` -> `PUSHED` -> `CLOSED`.

`BLOCKED` may replace an active state and must state the required decision or
external condition.
