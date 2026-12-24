# Update trial-history worktree to the current Home UI

User-authorized origin/main -> codex/trial-history integration and UI adaptation.
Target was clean at 4a2d12d2; fetched source origin/main c963fc4f. The local main
checkout was not changed. Incoming source delta: 110 files, including new Home
mail progress/results/search, attachment-only ordinary email pulls, connection
trace/disconnection improvements, document matching and Home empty-cache recovery.
No dependency manifest/lockfile changed.

## Acceptance and delivered adaptations

- Retain current Home composition, floating mail results, file preview/search and
  upstream account preparation/matching behavior. Financial classification/report
  behavior is inherited, not reimplemented by this task.
- Retain trial calendar ranges, fixed paid first-bank anchor, immediate verified
  activation/upgrade behavior and manual historical email. Onboarding uses the
  recent endpoint and stores its actual run ID for Home results.
- Project persisted WAITING/DELAYED/STOPPING/STOPPED/CANCELLED activity into the new
  Home banner and setup collector. Idle/stopped work has no analysis spinner and
  offers a settings action for retry/cancellation. Use one activity-message helper
  with settings. Settings run-control results update the collector after success;
  a new owner entry restores retained run state using status reads only.
- Join in-flight collector status checks rather than returning before their result.
  Preserve owner identity and source/run correlation.
- Integrate both empty-cache endpoints with one per-owner lock, entitlement window,
  legitimate-zero-result suppression and bounded transient preparation. Preserve
  existing foreground-user context on the new Home endpoint as on protected entry.
- Preserve main's attachment-only policy: ignore legacy link placeholders in ordinary
  completion and inactivity clocks; staged administrator diagnostics remain separate.
  Merge the upstream completion SQL parenthesis fix with lifecycle metadata retention.
- Use shared app-p-button and PrimeNG checkbox controls for owner payment actions and
  confirmation. Preserve API-driven availability, cancellation acknowledgement and
  inline status messages. Align guidance colors, borders, spacing and typography;
  hidden trial/upgrade hosts do not consume Home layout gaps.

## Verification

Risk tier: cross-module integration plus frontend service/state and component behavior.
Focused checks follow the overlap, not the complete repository test suite.

Backend commands (backend cwd):

```sh
npm test -- --runInBand --runTestsByPath src/feezback/cache-recovery.spec.ts src/feezback/feezback-sync-reliability.spec.ts src/feezback/trial-history.spec.ts src/email-intake/email-run-lifecycle.spec.ts src/email-intake/email-run-summary.spec.ts src/integrations/services/email-connections.service.spec.ts src/integrations/services/gmail-sync.service.spec.ts src/integrations/services/gmail-sync-cron.service.spec.ts
npm test -- --runInBand --runTestsByPath src/feezback/cache-recovery.spec.ts src/feezback/feezback-sync-reliability.spec.ts src/integrations/services/email-connections.service.spec.ts src/integrations/services/gmail-sync.service.spec.ts src/integrations/services/gmail-sync-cron.service.spec.ts
npm test -- --runInBand --runTestsByPath src/email-intake/email-intake-runs.spec.ts src/email-intake/email-worker-scope.spec.ts src/email-intake/email-run-lifecycle.spec.ts src/integrations/integrations.controller.spec.ts
npm test -- --runInBand --runTestsByPath src/feezback/cache-recovery.spec.ts
./node_modules/.bin/nest build --config nest-trial-ui-local.json --path tsconfig.trial-ui-local.json
node --test scripts/qa/trial-history-bootstrap.test.cjs
```

Initial overlap run: 3 suites / 34 tests passed and 5 suites / 11 assertions failed.
Corrections retained the stronger empty-cache signal/claim semantics, initial-import
bookkeeping in nightly fixtures, the recent calendar bound and structured DEBUG audit
privacy assertions. A subsequent affected pass: 5 suites / 85 passed. Additional
intake/scope/lifecycle/controller pass: 4 suites / 74 passed (overlapping lifecycle
coverage); it logged a temporary open-handles warning and then exited 0 without force.
The final owner-activity metadata test and package build results are recorded below.
Counts are mixed-revision focused evidence and overlap; do not sum them as one run.

