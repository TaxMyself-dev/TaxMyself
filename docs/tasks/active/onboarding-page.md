# Standalone owner onboarding

Branch `codex/onboarding-page` based on local main `f8946707`. Local feature only.

## Acceptance and behavior

- A new eligible owner with no saved answers, approved introduction or financial connections gets a welcome screen. Starting opens the first question. The existing global host renders one full-page main landmark, with the normal workspace removed from view and keyboard navigation while setup is active. The dedicated /agent/setup entry shows a centered loading indicator.
- The step sequence follows the existing product flow. Introduce all businesses, connect and assign banking sources, review results, optionally connect mail. Provider return markers take priority over welcome and deferral. Completion and connections are still server-authoritative.
- Explicit deferral saves the profile first. Failure leaves the answers open. A deferred owner sees a dismissible reminder until resuming, while an interrupted owner resumes from persisted answers and outstanding prerequisites. This is not per-keystroke autosave. Only the started/later preference is new in owner-specific browser storage. Clearing storage or using a different browser can show welcome again if no progress was saved.
- Production eligibility, AI permissions, accounting logic, provider contracts, schema and deployment are unchanged.

## Verification

Frontend dependencies installed independently with npm ci --prefer-offline --no-audit --no-fund. Angular tests used Node 20.20.2 and Google Chrome via CHROME_BIN=/usr/bin/google-chrome.

```sh
npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup.render.spec.ts --include=src/app/pages/agent-setup/setup-host.component.spec.ts --include=src/app/pages/agent-setup/setup-return.spec.ts
```

The development default enables the wider rollout, while existing restricted-host tests assumed it was off. The tests now set and restore the flag explicitly and check both modes. Chrome desktop and mobile use synthetic owner and provider data. No live financial connection, production build, deployment or main integration.

Final executable tree passed 98/98 cases per browser (196 successes). The first runs caught a querySelector typing error, test timing for the status mock, scrollbar width differences and the rollout fixture mismatch. The final run includes failed-save recovery and manual entry retry. Angular application template compilation via `./node_modules/.bin/ngc -p tsconfig.app.json --noEmit` passed with unused-import warnings outside setup. Reviewed the rendered welcome and first form at 1440×900 and 390×844 with the app theme and synthetic data. The temporary capture harness is excluded.
