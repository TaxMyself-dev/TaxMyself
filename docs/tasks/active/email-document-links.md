# Email document links

- Status: `WORKER_COMPLETE` (pending local main integration approval)
- Task manager / worker: Codex (single task)
- Worktree: isolated feature checkout attached to this chat
- Branch: `codex/email-document-links`
- Base commit: `7cdc85809fe62746405dcf83de0f73d641572156` (verified equal to origin/main)

## Business outcome

Import linked PDF documents from connected email into the existing durable document pipeline, with actionable owner-scoped manual handling when download is unavailable.

## Acceptance criteria

- [x] Discover document links in full email bodies, including messages without attachments.
- [x] Download public PDFs via guarded HTTP or isolated browser; use bounded model selection only when needed.
- [x] Preserve source identity, sender/business authorization, content dedup and PDF inspection.
- [x] Persist failures with safe reasons, original-link access and manual replacement linked to the source item.
- [x] Bound runtime, response size, model usage and browser actions; block internal network access and destructive actions.
- [x] Focused backend/frontend tests and builds pass; synthetic end-to-end checks exercise actual downloader.

## Scope and constraints

No live mailbox imports, database application, production activity, main integration or push. Prepare any reviewed schema changes without applying them. No supplier-specific adapters or new OAuth scopes. Use existing Puppeteer and model infrastructure where practical. Update feature/topic documentation and commit locally.

## Handoff

Result: implemented in the isolated feature branch. No live imports, DB application,
production calls, integration, push or deploy. Existing main was clean and equal to
origin/main at dispatch. Local backend environment was copied and verified ignored;
existing tracked landing configuration was retained. Dependencies were installed
independently in the feature checkout, with no shared node_modules. No app servers
were started; isolated fixtures/Karma used their own ports and were stopped.

Risk tier: backend service/controller/domain plus runtime/dependency boundary and
frontend component behavior. No accounting/journal/category changes. No new schema,
OAuth scopes or Composio tool slugs; Outlook selects its existing tool's full body.

Verification batches (all exit 0 unless explicitly stated):

1. Backend `npm test -- --runInBand --runTestsByPath
   src/integrations/providers/composio-outlook.provider.spec.ts
   src/email-intake/email-intake-runs.spec.ts src/email-intake/email-intake.store.spec.ts
   src/integrations/services/gmail-sync.service.spec.ts`: 4 suites, 46 tests passed.
2. Backend consolidated focused run, with
   `--globals '{"ts-jest":{"isolatedModules":true}}'`, selected
   `links/link-policy.spec.ts`, `links/link-intake.spec.ts`,
   `integrations/providers/composio-outlook.provider.spec.ts`,
   `integrations/services/outlook-intake.spec.ts`,
   `integrations/services/gmail-reader.service.spec.ts`,
   `email-intake/email-normal-mode.spec.ts`, and
   `integrations/integrations.controller.spec.ts` (paths under `src/email-intake`
   for links): 7 suites, 104 tests passed, 79.771 s.
3. After the final scanner/manual lock correction, reran affected
   `src/email-intake/links/link-intake.spec.ts`,
   `src/email-intake/email-intake-runs.spec.ts`, and
   `src/email-intake/email-intake.store.spec.ts` with the same Jest options:
   3 suites, 35 tests passed, 21.129 s. This is mixed-batch evidence, not a claim
   that the full 104-test selection reran after that isolated correction.
4. Backend `npm run build`: passed after final executable changes.
5. Backend `node test/link-download-simulation.cjs`: 12/12 expected outcomes,
   9 actual PDF downloads verified by parsing and exact SHA-256, two manual cases
   and one invalid-file rejection; zero destructive requests. Download scenarios
   took 0.227–9.781 s in the final full run. Selector stubbed, no model-cost claim.
   This preceded only the queue source-lock correction; downloader inputs/code
   remained unchanged, so the passing browser evidence was reused.
6. Frontend `npm test -- --watch=false --browsers=ChromeHeadless
   --include=src/app/pages/book-keeping/archived-documents/email-document-links.component.spec.ts
   --ts-config=tsconfig.email-document-links.spec.json
   --karma-config=karma.email-document-links.conf.js --progress=false`:
   6/6 component tests passed in Chrome Headless. Only formatting followed.
