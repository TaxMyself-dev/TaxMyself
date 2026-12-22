# 39-message AI/429 verification — interrupted (2026-12-09)

## Outcome

**The complete end-to-end verification did not pass.** The isolated run crashed after 35 completed AI jobs, before reaching either of the two historical UNKNOWN inputs. Controlled monitoring and Cloud Scheduler 429 recovery passed. This is not a successful full 39-message run or a new total-duration benchmark.

No production application, database or configuration was changed. The existing system Drive identity was used only through guarded temporary DEV folders; the repository production Firebase key was not used for execution. No application-source fix was added during this test. Production deployment is not approved by these results.

## Exact executable revision and environment

- Branch: codex/email-import-fixes; executable revision 7a1d67961998759403a221f706fb30a3aaf12b9a.
- Image: kt-email-ai-verify-11c785@sha256:e12343bd48771e1894604e364b5f48d0053b8b3af0f2fc5b44f9a359beaff464 (deleted after evidence export).
- Cloud Run revision: kt-mail-ai-20261208-11c785-http-00002-fkn; Linux/Alpine, Node22.22.3, 1CPU,2GiB, shared document concurrency4; HTTP concurrency80; one instance. Configuration was read back before starting.
- Same archived original39 messages,133 attachment references and43 linked references:176 sources. The 56,918,275-byte sample archive SHA256 was 79199d13b6bc9fa374a4bf5f753520f40833b3373fb8e85bbdfb1b706297ae5a. Runtime verifies archive and per-file hashes. Gmail reads and270 HTTP responses use frozen original data, not production Gmail or suppliers.
- Fresh empty scratch schema on DEV SQL, schema-only copy and synthetic owner/business. SQL user could not read keepintax-dev customer tables. Actual Google Drive operations were restricted by parent folder, operation tag and checksum to a new folder under KeepInTax-Clients-Dev.
- Actual private Cloud Tasks/OIDC deliveries and minute Cloud Scheduler repair. Gateway invokes the real controller inside the full Nest context; it is the private QA HTTP gateway, not the full Nest HTTP routing stack.
- Real OpenAI document analysis and selector under one new atomic USD1 cap. Count-only preflight finishes in QA preparation before the worker checks its55-second paid margin. It cannot generate, and only confirmed QA_COUNT_ONLY is accepted. Paid UNKNOWN is not replayed. Free preparation contributes to elapsed run time.

## Completed checks

- Full semantic backend compilation with production Nest tsconfig: zero errors,552JS files plus one runtime JSON;128 src aliases rewritten to relative imports, same established benchmark packaging method. A local Nest terminal disconnected; that attempt is not claimed as passing. Generated local runtime cache was restored from the verified compilation.
- Fresh Linux agent package typecheck: exit0, including versioned tests.
- Linux document-analysis test file:11/11 passed.
- Final image load: AGENT_IMAGE_LOAD_OK; private runtime document protocol2/analyzeDocument export check passed.
- Two offline QA-budget preparation tests passed: concurrent count/paid context isolation and known-unpaid count failure without reservation/generation.
- Actual authenticated Cloud Tasks delivery passed before starting; zero paid spend at preflight.

### 429 recovery

The QA gateway deliberately returned one429 to a monitoring GET and one429 to an authenticated Scheduler repair. This tests retry behavior, **not** Cloud Run autoscaler availability internals.

Monitoring recovered after1000ms. Scheduler recovered from429 at20:53:19.708UTC to200 at20:53:37.498UTC. Both carried the identical scheduled-event header. The schedule was temporarily moved outside the current date to exclude an unrelated next-minute execution, then restored. All this used zero paid AI.

Read-back policy: retryCount3, maxRetryDuration45s, minBackoff5s, maxBackoff20s, maxDoublings2. Existing global AI admission and wake coalescing were unchanged.

## Interrupted live result

Start20:56:05.000UTC (22:56:05 Israel); crash20:58:18.654UTC (22:58:18 Israel), after133.654seconds. The39 messages were scanned, but import and analysis did not finish.

