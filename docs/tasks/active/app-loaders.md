# Screen loading indicators

Branch `codex/app-loaders` includes the onboarding work through `a6a2fdd9` on top of `f8946707`.

Use the shared KeepinTax logo and ring for cold startup, onboarding entry, MFA enrollment initialization, referral consent, SHAAM callback, plan selection, payment status, billing recovery and open banking entry. The startup signal ends after auth and first navigation. It does not dismiss concurrent action overlays. Keep buttons, tables, dialogs, data refreshes and other in-page actions unchanged. No new navigation delays.

## Verification

From `frontend` with Node 20.20.2 and Chrome Headless 158, on the final implementation before the documentation commit:

```sh
npm ci --prefer-offline --no-audit --no-fund
./node_modules/.bin/ngc -p tsconfig.app.json --noEmit
npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.screen-loader.spec.json $(node -p "require('./tsconfig.screen-loader.spec.json').include.filter(p=>p.endsWith('.spec.ts')).map(p=>'--include='+p).join(' ')")
```

Dependencies installed with engine and deprecation warnings. Angular compilation passed with the existing NG8113 unused InboundEmailComponent warning in SettingsNewPage. All 65 focused tests passed at each of 1280×900 and 390×844, 130 successful executions. Coverage includes shared layout, startup isolation, onboarding rendering and affected page behavior. No authenticated manual walkthrough, production build or release verification. No backend, schema, deployment, security, accounting or external contract changes.