7. Frontend `npm run build -- --configuration production`: passed on final UI
   source. Build still reports existing style/initial-size, unused-import and
   CommonJS optimization warnings; no change was made to those unrelated files.
8. Backend `npm ls parse5 entities --all`: passed. Lockfile narrowed to required
   parse5/entities placement; unrelated npm peer-resolution churn removed.
9. `bash -n backend/scripts/link-browser.sh` (from repository root, or the matching
   relative path from backend): passed using installed Git Bash.

Failed diagnostic checks and limits:

- Initial dynamic-browser simulation passed 8/12. Inspection found proxy settings
  needed on the isolated context and a download-file rename race. Affected cases
  were rerun first; the consolidated actual-downloader run then passed 12/12.
- An early intake test mock omitted end-of-scan behavior; corrected its synthetic
  run state, then passed the affected tests. No production criteria were weakened.
- Default frontend test tsconfig compiled unrelated legacy specs despite
  `--include` and failed before executing tests. The supplier spec's TS2724 export
  mismatch was reproduced from exact `7cdc8580` files using TypeScript semantic
  diagnostics. The isolated component config avoids those files; this is not a
  passing claim for the legacy umbrella suite. An initial CLI `--port` was rejected;
  dedicated port 9893 is now set through the supported Karma config.
- Docker runtime/image check not executed: local Docker engine pipe was absent.
  Shell syntax was checked, but Linux privilege drop and host Chromium sandbox
  compatibility remain a deployment prerequisite. No unsafe browser flags added.
- No real-supplier coverage percentage, live Composio import, database transaction
  integration run or production sandbox verification is claimed. SQL ownership,
  scope, lease, dedup and lock behavior was exercised with focused offline mocks.

Documentation: feature guide, nearest intake/integrations/archive topic docs and
this task record. Authorized local feature commit recorded by the branch history.

## Integration

Await Elazar's explicit approval before local main integration. After approved
integration, his personal test of that exact main revision and separate push
approval are still required. Retain the feature worktree until approved integration
and its required checks/cleanup; do not delete the branch.

## Follow-up: download containment and public fixture navigation (2026-11-25)

On top of 0366659c5924704cf45713600850179bb552cc91:
- Deny downloads in the browser default context; only the explicit isolated job
  context can download into its temporary directory, removed in finally.
- Document selection considers action text and URL pathname, not hostname/query
  keywords. Public fixture navigation previously matched the document-named host
  and led dynamic scenarios to the index and a false LINK_EXPIRED result.
- Focused command: npm test -- --runInBand --runTestsByPath
  src/email-intake/links/link-policy.spec.ts --globals
  '{"ts-jest":{"isolatedModules":true}}': 34/34 tests passed.
- Backend npm run build: passed. node test/link-download-simulation.cjs:
  12/12 expected outcomes, 9 PDF downloads, zero destructive requests; asserts
  default-context download denial. No paid model calls.
- Public synthetic Site direct/javascript/blob/two-step probe using actual compiled
  downloader: 4/4 passed, 2085/2093/2083/2088 bytes; zero model calls. Downloads
  directory snapshot had zero added/modified files. Three browser job temporary
  directories were removed. Probe lives outside Git in the original workspace
  tmp/verify-link-download-location.cjs; it does not import mail or write Drive.
- User-reported Downloads ction-1.pdf, ction-1 (1).pdf and tion-2.pdf have FillFaster
  metadata, unlike ReportLab fixtures. Their source remains unconfirmed: passing
  synthetic containment checks do not establish their origin or fix that report.
- No broad suite rerun, main integration or GitHub push in this follow-up.

## Follow-up: accurate partial-run messages (2026-11-25)

Acceptance: explain the 18 source blocks without treating all as download failures;
show saved reason counts, distinguish completed scan from provider/processing
failure, retain safe retry boundaries, exclude unrelated generic view links.

Read-only DEV diagnostic of run 12d1b647-cc6d-4a79-b3d8-4e8c9fdbc7a7 found:
8 unrelated job/lesson/newsletter links incorrectly discovered via generic view
labels; 4 dynamic synthetic cases incorrectly recorded LINK_EXPIRED before the
previous navigation fix; 6 expected cases (403, login, expired, invalid PDF,
navigation limit, slow server). The 18 are source items across the date range,
not 18 intentionally non-downloadable test scenarios. Historical states were
not rewritten; no mail import/AI replay was triggered in this task.

