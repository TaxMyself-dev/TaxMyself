# Mobile home and open banking invitation

Branch `codex/mobile-home` from local main `a233e15b4b1254cb80c1a3fa665dc7f7495ac58b`.

- Keep the existing navigation and account permissions. On phones the drawer offers onboarding resume, the ellipsis opens secondary actions and the expense menu includes document upload.
- Show the full potential, documented portion and remaining estimate together. VAT follows the selected business. Keep the expense summary, completion filter, compact accountant export, classification progress and separate list filters reachable.
- Reuse the bank connection flow. The invitation and read-only explanation change at all widths. Keep the existing setup steps.
- No backend, schema or tax rule changes. Local branch only.

## Verification

Node 20.20.2, Chrome Headless 158, synthetic fixtures. Commands from frontend. The temporary Karma wrapper loads karma.conf.js and sets basePath to the working directory and port to KT_PORT or 9943. Omit --karma-config to use the standard port.

```sh
npm ci --prefer-offline --no-audit --no-fund
node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --karma-config=/tmp/mhome/karma.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts --include=src/app/pages/my-account/continuation.component.spec.ts
KT_PORT=9944 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --karma-config=/tmp/mhome/karma.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts
KT_PORT=9944 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --karma-config=/tmp/mhome/karma.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/components/topNav/topNav.component.spec.ts
./node_modules/.bin/ngc -p tsconfig.app.json --noEmit
```

- 62 home, 122 setup and 12 navigation specs passed in separate runs. Setup and navigation checks were retained from earlier runs on unchanged components. The home run excludes temporary capture probes. A diagnostic run reported 65 successes including three capture probes before process exit 143. The clean home run exited 0.
- The full Angular compiler caught a malformed greeting conditional outside the focused tests. After correction compilation passed with NG8113 for unused InboundEmailComponent in the unchanged settings page.
- Offline Chrome rendering of isolated HomeBeta fixtures at 320 and 390 CSS pixels showed no horizontal overflow in measured sections for either VAT mode. At 1172 pixels the old and new HomeBeta template and styles rendered identical PNGs with the same shared components, fonts and synthetic data. This comparison excludes the surrounding page and full application theme.
- No signed-in account, live provider, physical device, backend suite or release build tested. Check the full account header, upload and export with a test account before release.

## Local integration

Combined ed9909b6 with origin/main a6b3e3be, including income classification. The home command above passed 63 specs on the combined code. No change to income rules, schema, authorization, external contracts or deployment by the mobile feature.

Verified main via `node frontend/scripts/start-local.js --print-config`, Angular development settings, backend PORT and process environment. Frontend 4200, backend 3000 and API http://localhost:3000/ with no main override. Existing listeners belong to a separate checkout.

Focused integration commands in addition to the home and Angular compiler commands above

```sh
# frontend
node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --karma-config=/tmp/mhome/karma.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/components/topNav/topNav.component.spec.ts
# backend
node --max-old-space-size=4096 node_modules/.bin/jest --runInBand --runTestsByPath src/reports/home-beta.spec.ts src/reports/home-beta.actions.spec.ts src/bookkeeping/catalog.service.spec.ts
```
