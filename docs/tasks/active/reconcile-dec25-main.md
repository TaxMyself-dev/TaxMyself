# Reconcile local main with GitHub main

Merge b8c7c8904 and c8f947d79. Preserve the mobile dashboard from GitHub and
the local matching refresh, last-sync timestamp and no-document-required
status. The sole conflict was in the dashboard template.

Verified code tree 979329b536fbb850e3e22418c58ad3be4b378120. Effective main
launch settings were frontend 4200, backend 3000, API http://localhost:3000/.

- Frontend session 60969, reconcile-dec25-frontend.log, 45 passed, exit 0.
  From frontend: node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts
- Backend session 52298, reconcile-dec25-backend.log, 37 passed, exit 0.
  From backend: node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/reports/home-beta.spec.ts src/reports/intake-matching.spec.ts
- From repository root: ./scripts/tests/deploy-build-cache.Tests.ps1
  passed offline, exit 0, reconcile-dec25-deploy.log.

The logs include start and end times. The checks compile the affected dashboard
and reports code. No full release verification, deployment, production database
operation, or application server launch was performed.