Implemented additive grouped issue/source counts using existing columns only;
state totals sum all reason groups. UI displays reason-specific messages outside
DEV diagnostics, separate retry/approval/password/processing/deletion results,
accurate partial-scan banner and notification, and processing-only retry controls.
Explicit provider auth/access/configuration errors override partial-run wording.
No schema, accounting, production or permission change; existing tenant-scoped
run selection and download isolation remain. API additions are backward compatible.

Verification (feature branch on top of 1adc3dba; no main integration/push):
- Backend: npm test -- --runInBand --runTestsByPath
  src/email-intake/links/link-policy.spec.ts src/email-intake/email-run-summary.spec.ts
  src/email-intake/email-intake.store.spec.ts src/email-intake/email-intake-runs.spec.ts
  --globals '{"ts-jest":{"isolatedModules":true}}': 4 suites, 61 tests passed.
- Backend npm run build: passed. node test/link-download-simulation.cjs:
  12/12 expected outcomes, 9 PDF downloads, zero destructive requests; model
  stubbed, no paid calls. Passing backend inputs remained unchanged afterward.
- Frontend: npm test -- --watch=false --browsers=ChromeHeadless
  --include=src/app/services/email-sync-messages.spec.ts
  --include=src/app/services/gmail-sync-state.spec.ts
  --include=src/app/pages/settings/gmail-integration/gmail-integration.component.spec.ts
  --ts-config=tsconfig.email-document-links.spec.json
  --karma-config=karma.email-document-links.conf.js --progress=false.
  Includes rendered desktop/mobile retry checks and partial-source reason checks.
  First expanded batch: 38/42, four expectations still asserted old wording;
  reviewed failures and updated labels/configuration-specific expectation without
  weakening behavioral checks. Next batch: 42/42 passed. Final check below.
- Early isolated message/archive batch: 11/11. No full repository suite claimed.
- Existing signed-in 4200 settings tab showed previous UI; reload returned
  ERR_CONNECTION_REFUSED. Live final visual check unavailable because user server
  stopped. Headless rendered component evidence is separate from live validation.

Final revision verification before local commit:
- Same focused backend command above: 4 suites, 62/62 passed after preserving
  generic browser view controls separately from strict mail discovery.
- Backend npm run build: exit 0 on final executable source.
- Same frontend command above: 42/42 passed on final executable source.
- Frontend npm run build -- --configuration production: exit 0, hash
  0b3353602202e682; existing unused-import, style/initial-size and CommonJS warnings.
- Final node test/link-download-simulation.cjs: 12/12, zero destructive requests.
- git diff --check: passed. No live end-to-end mailbox rerun or paid model call.

## Follow-up: distinguish pulling from analysis (2026-11-26)

Base: 76a613af4464b7929a71806ec755825e0488b661. Acceptance: active message changes
from pulling to analysis after pull completion; overlapping work, retries and
partial pulls remain accurate; normal approval/attention does not look active.
Existing branch clean before edits. Changes limited to frontend message mapping,
settings template and focused tests. No schema/backend/accounting/security change,
mailbox import, paid AI call, main integration or push. Scheduler improvements and
separate bounded browser download queue are proposals only in this task.

Selected checks: rendered settings tests plus shared message and progress-service
consumers, and frontend production build. Backend/browser suites are reused from
previous task: no backend/downloader changes. No live signed-in UI claim.
Commands:
- npm test -- --watch=false --browsers=ChromeHeadless
  --include=src/app/services/email-sync-messages.spec.ts
  --include=src/app/services/gmail-sync-state.spec.ts
  --include=src/app/pages/settings/gmail-integration/gmail-integration.component.spec.ts
  --ts-config=tsconfig.email-document-links.spec.json
  --karma-config=karma.email-document-links.conf.js --progress=false
- npm run build -- --configuration production
Results on final executable source: focused frontend batch 45/45 passed; frontend
production build exit 0, hash 4d0f7e2cdf5c3f07 (79.901 s), with the existing
unused-import, style/initial-budget and CommonJS warnings. git diff --check passed.
No scheduler/concurrency changes were made or benchmarked in this follow-up.

## Follow-up: drain ready scan work without per-step cron delay (2026-11-26)

