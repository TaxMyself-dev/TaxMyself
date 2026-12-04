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

## Isolated Google runtime verification — 2026-12-04

User authorized a synthetic Google browser check, without changing production.
Current branch revision b33b50b4 was NOT deployed: the probe reused the exact existing
production image digest 297c0fd2ba496c496b6c6c8e3980d6a18375e856e97dd67666cb325e7ddd08ef
from cloud-run-source-deploy/taxmys16elf-prod in me-west1.

Temporary Cloud Run Job: kt-browser-probe-20261204, project taxmyself-prod,
me-west1; 1 CPU / 2Gi, one task, parallelism 1, max retries 0, timeout 180s.
Dedicated temporary service account had no project IAM role bindings. Job had
no configured secrets/environment, Cloud SQL connector or VPC connector. Its
command ran only a synthetic Node probe, never Nest/main, cron or any import.
Fixture HTTPS was on loopback. Only fixture.example.org resolved through the
test network adapter; all other destinations were rejected. No customer URLs,
database reads/writes, real AI calls, Gmail or Drive operations were used.

The probe embedded the existing test/link-download-simulation.cjs child fixture,
synthetic PDF and one-day synthetic TLS key/certificate. Absolute module paths
pointed to image dist/node_modules. Chromium retained its sandbox; no
--no-sandbox, sandbox-disabling options or extra container capabilities were used.
Certificate trust was pinned only to the generated fixture certificate.

Commands: node cloud-browser-probe.cjs prepare; node --check
output/cloud-browser-probe/probe.cjs; node cloud-browser-probe.cjs create;
node cloud-browser-probe.cjs execute; node cloud-browser-probe.cjs logs.
The controller invoked gcloud run jobs create/update with a JSON flags file,
gcloud run jobs execute --wait, and logging read scoped to the temporary job.
Controller/evidence are in the local diagnostic workspace, not production code.

Results (all executions exited 1; none counted as passing):

| Execution | Configuration | Passed |
| --- | --- | --- |
| dk98s | Existing image and browser flags | 2/5 |
| vwhpl | Same flags, added process/Chrome diagnostics only | 2/5 |
| ft7nw | Added --disable-gpu to probe only | 2/5 |
| qz8mm | Added --disable-gpu and --disable-software-rasterizer to probe only | 2/5 |

Every execution passed direct PDF download and login-required classification.
POST-triggered PDF, JavaScript blob PDF and two-step download failed. Instrumented
runs identified Chrome/158.0.8127.36, Node v22.22.3 and browser exit SIGABRT, with:
FATAL: content/browser/gpu/gpu_data_manager_impl_private.cc:385
GPU process isn't usable. Goodbye.
Related stderr identified unsupported Vulkan extensions / EGL initialization.
These are actual Google job results, distinct from the earlier local Docker
namespace failure. Simply using the second-generation job runtime did not fix
this image; neither tested graphics flag combination fixed it. The single-task
2Gi reproduction establishes that this specific failure can occur without
user load; it does not invalidate the separately observed historical OOMs.

Zero destructive fixture requests and zero paid model calls in all four runs.
Real suppliers, production network topology and the current branch's built image
were not tested. The exact historical cause for every failed source remains
unproven; matching SIGABRT is corroborating evidence, not source-level attribution.

Follow-up proposal: validate a compatible, pinned Chromium/container combination
with these same fixtures and sandbox intact before proposing any deployment.
No browser flag or image change was applied to production or application code.
Only this task's documentation is committed; backend tests/build were not repeated
for this documentation-only change. Earlier code checks remain as recorded above.

Cleanup: gcloud run jobs delete kt-browser-probe-20261204 and gcloud iam
service-accounts delete kt-browser-probe-20261204@taxmyself-prod.iam.gserviceaccount.com
both completed successfully. Production service generation, revision template,
container image/resources and traffic were identical in before/after snapshots
(generation 463, revision taxmys16elf-prod-ram2gi-20261204). No main integration,
push or production service deployment took place.
