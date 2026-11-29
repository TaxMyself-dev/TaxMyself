# AI cost analytics

- Status: LOCAL_IMPLEMENTED — isolated MySQL verified in follow-up; deployment activation pending
- Branch: codex/ai-cost-analytics
- Worktree: dedicated feature checkout, retained for review
- Base: f3eca62f099465a1814ed4bbc0936ff2cffc3bb5 (verified clean local main)
- Remote refreshed: origin/main def9c1cc; diverges from local main. User required local main as base. No integration, push or deployment authorized/performed.

## Delivered

- Central per-attempt ledger for chat steps/titles/follow-ups, shared document analysis, automatic classification and email link selection.
- Owner/actor separation; feature/service dimensions; idempotent settlement; unknown usage remains explicit.
- Admin-only app/user/day/feature+service reports with ILS primary, sourced immutable price/FX snapshots and consistent-read totals.
- Server-bound Soniox recording references, bounded provider-log reconciliation and optional ten-minute synchronization.
- Historical BOI FX loading, daily FX refresh, bounded repricing, provider invoice reference totals and an optional unexecuted historical import template.
- Migration, operation/coverage documentation and offline tests. No content/credentials are logged.

## Verification evidence

Commands run from the indicated package. Final executable changes were tested; subsequent SQL-template/documentation edits do not change the tested runtime.

### Backend

- `npm ci --no-audit --no-fund`: success, independent worktree dependencies.
- `npm test -- --runInBand ai-costs document-ai/anthropic-document.provider.spec.ts document-ai/document-ai-concurrency.spec.ts auto-classification/auto-classification.model.spec.ts email-intake/links/link-selector.spec.ts`: exit 0, 5 suites / 41 tests passed. The last filename does not exist and contributed no tests; not counted as passing.
- `npm test -- --runInBand email-intake/links/link-intake.spec.ts email-intake/links/link-retained-limit.spec.ts`: exit 0, 2 suites / 18 tests passed, covering the actual email-link consumers.
- `npm run build`: exit 0 on the final backend runtime, including report snapshot/pagination and explicit environment selection.

### Agent

- `npm ci --no-audit --no-fund`: success. Engine/peer/deprecation warnings from existing dependencies; Node 24.13.0.
- `npm test -- agent-cost-model.test.ts agent-dictation-limit.test.ts src/agent/core/turn/agent-follow-up-questions.test.ts`: 3 suites / 7 tests passed. One intermediate repeat hit the unchanged dictation-limit test's 5s timeout; rerunning without changes passed. No thresholds were changed.
- After final typed-fixture/lint edits: `npm test -- agent-cost-model.test.ts`: exit 0, 4/4 passed.
- `npm run typecheck`: exit 0, existing advisory Effect suggestions only.
- `npm run check`: exit 0, complete package formatting/lint check passed (350 files).
- `npm run build`: exit 0; HTTP and task-worker bundles built after the final source edits.
- `npm test -- --maxWorkers=2`: exit 0, 71 suites passed / 3 skipped; 386 tests passed / 22 skipped, 78.73 seconds. The three database-dependent suites (gateway, HTTP entry, HTTP isolation) skip when AGENT_TEST_DATABASE_URL is absent. No paid evals ran.

### Frontend

- `npm ci --no-audit --no-fund`: success, independent worktree install; existing package requests Node 20 while host is Node 24.
- `npm test -- --watch=false --browsers=ChromeHeadless --karma-config=karma.ai-costs.cjs --ts-config=tsconfig.ai-costs.spec.json --include=src/app/pages/admin-panel/admin-ai-costs.component.spec.ts`: exit 0, 6/6 passed, dedicated port 9892.
- `$env:NODE_OPTIONS='--max-old-space-size=6144'; npm run build -- --configuration production`: exit 0 on final dashboard revision. Existing warnings reference unchanged styles/components, CommonJS dependencies and the initial-bundle warning budget (3.17 MB vs 2 MB); no warning was classified as a reproduced base failure because no baseline build was necessary for this passing check.
- An earlier sandbox build could not write output; escalated worktree-only builds succeeded. One earlier frontend build exited without useful diagnostics; the subsequent fully logged builds passed, including the final revision.

### Scope/limits

- No live DB/app bootstrap, schema application, paid AI calls or production changes. BOI public CSV sample was fetched read-only to verify the response schema.
- Docker CLI is installed, but its Linux engine is unavailable. Migration/SQL queries and historical import have NOT been executed against MySQL; mocks are not presented as database integration evidence.
- No end-to-end live-provider reconciliation or visual browser session was run. The admin template was compiled by the production build.
- Price and invoice data entry uses authenticated admin APIs; no dedicated editor was added. Chat correlation is per conversation, not a recording-to-answer chain. Historical records are explicitly partial.
- Final diff/secret exclusions reviewed. backend/.env is copied and confirmed ignored; no environment values printed or committed. Other optional source env files were absent.
- Main remained f3eca62f099465a1814ed4bbc0936ff2cffc3bb5 at final check. Feature worktree retained, no main integration or push.

## Activation

See ../../features/ai-cost-analytics.md. Schema is PREPARED ONLY. Apply/rehearse on an isolated reviewed MySQL environment, configure explicit environment and sourced prices, then enable tracking. Source-side missing usage must remain visible rather than inferred free. Real integration/production activation is outside this local implementation delivery.
