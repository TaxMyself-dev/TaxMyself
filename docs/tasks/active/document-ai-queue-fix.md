# Document AI queue scheduling fix

- Status: LOCAL_MAIN_INTEGRATED (user approved; not pushed or deployed)
- Worktree: C:/Users/user/Keepintax/TaxMyself-document-ai-queue-fix
- Branch: codex/document-ai-queue-fix
- Base commit: dfe299f69d59d495b59210f5670f7fa376afa3c3 (verified equal to origin/main)

## Acceptance criteria

- Waiting work fills free slots preserving shared tenant fairness, token budgets and lease fencing.
- Normal admission contention acknowledges without HTTP 503 or paid submission.
- Producers and repeated/multi-replica repair coalesce notifications independently of backlog size.
- Retries, cancellation, UNKNOWN outcomes, source scope, saved completion and commit-before-dispatch remain intact.
- Run focused queue/store/worker/controller regressions and backend build; document and commit locally.

## Boundaries

No production mutation, deployment, live providers, schema change, migration of existing work, main integration or push. Separate user approval required for main integration and publishing. Independent dependencies; local environment copied ignored without printing secrets.

## Implementation and verification

Implementation: DB rows are the durable queue; task bodies are data-free wake hints. Deterministic minute/profile/scope names coalesce producer and recovery traffic. Repair uses a scoped LIMIT 1 existence check with no per-job timestamp updates. The shared round fills/refills slots for 60 seconds and drains before acknowledgement. Normal empty/full/busy admission and out-of-order legacy tasks acknowledge. Real failures retain retryable 503. Source, fairness, token reservations, leases and UNKNOWN policy remain unchanged.

Tier: backend service/controller/domain. Base is dfe299f69d59d495b59210f5670f7fa376afa3c3, clean and equal to fetched origin/main before worktree creation. No other repository changes were present or overwritten. The backend ignored .env was copied privately. landing/.env.development is tracked and byte-identical to the base; it is not part of this change.

Commands run from the feature worktree backend:

1. npm ci --ignore-scripts --no-audit --no-fund — exit 0, 1171 packages, approximately three minutes. Existing dependency deprecation warnings; no package/lock changes.
2. npm test -- --runInBand --runTestsByPath src/document-ai/document-ai-tasks.spec.ts src/document-ai/document-ai-task.controller.spec.ts — exit 0, 2 suites / 46 tests passed, 58.005 seconds. Includes 2,500 duplicate requests sharing one wake name, next-minute recovery, refill when capacity frees, cancellation, identity and genuine failures.
3. npm test -- --runInBand --runTestsByPath src/document-ai/document-ai.worker.spec.ts src/document-ai/document-ai.store.spec.ts src/document-ai/document-ai-concurrency.spec.ts src/document-ai/document-ai.capacity.spec.ts src/document-ai/document-ai-scheduler.spec.ts src/document-ai/document-ai-scheduler.store.spec.ts src/document-ai/document-ai.execution.spec.ts src/document-ai/document-ai.sources.spec.ts src/document-ai/document-ai.link.spec.ts — exit 0, 9 suites / 135 tests passed, 280.406 seconds. Expected synthetic UNKNOWN/abort logs; no live provider or database.
4. npm run build — exit 0 on implemented code; final-source confirmation pending below.
5. node node_modules/eslint/bin/eslint.js src/document-ai/document-ai-task.controller.ts src/document-ai/document-ai-tasks.service.ts src/document-ai/document-ai.store.ts src/document-ai/document-ai.worker.ts src/document-ai/document-ai-task.controller.spec.ts src/document-ai/document-ai-tasks.spec.ts — final exit 0, no errors; one existing unused AnalysisState import warning (confirmed present at HEAD). Initial lint identified an unused legacy argument, an existing empty test callback and formatting; these were corrected without changing behavior.
6. git diff --check — exit 0. Local Markdown-link validation on the changed documents — exit 0 (one filesystem link). No repository link-check runner was found.

