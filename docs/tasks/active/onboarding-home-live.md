# onboarding-home-live · 2026-12-29

Local feature branch codex/onboarding-home-live. Base b1350d9995f7fcb1df504548c8ab73390b970562.
Combined parent f711efc18365c77c611882a45b86cdb9cfdcaaaa. Final changes cover the introductory period year, stable minimize/expand after receipt acknowledgement, failure dismissal and related regression tests.

## Rollout

Apply backend/scripts/migrations/2026-12-29_onboarding_sessions.sql before starting upgraded services. Upgrade API and workers together. No shared database was changed. Related handoffs in docs/tasks/active are onboarding-isolation.md, onboarding-mail-lifecycle.md and onboarding-ai-stack.md.

The authenticated setup opens an owner session with a fixed period. Closing the client leaves that session intact. Ordinary bank, mail and classification work waits for the next normal trigger after the session and any live classification save finish. Connected email can stage files ahead of launch. Explicit findDocuments authorizes analysis. Owner, run and session identifiers fence the save. Home hides provisional totals and questions, displays sampled receipts and lets the owner open linked payments and files for review. Individual review items can coexist with successful completion. A failed scan supports retry and dismissal.

## Focused verification from the feature root

Mixed revisions. Unchanged tests are reused. Counts overlap.

- 173 passed on the setup sources at 97736d59d, unchanged since.
- 5 passed and 21 filtered on disposable socket-only MySQL at d58d50ce9, before mail integration. The temporary harness creates an isolated instance, runs auto-classification.mysql.spec.ts and removes its data. Covered owner isolation, consent, continuation and the 24 and 381 row zero-added-delay save replays. Mocked Jest covers recovery of the pinned classification run after restart.
- 378 passed in 17 typed Jest suites at f711efc18. The changed Home report suite then passed 46 tests on the final code including both SQL date representations.
- Final app sources passed backend type checking and 72 Chrome Headless Home and receipt stack tests. Earlier type errors were corrected. A browser timeout under concurrent load cleared when run sequentially. After adding the dismiss button the old first-button test clicked dismiss. The revised test identifies and verifies both actions independently.
- git diff --check and frontend new Ionic usage scan clean.

```sh
(cd frontend && NG_CLI_ANALYTICS=false node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.classification-start-spec.json --karma-config=karma.onboarding.conf.cjs --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup-collection.service.spec.ts --include=src/app/pages/agent-setup/setup.render.spec.ts)
(cd backend && SAVE_REPLAY=1 bash /tmp/kit-w2-onboarding-mysql.sh -t 'keeps onboarding isolated|does not admit consent|home continuation persists|replays identical onboarding decisions \((24|381) rows, 0 ms')
(cd backend && node_modules/.bin/jest --runInBand --runTestsByPath src/reports/home-beta.spec.ts src/reports/home-mail-run.spec.ts src/auto-classification/auto-classification.service.spec.ts src/auto-classification/classification-telemetry.spec.ts src/shared/onboarding-isolation.spec.ts $(sed -n 's/^node_modules.*--runTestsByPath //p' ../docs/tasks/active/onboarding-mail-lifecycle.md))
(cd backend && node_modules/.bin/tsc --project tsconfig.build.json --noEmit --incremental false)
(cd frontend && NG_CLI_ANALYTICS=false node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.home-beta.spec.json --karma-config=karma.onboarding.conf.cjs --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/onboarding-ai-stack.component.spec.ts)
(cd backend && node_modules/.bin/jest --runInBand --runTestsByPath src/reports/home-beta.spec.ts)
git diff b1350d999 HEAD --check
git diff -U0 b1350d999 HEAD -- frontend | grep '^+' | grep -Ei 'ionic|<ion-|ionicons'
```

## Outstanding verification

No release build, visual pixel comparison, live OAuth, provider, Drive, paid AI, production or full two-device test. On isolated dev smoke-test a new owner, ordinary background triggers while deferred, return during classification, launch with staged and newly arriving documents, recovery after process restart, review links and a simulated provider failure. A redirect interrupted during provider authorization may require renewed consent. No live latency claims.
