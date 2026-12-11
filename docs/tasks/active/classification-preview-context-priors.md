# Contextual purpose preview and business/home demo accounts — 2026-12-07

User authorized contextual proposals using account inclination and clarification only when material, plus business/home methods in both demos, without actual classification changes. Work solely in codex/onboarding-setup; no onboarding-knowledge integration/main/push/deploy.

Acceptance: consumer mismatch may outweigh business account; professional relevance may outweigh home; materially supported ambiguity still asks; reasons distinguish inference/facts and cite supplied text without invented purchases; exact quote/owner/AI/stale/read-only guards unchanged. Both demos expose business and home sources, preserve source/transaction identity wherever unchanged, and preserve all classifications, amounts, dates, merchant names, documents and profiles. No schema change.

Implementation: ordered general reasoning policy, no named merchant lookup/rules. Existing declared usageType business/home/mixed is the prior; names are not priors. No strict purpose-proof requirement; existing quote validator unchanged. Added UI explanation. Tamar new synthetic home credit card 9412/home Bill, business sources retained; Amit existing home Bill usage home and separate mixed Bill. Explicit account-scenario fixture and guarded configure-onboarding-demo-accounts.cjs --plan/--apply/--verify; full fixed demo authority/business/actual DB fence, transactional private before-state backup, exact 20 payment IDs, association/cache/sync consistency, synthetic verified selection updated for added card, protected-state hashes and idempotency. No automatic hook.

## Tests and builds
- npm.cmd test -- --runInBand src/classification-preview/preview.domain.spec.ts src/classification-preview/preview.model.spec.ts src/classification-preview/preview.service.spec.ts src/demo-data/onboarding/registration.fixture.spec.ts src/demo-data/onboarding/account-scenario.fixture.spec.ts: final consolidated first-policy run 37 passed. Earlier 36-test run overlapped test authoring; not final-revision evidence. Service test forwarding each explicit account usage uses SELECTs only and remains unchanged under final policy (model mocked).
- After final policy: npm.cmd test -- --runInBand src/classification-preview/preview.domain.spec.ts src/classification-preview/preview.model.spec.ts src/demo-data/onboarding/connection.service.spec.ts src/demo-data/onboarding/connection.domain.spec.ts src/demo-data/onboarding/registration.fixture.spec.ts src/demo-data/onboarding/account-scenario.fixture.spec.ts: 64/64, 6 suites passed, including exact current system-policy transport. Separate from prior overlapping 37-test run; do not add totals.
- npm.cmd run build (backend): exit 0 on final application code.
- npx.cmd ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.classification-preview.spec.json --include=src/app/pages/classification-preview/classification-preview.page.spec.ts: 10/10 passed (render, scroll, snapshot/owner/answer and model-click behavior). Full frontend DEV build not repeated for explanatory copy only.
- node --check backend/scripts/configure-onboarding-demo-accounts.cjs and git diff --check passed.

## DEV scenario maintenance and live reads
- Initial isolated connection resets occurred before DB changes; successful --plan inspected exact scope before mutation, no retries hidden in runtime.
- --apply exit 0: Tamar 1 new Bill, 1 synthetic card, 9 cache association changes; Amit 1 new mixed Bill, 1 Bill usage update, 2 source assignments, 11 cache associations. Synthetic per-source counts/selection reconciled. All non-association cache fields and existing non-usage Bill fields, non-binding Source fields, non-count existing sync fields, unrelated attempt content, full profiles/facts, documents, slim/classified rows preserved.
- --verify exit 0, repeated after model diagnostics: zero pending changes both owners; 20 rows each. Private backup .test-tmp/account-scenario-backup-16916.json (ignored), per-run reports .test-tmp/account-scenario-*.json.
- Authenticated local HTTP GET /api/agent-setup and /api/classification-preview both demos: 20 rows each, 3 active sources for Tamar, 5 for Amit, correct business/home/mixed contexts and counterexamples. No model calls in this HTTP check; paid model behavior below uses the real service diagnostic. No browser E2E/OAuth/import runs.

## Bounded real-model diagnostics
Model gpt-6-luna. Final policy SHA256 d5cf871c965f04abe0332be3c91ce9da565fe8c1b197f3931af5557b0bf3a9ba. No vendor-specific exceptions or validation weakening; user explicitly requested changing the earlier overly strict decision policy.

1. Initial candidate, --run --cases exempt:14,exempt:13,exempt:2: three clarifications; failed intended behavioral acceptance. Inspected resolved policy module and actual six structured profile inputs/account purposes before further instruction changes. Report preview-diagnostic-1796672615733.json.
2. Final policy, same 3 cases: country/business account private, Fattal/home private, Adobe/home business; no questions, reasons grounded as inferences. Report 1796672775549.
3. Final policy held-out cases --cases licensed:15,licensed:7,exempt:15: AnyDesk/home business, Cellcom/mixed business, KSP/Tamar home private. These are observations, not independently known true purposes; KSP and communications proposals remain reviewable estimates. Report 1796672857741.
4. --cases licensed:7 --answer-file ../.test-tmp/context-ambiguous-answer.txt: explicit separate work/home lines with unknown billed line -> clarify with a concrete question about invoice detail, not mixed or an invented purchase. Answer only transient, no profile/rule write. Report 1796672964407.

Across all 4 bounded diagnostic invocations: 10 provider calls, 7897 input + 2369 output tokens; normal quota/cost metadata only. All before/after protected application fingerprints unchanged. Final-policy evidence is 7 calls (six initial proposals plus one clarification reply); not a full 40-row accuracy benchmark, not repeated trials or a claimed 90% result. Earlier first-policy unit result is not a final-policy semantic evaluation.

All changes local to setup; no main/test integration or GitHub push/deployment. Refresh profile/transactions to discard stale snapshots/results and see updated account contexts.
