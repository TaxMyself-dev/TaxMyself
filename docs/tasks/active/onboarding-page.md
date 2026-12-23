# Standalone owner onboarding

Branch `codex/onboarding-page` based on local main `f8946707`. Local feature only.

## Acceptance and behavior

- A new eligible owner with no saved answers, approved introduction or financial connections gets a welcome screen. Starting opens the first question. The existing global host renders one full-page main landmark, with the normal workspace removed from view and keyboard navigation while setup is active. The dedicated /agent/setup entry shows a centered loading indicator.
- The step sequence follows the existing product flow. Introduce all businesses, connect and assign banking sources, review results, connect a required mailbox. Provider return markers take priority over welcome and deferral. Completion and connections are still server-authoritative.
- Explicit deferral saves the profile first. Failure leaves the answers open. A deferred owner sees a dismissible reminder until resuming, while an interrupted owner resumes from persisted answers and outstanding prerequisites. This is not per-keystroke autosave. Only the welcome hint uses owner-specific browser storage. The server stores explicit deferral. Clearing storage or using a different browser can show welcome again if no progress was saved.
- Production eligibility, AI permissions, accounting logic, provider contracts, schema and deployment are unchanged.

## Verification

Frontend dependencies installed independently with npm ci --prefer-offline --no-audit --no-fund. Angular tests used Node 20.20.2 and Google Chrome via CHROME_BIN=/usr/bin/google-chrome.

```sh
npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup.render.spec.ts --include=src/app/pages/agent-setup/setup-host.component.spec.ts --include=src/app/pages/agent-setup/setup-return.spec.ts
```

The development default enables the wider rollout, while existing restricted-host tests assumed it was off. The tests now set and restore the flag explicitly and check both modes. Chrome desktop and mobile use synthetic owner and provider data. No live financial connection, production build, deployment or main integration.

The initial full-page revision passed 98/98 cases per browser (196 successes). The first runs caught a querySelector typing error, test timing for the status mock, scrollbar width differences and the rollout fixture mismatch. The final run includes failed-save recovery and manual entry retry. Angular application template compilation via `./node_modules/.bin/ngc -p tsconfig.app.json --noEmit` passed with unused-import warnings outside setup. Reviewed the rendered welcome and first form at 1440×900 and 390×844 with the app theme and synthetic data. The temporary capture harness is excluded.


## Account deferral and required mailbox follow-up

Base fce6b656. Keep standalone setup and top navigation. Hide the workspace while loading prerequisites, resume at mail when only that step is missing and require one verified Gmail or Outlook mailbox. Explicit deferral survives switching browsers. Save failures keep the form visible. No migration, real account writes during verification, authorization change, external provider change or change to classification rules.

The frontend command above passed 107 tests per desktop/mobile configuration before the final shell CSS selector adjustment. The focused render test exercises the updated selector with an app-root and workspace during loading, setup and release. The backend tests include a corrected baseline call to the existing static eraseAll method and an assertion that reset clears the new deferral state.

```sh
# backend
npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.controller.spec.ts src/agent-onboarding/onboarding.service.spec.ts
# frontend
npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.render.spec.ts
```

Backend passed 42/42. Local server checks returned 200 on the API root and /my-account with HTML Accept, 401 on an unauthenticated entry POST. Chrome and Jest tests use synthetic data. No sign-in with two real devices, OAuth authorization, deployment, release build or main integration was performed.

Final focused render check passed 2/2 (one desktop and one mobile).

## Top navigation markers

Based on cc32b724. Reused the sidebar's 29px fixed markers and original step-done.svg at natural size, with no second background behind the artwork. Active and pending colors match the sidebar from f8946707. The top navigation wraps to its own row below 1060px to leave room for the brand and exit action.

The focused setup.render.spec.ts command above passed in both Chrome launchers (2/2), checking dimensions of every marker and the completed asset, colors and horizontal fit. Inspected the isolated navigation at 390, 740 and 1280px. Presentation only.

## Mail step alignment

Base 90af721e. Centered the existing mail headings, copy, business picker and provider actions in a responsive column capped at 680px. Preserved account row alignment, secondary document channels, navigation and all connection logic. Presentation only.

From frontend, ran `npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.render.spec.ts`. The first compilation found a duplicate test variable. Renamed it and verified the final code in Chrome Headless at 1280×900 and 390×844 (2/2 passed). The render test measures the content, picker and combined button bounds against the screen center and checks text alignment and horizontal fit.