Frontend command (frontend cwd):

```sh
NG_BUILD_MAX_WORKERS=1 NODE_OPTIONS=--max-old-space-size=3072 ./node_modules/.bin/ng test --ts-config tsconfig.trial-ui-local.json --watch=false --browsers=ChromeHeadless --progress=false --source-map=false --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/agent-setup/setup-collection.service.spec.ts --include=src/app/pages/settings/gmail-integration/gmail-integration.component.spec.ts --include=src/app/pages/billing/owner-payment-attempts.component.spec.ts --include=src/app/pages/billing/billing-plans.page.spec.ts --include=src/app/pages/billing/payment-progress-message.spec.ts --include=src/app/components/subscription-history-notice.component.spec.ts --include=src/app/components/trial-history-notice.component.spec.ts
NG_BUILD_MAX_WORKERS=1 NODE_OPTIONS=--max-old-space-size=3072 ./node_modules/.bin/ng test --ts-config tsconfig.trial-ui-local.json --watch=false --browsers=ChromeHeadless --progress=false --source-map=false --include=src/app/pages/billing/owner-payment-attempts.component.spec.ts --include=src/app/components/subscription-history-notice.component.spec.ts
NG_BUILD_MAX_WORKERS=1 NODE_OPTIONS=--max-old-space-size=3072 npm run build -- --output-path=/tmp/keepintax-trial-ui-main-build
```

Final combined UI run: 131 passed. Later payment/guidance presentation checks: 18 passed,
including an added narrow-card layout case and hidden-host assertion; counts overlap.
The initial UI diagnostic exposed an obsolete initial-import spy and a genuine concurrent
status-check race; both were corrected without relaxing the criteria. Home layout tests
exercise 320/390/780/781/820/1440px; payment controls additionally check 320/390/820px.
Production Angular build passed (exit 0), with existing CommonJS/style/bundle warnings
(initial 3.95 MB). No budget or verification threshold was changed. Application inputs
were unchanged after the build; the final two test assertions are test-only follow-ups.

Temporary UI config extends tsconfig.spec.json, skipLibCheck:true, types node/jasmine,
includes exactly the eight named specs plus src/**/*.d.ts. Temporary Nest config uses
normal assets and deleteOutDir:false; build TS config extends tsconfig.build.json with
incremental:false. They are removed before commit. Standalone backend tsc and Angular
ngc also passed before the focused checks; package builds are the final integration gate.

## Visual and runtime observation

Read-only browser review confirmed the updated subscription guidance on the real new
Home and mailbox card/settings at a narrow 586px viewport. No payment, retry, cancellation,
new mailbox connection or bank pull was clicked. A pre-existing OB-03 partial-bank toast
was visible; it was not treated as a new UI regression or repaired in this task.

Upstream now defaults development/dev/keepintax-dev workers to local isolation when
EMAIL_WORKER_SCOPE is unset. The QA mailbox's previous runs are unscoped or test-scoped,
so they are absent from this local profile. This was confirmed with a read-only grouped
query. Preserve the intentional isolation: no .env override, worker-scope reassignment,
schema application, backfill or data reset was performed. Production's unscoped behavior
is unchanged. Stopped-run rendering/actions were verified in isolated component tests.

No full release suite, new live provider workflow or production verification is claimed.
No local-main integration, push, deployment or worktree removal is included.

Final checkpoint: owner cache recovery suite passed 20/20, including the interceptor
metadata assertion for both entry points. The final Nest package build exited 0 after
the decorator change. Compiled dependency/bootstrap checks passed 4/4 in a fresh process.
The bootstrap test checks module metadata/testing containers without starting a live
HTTP server or invoking provider pulls. Logs: /tmp/trial-ui-cache-test.log,
/tmp/trial-ui-backend-build-final.log and /tmp/trial-ui-bootstrap-final.log.
