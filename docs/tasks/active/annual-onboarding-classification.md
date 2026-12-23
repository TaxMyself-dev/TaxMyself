# Annual-only onboarding classification

- Status: `WORKER_COMPLETE`
- Branch: `codex/annual-onboarding-classification`
- Base: `a1423f4c`

## Business outcome

Identified donations and identified pension or training-fund contributions go to annual-report review. An unspecified provident-fund contribution from a business credit card can go to annual review with its subtype still unknown. Other payment sources require a focused question when the type is unclear.

## Scope and constraints

The model receives a per-row business-credit-card flag derived from the linked source and the user's chosen account usage. The annual decision requires matching transaction evidence and a mapped annual category. The worker rechecks the source, catalog, and reporting status before saving. Annual rows use the existing annual report scope and have zero ordinary recognition. A new system catalog entry represents subtype unknown and carries no 6111 code. The normal create-only catalog seed installs that entry. Environments with the startup seed disabled need the existing catalog seed operation before the generic choice becomes available.

Annual candidates appear in onboarding and on the annual report for the matching owner, business, and tax year. The document and approval workflow remains the basis for confirming report entries.

## Verification

- `npm test -- --runInBand bulk-preview.domain.spec.ts category-preview.domain.spec.ts preview.service.spec.ts auto-classification.service.spec.ts pending-classification.spec.ts annual-report.service.spec.ts effective-classification.spec.ts` passed 170 tests across seven suites. The path matcher also included `understanding-preview.service.spec.ts`. The annual-report suite exposed a missing candidate list in the finish response.
- `npm test -- --runInBand --runTestsByPath src/annual-report/annual-report.service.spec.ts src/bookkeeping/catalog-seed.service.spec.ts` passed all 16 tests after the response fix.
- `ngc --noEmit -p tsconfig.app.json` passed with an unrelated unused-import warning in `SettingsNewPage`.
- Local logs are in `.test-tmp/annual-onboarding`. Tests exercised the recorded cases using fixtures. No live provider call, DEV data changes, deployment, or browser smoke test was run.
