# Private treatment for a single bank transaction

- Status: `WORKER_COMPLETE`
- Branch: `codex/private-transaction-classification`
- Base commit: `b5eaf41f`
- Worktree: `C:/Users/user/.codex/worktrees/private-transaction-classification/TaxMyself`

## Business outcome

A one-time manual classification or an automatic model decision can keep a regular expense subcategory and mark the individual bank transaction private. Both tax and VAT recognition are zero. The classification remains ONE_TIME and does not create a rule. Choosing a regular classification again clears the flag.

## Acceptance criteria

- [x] Manual and model decisions preserve the subcategory with zero VAT and tax recognition.
- [x] Repeat imports and catalog refresh preserve the private decision.
- [x] Catalog data and local main are unchanged.

## Scope and constraints

The decision lives on slim_transactions. The full transaction cache mirrors it so that the bank list, duplicate provider IDs, pending catalog reconciliation and the expense approval guard use the same decision. Catalog names and IDs remain resolvable as before. Ordinary catalog refreshes preserve the private treatment. Technical and annual-only categories keep their existing routing. A previously approved expense must be unapproved through the existing flow before it can be marked private.

Schema changes live in docs/redesign/cutover.sql. Both columns default to false for existing rows. No changes to catalog data or booking accounts are required. Apply the schema before starting a backend using the new entities when synchronization is disabled.

## Handoff and verification

- Backend first pass: `npm test -- --runInBand effective-classification.spec.ts pending-classification.spec.ts category-preview.domain.spec.ts bulk-preview.domain.spec.ts auto-classification.service.spec.ts transaction-classification-permissions.spec.ts agent-classification-transaction.spec.ts`. Six suites passed. Two tests in the repeated-pull fixture failed because its mocked catalog lacked the refresh method.
- Backend focused follow-up on the final relevant inputs: `npm test -- --runInBand effective-classification.spec.ts category-preview.domain.spec.ts bulk-preview.domain.spec.ts demo-classification-reset.spec.ts`. Four suites and 41 tests passed. The passing pending-reconciliation, worker, permissions and agent-transaction tests were reused.
- `node --check scripts/lib/classification-replay-reset.cjs` passed.
- Frontend: `ngc --noEmit -p tsconfig.app.json` passed with an unrelated unused-import warning in SettingsNewPage.
- Local logs are under `.test-tmp/private-transaction-classification`. No DEV migration, live provider request, or browser smoke test was run.
