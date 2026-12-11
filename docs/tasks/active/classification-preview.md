# Demo classification preview — 2026-12-05

## Scope / plan

User authorized a read-only UI experiment for proposed transaction purposes based on saved business profile/story, explanations, and clarification replies, tested with the two existing onboarding demo users. Dedicated codex/classification-preview worktree starts at verified local main cdff6b3f63066e4ec19920848a1fb34c316a1bbd. Refreshed origin/main remains an ancestor. No new main integration/push/deployment approval is inferred.

Acceptance: owner + AI + registered DEV-demo isolation; actual saved profile/transaction/account context; no canonical profile initialization, classification/rule/expense writes, imports, resets, or consent activation; exact grounded explanations; questions/replies for unclear use; stale/unauthorized output rejected; reproducible testing on both demos.

Highest-risk assumptions checked first: existing automatic classifier can write permanent rules (not reused); existing readMemory initializes profiles (not used); fixture labels are test-only (not passed); raw User.role is simple-array, not JSON. Isolated new SELECT-only service and narrow model task share existing quota/model/cost infrastructure, not a new chat agent or classification engine with write tools. Feature contract: docs/features/classification-preview.md.

## Setup constraints / diagnostics

Main and existing worktrees remain unchanged in Git. Local env copied once from primary, verified ignored, with demo flag and distinct ports only in ignored local configuration (backend 3001, frontend 4201, synchronize false). No secrets logged or staged; no dependency sharing.

Initial package installs failed with ENOSPC; npm.ps1 reported a misleading native exit wrapper result. Verified disk and exact ignored cache target; main frontend was not running. Removed only primary frontend/.angular/cache (15236538368 bytes reclaimed), preserving source/env/dependencies/servers. Retried independent npm.cmd ci --no-audit --no-fund successfully: backend 1171, frontend 1492 packages. Backend npm ls --all passed. No dependency manifests/locks changed.

Actual DEV identities have 8/12 transactions and saved business fields. prepare originally exposed raw-role decode mismatch, corrected to simple-array with a regression refusing REGULAR,ADMIN. A later read ECONNRESET occurred before reaching model cases (no demo summaries/provider usage); preparation was explicitly rerun, no ambiguous paid request retried. Phase markers now distinguish reads and model cases.

## Verification evidence

- Backend initial domain/service diagnostic: 12/12 passed. Transport/controller: 5/5 passed. After role correction, all 4 suites: 18/18 passed. Final additions were a private purchase-evidence guard and known-state narrative filtering; affected final suites rerun separately: preview.domain.spec.ts 6/6 and preview.service.spec.ts 8/8 passed. Model 3/controller 2 unchanged. This is mixed-run evidence, not a single final 19-case full run.
- Exact backend test command pattern: npx.cmd jest --runInBand --runTestsByPath src/classification-preview/preview.domain.spec.ts src/classification-preview/preview.service.spec.ts src/classification-preview/preview.model.spec.ts src/classification-preview/preview.controller.spec.ts. Narrow final reruns selected only the changed domain/service files.
- Frontend initial combined page + setup tests: 27 setup checks passed; 7 page checks failed due to a missing closing div in nested Angular blocks. Fixed and parsed the actual template; page 7/7 passed. Final same-owner refresh preservation and stale-409 cleanup added, final page 9/9 passed. Setup 27 unchanged. No full final 36-case run claimed.
- Exact frontend selector: npx.cmd ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.classification-preview.spec.json --include=src/app/pages/classification-preview/classification-preview.page.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts; final page-only selector used after localized page changes.
- Backend npm.cmd run build: final delivery build passed, exit 0 (.test-tmp/backend-build-delivery.log), including the final private-purpose guard and known-state narrative query. Earlier passing builds are superseded when source changed.
- Frontend npm.cmd run build (production configuration): final build passed, exit 0. Existing initial-size/style/CommonJS warnings; initial 3.31 MB vs 2 MB warning, no budgets changed. An interim build was canceled before completion for consolidated page changes.
- Eight completed paid provider calls, 6577 total tokens, on the real two DEV demo datasets. All six purpose/clarification scenarios and two explicit replies documented in the feature contract. Existing classifications/rules/accounts/source assignments/profiles/facts unchanged before/after every successful batch. Final input fingerprints and evidence revalidated for all eight outputs against final read-only snapshots. Ordinary cost/quota metadata was written through existing infrastructure.
- Baseline fixture business expectation vs clarify for generic licensed software remains explicitly flagged; no expected labels/thresholds weakened or fake accuracy claim. Both demos currently have structured answers but no optional free story; story forwarding is tested with a fixture, not claimed as a live rich-story test.
- No app servers started/stopped, no live HTTP/Firebase/browser acceptance claimed. No schema/migration, accounting-category/tax-law edits, provider connection, main integration, GitHub push, TEST or production deployment.

Private command logs and diagnostic JSON are under ignored .test-tmp. Do not commit those or local env. Backend must precede the frontend when this feature is later deployed. Owner fixture and DEV-only gates must remain authoritative.

## Twenty payments per existing demo — 2026-12-05

User explicitly requested 20 transactions for each existing owner, with business/private/unclear examples. Continued the same feature worktree from ffaf56d109db60ef9342d8546f79ffc852d6cb8a. Preserved the original 8/12 rows and the two incoming payments per owner; appended 12 exempt + 8 licensed outgoing rows. Intended test-only expense distribution is 6 business / 6 private / 6 clarification per demo, not saved classifications or a quality score. The earlier generic-software ambiguity remains flagged; no original expectation was weakened.

Changed the static waiting fixtures and extended test-only expectations to 20, leaving original 3/6 document fixtures unchanged. Added a pure missing-ID planner and a separate explicit DEV maintenance script, never imported by the read-only preview. The script checks configured/actual DB, persisted fixture authority and simple-array role, capability version, owned business and existing source/account ownership. A single transaction adds only missing cache rows for both users, refusing unrelated/duplicate IDs. It never updates/deletes existing rows or seeds/resets users. Protected fingerprints cover existing transactions, profiles/facts, rules, slim rows, accounts and sources; new rows must have null classification fields and confirmed/isRecognized false. No migrations, expense/journal writes, sync-state edits or provider/model calls.

Verification:
- npx.cmd jest --runInBand --runTestsByPath src/demo-data/onboarding/registration.fixture.spec.ts src/demo-data/onboarding/append-payments.domain.spec.ts src/demo-data/onboarding/connection.service.spec.ts: 23/23 passed, 3 suites, exit 0.
- npm.cmd run build (backend): passed, exit 0. Frontend unchanged; no repeated UI/build suite.
- node scripts/expand-onboarding-demo-payments.cjs --plan: exempt 8 + 12 missing, licensed 12 + 8 missing, no writes.
- --apply: committed additions, both owners now 20; original transactions and protected state hashes unchanged.
- --verify: both 20, zero missing/inserted; each 18 outgoing + 2 incoming (enforced by verifier). Raw DB subcategory field uses sub_category_id, not the entity property name.
- node scripts/diagnose-classification-preview.cjs --prepare: actual preview returned 20 rows and zero unassigned for each demo; application state unchanged, 0 model calls/usage events. Diagnostic case selector now accepts 1–20, still max 3 cases per invocation.
- git diff --check passed. No app startup/shutdown, main integration, GitHub push or cloud deployment. Actual data additions were only to the two registered keepintax-dev fixtures as explicitly authorized.
