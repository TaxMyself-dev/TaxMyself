# Israeli ID validation

- Status `LOCALLY_VERIFIED`, branch `codex/israeli-id`, base `aac68718d18919e6a72868b1696281e5514d9e24`.
- Private registration requires nine ASCII digits and a valid check digit. Preserve leading zeros, never add them, reject the all-zero placeholder. Check before Firebase signup and before application writes.
- Validate supplied personal and spouse IDs, accountant-created client IDs and payer IDs. Keep optional fields optional. Company registration has no personal ID requirement. Business numbers and combined ID/company fields remain unchanged.
- No database migration, changes to existing records, accounting logic, authorization or provider integration. This checks format and checksum only. Invalid stored numbers may need correction when resubmitted.

## Development evidence

Backend (Node 24.14.0), 23 tests passed and production-source TypeScript compilation passed.

```sh
npm test -- --runInBand --runTestsByPath src/users/users.israeli-id.spec.ts src/users/users.signup-phone.spec.ts
./node_modules/.bin/tsc --noEmit -p tsconfig.build.json
node -r ts-node/register/transpile-only -r tsconfig-paths/register -e "const assert=require('node:assert/strict');const {isValidIsraeliId}=require('./src/shared/israeli-id'); const {buildSignupBody}=require('./test/helpers/test-factory'); assert(isValidIsraeliId(buildSignupBody({firebaseId:'test'}).personal.id)); console.log('signup fixture valid')"
```

Frontend (Node 20.20.2), 29 tests passed with Angular template compilation. Angular emitted a reactive-form disabled attribute warning.

```sh
npm test -- --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.israeli-id.spec.json --include=src/app/shared/israeli-id.spec.ts --include=src/app/pages/settings-new/settings-new.page.spec.ts --include=src/app/pages/settings-new/settings-new-field.component.spec.ts --include=src/app/pages/settings-new/settings-new-subscription.component.spec.ts
```

Focused development checks cover the affected components and service boundaries. No live signup, billing, database E2E, release suite or deployment. No main integration or push.
