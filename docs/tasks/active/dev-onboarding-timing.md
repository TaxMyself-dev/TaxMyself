# DEV onboarding timing experiment

- Status: WORKER_COMPLETE (code); implementation in codex/dev-onboarding-timing.
- Base: c88953f5bf4a992c60697782c480eb22d2a4a02a; main clean when branched.
- Checkout: C:/Users/user/Keepintax/TaxMyself-dev-onboarding-timing.
- Acceptance: explicit DEV-only fixed-start recent pull, bounded actual classifications, no annual backfill, separate wall/first-result timings, owner-safe reset SQL supplied but not run.
- User clarified no UID allowlist. Existing AI/admin-or-demo rollout, source ownership, bank access, confirmation and accounting write guards remain.
- No new schema. Numeric local private journal; restart/refresh support; out-of-window provider data cannot enter the persistence pipeline.
- SQL scope is onboarding/banking only; stops on protected accounting/issued/confirmed history, reports retained mail/documents. Full fiscal account purge cannot be validated while actual DEV connection fails ECONNRESET; do not claim this is a full account wipe.
- Dependencies installed independently in backend/frontend. Copied private backend/.env from main, verified ignored; no other source local environment files were present. Private4201/3001 ports and provider return configured; no existing environment overwritten.
- Initial build passed and 60 tests/4 suites passed before final refinements.
- Expanded integration run: 99 tests/6 suites passed in360.177s, covering Feezback reliability, auto classification, preview, setup and policy. Metrics/controller refinements made during that run require the targeted final rerun recorded separately; not represented as a full final-revision run.
- Intermediate parallel Nest/Angular builds were deliberately stopped after further source refinements and memory pressure; these are not passing evidence.
- Final verification evidence is appended after the running checks complete.
- No actual bank calls, real classification or DB mutations executed. No merge or push authorized.

## Reviewed verification evidence

- Six-suite integration snapshot: 99/99 passed, then targeted reruns for later changes. It is not a full-suite claim on one final revision.
- Controller/metrics follow-up: 21/21 passed. A test-only intermediate clock edit caused TS2304 in a prematurely launched policy rerun; corrected source and reran that suite successfully (8/8,84.503s).
- Final scheduler/policy rerun: 31/31 across2 suites passed,88.553s; excludes unrelated owner preferences from this opt-in worker so they cannot starve the measured run. Feezback/date-filter logic has not changed since its passing integration snapshot.
- UI: first browser launch timed out before tests. Private harness extended browser connection/activity timeouts only. Corrected launch ran59 specs:58 passed, renderer failed on partial metric state. Optional counts/samples access fixed the actual defect; only the affected renderer was rerun and passed1/1. This combined evidence is58 unchanged passes plus the fixed renderer, not a full59-test rerun on the final revision. No test criteria or expected behavior weakened.
- SQL safety contract: node --test backend/scripts/dev-reset-onboarding.test.cjs passed2/2. These are static guard/scope assertions, NOT actual MySQL execution. node --check backend/scripts/reset-dev-onboarding-timing.cjs passed.
- First-year/history completion intentionally absent. Actual Feezback, live model performance and reset SQL remain unexecuted because this task implements the experiment and provides the operator SQL; direct DB read attempts returned ECONNRESET twice.
- Configuration-only probe confirmed DEV enabled, keepintax-dev, NODE_ENV development, window2026-11-01..2026-12-09, frontend4201/backend3001, synchronization disabled. Provider return URL points to4201 in the new ignored env. Backend measurement directory is explicitly ignored.
- Numeric local journals are hydrated into the single-process scheduler when admitted/pulled or read by the authenticated user; after restarting the backend, reopen the owner's onboarding page to resume observation/processing. Do not run older DEV workers concurrently for that owner.
- Main and remote untouched; feature worktree retained for manual testing. No public files contain the personal UID: personalized operator SQL is outside Git in the chat workspace.

## Delivery checkpoint

- Code status: WORKER_COMPLETE, ready for local manual DEV experiment; live DB/full-account reset remains explicitly unverified/blocked by connectivity.
- Final ordinary-mode preservation: 23/23 auto-classification tests passed,64.781s, after retaining the original non-experiment result-count query. Followed by npm run build in the same command: exit0; backend-build-delivery.log. No executable edits after this checkpoint.
- Final frontend npm run build -- --configuration production: exit0, hash80732455ee6baa9a,412225ms. Existing bundle/style/CommonJS warnings, initial bundle3.33MB vs warning2MB; no budgets changed. UI evidence remains58 unchanged passes plus corrected renderer1/1, not a full59-test final rerun.
- Git diff whitespace check passed. Explicit staging excludes private env, numeric journal, credentials, node_modules, build artifacts and personalized SQL.
- No actual server was started, no provider/model run or DELETE performed, no main integration, push or deployment. New branch is retained for the user's real run after backup/reset review.
