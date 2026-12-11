# Integrate remote main with local onboarding — 2026-12-08

- Status: local integration approved; awaiting personal verification of merged revision before push.
- Worktree: C:/Users/user/Keepintax/TaxMyself; branch main.
- Local parent: 9f2cac24106b2c96be197d9e6e07c9ece80a5270.
- Remote parent: b81230cf7ddd5cfe7fa384c8b04d0f04f255b66e.
- User authorized merging origin/main after the ordinary push was rejected. Personal main-test/push gate still applies to the new executable tree. No force push.

## Acceptance and scope

Preserve local onboarding changes and remote billing/OCR/catalog changes, resolve conflicts without discarding either feature, build both packages, run affected regressions, and verify local DEV startup/access. No live payment/OAuth/model rerun, production access, deployment or database mutation during this integration.

Before merge: clean main. Effective frontend 4200, backend 3000, API http://localhost:3000/ verified by startup config, environment and listeners. After merge watch compilation reported zero errors and backend startup logged keepintax-dev, synchronize=false, port3000.

## Conflict review

Only docs/redesign/cutover.sql conflicted: independent append-only additions. Preserved the local agent_document_operation table block and appended the remote hosted URL cleanup and billing_catalog blocks unchanged. Final diff versus local parent is 46 additions, no deletions. No SQL executed. Application files merged automatically, including demo-data/users and topic docs.

## Combined verification

- Backend risk tier: billing services/domain/controllers and direct integration boundaries. Command from repository root: node backend/node_modules/jest/bin/jest.js --config backend/package.json --runInBand --testPathPattern='billing/|agent-onboarding/setup\.(controller|domain)\.spec|auto-classification/demo-classification-reset\.spec|demo-data/.*(billing-qa|connection.service)\.spec|documents/inbox-ocr-cron.service.spec'. Passed 54 suites, 769 tests, exit0, 247.383 seconds. Mocked provider errors are intentional failure cases; no live CardCom calls.
- Additional directly affected users/signup: 2 suites, 9 tests passed, exit0, 49.906 seconds; private remote-main-users-tests.log. Combined backend total across these disjoint runs: 56 suites, 778 tests.
- Nest npm run build: passed exit0.
- Frontend Angular ChromeHeadless: billing pages, billing-state service, billing guard, admin subscriptions and agent-setup specs; passed 88 tests, exit0. Isolated ignored tsconfig includes exactly the selected specs and frontend typeRoots. First root-cwd test launch produced no output and was stopped; corrected command ran from frontend. This stopped run is not passing evidence.
- Frontend command from frontend: node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=../.test-tmp/remote-main-ui.spec.json with explicit --include selectors for the five groups above.
- Angular npm run build -- --configuration production: passed exit0, hash a5d818d330f21c79, 116228ms. Existing budget/CommonJS warning classes remain; initial bundle3.33MB exceeds warning threshold2MB. No budget edits.
- Running main smoke: authenticated Tamar /billing/me returned200 with TRIAL and AI/OPEN_BANKING modules. Both demos setup/result reads succeeded. Browser opened /transactions and rendered income/expense tables. This is navigation/access smoke, not a second full real-provider onboarding acceptance run.
- DEV schema read only: billing_catalog ENUM(PUBLIC,REFERRAL) and cardcom_low_profile_id varchar255 present. hosted_payment_url varchar2048 still exists; updated code deliberately supports either presence or absence and no longer maps/reuses it. No removal executed in this chat.
- Agent package/dependencies and onboarding executable files unchanged by incoming commits; no paid model eval or unrelated full repository suite repeated. Earlier demo classification findings remain separate evidence.
- Private diagnostics/logs/configs under ignored .test-tmp. No credentials, environments, generated bundles or temporary files staged.

## Delivery boundaries

No push yet. User must test the final merged main revision locally on4200/3000 and explicitly approve that revision for push, per personal instructions. No feature worktree created/integrated by this remote synchronization, so no completed feature worktree removed. Existing worktrees/branches and their private environments retained.
