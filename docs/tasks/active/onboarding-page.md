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

## One AI reminder and saved setup position

Base `1151d2f0`. Removed the independent setup banner and its dismissal key. The dashboard AI invitation uses owner-scoped setup eligibility and opens the standard setup route. The existing entry API atomically stores the current owned business, step and questionnaire section with deferral in the person profile JSON. The setup host restores this position after checking prerequisites and gives active provider callbacks priority. Previous deferrals without a saved location use the existing prerequisite logic. No schema migration, accounting or external provider changes. Owner-only access checks remain in place.

Focused verification on the final implementation before the local commit, Node 20.20.2:

Backend
```sh
npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.controller.spec.ts src/agent-onboarding/onboarding.service.spec.ts
npm run build
```

Frontend
```sh
npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.render.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-onboarding/onboarding-invitation.component.spec.ts --include=src/app/components/topNav/topNav.component.spec.ts
NG_BUILD_MAX_WORKERS=2 npm run build -- --configuration production --progress=false
```

Backend Jest passed 42/42 and Nest build passed. The initial TypeScript diagnostic led to typing the reserved metadata key separately from answer fields. The first frontend run had 12 failures across both launchers, including an initialization race and a timed-out render test overlapping the next suite. Fixed the reactive dependency and added regression coverage for completed setup and a stale completed bank callback. The final focused run passed 109/109 in each Chrome Headless viewport (1280×900 and 390×844). No timeout or test thresholds changed. Tests use mocked provider and database responses. No live accounts, live database, or release suite exercised.

Angular production build passed with CommonJS and size warnings (3.94 MB initial bundle against the 2 MB warning threshold).

## Welcome and return screens

Base `5db22432`. Preserve the original welcome for a blank introduction even if the browser previously marked it started. Use saved answers, completed introductions and the resolved step for the four return variants. Keep the saved position until the owner presses Continue. Reuse the existing provider return rules, explicit business links and owner checks. No backend, schema, accounting, security, external API or deployment changes.

Focused Angular component, template and callback checks from frontend:

```sh
npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.render.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup-return.spec.ts
```

Initial run 206 passed, two failed because the new banking transition test left its expected identity request outstanding. Added the response and verified the request is absent before Continue. Final run 104/104 in each Chrome Headless viewport (1280×900 and 390×844), 208 successful executions. Tests cover blank deferral, failed resume and retry, CTA destinations, multiple businesses, saved sections, required mail and provider callbacks. No full production build or live provider calls for this local presentation change.

Isolated visual check with a temporary Karma fixture and synthetic business data: `npm test -- --watch=false --progress=false --browsers=Capture --karma-config=karma.return-preview.local.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/return-preview.local.spec.ts`. The initial CLI port option was moved into Karma configuration. Captured all four return states at 1440×900 and 390×844. Fixed square CTA corners found during inspection, repeated the visual check successfully, and removed the temporary harness.

### Dashboard resume after deferring at banking

Base 9c07bb8b. The dashboard business hint previously forced the introduction and bypassed the saved position. It now selects the initial business and follows normal resume rules. A scoped read-only development check confirmed approval and no missing introduction fields. The previous click route and consumed position could not be verified. No account data, backend, schema, authorization or banking consent changes.

From frontend on Node 20.20.2 with CHROME_BIN=/usr/bin/google-chrome:

```sh
npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.render.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup-return.spec.ts
```

First run 206 passed, six failed because the fixture had already requested connected status before the spy was installed. Corrected the fixture to request disconnected status before testing deferral. Final desktop 106/106 and mobile 106/106 passed, including both entry routes and fallback without a saved step. No manual session on a real account or full production build. Scope was limited to Angular entry handling.

### All-step resume verification

Base 3d051683. Persist an explicit Later even after mailbox verification before Finish. Keep the original welcome for a blank questionnaire while preserving the selected section. Existing prerequisite checks and provider callbacks retain priority. No schema or server runtime changes.

Node 20.20.2, frontend with CHROME_BIN=/usr/bin/google-chrome and backend respectively:

```sh
npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.render.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup-return.spec.ts
npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.controller.spec.ts src/agent-onboarding/onboarding.service.spec.ts
git diff --check
```

Desktop 122/122 and mobile 122/122 passed. New cases click Later, recreate the Angular host with mocked saved responses and continue via either route. Covered three question groups, collapsed questions, banking, results, and mail before and after verification. Backend 42/42 passed with mocked persistence, including owner-scoped write and read of each position. The setup controller suite logged ONBOARDING_MAP_PREWARM_UNAVAILABLE. No live provider calls, real account edits, browser reload against a real backend, or release build.

## Verified local main integration, 2026-12-23

Local base 02e0fc78 includes the tracked origin/main. Integrating 88f8f51c, including the screen loader work. Pre-merge check with node frontend/scripts/start-local.js --print-config, Angular serve/start settings, environment.ts, backend local PORT and process overrides confirmed 4200 / 3000 and http://localhost:3000/. No feature port settings tracked. Preserved account consolidation and required mail. Re-evaluate the entry step after replacing stale account IDs. No schema, accounting rules, authorization, deployment or external provider contract changes. The internal entry endpoint stores positions on the authenticated owner.

Focused verification, Node 20.20.2 and Chrome Headless. Backend from backend, then frontend from frontend:

```sh
npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.controller.spec.ts src/agent-onboarding/onboarding.service.spec.ts
npm run build
npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.render.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup-return.spec.ts --include=src/app/pages/agent-setup/setup-host.component.spec.ts --include=src/app/pages/agent-onboarding/onboarding-invitation.component.spec.ts --include=src/app/components/topNav/topNav.component.spec.ts
npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.screen-loader.spec.json $(node -p "require('./tsconfig.screen-loader.spec.json').include.filter(p=>p.endsWith('.spec.ts')).map(p=>'--include='+p).join(' ')")
NG_BUILD_MAX_WORKERS=2 npm run build -- --configuration production --progress=false
git diff --cached --check
```

Initial combined tree d8696667 had 296 passing and two failures on the new account reconciliation assertion. Backend 47/47, Nest build and screen loader checks 65/65 per viewport passed with unchanged backend and loader inputs. Final tree 9b37f923 before this note passed the affected setup, navigation and invitation checks 149/149 on each viewport, including the repeated render coverage. Angular production build passed with warnings including CommonJS and initial bundle size 3.95 MB vs 2 MB warning budget. No remote push, live provider verification or release suite. Feature checkout still serving port 4202 at review.
