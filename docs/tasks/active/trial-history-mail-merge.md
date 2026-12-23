# Merge mailbox settings into trial history

User-authorized feature-to-feature integration on 2026-12-24.
Target: `codex/trial-history` at `4d2d776c`.
Source: `codex/mail-settings` at `f401343d` (includes its newer base history).
Both worktrees were clean before integration. Neither main nor a remote branch is updated.

## Acceptance and resolution

- Retain the mailbox card redesign, separate scanned-message/document counts, safe status explanations and administrator-only staged diagnostics.
- Preserve recent-calendar automatic mailbox imports for trial and paid owners, including onboarding and connection callbacks. Older mail remains manual without an initial-import prerequisite.
- Preserve trial eligibility, fixed paid first-bank-connection anchor, bank-only automatic history after activation, upgrade guidance, and accurate receipt/payment messages.
- Combine DI providers and preserve the existing forward reference for billing issuer initialization.
- Combine manual-range conflict checks with diagnostic-run exclusion. Keep stopped-run protection together with scanner lease and pending-item completion fences.
- Retain newer onboarding failure details and home rendering from the source, including our trial/upgrade notices.
- Adapt test doubles to the combined constructor and recent-import contract. Manual date selection also executes against a mailbox without an initial-import marker.

## Verification on the combined executable tree

Tier: cross-module backend services and frontend state/templates; full package builds required for the inherited integration graph. No dependency manifest/lockfile changed. No schema applied, account changed, external provider invoked, payment made or server restarted for this merge. Existing source SQL additions are retained as preparation only.

Backend commands (from backend):

```sh
npm test -- --runInBand --runTestsByPath src/integrations/services/gmail-sync.service.spec.ts src/integrations/services/gmail-sync.admin-history.spec.ts src/integrations/services/email-connections.service.spec.ts src/integrations/services/gmail-sync-cron.service.spec.ts src/email-intake/email-run-summary.spec.ts src/email-intake/email-worker-scope.spec.ts src/email-intake/email-intake.store.spec.ts src/email-intake/email-pipeline.spec.ts
npm test -- --runInBand --runTestsByPath src/email-intake/email-intake-runs.spec.ts
npm test -- --runInBand --runTestsByPath src/integrations/services/user-integrations.service.spec.ts src/integrations/services/gmail-drive-import.service.spec.ts src/billing/utils/payment-progress.spec.ts
node --test scripts/qa/trial-history-bootstrap.test.cjs
```

Results: 8 suites / 181 tests passed, 1 suite / 13 tests passed, 3 suites / 39 tests passed; bootstrap 3 passed. The first invocation also named a nonexistent `email-intake-runs.service.spec.ts`, so that command exited 1 despite all 181 actual tests passing. The corrected existing run-service suite then passed separately. No passing result is claimed for the nonexistent path. Failure-scenario tests intentionally log mocked provider errors.

Backend build: `./node_modules/.bin/nest build --config nest-mail-merge-local.json --path tsconfig.mail-merge-local.json` passed (exit 0). Temporary local configs extend the normal build, disable incremental compilation and set `deleteOutDir:false` to preserve files used by an existing server; configs are removed before commit.

Frontend: `./node_modules/.bin/ngc -p tsconfig.app.json --noEmit` passed (exit 0), existing NG8113 warning for unused InboundEmailComponent.

Focused UI command (from frontend):

```sh
NG_BUILD_MAX_WORKERS=1 NODE_OPTIONS=--max-old-space-size=3072 ./node_modules/.bin/ng test --ts-config tsconfig.mail-merge-local.json --watch=false --browsers=ChromeHeadless --progress=false --source-map=false --include=src/app/components/subscription-history-notice.component.spec.ts --include=src/app/pages/billing/billing-plans.page.spec.ts --include=src/app/pages/billing/payment-progress-message.spec.ts --include=src/app/pages/agent-setup/setup-collection.service.spec.ts --include=src/app/pages/settings/gmail-integration/gmail-integration.component.spec.ts --include=src/app/services/gmail-sync-state.spec.ts
```
 Temporary config extends tsconfig.spec.json, includes exactly those specs and src/**/*.d.ts, skipLibCheck:true, types node/jasmine. Final result: 77 passed, exit 0. Initial failures were missing old/new test-double methods and one duplicate mock property; corrected before the passing run. The suite includes real rendered mailbox cards and shared routing controls.

Frontend production build: `NG_BUILD_MAX_WORKERS=1 NODE_OPTIONS=--max-old-space-size=3072 npm run build -- --output-path=/tmp/keepintax-mail-merge-frontend` passed, exit 0. Warnings include CommonJS optimization and size budgets (initial 3.95 MB; mailbox SCSS 8.48 kB), without budget errors. Backend agent package: `npm run build` also passed, exit 0, because inherited source history changes its shared transport timeout contract. Generated files/build output remain untracked/ignored.

These are focused integration checks, not a complete release verification or a repeat of live subscription/provider QA. No main integration, push or worktree cleanup authorized/performed.
