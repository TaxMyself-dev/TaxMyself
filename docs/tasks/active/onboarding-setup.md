# Owner onboarding setup

- Status: `LOCAL_REVIEW_CANDIDATE`
- Task manager: current onboarding chat
- Worktree: dedicated onboarding-setup checkout
- Branch: codex/onboarding-setup
- Base commit: 1f4f48c6

## Business outcome

Replace the entry questionnaire with the approved large modal: registration identity is read-only, five structured business questions, contextual connection returns, named accounts and source assignments, and explicit automation consent.

## Acceptance criteria

- [ ] Registration business name/type are displayed, never edited by onboarding.
- [ ] Activity, workplace, vehicle (and main use), materials (and details), employees are required for automatic classification; partial progress survives.
- [ ] Sources must be assigned by permanent owned source ID to an owned named account; unassigned sources are disclosed on exit and cannot be classified.
- [ ] New account creation uses the existing domain, ownership and duplicate protections.
- [ ] Bank/email connections return to their initiating context; cancel/error/pending remain recoverable.
- [ ] Large responsive modal with top step navigation and no side chat.
- [ ] Incomplete owners see the modal on a fresh authenticated session, without showing another owner's data or bypassing module access.
- [ ] Focused backend/frontend tests, production builds and task documentation.

## Scope and constraints

- No demo-user creation here: a separate prompt scopes that task to two DEV-only fixtures.
- No production writes, external OAuth contract changes, live banking or billing calls.
- Preserve canonical profile memory, its audit/history/forgetting and version protections.
- Local main and origin/main diverge (17 local / 4 remote commits at intake); baseline is the user's local main, not a merge.
- Preserve backend/journey-timings.local in primary checkout. No primary checkout edits.
- No main integration or push without Elazar's separate approvals.

## Handoff

### Approved local activation — 2026-12-02

Elazar explicitly approved both DB additions and local flow testing, excluding main integration and GitHub push.
The ignored `.local-ai-dev/apply-setup.cjs` loads only the feature environment,
requires the exact development host/database, and runs the reviewed SQL without
booting Nest. Before: neither column existed. After: profile materials TEXT NULL,
bill usageType VARCHAR(16) NOT NULL DEFAULT unknown; exact definitions verified.
No production DB access. Local frontend/backend ports are 4210/3010 via ignored
worktree config. Backend launched from existing build with DISABLE_SYNCHRONIZE,
SKIP_BOOT_SEED and DISABLE_SCHEDULED_TASKS all true. GET / returns 200/status ok;
unauthenticated GET /api/agent-setup returns 401. GET /ready intentionally returns
503 because ReadinessService is a production deployment check hardcoded to
keepintax-prod, not a development liveness probe. No readiness policy was changed.

Historical checkpoint below describes the implementation before this approval.

Migration idempotency: second completed execution reported both exact columns
before and after, unchanged. One intervening connection attempt had ECONNRESET
before inspection/SQL; a single retry completed. No data-row mutation was issued.
Authenticated manual acceptance awaits a user-selected DEV identity or user login;
credentials were not requested in chat and authentication was not bypassed.
Elazar selected manual login. The first dev-server compile was stopped after
roughly ten minutes of resource contention with another checkout's build.
The ignored start-front.cjs reuses the original launcher with sourceMap=false
only in the worktree override; tracked source and quality thresholds are unchanged.
That build completed successfully in 204088ms, hash f9f8c62ca2a69a91,
WORKTREE_READY frontend=4210 backend=3010. Browser navigation to
http://localhost:4210/agent/setup visibly reached the real existing login page
(email/password, Google sign-in, submit disabled while empty). Elazar will log in
manually in the preserved Chrome tab before authenticated flow verification.
The two local server processes remain running for that handoff.

### Authenticated local browser check — 2026-12-02

Elazar logged into an existing DEV owner with two businesses (exempt and licensed),
existing banking/mail connections, and three unassigned sources. Verified in the
real application: automatic modal opening; read-only registration; all four top
steps; connected provider states; incomplete-profile/assignment activation block;
exit warning and return to completion; reopening after reload; conditional vehicle
main-use and materials-details fields; switching businesses loads the correct
name/type/profile. Temporary conditional answers were discarded by reload and
their absence was verified. The activity field was submitted with its identical
existing text, without inventing new business facts. No consent was enabled.

Created a clearly named empty temporary account through the UI, edited its name,
and verified the saved name. Cleanup removed only that account (ID 237) after an
exact-name/type check and zero references across all four DEV tables containing
billId. Existing accounts, sources and assignments were unchanged. The assignment
picker was opened and its owned account choices verified; an existing source was
not reassigned merely for testing.

