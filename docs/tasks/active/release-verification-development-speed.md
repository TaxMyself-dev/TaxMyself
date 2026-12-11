# Release verification and development speed

Status: PUSHED. Base ad0efa33f; isolated integration checkout.
User requests solving late deployment failures and excessive small-feature time.
Evidence: failed release installed dependencies for about 5 minutes and ran the
backend suite for 701.812 seconds; final retry completed successfully at 11:19.

Acceptance: verification-only runs the same local release stages without cloud
commands; identical successful tests survive later build failures; changed inputs,
failed tests, Rebuild and skipped-test policy never reuse invalid success evidence.
Development policy chooses focused tests and compilation evidence, reserving full
release gates for a release candidate rather than each small implementation edit.
No production access/deploy, schema, billing, dependency upgrade or security bypass.
Verification limited to release verification/cache offline fixtures and syntax.

Implemented:
- verify-release.cmd / deploy -VerifyOnly share Invoke-LocalReleaseVerification
  with normal deployment; clean committed checkout, no cloud tools/auth/fetch,
  reject skipped tests, no promotion or live smoke. Normal deploy gates retained.
- Independent backend-tests and smoke-tests-checks success records; input hashes,
  failure invalidation and Rebuild retained. npm ci skips audit/funding output.
- AGENTS and QUALITY_GATES now separate focused development compilation from full
  release validation. Existing type/template-checking test coverage can satisfy
  compilation for covered isolated changes; wiring/toolchain risks still build.
- Shared gate refactor preserves source-context check, backend tests/build,
  frontend build and smoke configuration tests. No duplicate gate implementation.

Passed offline (exit 0): verify-release.Tests.ps1 (actual local-only branch,
dirty checkout and gate failures, no unexpected tools); deploy-build-cache.Tests.ps1
(including build failure after passing tests, input changes, test failure/retry,
component isolation and exact image safeguards); deploy-build-cache-real.Tests.ps1
(actual Git and offline npm fixture; sandbox npm pack initially failed, elevated
same offline fixture passed). Initial new fixture issues (AST block extraction and
missing smoke directory) were fixed; no application gate weakened to make tests pass.
No application tests/builds rerun because no application/package source changed.
No full VerifyOnly run, actual Docker build or production operation performed.
No Docker CLI is available locally; the source dependency check catches the reported
missing COPY, while full container build and live readiness remain deployment gates.
Topic docs synchronized. No credentials, output artifacts or dependency trees staged.
Main was clean; main/origin/main/base matched after fetch. Startup print-config
verified frontend 4200, backend 3000, API http://localhost:3000/, synchronize=false.
Whitespace and final diff review passed. Verification outputs are not release-ready
evidence for the current application; they prove the orchestration behavior only.
Delivered source 2b7ae1622: clean main fast-forwarded, atomic push succeeded, and
main/origin/main/codex/integration hashes matched. No deployment performed.
