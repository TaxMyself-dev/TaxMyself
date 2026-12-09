# Deploy follow latest after verification

Status: WORKER_COMPLETE
Branch: codex/deploy-follow-latest
Base: b2ce662ae6551fe73d9eaa7e5b616988e4d8afb5 (main and freshly fetched origin/main)

Acceptance: retain zero-traffic candidate, exact revision promotion, private immutable-image jobs, all live smoke checks, and exact-revision rollback. Only after success enable latest traffic and verify the tested candidate is still both latest-created and latest-ready and actually receives 100%. Frontend-only releases leave backend traffic unchanged. Progress must include the final stage.

Verification: powershell -NoProfile -File scripts/tests/deploy.Tests.ps1 exited 0 on the final executable revision. Includes progress, 9 latest-traffic assertions with mocked cloud state, build-cache, rollback cleanup, authentication mocks and fixture tests. git diff --check passed. Tier: deployment/shared infrastructure; parser and release harness exercise this boundary. Application builds and production smoke were not run because application code is unchanged and no production deployment is authorized. No schema or accounting changes. Production behavior changes only when the script is subsequently deployed/run. No cloud mutations performed by this task.

Documentation: scripts/AGENTS.md and docs/operations/production-smoke.md describe the final latest policy and guards. Existing documentation links unchanged.

Limit: cloud does not provide an atomic compare-and-set on latest via update-traffic; a simultaneous deployment between checks is detected afterward and triggers existing rollback. Avoid concurrent release/configuration edits during deployment.

Main integration and GitHub push remain pending explicit user approval under local instructions.
