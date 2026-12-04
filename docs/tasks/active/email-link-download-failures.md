# Link download browser failures

- Status: WORKER_COMPLETE
- Branch: codex/email-import-fixes
- Base: a1df5095 (the consolidated feature branch; same worktree retained).

## Acceptance and scope

- Classify browser startup/namespace failures separately from inaccessible source
  documents and persist only sanitized operational diagnostics.
- Stop repeated launches only after explicit unsupported-sandbox evidence;
  keep direct HTTPS downloads working and preserve sandbox/network protections.
- Always release the browser slot after cleanup errors; bound browser close.
- Offline focused regressions and backend build pass. Preserve existing paid
  reservation, no automatic replay, source ownership and manual handling.
- No main integration, push, production changes, live download replay or AI call.

## Diagnostic evidence

Read-only production metadata: 340 historical links; generic failures distributed
across Adobe (34), Bezeq hosts (36), Stripe/tracking and other sites. Representative
Adobe/Bezeq/tracking failures coincide with child SIGSEGV/SIGABRT messages. Several
social/app-store links were also discovered; filtering them is a separate future
fix, not silently bundled into this commit. Historical error details were absent.
Nullable metadata was handled in the local diagnostic; no source records changed.

Local Linux check used an existing cached Alpine backend image, no app startup:
docker run --rm --network none --user node --entrypoint /usr/bin/chromium
  keepintax-backend:node24-main-candidate --headless --disable-dev-shm-usage
  --dump-dom about:blank
Exit 1: Failed to move to new namespace / Operation not permitted. No sandbox
disabling flags, extra container privileges, paid model calls or real URLs used.
The current Cloud Run browser environment still needs a separately authorized
runtime verification; this code change alone is not a verified fix for all 163
historical download failures.

## Verification

Initial diagnostic sample: browser-failure + link-intake, 2 suites, 24 tests passed
in 97.928 seconds. Cleanup-termination cases were added afterward; final checks
are recorded below. Full Cloud Run/real-supplier success is not claimed.

## Final verification and limits

- From backend: node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/email-intake/links/link-browser-failure.spec.ts src/email-intake/links/link-policy.spec.ts src/email-intake/links/link-intake.spec.ts src/email-intake/links/link-retained-limit.spec.ts src/email-intake/email-intake-runs.spec.ts src/email-intake/email-scanner-burst.spec.ts src/email-intake/email-run-summary.spec.ts --json --outputFile=.test-tmp/link-regression-final.json
  Final result: 7 suites, 90 tests passed, 55.899 seconds. Synthetic failure
  warnings are intentional test output. An earlier same-scope run exited 1
  without a summary and is not counted as passing; the captured final rerun
  above completed successfully without changing test criteria or source code.
- npm run build passed. No application server was started.
- LINK_SIM_CASES=direct,post,blob,two-step,login followed by
  node test/link-download-simulation.cjs: 5/5 passed on real Windows Chromium,
  local HTTPS/proxy and synthetic PDF fixtures; zero destructive requests and
  zero paid selector calls. This is not Linux/Cloud Run compatibility evidence.
- The Linux about:blank sandbox-restriction reproduction exited 1 as documented;
  it remains a runtime limitation, not a successful browser startup test.
- Docker Desktop was initially stopped, started only for that local reproduction,
  and restored to stopped afterward. Production SQL diagnostic used a READ ONLY
  transaction; its local SQL proxy was closed. No real links were replayed.
- git diff --check and final diff review passed. Relative documentation links
  in the changed feature document were checked separately.
- No schema, accounting, model, quota, environment or public API change. Existing
  LINK_BROWSER_UNAVAILABLE and JSON telemetry fields are reused. No sandbox or
  public-network restriction was relaxed. No main integration, push or deployment.
- Runtime compatibility/second-generation candidate validation remains an
  explicit follow-up before claiming historical browser downloads are fixed.
