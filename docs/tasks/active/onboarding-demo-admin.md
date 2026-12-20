# Admin cards for onboarding demos

- Branch: codex/onboarding-demo-admin
- Base: a512ae697

Expose both fixed DEV onboarding identities through Demo data. Reuse the
existing actions and full reset. Start the owner session in a separate tab
with an admin-authorized Firebase token. Leave ordinary demo cards and
provider connections unchanged. No schema or production configuration changes.

## Verification

- Backend: node node_modules/jest/bin/jest.js --runInBand --runTestsByPath
  src/demo-data/demo-data.controller.spec.ts. 11 passed, exit 0, start
  2026-12-20 23:43:36 +02.
- Frontend: node node_modules/@angular/compiler-cli/bundles/src/bin/ngc.js
  -p tsconfig.app.json --noEmit. Exit 0, start 23:46:42 +02. Existing
  SettingsNewPage unused-import warning. Both checks ran in session 97028.
- Logs: workspace verification/onboarding-demo-admin-*-check.log.
- No browser click-through, live account mutation, or production build.