Base b3d07578. Acceptance: successive ready steps execute in one scanner wake-up;
no busy loop for unavailable/future work, no overlapping ticks or cross-worker
ownership bypass, retry/backoff and paid-attempt reservation unchanged. Scope:
scanner scheduling only; no new browser queue or concurrency, provider change,
schema, accounting, production, live database/import/AI call, main merge or push.

Implementation: up to 100 steps / 30-second scheduling budget under the existing
advisory lock. Re-read persisted scoped runs each round, one step per selected run.
Step reports useful work/completion versus no lease/no due work/error. Run lease
and due-item SQL are unchanged and re-executed per step. Timer remains the idle
wake-up and resumes after bounded bursts. Running steps are not interrupted at
the burst deadline. Existing isolated DEV ownership remains mandatory.

Verification on final executable source:
- Backend npm test -- --runInBand --runTestsByPath
  src/email-intake/email-scanner-burst.spec.ts
  src/email-intake/email-intake-runs.spec.ts
  src/email-intake/email-scanner-ownership.spec.ts
  src/email-intake/email-worker-scope.spec.ts
  src/email-intake/links/link-intake.spec.ts
  --globals '{"ts-jest":{"isolatedModules":true}}': 5 suites, 49/49 passed.
- Synthetic actual scanner tick+step+in-memory intake simulation processes 35
  messages / 70 attachments in one wake-up, with max two active file imports and
  one successful sync finalization. This verifies removal of scheduled gaps, not
  real Composio throughput or a live end-to-end speedup claim.
- Additional direct step regressions cover no due items with future retries and
  failure to acquire a run lease; rerun only the two affected scanner/run suites.
- Frontend and full repository suites not run: no frontend/shared infra change.
  Existing browser simulations reused: downloader code and inputs unchanged.
Final results: npm run build exit 0 on final executable source. Additional focused
command (same Jest flags, only email-scanner-burst.spec.ts and
email-intake-runs.spec.ts): 2 suites, 19/19 passed including two new cases. Earlier
three unaffected suites retained from the passing 49-test batch; this is
mixed-batch evidence, not a claim of a single final 51-test run. git diff --check
passed. No live performance measurement was performed.


## 2026-11-26 — unified final archive outcomes

Implemented in existing codex/email-document-links worktree from 26e8d794.
Acceptance: only terminal outcomes enter the normal archive table after the
origin email run finishes pull and analysis. No separate source panel/bulk retry
toolbar. No extra duplicate row. Retain existing confirmed-negative deletion and
ordinary pending approval for uncertainty; no field flags or new settings.
Per-row final statuses/actions cover unavailable source, PDF password, analysis
failure, invalid PDF and existing analysis limits. Retained failed/limit files
open the existing manual edit/approval dialog without approving or accounting
writes. Explicit retry reuses durable output/live work, otherwise permits a new
analysis for a missing response; automatic paid replay remains prohibited.

Owner/business/sender/scope checks, locks and content identities remain. Source
URLs are not exposed in archive lists. Replacement source linking and old-file
REPLACED disposition commit atomically. No schema changes or limit increases.

Verification (offline, final working tree; focused batches, not a single full
repository or single final-revision aggregate run):

15 suites / 184 passed before the final retry edge-case change; unaffected evidence retained.

```powershell
jest --runInBand --runTestsByPath src/email-intake/document-retry.policy.spec.ts src/email-intake/document-retry.service.spec.ts src/email-intake/document-retry.controllers.spec.ts src/email-intake/document-retry-status.spec.ts src/email-intake/email-intake.store.spec.ts src/email-intake/email-run-summary.spec.ts src/email-intake/email-intake-runs.spec.ts src/email-intake/links/link-intake.spec.ts src/email-intake/email-existing-result.spec.ts src/email-intake/email-processing.spec.ts src/documents/archive-final-outcomes.spec.ts src/documents/archived-document-delete.spec.ts src/documents/document-rejection-reason.spec.ts src/documents/documents.controller.scope.spec.ts src/document-ai/document-ai.sources.spec.ts --globals {"ts-jest":{"isolatedModules":true}}
```

2 suites / 59 passed, including added policy guards; later service candidate adjustment checked below.

```powershell
jest --runInBand --runTestsByPath src/email-intake/document-retry.policy.spec.ts src/email-intake/document-retry.service.spec.ts --globals {"ts-jest":{"isolatedModules":true}}
```

