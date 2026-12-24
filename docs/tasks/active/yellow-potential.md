# My Account yellow card

- Branch `codex/yellow-potential` based on `de47d39043ad4cdd7c90a6cd836c683653d9e652`
- Scope covers the home projection, its card and the completion filter.
- Show documented and additional recognition separately, excluding unresolved matches. Verify replacement by actual evidence, overrides and exempt profiles.
- Keep the document editor and existing accounting workflow intact. No schema changes.
- Check whole-shekel display and six-digit widths in Chrome with synthetic data.
- Local feature only. Integration and publication require separate approval.

## Verification

Node 20.20.2, synthetic data. Each command runs from its respective package directory.

- Frontend, 49 passed in Chrome Headless 158. Layout widths 320, 390, 820, 1140 and 1800 CSS pixels.
  `node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts`
- Backend, 5 intake checks passed in the combined run. The other two suites stopped on a syntax error in the projection after a previous process exhausted the default heap.
  `node --max-old-space-size=4096 node_modules/.bin/jest --runInBand --runTestsByPath src/reports/home-beta.spec.ts src/reports/intake-matching.spec.ts src/reports/home-beta.actions.spec.ts`
- Backend after the projection correction, 38 passed. The intake matcher and its tests were unchanged.
  `node --max-old-space-size=4096 node_modules/.bin/jest --runInBand --runTestsByPath src/reports/home-beta.spec.ts src/reports/home-beta.actions.spec.ts`
- No live business data, physical device, release build or deployment checks.
