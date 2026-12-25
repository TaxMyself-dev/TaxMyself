# Automatic classification retry and unanswered decisions

- Status `WORKER_COMPLETE`
- Branch `codex/classification-retry`
- Updated from local main `65b0a6d3` in feature merge `b166c68e`
- Scope covers individual and batch automatic classification for all owners.

## Acceptance and behavior

- A valid question goes straight to the owner. An invalid first model answer gets one automatic retry. In a mixed batch, retry only invalid unanswered rows. A malformed envelope invalidates the whole response, so retry only unanswered rows.
- A second invalid output becomes an answerable generic question. Existing transport and authorization checks remain separate from invalid output.
- After a user answer, a model failure or an unresolved decision leaves the transaction unclassified in טרם סווג. The automation item is closed without any further prompt or notification. Existing review records are excluded from the Home card, onboarding results, inbox and requeue after profile approval. The owner can still classify it explicitly.
- No schema change, new external API, change to classification approval rules or data migration. A retry can incur one additional model request per affected batch or individual decision. No live data changed.

## Verification

Compared with main at `65b0a6d3`. The browser checks cover the Home card with zero and nine questions plus a legacy payload, the agent settings and the notification bell. Backend checks cover invalid model output, mixed batches, terminal outcomes, consent and historical records.

- Initial Jest pass on the feature worktree from backend, 216 tests passed. After adding five tests and tightening the individual path, all 86 service tests passed again. The other six suites were unchanged.
- Angular compiled the changed components and the chat page. 34 Chrome Headless tests passed. The temporary tsconfig extended tsconfig.auto-classification-spec.json with includes for the three agent specs, continuation.component.spec.ts, dev-agent.page.ts and polyfills.ts.
- The first isolated MySQL run exposed a race in the double-submit test and an obsolete expectation of automatic requeue on a rolled-back write. The updated test captures the actual dispatch, verifies one wake, and checks the stored answer and closed automation state. The rollback test verifies all affected tables plus the existing technical question.
- No live provider, shared database, deployment or release build.

Commands from backend and frontend respectively

```bash
./node_modules/.bin/jest --runInBand --silent --runTestsByPath src/auto-classification/{auto-classification.service,auto-classification.policy,continuation,webinar-decisions}.spec.ts src/classification-preview/{bulk-preview.domain,preview.service}.spec.ts src/agent-onboarding/understanding-preview.service.spec.ts
./node_modules/.bin/jest --runInBand --silent --runTestsByPath src/auto-classification/{auto-classification.service,auto-classification.mysql}.spec.ts
# Use the disposable socket setup in docs/tasks/active/webinar-onboarding.md before this command.
node_modules/.bin/jest --silent --runInBand --runTestsByPath src/auto-classification/auto-classification.mysql.spec.ts
# frontend
node_modules/.bin/ng test --watch=false --progress=false --browsers=ChromeHeadless --karma-config=karma.onboarding-banking-progress.conf.cjs --ts-config=tsconfig.cr-check.json --include=src/app/pages/my-account/continuation.component.spec.ts --include='src/app/components/my-agent/*.spec.ts'
```

Final disposable MySQL 8 pass covered all 17 tests, including legacy links, owner answers, grouped continuation, rollback and both demo profiles. The socket had networking disabled. The final diff passed `git diff main --check`.