1 suite / 26 passed on final service source.

```powershell
jest --runInBand --runTestsByPath src/email-intake/document-retry.service.spec.ts --globals {"ts-jest":{"isolatedModules":true}}
```

1 suite / 16 passed with transaction-aware rollback/replacement cases.

```powershell
jest --runInBand --runTestsByPath src/email-intake/links/link-intake.spec.ts --globals {"ts-jest":{"isolatedModules":true}}
```

New PDF-limit suite: 2/2 passed. Replacement failure in this batch was inspected and corrected in the test transaction fixture; replacement rerun above passed.

```powershell
jest --runInBand --runTestsByPath src/email-intake/links/link-intake.spec.ts src/email-intake/links/link-retained-limit.spec.ts --globals {"ts-jest":{"isolatedModules":true}}
```

63/64 passed; legacy PARTIAL/no-count notification defect was inspected and corrected.

```powershell
ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.email-document-links.spec.json --karma-config=karma.email-document-links.conf.js --include=src/app/pages/book-keeping/archived-documents/email-document-links.component.spec.ts --include=src/app/pages/book-keeping/archived-documents/document-retry.spec.ts --include=src/app/pages/book-keeping/archived-documents/protected-pdf.spec.ts --include=src/app/services/email-sync-messages.spec.ts --include=src/app/services/gmail-sync-state.spec.ts --include=src/app/pages/settings/gmail-integration/gmail-integration.component.spec.ts
```

13/13 affected message/state tests passed after the fix. Earlier unaffected component/action tests retained; no claim of a single final 64-test pass.

```powershell
ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.email-document-links.spec.json --karma-config=karma.email-document-links.conf.js --include=src/app/services/email-sync-messages.spec.ts --include=src/app/services/gmail-sync-state.spec.ts
```

Both final package builds passed (exit 0): backend npm run build, frontend npm
run build:dev. Frontend reports CommonJS and initial bundle budget warnings
(3.16 MB versus 2 MB warning threshold), no build errors. git diff --check passed.
No full repository suite, live DB/import/provider call, paid analysis, signed-in
archive visual test, main integration, push or deployment. Existing limits and
automatic deletion rules unchanged; not a live mail end-to-end verification.


## 2026-11-26 — preserve actual processing failures and retry icon

Acceptance: retain the failing stage and underlying bounded SQL/HTTP/JS cause
without document data/secrets; keep retry/deletion/AI behavior unchanged; show
per-row refresh icon with tooltip. Existing source JSON holds last failure and
up to five history entries, retained through later successful negative deletion.
Store/queue/Drive wrappers now retain underlying causes. Diagnostic storage
failure still emits a safe structured log and cannot suppress original retry.

Verification on final requested executable changes:
- Backend: npm test -- --runInBand --runTestsByPath
  src/email-intake/email-work-failure.spec.ts
  src/email-intake/email-processing.spec.ts
  src/email-intake/email-intake.store.spec.ts
  src/email-intake/email-outcome-persistence.spec.ts
  src/document-ai/document-ai.store.spec.ts
  src/email-intake/document-retry.policy.spec.ts
  --globals '{"ts-jest":{"isolatedModules":true}}': 6 suites / 90 passed.
- Frontend: npm test -- --watch=false --browsers=ChromeHeadless
  --ts-config=tsconfig.email-document-links.spec.json
  --karma-config=karma.email-document-links.conf.js
  --include=src/app/pages/book-keeping/archived-documents/document-retry.spec.ts:
  8/8 passed. Existing table template already binds icon-only action titles to
  pTooltip; click behavior preserved.
- Backend npm run build and frontend npm run build:dev passed. Frontend retains
  CommonJS and 3.16 MB initial-bundle warning (2 MB warning threshold).
- Initial malformed SQL insertion was reviewed and repaired in place before
  passing tests/builds. One attempted full-file repair was auto-review rejected;
  it was not executed. A bounded insertion-only repair preserved existing code.
- Expanded tests exposed a local node_modules/typeorm VirtualColumn.js typo
  (VirtualCOlumn vs exported VirtualColumn). Restored only that file from offline
  typeorm@0.3.20 tarball after verifying package-lock SHA512 integrity; no package
  version/lockfile change. The rejected/malformed test batches are not passes.
