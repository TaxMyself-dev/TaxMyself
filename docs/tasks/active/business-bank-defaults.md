# Business bank defaults

- Status: INTEGRATED_LOCAL_AWAITING_MANUAL_MAIN_TEST
- Worktree: C:/Users/user/Keepintax/TaxMyself-business-bank-defaults
- Branch: codex/business-bank-defaults
- Base commit: c46490a7
- Owner: current task; no delegation.

## Acceptance criteria
- Business-owned defaults automatically populate supported new document forms.
- First-time/changed bank details ask permanent vs document-only vs return to edit before issuance.
- Show saved/current values and highlight changes; mobile layout is one column.
- No prompt for unchanged/empty initial details or previews; drafts retain their own snapshot.
- Settings My Businesses exposes payment details using the existing business editor.
- Preserve existing authorization and immutable issued-document snapshots.
- Schema and SQL preparation explicitly approved by Elazar in chat 2026-11-25.
- No DB application, production access, main integration or push authorized.

## Verification
Backend focused tests: 38 passed / 4 suites, Nest build passed.
Frontend focused tests: 65 initial + 6 affected-suite follow-up (68 unique cases); production build passed (hash 2969da705b47ee26).
Actual Angular/PrimeNG visual fixtures checked desktop/mobile/short viewport:
no horizontal overflow; actions reachable by scrolling. No full authenticated E2E.
Exact commands, warnings, skips and impacts: ../../features/business-bank-defaults.md.
No main integration, push, database application or production access performed.
Feature commit recorded in Git history; task file intentionally does not self-embed its hash.

## Authorized DEV SQL follow-up
2026-11-25: Elazar explicitly requested SQL execution. Applied docs/features/business-bank-defaults.sql to keepintax-dev only. Verified business.transferDetails is nullable JSON; command exit 0. Main integration and push remain unapproved.

## Bank selector and preview repair
Bank selection uses the existing application select/list in both screens. 43 focused frontend tests and production build passed. DEV documents.transfer_details was absent and added after explicit approval. Configured loopback PDF renderer on 8082 was stopped; started it and verified HTTP 200 + synthetic PDF through the backend client. See ../../features/business-bank-defaults.md for exact commands, results and limits. Main/push remain unapproved.

## Download loading and bank label
Added independent original/copy loading spinners, duplicate-call guards and
retryable failure state in the existing success dialog. Removed the saved-value
bank-label suffix without changing stored values. 41 focused frontend tests and
production build passed; exact commands and scope in the feature document.
No main integration or push performed.

## Authorized local main integration — 2026-11-25

Elazar explicitly requested local main integration, warned about a parallel
merge, then identified it as deploy caching and said it appeared complete.
Read-only checks confirmed main at 254ec5ed, containing that deploy-cache change,
with a clean index/worktree. Merged current main into this feature as da0fe364
without conflicts; the main-only changes did not overlap feature files.

Required main configuration verified: frontend/scripts/start-local.js
--print-config reports frontendPort=4200, backendPort=3000 and
apiUrl=http://localhost:3000/ with main defaults. main backend/.env PORT is 3000;
Angular serve configurations have no overriding port; no process PORT override
was set in the integration shell. Existing development servers currently run
from the feature checkout on those ports, not from main.

Selected component/state + backend-service tier verification on da0fe364:
- Backend focused command documented in the feature guide: 4 suites / 38 passed,
  exit 0; npm run build passed, exit 0.
- Frontend download/transfer command documented in the feature guide: 41 passed,
  exit 0. Chrome launcher emitted cleanup warnings after success.
- Frontend request/settings command: npm test -- --watch=false
  --browsers=ChromeHeadless --ts-config=tsconfig.business-bank.spec.json
  --include=src/app/pages/doc-create/doc-create-request.spec.ts
  --include=src/app/pages/settings-new/business-bank-settings.spec.ts
  --progress=false — 33 passed, exit 0. These 33 and the 41 above are disjoint,
  not a single 74-case run.
- npm run build -- --configuration production passed, exit 0; existing
  budget/CommonJS/unused-import warnings remain.
- git diff --check and git show --check passed; no executable changes after
  these tests, only this integration record.

Local delivery uses a final clean-state/HEAD recheck followed by git merge
--ff-only codex/business-bank-defaults in the primary main checkout. No push:
manual testing of current main and separate push approval remain required.

Cleanup audit: retain C:/Users/user/Keepintax/TaxMyself-business-bank-defaults.
Its active Angular server (4200), Nest watch/server (3000), and local PDF renderer
(8082) still depend on it, and another active document-performance task is
inspecting the running DEV flow. Removing it would disrupt active work.
No worktree or branch deleted, no storage recovery claimed. Environment backup
and removal remain deferred until those processes/tasks no longer need it.

Local integration completed: main fast-forwarded to f3724148 after a guarded check of the prior main HEAD 254ec5ed. The deploy-cache commit remains an ancestor, and both checkouts were clean. This final documentation-only status does not change tested application inputs. No push performed.
