# Automatic classification retry and manual handoff

- Status `WORKER_COMPLETE`
- Branch `codex/classification-retry`
- Base `b85a9569776ea950eb1a6dfadf2407fd5b4993e3`
- Scope covers individual and batch automatic classification for all owners.

## Acceptance and behavior

- A valid question goes straight to the owner. An invalid first model answer gets one automatic retry. In a mixed batch, retry only invalid unanswered rows. A malformed envelope invalidates the whole response, so retry only unanswered rows.
- A second invalid output becomes an answerable generic question. Existing transport and authorization checks remain separate from invalid output.
- After a user answer, a model failure or an unresolved decision leaves the transaction unclassified with a manual notice. The manual marker excludes it from individual and batch model work, continuation and requeue after profile approval. The owner can still classify it explicitly.
- No schema change, new external API, change to classification approval rules or data migration. A retry can incur one additional model request per affected batch or individual decision. No live data changed.

## Verification

From the worktree root, with local dependencies installed using `npm ci --offline --no-audit --no-fund` in backend, focused Jest and TypeScript checks passed.

- `cd backend && ./node_modules/.bin/jest --runInBand --silent --runTestsByPath src/auto-classification/{auto-classification.service,auto-classification.policy,continuation}.spec.ts src/classification-preview/{bulk-preview.domain,preview.service}.spec.ts` passed 185 tests in five suites.
- `cd backend && ./node_modules/.bin/jest --runInBand --silent --runTestsByPath src/agent-onboarding/understanding-preview.service.spec.ts` passed 19 tests covering the profile approval path.
- `git diff --check` passed. No live provider, live MySQL, frontend or release run. The test doubles check query predicates and later worker scans.