- No live mail pull, AI retry, deletion, schema change, main integration or push.
  No attempt to reconstruct missing historical causes. Offline tests simulate
  SQL deadlock, metadata timeout, Drive 403, persistence failure, successful
  later deletion, bounded/cyclic causes and exclusion of private payloads.
- Concurrent edits to archive filters/deletion wording were preserved separately
  and are not part of this task's icon hunk.

Runtime note: the existing user watch process was asked to reload after the dependency repair, but port 3000 was still not listening at the final check. No replacement backend was started; the worktree must be restarted before the next live test.


## 2026-11-26 — false already-active retry response

Read-only reproduction with the actual TypeORM MySQL configuration proved the
SQL live_lease expression is returned as string "0". Four WORK_BLOCKED/NOT_SENT
imports (534,535,537,539) had no active jobs or leases but the raw JavaScript
truthiness check returned ALREADY_ACTIVE. MySQL2 diagnostic defaults had returned
numeric 0, so earlier mock/default-driver checks missed the contract mismatch.

Normalize zero/false/null/missing as inactive in both retry policy and service
guards, including manual review; 1/"1"/true remain active, unexpected nonzero
representations remain blocked. No global driver change, no queue/provider call
or manual data repair. Existing accounting and live-work guards preserved.

Validation: backend npm test -- --runInBand --runTestsByPath
src/email-intake/document-retry.policy.spec.ts
src/email-intake/document-retry.service.spec.ts
--globals '{"ts-jest":{"isolatedModules":true}}': 2 suites / 70 passed.
Backend npm run build passed. Actual read-only TypeORM reproduction after build
returns READY for all four previously false ALREADY_ACTIVE documents. No new
analysis was executed. Frontend unchanged; no frontend build/tests rerun.


## 2026-11-26 — retry outcome and disappearing archive rows

Read-only audit: user retry was accepted for import 539 (FORM3010 PDF), changed
to READY with counters reset, then failed five times before any new AI job was
created. Ended WORK_BLOCKED/NOT_SENT/WORK_RETRY. Existing job count stayed eight
COMPLETED jobs from the prior pull. No new provider invocation was initiated by
this task. The failed attempts still had no saved detailed diagnostic; asked for
the relevant terminal event, without claiming a root cause from the generic code.

The archive disappearance is separate: retry changes the origin run to RUNNING,
which hid every previously published document and blocked source in that run.
Preserve first-completion timestamp, gate first publication on finished pulling
and processing, and derive final work read-only when older stored run status is
stale. Hide only currently active file work. Added same-business error retention,
manual/poll generation fences and partial-filter preservation, with clearing on
business switch. Existing unrelated filter-option/deletion-copy edits retained
without including them in this commit.

Checks: backend npm test -- --runInBand --runTestsByPath
src/email-intake/email-intake.store.spec.ts
src/email-intake/email-run-summary.spec.ts
src/documents/archive-final-outcomes.spec.ts
--globals '{"ts-jest":{"isolatedModules":true}}': 3 suites / 32 passed.
Frontend npm test -- --watch=false --browsers=ChromeHeadless
--ts-config=tsconfig.email-document-links.spec.json
--karma-config=karma.email-document-links.conf.js
--include=src/app/pages/book-keeping/archived-documents/document-retry.spec.ts
(final results in final response). Backend npm run build and frontend npm run
build:dev run for changed packages. Frontend CommonJS/bundle warnings unchanged.
Read-only final archive projection returned four failed-file rows and seven
manual source rows despite the stale run RUNNING flag. Actual TypeORM diagnostic
JSON persistence verified inside an always-rolled-back transaction; no saved
diagnostic or document outcomes were changed.

A proposed historical run-timestamp repair was auto-review rejected as an
unrequested persistent data repair and was not executed. Implemented the
read-only derivation instead. No data repair, deletion, extra retry, paid AI,
schema change, main integration or push.

Final frontend result: 12/12 passed. Both package builds exited 0.


## 2026-11-26 — missing retry diagnostics: independent audit and cleanup capture

Inspected app terminal connector (no attached terminal), local app logs, narrow
read-only app log storage searches and owner-scoped MySQL error history; none
retained the original failure. Temporary loopback-only runtime inspection read
loaded worker/store fingerprints: updated worker and recordWorkFailure method
were loaded. Inspector closed with the subsequent watch reload; no public debug
listener was enabled. No claim that a specific historical SQL/Drive cause was
recovered.