| Item | Snapshot after crash |
|---|---:|
| Unique imported records |52|
| AI COMPLETED |35|
| AI IN_FLIGHT |1|
| AI PREPARING |3|
| AI READY |9|
| Document generation HTTP attempts |36,36 unique fingerprints|
| Selector HTTP attempts |6|
| Unsettled full reservations |1 generation +1 selector|
| Conservative committed/reserved AI cost |USD0.067552|
| Remaining from this approval |USD0.932448|

The35 COMPLETED analysis jobs do not mean35 fully finalized email workflows;24 imports still had RESULT_SAVED work awaiting propagation when the process died. Both historical failure hashes were absent from the current job set, so neither historical case was verified.

The observed container-memory high watermark before interruption was1226.605MiB (about1.20GiB). Two available minute CPU samples averaged14.4% and59.0%; these are not a complete-run CPU average. There was no OOM message in the crash window. The terminating error itself was an unhandled stream event, not a documented memory-limit kill.

There were no naturally occurring429s in this short measured window. One task request became503 when the process died; its request-start timestamp20:57:31 is not the crash time (response/error received at20:58:18). After export, the queue and Scheduler were paused. No paid request was retried or reset.

## Crash evidence and proposed next fix

Linux stderr at20:58:18.654:

~~~text
node:events:497
  throw er; // Unhandled 'error' event
AbortError: The operation was aborted.
  at abort (.../googleapis-common/node_modules/node-fetch/src/index.js:70:18)
  at .../node-fetch/src/index.js:84:4
Emitted 'error' event on Readable instance
~~~

The referenced node-fetch branch handles a signal already aborted before sending: it rejects the promise and destroys a request-body Readable with an error. An unhandled stream error can terminate Node even if a surrounding async request has a catch. Drive upload code supplies Readable bodies and request cancellation; this is a concrete area to investigate. The logs do not identify the exact Drive operation or why that signal was already aborted. Do not infer that nearby ATTACHMENT_TOO_LARGE rejections caused the crash.

The QA restart latch intentionally refused to reset an initialized run. Subsequent restart assertions prevented data/budget erasure; they were not independent memory crashes. The in-flight generation and selector kept their full financial reservations.

A small local Node24 pre-aborted plain-Readable probe **did not reproduce** the crash (both variants survived with AbortError rejected). It does not exercise the complete Linux Node22 Google multipart path and does not validate a fix. Its initial failed reproduction assertion was reviewed; no application assertion or threshold was weakened.

Initial recommendation, superseded by the cancellation follow-up below: reproduce the exact Google SDK upload/cancellation stream lifecycle on Node22 Linux; ensure stream errors and cancellation are owned and propagated as an operation failure instead of a process crash, including cancellation during SDK authentication/before actual send. Keep bounded timeouts and tag-based ambiguous-upload recovery; do not add a global uncaughtException suppressor, blindly replay AI, or turn failed uploads into success. Then rerun this same dataset with2GiB/AI4 and the cumulative budget balance preserved.

## Commands and build provenance

Commands from the private QA workspace unless specified:

~~~sh
# Parent private workspace:
node --max-old-space-size=3072 compile-verification.cjs
# qa-analysis-verification subdirectory:
node --test preparation.test.cjs
node ready-check.cjs
node fault-429-check.cjs
node start-verified-trial.cjs
node queue-ab-watch.cjs
node queue-ab-evidence.cjs export
node crash-window.cjs
node interrupted-runtime-evidence.cjs
node reproduce-aborted-readable.cjs
~~~

The compiler ran with Node --max-old-space-size=3072. Build57b646e2-1005-4900-8e21-fc96441a68a4 ran an upfront Docker COPY/test context probe, npm run typecheck, the targeted Vitest document file, npm run build and final image-load check. The earlier unchanged-code build attempts failed test packaging twice (.dockerignore excluded agent/tests; CRLF defeated an exact-line removal), with one additional cancelled packaging attempt. Those are not application-test passes. Final source audit:2335 entries, required test/compiled entrypoints present, credential/env/key paths absent; source SHA256 eea22818d0cb812436bbaa1b54080e86727aa3e2ac13e26fb856b47a00ca61a9.

Private evidence is under output/mail-ai-verify-20261209: build logs, source/compiled manifests, fault verification, interrupted job/spend exports, crash-window logs, resource metrics and cleanup audits. Original content and secrets are not added to Git.

