# Recurring classification rules in onboarding

Base is local main `a2fcec67`. Work is isolated in `codex/onboarding-recurring-rules`.

## Acceptance

- Exact same-account monthly business debits share one model decision whether they appear together or in separate pages of the explicit onboarding run.
- A validated match creates one SYSTEM rule through the existing protected write. Later matching debits use the rule without a model call.
- Another description, amount or account and refunds cannot inherit the new rule. An ambiguous model result leaves other rows eligible for individual decisions.
- If a rule fails to save, its dependent rows remain pending for ordinary recovery.

## Verification scope

Run the auto-classification service, real MySQL auto-classification, preview service, and transaction classification suites in the backend. The database suite targets only a disposable loopback `auto_classification_test` schema. Run the backend production build once after local verification.

## DEV handoff

The revised feature uses the existing rule schema. No frontend contract changes. Local testing does not measure end-user model latency or bank-import timing.

## Local evidence

- `npm test -- --runInBand --runTestsByPath src/auto-classification/auto-classification.service.spec.ts src/transactions/agent-classification-transaction.spec.ts src/classification-preview/preview.service.spec.ts` passed 120 tests before the cross-page worker change. The preview and transaction matcher inputs stayed unchanged afterward.
- `npm test -- --silent --runInBand --runTestsByPath src/auto-classification/auto-classification.service.spec.ts src/auto-classification/auto-classification.mysql.spec.ts` passed all 57 worker tests on the final worker code. MySQL failed in setup because the legacy fixture missed the `materials` column.
- `npm test -- --silent --runInBand --runTestsByPath src/auto-classification/auto-classification.mysql.spec.ts` passed all 12 tests on disposable MySQL 8.4 after the fixture started applying the onboarding setup migration and seeding the required profile and source data.
- `npm run build` passed on the final backend source (exit 0).

The currency correction keeps the exact amount and description constraints. A currency change alone does not split otherwise identical recurring transactions or affect rule matching.
- After removing currency, `npm test -- --silent --runInBand --runTestsByPath src/auto-classification/auto-classification.service.spec.ts src/auto-classification/auto-classification.mysql.spec.ts src/transactions/agent-classification-transaction.spec.ts` passed all 82 tests. `npm run build` passed (exit 0).