Found diagnostic gaps: zero affected rows silently counted as success, and
errors escaping retry-state/cleanup/summary work ended in a generic tick warning.
Fix: explicit zero/missing-row-ack error; independent serialized bounded local
JSONL; original and persistence error events saved independently; startup PID +
code fingerprint; escaped stage/cause capture. Existing DB/source history,
leases/retries/deletion authorization and AI dispatch unchanged. New audit file
observed in live app with runtime fingerprints. No schema or settings added.

Final backend command: npm test -- --runInBand --runTestsByPath
src/email-intake/email-work-audit.spec.ts
src/email-intake/email-work-failure.spec.ts
src/email-intake/email-processing.spec.ts
src/email-intake/email-intake.store.spec.ts
src/email-intake/document-retry.policy.spec.ts
--globals '{"ts-jest":{"isolatedModules":true}}': 5 suites / 101 passed.
Backend npm run build passed. Frontend unchanged for this task, checks not rerun.
No model invocation, real retry, document deletion, source outcome repair or push.

Automatic approval review rejected a live debugger invocation of the real worker
even with intended rollback: separate connections/external actions were not
fully controlled, so Drive/provider side effects could occur. The command was
not executed or bypassed. Actual processing root cause remains unproven without
a new explicitly approved real attempt.

### Follow-up: manual retry 539 and archive stability, 2026-11-26

- Owner-scoped read-only inspection: retry accepted and made five pre-AI attempts ending WORK_BLOCKED/WORK_RETRY at 13:52:45 UTC. No new processing job or saved diagnostic. Loaded local process 14052 was verified current; observation of its natural catch did not capture the retry failure. Shared DEV has connections from another host, and unset worker scope intentionally remains unfiltered. This supports interference by an older worker but does not prove the original exception.
- DEV Cloud Run log read limited to taxmys16elf-dev and 13:48–13:54 UTC failed because gcloud requires reauthentication. No cloud change, deploy, auth flow, manual processing invocation or new paid analysis was performed.
- Extended the existing temporary safe-DEV exclusive flag to retain both gmail-durable-slot locks across ticks. Added database/environment checks, ownership checks and shutdown release. It protects EmailProcessingWorker only; separate AI admission/completion still needs coordinated remote rollout for complete isolation. Runtime audit fingerprint now also includes tick.
- Successful retry transactions preserve first publication for terminal historical runs lacking a finish timestamp, while excluding initial unfinished work. Failed archive rows retain ERROR during retry so a selected error filter does not lose them; retry/manual actions are disabled while active. Existing unrelated frontend edits were preserved and not included.
- Final offline verification: npm test -- --runInBand --runTestsByPath src/email-intake/email-processing.spec.ts src/email-intake/email-intake.store.spec.ts src/email-intake/document-retry.service.spec.ts src/email-intake/email-run-summary.spec.ts src/email-intake/email-work-failure.spec.ts src/email-intake/email-work-audit.spec.ts --globals '{"ts-jest":{"isolatedModules":true}}': 6 suites / 94 tests passed. npm --prefix backend run build passed. Source changes after tests only typing/runtime fingerprint and focused publication test were included in that run; final trailing-newline normalization is non-executable.
- Build and running Nest watch shared dist and interrupted the watched child; recovered through the existing supervisor, without starting a second backend. No main integration or push.

### Manual retry and filter verification, 2026-11-26

Import 539 succeeded after the user's retry: job 5623f733-4974-47f2-b510-836b61553f41 COMPLETED (14:05:20.614–14:05:30.710 UTC; AI 3226ms). Saved import decision NOT_ACCOUNTING, RESULT_SAVED, final DELETED at 14:05:37.802 UTC; attempts zero and no error. First publication retained at 14:05:18.213 UTC. No agent-triggered retry. The historical exception remains unrecovered; this attempt did not fail.

Live Chrome revealed the analysis-failed filter also selected download and invalid-file issues via generic ERROR. Corrected it to ANALYSIS_FAILED plus legacy unclassified ERROR, keeping all issues visible in All. Focused command: npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.document-retry-spec.json --include=src/app/pages/book-keeping/archived-documents/document-retry.spec.ts: 13/13 passed. Live UI after hot reload showed exactly 3 analysis failure rows; All restored 89 rows including password/download issues. Original All filters restored. No backend executable changes, so its passing checks were reused. Pre-existing page edits excluded; no main integration or push.

