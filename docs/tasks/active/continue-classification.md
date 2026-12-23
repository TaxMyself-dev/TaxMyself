# Continue classification on the new home
Base f8946707. Owner-only, per business. A fixed list of committed questions supports
previous, skip, dictation and resume (including the current text on X). Only explicit
submission queues answered items. Use the existing locked worker, track saved outcomes
across reloads, refresh the dashboard without resetting filters, and preserve manual edits.
Verify focused service and Angular tests including isolation, repeat submission, background
changes and interrupted drafts. Local main integration was approved on 2026-12-23. No push or deployment.

## Behavior and limits

The new home displays the selected business's questions across the worker's current
Jerusalem month and preceding two months, independent of the dashboard period.
The list is fixed on open, up to 300 questions per round. Later arrivals wait for
the next round. X waits for an acknowledged draft save before closing. A failed
save keeps the answer visible with a separate explicit discard action. Skipping
a nonempty answer requires confirmation. Automatic saving uses a 600 ms debounce.
Closing the browser before acknowledgement can lose the last edit.

The owner-only continuation API under /api/agent-automation uses existing AI,
onboarding and banking checks. GET continuation accepts business and optional
details=1. POST continuation/draft persists one answer and cursor without changing
waiting state. POST continuation/submit accepts item IDs and versions, validates
the saved drafts under owner and consent locks, and queues eligible replies in one
transaction. POST continuation/retry queues technical failures separately.
Drafts, recent question context, and the latest batch marker use the existing
agent_auto_items.display_json field. Inbox responses strip this private metadata.
No migration, external provider contract, accounting rule or new consent required.
The worker preserves its existing advisory lock, accounting pipeline, and current
authorization checks. Its 1,500-character evidence budget prioritizes the newest
answer. The home polls every four seconds while active and every 30 seconds when
idle. Changes invalidate cached transactions, refresh the home and update the bell.

## Focused verification

From backend/ with independently installed dependencies

    npm test -- --runInBand --runTestsByPath src/auto-classification/continuation.spec.ts src/auto-classification/auto-classification.service.spec.ts src/auto-classification/auto-classification.http.spec.ts
    npm test -- --runInBand --runTestsByPath src/auto-classification/auto-classification.mysql.spec.ts -t 'home continuation|preserves a question|closes a question|creates one durable'

71 Jest checks passed. The second command used AUTO_CLASSIFICATION_TEST_MYSQL_URL
for a disposable local auto_classification_test only. Four selected checks passed,
ten unrelated cases were excluded. The new test uses real MySQL transactions and
the scheduled worker with simulated provider input/output. It covers rollback,
simultaneous submissions, one saved classification and one follow-up question.

From frontend/

    npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/continuation.component.spec.ts

44 checks passed across both Chrome viewports. Initial timer-related stability
timeouts were fixed by scheduling polling outside Angular. A NodeList compilation
error in the layout test was fixed with Array.from. No live AI, voice service,
bank, email, deployment, or full release suite was exercised.

Production compilation with `npm run build` passed in backend/ and frontend/.
Angular build f86a3a1ed9d22a92 reported CommonJS and size warnings, including
3.93 MB initial output and 7.96 kB for the unchanged home-beta.component.scss.
No release or deployment was performed.

## Local integration on 2026-12-23

Combined 403e1a9b with local main 940a1d21. Keep the continuation card above
the document and transaction tabs and retain manual classification. The spinner
tracks the pending batch. Progress counts checked rows, including failed attempts.
Correlate continuation_queued with continuation.claimed by batchId, then follow
classification_stage events by runId and group on the worker that claimed the batch.
Real DEV retry 683e8e0b returned nine waiting outcomes. The cause remains unresolved.

Before the merge, node frontend/scripts/start-local.js --print-config and
node backend/scripts/start-watch.js --print-config confirmed 4200, 3000 and
http://localhost:3000/ with synchronization disabled. No port overrides staged.
Focused checks on the resolved merge tree passed. From backend/ (170 Jest tests)

    node_modules/.bin/jest --runInBand --silent --runTestsByPath src/auto-classification/{classification-telemetry,continuation,auto-classification.service,auto-classification.http}.spec.ts src/classification-preview/preview.{model,service}.spec.ts src/ai-quota/{openai-quota,quota-mysql}.spec.ts

From frontend/ (54 checks across desktop and mobile)

    npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/continuation.component.spec.ts --include=src/app/pages/my-account/home-beta.component.spec.ts

git diff --cached --check passed. No live classification replay, disposable
MySQL rerun or release verification during integration.