## Cleanup and source-packaging incident

The service, queue, Scheduler and task/recovery accounts were deleted and404 verified. Scratch schema/user, runtime account and all three temporary secrets were removed; secrets404 verified before restoring the DEV Secret Manager API to its original DISABLED state.52 owned Drive files/folders were deleted and404 verified. The private fixture bucket is absent with no soft-deleted bucket. One QA image and its package are absent. Three unique build-source objects are active-deleted; repeated metadata references account for four cleanup entries. Own DEV proxy stopped and port13319 verified closed. Base images and unrelated resources were preserved.

During initial source packaging, git archive accidentally included the repository-tracked Firebase credential JSON. The first Docker build excluded it via the production .dockerignore. A broader packaging attempt was cancelled. The original private GCS source object was active-deleted and404 verified; the obsolete local archive was deleted. The shared bucket had no public IAM members. Replacement archives excluded credential/env/key files before upload. No production key was used for execution or printed. This was disclosed to the user.

The shared build bucket has existing604800-second soft-delete retention, so the deleted original source may be retained for seven days. That policy and production credentials were not changed. Accordingly, cleanup means **all owned active test resources removed**, not a claim that every provider-retained source copy has been permanently erased.

## Follow-up: cancellation source isolated locally (2026-12-09)

The strongest explanation is the **Cloud Tasks enqueue caller deadline**, not a proven Drive-upload cancellation. Foreground enqueue has its own500ms AbortController; background enqueue has3000ms. GoogleHttpTaskTransport checks cancellation after auth.getClient(), but client.request() subsequently awaits OAuth request metadata/token acquisition without another caller-owned check at the actual fetch boundary. The caller can time out and log document_ai_wake_enqueue_failed while that token work continues.

The last live wake-enqueue warning was20:58:18.550085UTC,104ms before the unhandled error. Both observed task rounds exclude a normal120s round timeout: the first returned200 after74.193s and cleared its timer; the second was only47.714s old when the process crashed. The OpenAI45s transport signal is a separate cancellation path and does not control the enqueue caller's AbortController.

A corrected small fixture explains why the previous plain-Readable test did not reproduce: node-fetch handles a supplied Readable's error event, but a JSON/string body is converted internally to a buffer-backed Readable with different error handling. An already-aborted JSON POST reproduces the unhandled Readable crash; a supplied Readable survives with the promise rejected.

Then the actual compiled GoogleHttpTaskTransport and real Google OAuth client were exercised locally with simulated credential latency. All HTTP/HTTPS networking and global fetch were blocked; a controlled fetch adapter used only an already-aborted loopback request. No real credentials, database, cloud resources or AI were used.

- Token phase700ms, caller deadline500ms: client obtained at15ms, token phase started16ms, caller aborted519ms, token returned720ms, fetch saw aborted=true at765ms, promise rejection was caught but Readable crashed the child (exit1), matching the live signature.
- Control: getClient itself delayed700ms: caller aborted524ms, existing guard stopped the request at725ms with TASK_ENQUEUE_ABORTED, fetch was never invoked and the process survived (exit0).

Command: node diagnose-task-token-cancellation.cjs, Node24.13.0, source revision7a1d6796 (documentation HEAD944ed196), session30354, exit0 for the two-case diagnostic. Detailed evidence and a durable verification record are retained privately. The initial5s child limit expired during SDK loading; only the same two cases were repeated with30s startup allowance. No acceptance criterion was relaxed.

This reproduces a concrete cancellation mechanism and closely matches the live warning/stack, but the original AbortSignal reason, token latency and operation correlation were not logged. Therefore the exact live enqueue and whether its500ms or3000ms deadline fired cannot be proven retrospectively. A local Node24 reproduction is not a fresh Linux Node22 run.

Proposed next implementation: enforce caller cancellation at the final authenticated send boundary and handle JSON/request-body cancellation without an unhandled stream event; keep the operation rejected and durable queue repair intact. Reusing the auth client/token can reduce deadline pressure. Increasing the timeout alone does not remove this race. No application code or production setting was changed in this investigation.