### Retry progress and mandatory completion snackbars implementation

Implemented the approved plan: per-row progress, pinned rows across status/type/source filters, retained search text, no full-table retry refresh, stable identity read-only progress API, global same-tab session-restored monitoring and one snackbar per observed terminal result. Monitoring survives navigation during acceptance; a vanished archive row is never taken as proof of success. Current owner/business guards and original import publication rules remain intact. No schema/configuration additions, live retries, paid analyses, deletion, deployment, main integration or push. Existing unrelated archive filter-option/deletion-copy edits are deliberately excluded from this commit.

Final verification commands/results:
- Backend: npm test -- --runInBand --runTestsByPath src/email-intake/document-retry.service.spec.ts src/documents/documents.controller.scope.spec.ts --globals '{"ts-jest":{"isolatedModules":true}}': 2 suites, 58 tests passed.
- Frontend: npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.document-retry-spec.json --include=src/app/pages/book-keeping/archived-documents/document-retry.spec.ts --include=src/app/services/document-retry-monitor.service.spec.ts --include=src/app/services/document-retry.spec.ts: 25 passed. Covers authorization, stable identities including deleted imports, failed/unknown/missing results, duplicate terminal responses, network loss, auth restoration/change, navigation during submission, pinned rows/business switches and background refresh.
- TypeScript: backend tsconfig.build.json and frontend tsconfig.app.json, each --noEmit --incremental false: passed. Non-emitting checks intentionally preserve the user's existing watch output. No new live or paid test run. Same-tab tracking is client-side, not a server push notification guarantee after closing the session.

### Authorized local-main integration, 2026-11-26

User explicitly requested merging to main after declining the optional follow-up fixes. Integrated the committed feature through 7e74d52d; no optional lost-acknowledgement or filter-explanation changes were added. Main was initially clean at cbaad237. Fetched origin/main 941379df and merged that canonical history into the existing local main as acf50e9d, preserving its unpublished integrations. Feature merge then completed automatically with no conflicts. Reviewed the combined documents.service and application startup changes.

Pre-integration port gate: frontend/scripts/start-local.js --print-config reported frontend 4200, backend 3000 and http://localhost:3000/ from main defaults; backend/scripts/start-watch.js --print-config reported 3000 and synchronize false; local backend PORT=3000 and no process PORT override; Angular serve defaults to development. No local worktree override was copied into tracked config.

Integrated-tree checks passed:
- Backend npm run build. Dependencies synchronized with npm install --ignore-scripts --no-audit --no-fund; npm-generated unstaged lockfile normalization was restored to the staged feature lockfile, retaining only the intended parse5 addition.
- Backend npm test -- --runInBand --runTestsByPath: all 18 changed backend suites plus src/document-ai/document-ai.sources.spec.ts, --globals '{"ts-jest":{"isolatedModules":true}}': 19 suites / 314 tests passed, 104.269s. The initial PowerShell path-selector command selected no tests; corrected repository-root array selection was used for the actual passing run.
- Frontend npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.email-document-links.spec.json --karma-config=karma.email-document-links.conf.js with exact includes email-document-links.component, archive document-retry, protected-pdf, email-sync-messages, gmail-sync-state and gmail-integration: 71 passed.
- Frontend npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.document-retry-spec.json with exact includes services/document-retry-monitor.service.spec.ts and services/document-retry.spec.ts: 10 passed. Initial --port CLI argument was rejected before execution and removed; no tests were counted from that command.
- Frontend npm run build -- --configuration production passed (hash 64fadcab227f1567, 176316ms), with bundle/style-size and CommonJS warnings; no error budget exceeded.
- git diff --cached --check passed. No schema application, live import/analysis, cloud deployment or GitHub push. Existing feature schema requirements remain documented, not applied to production.

Cleanup audit: feature worktree TaxMyself-email-document-links remains on codex/email-document-links at 7e74d52d. It has pre-existing unstaged changes in archived-documents.page.ts (filter options and deletion copy), plus active frontend/backend processes using it. Those changes were excluded from the merge. Retained the worktree under the explicit dirty/active cleanup exceptions; no removal, branch deletion or private environment backup was needed because nothing was removed. Local-main personal testing and explicit main-push approval are still outstanding.
