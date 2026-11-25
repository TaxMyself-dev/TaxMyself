# Deployment component and dependency cache

- Branch: codex/deploy-component-cache
- Base: 7cdc85809fe62746405dcf83de0f73d641572156
- Status: READY_FOR_MAIN_APPROVAL
- Acceptance: backend-only commits reuse unchanged frontend builds; frontend-only
  commits preserve backend/image evidence; relevant source/config/runtime/test
  changes invalidate reuse; source-only changes reuse validated locked installs;
  failed installs/builds never become success evidence. Keep all deployment gates.
- Isolation: primary checkout, its active deploy process, its cache and cloud
  resources are untouched. Only a new feature worktree and unique temp fixtures.
- Implementation: per-component Git trees plus shared root blobs/release scripts,
  hashed scoped local config and existing deployment/runtime/test context. Full
  HEAD/environment key remains the in-flight guard. Separate npm ci success records
  validate hidden lock, installed manifests and npm ls before reuse.
- Diagnostic finding: real npm ls accepted a missing installed package.json due
  to its hidden-lock metadata. Added explicit installed-manifest hashes; the real
  damaged-install fixture now forces and verifies npm ci repair.
- Verification: Windows PowerShell 5.1 scripts/tests/deploy.Tests.ps1 passed,
  including actual stage-body replays, cache reuse/invalidation, auth mocks,
  zero-traffic image reuse, failure records and rollback recovery. PowerShell 7
  scripts/tests/deploy-build-cache.Tests.ps1 passed. Real Git/offline local-tarball
  npm fixture scripts/tests/deploy-build-cache-real.Tests.ps1 passed on PS5.1 and PS7.
- No app-code changes: backend/frontend suites and application builds are skipped;
  targeted operational regressions exercise the modified boundary instead.
- Compatibility: old build cache records rebuild once; unrecorded installations
  require one npm ci before they can be reused. Cloud image builds remain needed
  when backend content changes. No timing guarantee for external cloud builds.
- No schema, production, accounting, credentials or external API contract changes.
- No main integration or remote push. Owner approval required for integration;
  owner manual testing of resulting main and push approval required separately.
