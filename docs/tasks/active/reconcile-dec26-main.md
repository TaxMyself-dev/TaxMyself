# December 26 local main reconciliation

Merge b404df810 and 9e301a086. Git merged all files without conflicts.
Tested source tree dde1deb3b8b5b64506694b382f85be2b060f8171.
Main config: frontend 4200, backend 3000, API http://localhost:3000/.

- Frontend session 34950, reconcile-dec26-setup.log:
  node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup.render.spec.ts
  133 passed, one render assertion against the default 428 px viewport failed, exit 1.
- Frontend session 64861, reconcile-dec26-setup-configured.log:
  node node_modules/@angular/cli/bin/ng.js test --watch=false --progress=false --ts-config=tsconfig.setup-spec.json --karma-config=karma.progressive-classification.conf.cjs --include=src/app/pages/agent-setup/setup.render.spec.ts
  Six passed across both configured viewports, exit 0. No source or assertions changed.
- Same session, reconcile-dec26-continuation.log:
  node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/continuation.component.spec.ts
  13 passed, exit 0.
- From backend, same session, reconcile-dec26-classification.log:
  node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/classification-preview/preview.domain.spec.ts
  Seven passed, exit 0.

The logs contain start and end timestamps and process identity. The targeted
checks compiled the affected code. Full release verification and live handoff
were not run. No application servers were started.
