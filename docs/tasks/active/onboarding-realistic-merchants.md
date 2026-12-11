# Realistic onboarding demo merchant names — 2026-12-07

Scope: user rejected merchant descriptions that directly disclose business/private intent in both onboarding demo datasets. Work remains codex/onboarding-setup; no onboarding-knowledge merge, main integration, push or deployment.

Acceptance: 40 realistic merchant-only labels in source and existing two DEV owners; no private/family/customer-purpose hints in runtime payment names or notes; 9 existing synthetic document suppliers/descriptions/PDF content hashes consistent with fixtures; IDs, dates, sums, currencies, account/source bindings, profiles, classification/rules and other document fields preserved. Hidden scenario intent is not initial expected classification; ambiguous merchant-only inputs should ask useful questions.

Changes: updated registration fixture labels, renamed test-only expectation export to ONBOARDING_INTENDED_USES with explicit evidence limitation, added regression assertions against purpose-leaking names and document descriptions. New guarded refresh-onboarding-demo-merchants.cjs with --plan/--apply/--verify, exact two identities and owned businesses, actual DEV and demo-capability checks, exact fixture ID set, metadata-only UPDATEs, private pre-change backup, transactional rollback and protected-state comparisons. No seed/reset or model calls.

Verification:
- npm.cmd test -- --runInBand src/demo-data/onboarding/registration.fixture.spec.ts src/demo-data/onboarding/append-payments.domain.spec.ts src/demo-data/onboarding/connection.domain.spec.ts: 44/44, 3 suites passed.
- node --check backend/scripts/refresh-onboarding-demo-merchants.cjs: passed.
- node scripts/refresh-onboarding-demo-merchants.cjs --plan: 20 labels + 3 documents for exempt, 20 labels + 6 documents for licensed; no note purpose hints, protected hashes unchanged.
- Initial read-only plan caught a userId/user_id schema mismatch; inspected actual columns and corrected SQL to user_id before writes. No data writes occurred in that failed plan.
- --apply: exit 0, updated exactly 40 merchant labels and 9 synthetic document metadata records, committed atomically; all other cache/document fields and protected state unchanged.
- --verify: exit 0, zero pending merchant/document changes for both owners, each still 20 rows; repeated PDF hashes deterministic.
- Private pre-change metadata backups and reports in ignored .test-tmp/merchant-metadata-*.json. No credentials/model input logged.
- npm.cmd run build (backend): exit 0. No frontend changes; no frontend tests rerun and no accuracy/eval claims on the revised dataset.
- Authenticated HTTP reads against running localhost:3000 for both exact demo owners: 20/20 served merchant names match fixtures for each; one served synthetic PDF per owner byte-hash matches the revised fixture. No model calls. Running watcher has updated PDF content.
- Prettier applied only to the new script and touched fixture tests/intent file after passing checks; formatting only, node --check repeated successfully. No semantic changes after verification.
