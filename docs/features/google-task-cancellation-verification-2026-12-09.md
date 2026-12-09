# Cloud Tasks cancellation: final verification (2026-12-09)

## Result

**The cancellation fix passed the focused process regressions and the full original39-message isolated run.** All118 analysis jobs completed, including both historical failure inputs; no duplicate imported rows, jobs or paid generation fingerprints were found. The same Cloud Run instance served the entire measured run, with no process exit/restart/OOM events. No production service, database or settings were changed. No main integration or push.

Implementation commit: b67a32b7e230bacd27c46989747871eece35422d on codex/email-import-fixes. Only the cancellable shared Cloud Tasks wire transport was changed, with its tests and documentation. Billing's non-cancellable defaults, timeout values, durable job identities and AI retry/admission policy were preserved.

## Fix and coverage

The Google client can finish token acquisition after the caller deadline. The new Gaxios adapter rechecks cancellation after authentication. An explicitly owned JSON Readable propagates body errors as request failures and prevents an unhandled stream event if cancellation happens during later SDK setup or HTTP. The operation still fails on cancellation; no global exception suppression, successful acknowledgement of a failed operation or automatic wire replay was added.

Six isolated process cases use the real Google OAuth/Gaxios/node-fetch libraries with fake authorization and loopback-only HTTP: before-client abort, late-token abort, cancellation during lazy fetch setup, in-flight cancellation, exact successful payload and a single409 response. They verify process survival, rejected cancellation, zero sends before cancellation and at most one wire send in flight. A unit case verifies body-error propagation.

## Verification evidence

- Initial small diagnostic: late-token process case passed before expanding the check.
- Consolidated local checks:6/6 process tests and83/83 Jest tests in four suites passed, covering shared transport, document AI, document-email tasks and billing tasks. Checks were serialized; source hashes, commands, start/end times, process IDs and exits are preserved in the private verification record.
- One final full semantic backend compilation with the production Nest tsconfig: zero errors,553 runtime files. Compiler PID8800. The established src-alias rewrite was applied before packaging.
- One final image build: 009148a4-8458-488f-a199-a999a0ed3c22, SUCCESS. All six process tests ran again against the actual compiled module inside Linux Node22.22.3 and passed. Final image/agent load check passed.
- Previous Linux agent typecheck and11 document-analysis tests are reused from7a1d6796: agent source, bundle inputs and lockfiles did not change. A fresh agent bundle was still built for the image. This is not a claim that the complete repository test suite was rerun on the final revision.
- Source archive was filtered before upload and audited twice: no credential/env/key paths. There was no unsanitized source upload in this task.

Immutable tested image (removed after verification):

~~~text
me-west1-docker.pkg.dev/taxmyself-prod/keepintax-pdf/kt-email-cancel-664f38@sha256:5aa9741eccd61fc4dd6368363296bd0afc2709e05a9f2cefaecdce548776ff93
~~~

Measured Cloud Run revision: kt-mail-ai-20261208-664f38-http-00002-q4z. Private gateway invoking the real controller inside a full Nest context; actual private Cloud Tasks/OIDC and minute Scheduler repair. One CPU,2GiB, global document concurrency4, one instance, HTTP concurrency80. Profile and actual authenticated task delivery were checked before paid work.

## Original39-message run

Same frozen original MIME/attachment bytes and per-file hashes as the previous comparison:39messages,133 attachment references plus43 linked references,176 source keys. The archived HTTP replay had43hits and0misses. Gmail/supplier traffic was replayed from the existing snapshot; OpenAI and DEV-only Drive operations were real, within a fresh guarded folder and scratch SQL schema.

QA-only free token-count preparation remained separate from the45-second paid generation budget and was included in total run time. Previous jobs were not reset or rearmed; this was the newly authorized independent rerun of the same data. No transparent retries of ambiguous paid outcomes were introduced.

| Measurement | Result |
|---|---:|
| Timed start/end (UTC) |2026-12-09T21:44:05.000Z / 2026-12-09T21:53:25.040Z|
| Whole pull + analysis/workflow completion |9:20.040 (560040ms)|
| Pull finished |6:44.684 (404684ms)|
| Completed AI jobs |118/118|
| Historical failed inputs now completed |2/2|
| Imported rows / unique content hashes |121/121|
| Duplicate imported rows / jobs / source keys |0/0/0|
| Paid document generations / unique fingerprints |118/118|
| Observed peak container memory |1278.637MiB, approximately1.25GiB|
| Measured cgroup CPU average |44.70% of one CPU|
| Peak provider concurrency |4|
| Distinct serving instances / fatal process events |1/0|