A redundant direct controller diagnostic also passed 10 tests; it is not counted as additional unique coverage. Final focused rerun after stabilizing the minute-bucket test clock and lint-only changes is recorded below. The 135-test run used the same runtime behavior before the no-op compatibility-argument statement and formatting corrections; it is not represented as a combined final-revision run.

## Limits and rollout

No schema/IAM/provider-budget changes, real MySQL/live-provider tests, app bootstrap, frontend changes, production mutations, deployment, main integration or push. Frontend build and repository-wide Jest are outside the isolated queue boundary. No live DB tests were run, per document-ai/AGENTS.md. Existing lock/admission SQL was not changed; repair SQL retains scope, due-date, lease, expiry and saved-completion guards.

New work arriving after an acknowledged same-minute wake may wait for the existing once-per-minute repair schedule; no work is lost. The minute cadence is required. Existing legacy deliveries remain compatible but are not purged by the code. Deploy all receiving revisions before new-format wakes can be produced. Rollback requires pausing queue/repair and draining; preserve UNKNOWN work and results. Separate explicit approval is required for local main integration and production delivery.

Final focused tests: node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/document-ai/document-ai-tasks.spec.ts src/document-ai/document-ai-task.controller.spec.ts --json --outputFile=queue-focused-final.json — exit 0, 2 suites / 46 tests passed in 94.328 seconds on the final executable source. Together with the unchanged-behavior regression run: 181 unique passing tests across 11 suites; not a single combined full-suite run.
Final-source build confirmation: npm run build — exit 0; subsequent git diff --check — exit 0.
Local commit: the feature commit containing this record; no merge or push.

## Follow-up: fairness verification requested by Elazar

Runtime revision: 53b009136bb4ba12bcb424b57a0d4649ccb82314. The follow-up changes only regression tests and this record; no production code, configuration, quotas or schema changed.

### Fairness

Added integrated regressions using real DocumentAiWorker and DocumentAiStore logic over serialized mock transactions, with offline provider/executor fixtures. Two workers receive eight concurrent wake deliveries. A client with ten jobs competes with two clients with one job each: first three preparations rotate through all three clients rather than draining the large client first. A separate real-store test persists interactive/background 3:1 selection across alternating store instances. Another fills four slots from one client, introduces a second client while full, then verifies it receives the next free admission.

### Duplicate deliveries and paid boundaries

All twelve jobs complete with exactly one attempt and twelve mocked provider calls under concurrent wake delivery. Replayed wakes after completion admit zero jobs and make no further calls. Existing 2,500-request coalescing, generation/lease fences, shared global capacity, saved completion reuse, ambiguous paid outcome and save-failure regressions also passed.

### HTTP outcomes

Empty/full/busy wakes and legacy out-of-order deliveries acknowledge normally. The targeted suite still checks that a genuine database failure throws ServiceUnavailableException while ordinary admission has no unnecessary 503. These are offline controller/worker tests, not a live HTTP/cloud validation.

### Commands and results

- From backend: node node_modules/prettier/bin-prettier.js --write src/document-ai/document-ai-concurrency.spec.ts — exit 0.
- From backend: node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/document-ai/document-ai-concurrency.spec.ts src/document-ai/document-ai.capacity.spec.ts src/document-ai/document-ai-tasks.spec.ts src/document-ai/document-ai-task.controller.spec.ts src/document-ai/document-ai.worker.spec.ts --json --outputFile=queue-fairness-verification.json — exit 0; 5 suites, 96 tests passed; 144.489 seconds. Expected synthetic enqueue-failure/UNKNOWN warnings only.
- From backend: node node_modules/eslint/bin/eslint.js src/document-ai/document-ai-concurrency.spec.ts — exit 0, no errors or warnings. Final git diff --check and staged review passed.
- Backend build evidence from runtime revision 53b00913 is reused: runtime/build inputs are unchanged; no repeat of the full build or unrelated suites was warranted.
- No live DB, provider, Cloud Tasks delivery, deployment, main integration or push. Mock transactions exercise admission logic but do not prove actual MySQL lock behavior or cloud failover.

