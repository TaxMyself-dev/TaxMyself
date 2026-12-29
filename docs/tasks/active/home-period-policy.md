# Home continuation period and expense defaults

Approved by Shmuel for local integration from codex/home-period-policy. Base 14e79ecb62f2bada297311a5f073c53dc53e1c88.
W1, shmuel-codex-home-period-2912. No demo, hold or server required.

Home scopes continuation reads, grouped drafts, submission and technical retry to displayed transaction dates. Existing clients may omit range. Business-wide submission guard and owner checks retained.
Single and bulk proposal instructions assume the working home for identified home bills, use the existing vehicle insurance category for identified policies and ask about ambiguous insurance.
No data migration, live classification, external calls to a model, schema, tax rate, approval or permissions change. Model outputs remain probabilistic. Historical transactions left intact. Local integration only. No push.

## Verification

- 66 passed. `cd backend && npm test -- --runInBand --runTestsByPath src/auto-classification/continuation.spec.ts src/classification-preview/preview.model.spec.ts src/classification-preview/bulk-preview.domain.spec.ts`
- 6 passed. `cd backend && npm test -- --runInBand --runTestsByPath src/auto-classification/auto-classification.http.spec.ts`
- 101 passed per viewport, 202 total. `cd frontend && npm test -- --watch=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/continuation.component.spec.ts --include=src/app/pages/my-account/home-beta.component.spec.ts --progress=false`
- Initial command `cd frontend && npm test -- --watch=false --browsers=ChromeHeadless --karma-config=karma.auto-classification.conf.cjs --include=src/app/pages/my-account/continuation.component.spec.ts --include=src/app/pages/my-account/home-beta.component.spec.ts --progress=false` hit unrelated umbrella spec compilation failures including Buffer, obsolete Angular async imports and renamed components. Used the existing Home configuration above.
- git diff --check passed and no Ionic additions. Focused development tests only. No live MySQL, paid evaluations or release suite.

## Local integration on 2026-12-30

Shmuel approved only 86e871b53badf0325fb9b63c1168f994c4978735 and its integration record. Annual transaction editing remains separate.
Verified main via node frontend/scripts/start-local.js --print-config, Angular serve settings, environment.ts, backend PORT and process overrides and listeners. Frontend 4200, backend 3000, API http://localhost:3000/.
Integration fast-forward preserved the exact tested revision. Reused the focused tests above. Backend npm run build and frontend NG_BUILD_MAX_WORKERS=3 npm run build -- --configuration production both passed on that revision with Angular budget and CommonJS warnings. No release or deployment.