Final email work:78 AWAITING_APPROVAL,40 DELETED and3 PASSWORD_REQUIRED. The three password-protected files were the expected inputs not submitted to AI, not new analysis failures.121 real DEV uploads/checksums and all40 in-run deletions were verified.

This is one complete sample run, not an estimate or guarantee for an entire year or multiple competing users.

## Transient failures recovered

The log contained21 generic enqueue-failure warnings. Existing durable repair recovered pending work; no individual warning's underlying cause is claimed from the generic message. The purpose of the fix is safe cancellation, not removing caller deadlines.

Five genuine upstream Cloud Run429s occurred: four monitoring GETs and one Scheduler repair. Monitoring recovered through bounded retries. The repair rejected at21:49:04.030UTC succeeded at21:49:33.074UTC, before the next minute tick, without manual intervention. Task deliveries all returned200. There were32 successful HTTP requests and5 platform429s in the bounded log window; no503s or container restart events. These are not AI failures or a new scaling fix.

## Cumulative approved budget

| Conservative cost/reservation | microUSD | USD |
|---|---:|---:|
| Prior interrupted trial, including unresolved reservations |67552|0.067552|
| This complete rerun |240367|0.240367|
| Cumulative total |307919|0.307919|
| Remaining within the original USD1 approval |692081|0.692081|

The new ledger was seeded with67552 before any paid work; it was read back at preflight with zero new calls. Atomic reservation enforced the original cumulative1000000microUSD cap. All136 new paid calls (118 generations and18 selector calls) have settled usage receipts; no new unsettled requests. Prior ambiguous reservations were retained in full, not refunded/reset to make room. These are the existing conservative ledger calculations, not a separate billing invoice.

## Commands and durable records

From backend:

~~~sh
node --test scripts/google-task-cancellation.test.cjs
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/cloud-tasks/google-task-transport.spec.ts src/document-ai/document-ai-tasks.spec.ts src/documents/document-email-tasks.spec.ts src/billing/services/billing-tasks.service.spec.ts
node scripts/check-agent-build-context.cjs
~~~

Final image gate:

~~~sh
QA_TASK_TRANSPORT_MODULE=/usr/src/app/dist/cloud-tasks/google-task-transport.js node --test scripts/google-task-cancellation.test.cjs
node scripts/check-agent-image.cjs
~~~

Private workspace commands: node --max-old-space-size=3072 compile-task-cancel.cjs; then from qa-task-cancel: node submit-cancel-build.cjs, node ready-check.cjs, node start-cancel-trial.cjs, node queue-ab-watch.cjs, node queue-ab-evidence.cjs export, node verify-cancel-results.cjs, node runtime-evidence.cjs, node audit-cancel-cleanup.cjs. Runtime watcher session66775 completed with exit0. Reconciliation ties the actual checks to their source state; no final reassurance suite was rerun after documentation changes.

Private evidence directory: output/mail-ai-cancel-20261209. Important records: verification-record.json, compile-result.json, build-final-logs.json, final-source-audit.json, verification-summary.json, process-and-retry-audit.json, bounded logs and detailed job/spend exports, verification-reconciliation.json, final-cleanup-audit.json.

## Cleanup

The service, queue, Scheduler and task/recovery accounts were deleted and404 verified. The scratch schema/SQL user, runtime account and three temporary secrets were removed. Secret404 checks occurred before restoring the DEV Secret Manager API to its original DISABLED state.87 remaining owned Drive files/folders were deleted and404 verified;40 earlier in-run file deletions were already verified. The private fixture bucket is absent and not soft-deleted. The new image and package are absent. The exact sanitized build source is active-deleted; existing shared-bucket seven-day soft-delete retention remains unchanged. No credentials were present in that source. The own DEV proxy stopped and port13319 was verified closed. Base images and unrelated resources were preserved. The local generated transport was synchronized with the tested compiled artifact.
