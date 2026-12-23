# Mailbox cards and administrator diagnostics

Branch `codex/mail-settings` from verified `main` / `origin/main` at ce09b61eaef0c6a9c58a111415293fc149c3ca75.
Scope is the permissions area in Settings and its email-specific API and status handling.

- One card per Gmail/Outlook mailbox with provider, identity, routing default, connection, results, details, and owner actions. The manual dialog preselects only the clicked mailbox unless opened from the multi-mailbox action.
- An unchanged set of active runs and counters for five minutes in this client replaces the spinner with a neutral notice. A polling error marks cached information as stale. Neither condition cancels or replays work. A fresh page starts observing again. No worker recovery or new scheduler.
- Retry eligibility is a conservative read-only preview of up to 100 blocked records for a mailbox with blocked work in its latest run. It reuses the retry policy, fails closed and does not call Drive. Ownership, live state, routing and remote file checks still apply on execution. An eligible file beyond the preview window may be omitted. The retry operation itself remains mailbox-wide and paginated.
- The existing staged tools load on explicit expansion for an administrator acting as the mailbox owner. The API also enforces AdminGuard on the entire pipeline controller. Existing environment/schema requirements and owner fences stay in place. Standard sync status omits provider queries.
- No live Gmail, Outlook, Drive, database, AI, migration, deployment or account changes. No manual verification of the reported mailbox.

## Verification

- Created with git worktree add -b codex/mail-settings ../TaxMyself-mail-settings main after git fetch origin main and SHA comparison. Copied the only local environment file backend/.env, checked with cmp -s and git check-ignore. Independent npm ci --prefer-offline --no-audit --no-fund in frontend and backend.
- Frontend: npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.gmail-status.spec.json --include=src/app/pages/settings/gmail-integration/gmail-integration.component.spec.ts --include=src/app/services/gmail-sync-state.spec.ts --progress=false — 41 passed initially, 44 passed after the final UI and role tests, including 375/1100px warning geometry.
- Backend: npm test -- --runInBand --runTestsByPath src/email-intake/email-pipeline.spec.ts src/email-intake/email-intake-runs.spec.ts src/email-intake/document-retry.service.spec.ts src/integrations/services/gmail-sync.service.spec.ts — 153 passed before adding eligibility tests and refining availability checks. Pipeline and run-service inputs unchanged since this run.
- Backend affected retest: npm test -- --runInBand --runTestsByPath src/email-intake/document-retry.service.spec.ts src/integrations/services/gmail-sync.service.spec.ts — 67 passed. Counts overlap. This is focused evidence, not a full release run.
- Manual review on integration: check Gmail and Outlook with a single and multiple businesses, active/retry and stale cards, owner vs represented profile and administrator-only expansion. Do not run a paid diagnostic or reset live data to review layout.

Pending explicit local main integration approval. No remote push.

Build checks on the final executable files
- Frontend: NG_BUILD_MAX_WORKERS=2 NODE_OPTIONS=--max-old-space-size=6144 npm run build -- --configuration production --progress=false passed (ffd9c3e1839980c5, 291634 ms). Angular warnings included mailbox stylesheet 8.16 kB vs 6 kB warning / 16 kB error, initial bundle 3.95 MB vs 2 MB warning, unused imports and CommonJS. No thresholds changed.
- Backend: npm run build passed. git diff --check passed.

## Follow-up: distinguish scanned messages from imported documents
On top of 3bdd1ab9, show six counts including zeroes. Count SCANNED messages only and distinguish unavailable historic source totals from zero. Only completed scans without candidates or unresolved issues use the empty-search headline. No changes to collection or processing.
Frontend: npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.gmail-status.spec.json --include=src/app/pages/settings/gmail-integration/gmail-integration.component.spec.ts --progress=false — 38/38 passed, including rendered empty, duplicate/filtered, blocked and partial results. git diff --check passed. No live mailbox calls or full release build for this component-only update.