## Approved local main integration

Elazar explicitly approved merging into local main and requested post-merge integration checks. Main was clean at 9d6a400b812389560f3a60096ba8d89b88d23847; fetched origin/main was dfe299f69d59d495b59210f5670f7fa376afa3c3. Feature worktree was clean at fee35b84. The existing local AI-cost provisional-FX change was preserved.

### Pre-merge ports and merge

- node frontend/scripts/start-local.js --print-config: frontend 4200, backend 3000, API http://localhost:3000/, main defaults.
- node backend/scripts/start-watch.js --print-config: backend 3000, synchronize disabled. backend/.env PORT=3000; no process PORT override.
- git merge --no-ff codex/document-ai-queue-fix -m "Merge document AI fair queue scheduling fix locally" — exit 0, no conflicts. Merge commit c7415140aa430e6c9816199ab5864b589896af2d. Verified feature ancestry and unchanged frontend relative to pre-merge main.

### Integration checks after merge

On the merge commit, from backend:

node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/document-ai/document-ai-tasks.spec.ts src/document-ai/document-ai-task.controller.spec.ts src/document-ai/document-ai.worker.spec.ts src/document-ai/document-ai.store.spec.ts src/document-ai/document-ai-concurrency.spec.ts src/document-ai/document-ai.capacity.spec.ts src/document-ai/document-ai-scheduler.spec.ts src/document-ai/document-ai-scheduler.store.spec.ts src/document-ai/document-ai.execution.spec.ts src/document-ai/document-ai.sources.spec.ts src/document-ai/document-ai.link.spec.ts src/email-intake/email-processing.spec.ts src/ai-costs/ai-costs.spec.ts --json --outputFile=<private-workspace>/deliverables/document-ai-queue-fix/main-integration-tests.json

Result: exit 0, all 225 tests in 13 suites passed in 174.442 seconds; zero failed tests, no snapshots. Expected synthetic fault-injection logs include email storage/lease failures, UNKNOWN outcomes, enqueue failure and cancellation; these are passing offline cases. The real worker/store fairness regressions ran with serialized mock transactions and mock providers, not live MySQL/provider/cloud calls.

npm run build — exit 0 on the same merged runtime. git show --check and git diff --check passed. Frontend build and unrelated repository suites were not rerun because integration changed backend queue behavior only; shared AI-cost integration was included. No live DB, bootstrap, real providers, production mutation or schema application.

### Required worktree cleanup

Pending final removal verification. Private backup verified at C:/Users/user/.codex/worktree-backups/document-ai-queue-fix-1796160924239, preserving backend/.env with matching SHA-256. Inventory: 63,783 ignored files, 834,422,240 logical bytes (approximately 796 MiB); all other ignored files are dependency/build caches. The branch and commits must remain preserved.

### Delivery boundary

No push or deployment. This final record changes documentation only after tests on c7415140; executable build inputs remain identical. Elazar must personally test the current local main and explicitly approve any main push under the standing gate.

### Required completed-worktree cleanup

Removed C:/Users/user/Keepintax/TaxMyself-document-ai-queue-fix using git worktree remove without force after verifying exact path, clean status, branch codex/document-ai-queue-fix, HEAD fee35b843642f87ddcb7777f6ba11ec8d91f9f36 and ancestry in local main. No active node/npm server used that path. The branch and commits were preserved.

Preserved backend/.env outside Git at C:/Users/user/.codex/worktree-backups/document-ai-queue-fix-1796160924239/backend/.env; source/backup SHA-256 equality was verified before removal, and a private manifest records the source and feature HEAD. Pre-removal inventory measured 63,783 ignored files totaling 834,422,240 logical bytes (about 796 MiB), predominantly independent dependencies/build caches. This is a file-size measurement, not a physical free-space delta. The primary main checkout was retained.

This final integration/cleanup record changes documentation only; executable main remains exactly the code tested at c7415140. No push or deployment occurred.