Browser findings fixed: equal masked source numbers now include source type and
the explicit primary/spouse connection holder from Source.connectionRole in row,
accessible picker label and summary; names never imply business/private purpose.
The narrow modal step buttons now wrap within their columns. Both fixes were
verified visually in the existing 449px-wide browser viewport.

Final affected checks: backend `npm test -- --runInBand --runTestsByPath
src/agent-onboarding/setup.controller.spec.ts` passed 11 tests (163.615s), including
same masked number/different connection identity. Backend `npm run build` passed,
and its rebuilt server is running on 3010 with the same safe flags. Frontend
`npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json
--include=src/app/pages/agent-setup/*.spec.ts` passed 15 tests, including actual
dialog composition. An earlier invocation exited 1 with no test summary; it is
not counted as passing. The completed retry above supplies the final evidence.
Final frontend `npm run build -- --configuration production` passed (exit 0),
initial bundle 3.24 MB, main artifact `main.34397bccb98478c3.js`. Existing budget,
CommonJS and unused settings-import warnings remain; no limits were changed.
`git diff --check` passed. Prior broad agent baseline/lint limitations recorded
below remain applicable; no agent files changed in this local-browser follow-up.

Not exercised with this existing-data account: fresh external bank/mail OAuth
and return, new meaningful profile facts, actual reassignment, complete consent
activation and transaction classification. Those require the separately scoped
fresh demo fixtures or real user answers/permissions; unit coverage is not claimed
as a live provider or complete end-to-end run. No main integration or GitHub push.

Implementation criteria above are covered by source review and automated checks;
their boxes remain open for authenticated manual acceptance after schema approval.
Final frontend production build: `npm run build -- --configuration production`
passed, hash `6fab1415354fad49`, 244180ms, initial bundle 3.24 MB.
Warnings: existing stylesheet budgets, initial bundle budget, CommonJS dependencies
and unused settings import. No budgets or lint rules were relaxed.
Backend build command was `npm run build`; agent build command was `npm run build`
in `backend/agent`. Each package used its own `npm ci` installation.
No database was opened or altered. No application servers were launched.

- Result: implementation candidate; see [feature contract](../../features/owner-onboarding-setup.md). No main integration or push. Schema proposal is not applied and shared cutover SQL is unchanged.
- Server checkpoint: `npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.domain.spec.ts src/agent-onboarding/setup.controller.spec.ts src/agent-onboarding/onboarding.domain.spec.ts src/agent-onboarding/onboarding.service.spec.ts src/agent-onboarding/onboarding-access.spec.ts src/auto-classification/auto-classification.policy.spec.ts src/auto-classification/auto-classification.service.spec.ts` — 7 suites / 101 tests passed (232.654s). `npm run build` passed.
- Frontend checkpoint: `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/*.spec.ts --include=src/app/pages/agent-onboarding/onboarding-invitation.component.spec.ts` — 23 passed, including real shared-dialog rendering. Reactive-form disabled warnings remain. The final account-submit disabled-expression adjustment followed this test run; the final production build checks that template.
- Agent: `npm run build` and `node node_modules/typescript/lib/tsc.js --noEmit` passed. `npm run check` formatting passed, then Windows App Control blocked native oxlint; native `npm run typecheck` likewise could not spawn tsc.exe. No security settings were bypassed.
- Agent full unit checkpoint: documented offline environment `AGENT_MODEL=gpt-6-luna`, `AGENT_MAX_OUTPUT_TOKENS=8192`, quota profile group offline/models gpt-6-luna/rpm 5000/tpm 2000000/ipm 50000/headroomPercent 0/tokenRule max_input_output; `node node_modules/vitest/vitest.mjs run --project unit --maxWorkers=1` — 75 files passed, 1 failed, 3 skipped; 419 tests passed, 1 failed, 22 skipped (486.78s). Failure: agent-harness-override expects `onboarding_interface` in policy. The two changed agent files were temporarily restored to exact base 1f4f48c6 and the failing harness plus stream suites rerun: same single failure (8 passed); candidate files restored byte-for-byte. This proves the specific failure exists at the agent-source baseline, not a full base-revision suite pass. Initial unconfigured runs were diagnostic only and are superseded by this configured run.
- Manual checks skipped: authenticated full flow, live provider callbacks, DB migration, production access. No demo users were created here.
- Schema approval needed: nullable materials profile column and account usageType column default unknown, as documented in the feature contract. Candidate SQL is reviewable but unapplied.
- Environment drift: copied feature backend/.env is ignored; primary backend/.env later changed. Feature environment was not overwritten. No secrets were printed.
- Environment: copied ignored local environment file without displaying secrets; source backend/.env exists.
