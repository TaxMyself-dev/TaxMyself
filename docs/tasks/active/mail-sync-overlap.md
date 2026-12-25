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

Owner-only POST `integrations/email/:id/sync-recent?source=onboarding` returns the run ID when known. Reused results include `reused` and `completed`. Settings omit the flag. A completed MANUAL scan only qualifies for reuse when its query covers exactly the onboarding window. NIGHTLY identifies the existing automatic incremental worker path even for an immediate onboarding request. The worker advances the cursor on successful pull only. No schema, production data, provider API, accounting or authorization changes. Overlap increases repeated metadata reads and may increase provider usage.

## Verification

Independent backend and frontend installs used `npm ci --prefer-offline --no-audit --no-fund`. Focused backend and browser tests used simulated providers and HTTP responses. No live mailbox, production database, deployment or release verification.

- Backend initial pass, 84/84: `node_modules/.bin/jest --runInBand --runTestsByPath src/integrations/services/gmail-sync.admin-history.spec.ts src/integrations/services/gmail-sync.service.spec.ts src/integrations/integrations.controller.spec.ts src/email-intake/email-intake-runs.spec.ts`
- After adding exact-window reconnection reuse, 27/27: `node_modules/.bin/jest --runInBand --runTestsByPath src/integrations/services/gmail-sync.admin-history.spec.ts`. Other three suites retain earlier evidence.
- Frontend final pass, 73/73: `node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --karma-config=karma.mail-overlap.conf.js --ts-config=tsconfig.mail-overlap.spec.json --include=src/app/pages/agent-setup/setup-collection.service.spec.ts --include=src/app/pages/my-account/home-beta.component.spec.ts`. The temporary Karma config copied karma.conf.js with port 9947 because the CLI rejected --port. The temporary tsconfig extended tsconfig.spec.json with jasmine/node types, skipLibCheck, both listed specs and src/**/*.d.ts. No runner changes shipped.

- Backend `npm run build` and frontend `NG_BUILD_MAX_WORKERS=2 npm run build -- --configuration production --progress=false` passed. Angular reported size and CommonJS warnings. The first Jest run reported a delayed exit and then exited successfully. Chrome reported reactive form warnings.
- No observed test failures. Live verification should check the same mailbox on connection and completion, then a later incremental pull. Verify the stored run ID and Home feedback.

## Integration

Feature branch only. Local main integration and remote publication remain separate approval steps.
