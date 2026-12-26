# Reuse the seven KeepInTax worktrees

- Status: VERIFIED
- Owner: primary integration manager, dedicated governance task
- Allocation: manager-only on codex/integration, base ff7babaa9
- Request: keep main, integration and five worker directories. Preserve the
  two eharel branches and prevent concurrent assignments. Queue overflow.
- Acceptance: update the manager and worker entry points, authority, task
  handoff and closure. Retain the existing folders and all branch names.
- Verification: all seven checkouts resolve to one local registry. A test
  claim for W1 succeeded, a second exclusive create failed without changing
  the owner token, and the verified release left no active test claim.
- Local main start scripts reported 4200 and 3000 with http://localhost:3000/.
  No application or deployment configuration changes. Documentation-only
  review, links and Git whitespace checks apply. No application build or suite.
- Local state: two protected branch assignments, one hold for existing output,
  one demo hold and one candidate subject to chat and task checks. No checkout
  was repurposed. Local inventory and reservation history stay outside Git.
