# Production deployment progress

- Branch: codex/deploy-progress
- Base: 16a0943c (verified equal to origin/main at task start).
- Scope: production deploy script; shared test deploy intentionally unchanged.
- Acceptance: separate backend/frontend bars, live elapsed clock during silent
  commands, genuine allowlisted cloud CLI statuses, clearly estimated ETA/percent,
  cache-aware timing buckets and safe unknown/overrun states. Preserve native
  exit/error semantics, interactive auth, preview targeting and all safety gates.
- Implementation: isolated native-command runspace with array arguments, heartbeat,
  stderr/stdout separation and child cancellation. No additional cloud queries.
  Bounded local timing history bootstraps completed known stages from recent logs.
  Frontend preview emits CLI progress instead of JSON; exact-site preview URL only.
- Status: VERIFIED_FOR_AUTHORIZED_MAIN_INTEGRATION.
- Verification: powershell.exe and pwsh.exe -NoProfile -File
  scripts/tests/deploy.Tests.ps1 passed, including progress/cache/rollback/auth fixtures.
  powershell.exe -NoProfile -File scripts/tests/deploy-progress-demo.ps1 passed (offline).
  After the final target-history preservation change, the directly affected
  scripts/tests/deploy-progress.Tests.ps1 passed again under PS5.1 and PS7; other
  inputs are unchanged, so broad evidence is reused rather than claimed as a new run.
  git diff --check passed. No live cloud verification/deployment was run.
- Coverage: native .cmd shims, quoted arguments, silent heartbeats, stderr exclusion,
  nonzero codes and safe smoke failures; already-started child stops on cancellation;
  history/median/cache/skip/target isolation, failed-stage exclusion, unknown/overrun,
  allowlisted status and actual preview-stage replay selecting preview rather than live.
- App suites/builds skipped: no backend/frontend application behavior changed.
- Impact: no schema/accounting changes or production operations; no new credentials,
  cloud permissions or API calls. CLI text format may change; unknown phases remain
  unknown while authoritative native exit/readiness/smoke checks still apply.
- Owner explicitly authorized local main integration. Remote main push is not authorized.
- Integration candidate: main bf6908fd merged without conflicts into feature 5a45a97c.
  Both powershell.exe and pwsh.exe -NoProfile -File scripts/tests/deploy.Tests.ps1
  passed on that combined executable tree. This final task-state edit is documentation only.
- Required main local configuration verified before integration: frontend 4200,
  backend .env PORT=3000, API http://localhost:3000/, no process PORT override.
  No active deployment was found. Completed worktree will be removed after fast-forward,
  with its ignored environment privately backed up and hash-verified.
