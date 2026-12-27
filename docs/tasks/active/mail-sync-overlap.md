# Onboarding mailbox synchronization and Home feedback

- Status: WORKER_COMPLETE
- Task manager and worker: Codex
- Worktree: TaxMyself-mail-sync-overlap
- Branch: codex/mail-sync-overlap
- Base: c8f947d7930dc0cdb2ee215f57f3627d7e0ab24c

## Business outcome and acceptance criteria

- [x] Use 24 hours of overlap for incremental onboarding and nightly scans, bounded by the Jerusalem calendar window and plan.
- [x] Track the running mailbox pull or reuse its recent result, per owner and integration. Use five minutes from pull completion. Keep processing visible if it is still underway.
- [x] Require a known initial range and a valid successful cursor for incremental recovery. Recover missing coverage through the initial worker, keep selected manual dates independent.
- [x] Render feedback before banking data arrives, after fast completion, with stale overview IDs and alongside other activity. Prevent feedback crossing owners.

## Scope and constraints

Owner-only POST `integrations/email/:id/sync-recent?source=onboarding` returns the run ID when known. Reused results include `reused` and `completed`. Settings omit the flag. A MANUAL scan can cover the required interval or contribute a verified subrange. NIGHTLY identifies the existing automatic incremental worker path even for an immediate onboarding request. The worker advances the cursor on successful pull only. No schema, production data, provider API, accounting or authorization changes. Overlap increases repeated metadata reads and may increase provider usage.

## Concurrent scans

A running or retrying pull with an unrelated or unknown range returns `retryOnboarding` without a run ID. The owner-scoped collection job persists in session storage. Once the mailbox is free it asks the server to recompute coverage. The server checks again under the mailbox lock before creating work. Only the exact owner query or an unfiltered bounded epoch range proves coverage. The required start respects the plan, the Jerusalem window and the 24-hour overlap when the initial range and cursor are valid.

For partial manual coverage the server subtracts successfully processed intervals from the last five minutes and queues one gap at a time. A run ID with `retryOnboarding` requires re-evaluation after success. Errors, stopped jobs and partial processing do not signal success. Gap scans preserve the automatic cursor. Waiting and subsequent gap requests resume through the client poller. If the browser is closed, no new follow-up is dispatched until polling resumes. Expired coverage may be scanned again.

## Verification

Independent backend and frontend installs used `npm ci --prefer-offline --no-audit --no-fund`. Focused backend and browser tests used simulated providers and HTTP responses. No live mailbox, production database, deployment or release verification.

- Backend initial pass, 84/84: `node_modules/.bin/jest --runInBand --runTestsByPath src/integrations/services/gmail-sync.admin-history.spec.ts src/integrations/services/gmail-sync.service.spec.ts src/integrations/integrations.controller.spec.ts src/email-intake/email-intake-runs.spec.ts`
- After adding exact-window reconnection reuse, 27/27: `node_modules/.bin/jest --runInBand --runTestsByPath src/integrations/services/gmail-sync.admin-history.spec.ts`. Other three suites retain earlier evidence.
- Frontend final pass, 73/73: `node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --karma-config=karma.mail-overlap.conf.js --ts-config=tsconfig.mail-overlap.spec.json --include=src/app/pages/agent-setup/setup-collection.service.spec.ts --include=src/app/pages/my-account/home-beta.component.spec.ts`. The temporary Karma config copied karma.conf.js with port 9947 because the CLI rejected --port. The temporary tsconfig extended tsconfig.spec.json with jasmine/node types, skipLibCheck, both listed specs and src/**/*.d.ts. No runner changes shipped.

- Backend `npm run build` and frontend `NG_BUILD_MAX_WORKERS=2 npm run build -- --configuration production --progress=false` passed. Angular reported size and CommonJS warnings. The first Jest run reported a delayed exit and then exited successfully. Chrome reported reactive form warnings.
- No observed test failures. Live verification should check the same mailbox on connection and completion, then a later incremental pull. Verify the stored run ID and Home feedback.

## 2026-12-27 coverage checks

- Final backend on the feature checkout passed 122/122 in the two Gmail sync suites, integrations controller, email intake runs and store. Jest warned about delayed exit and exited with code 0.
- Initial feature frontend passed 75/75. After adding reload recovery, the final frontend passed 79/79 in ChromeHeadless using an isolated source snapshot of main 6b48328f9 with the feature diff applied. The setup collection and Home suites include the newer dashboard checks. No branch integration, live providers or deployment.
- The regression cases cover unrelated running and retrying pulls, concurrent creation, partial coverage with two gaps, a failed gap, explicit stop, and reload before the first response.

## Integration

Feature branch only. Local main integration and remote publication remain separate approval steps.
