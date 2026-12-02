# Onboarding popup UI

- Status: WORKER_COMPLETE
- Task manager: Codex
- Worktree: C:/Users/user/Keepintax/TaxMyself-onboarding-popup
- Branch: codex/onboarding-popup
- Base commit: def9c1cc74ad1a9da84e98aab567c47c2039c098 (verified origin/main)

## Business outcome

Reproduce the inspected Hebrew Figma Make onboarding flow inside one independent
popup, separate from ordinary chat.

## Acceptance criteria

- Conversation, seven guided fields plus narrative, skips and progress live in the modal.
- Summary generation, editing, explicit save, revisit and resume stay in this flow.
- Reuse existing controls and owner/business onboarding transport and storage.
- Focused frontend/backend tests, production Angular and Nest builds, visual review.
- No main integration or remote push without Elazar's separate approval.

## Scope and constraints

Frontend onboarding presentation and a version-checked approved-summary endpoint.
No schema/accounting/production changes; unchanged owner-only permissions.
Existing environment was copied privately and verified ignored; no secrets tracked.
Independent npm installs in frontend and backend; no shared dependencies.

## Verification

Completed implementation and automated verification. See docs/features/onboarding-popup.md for the storage and
UI contract. Live model/MySQL end-to-end has not been run.

### Focused frontend checks

Command (frontend):

```powershell
npm test -- --watch=false --browsers=ChromeHeadless --include=src/app/pages/agent-onboarding/onboarding-popup.spec.ts --include=src/app/pages/agent-onboarding/onboarding.page.spec.ts --ts-config=tsconfig.onboarding-popup-spec.json
```

Final behavior run: 13 passed, zero failed, ChromeHeadless 158. This includes
modal containment, steps/skips, draft preservation, summary edit/save/reopen,
409 handling and retaining an unsaved summary while refreshing versions.
Only a trailing-whitespace cleanup followed this passing run.

### Focused backend checks

Command (backend):

```powershell
npm test -- --runInBand --runTestsByPath src/agent-onboarding/onboarding.summary.spec.ts src/agent-onboarding/onboarding.service.spec.ts
```

16 passed across two suites; zero failed. Service inputs have not changed since
that passing run. The tests use isolated database doubles, not a live database.

### Builds

Commands: frontend `npm run build -- --configuration production`; backend
`npm run build`. Initial backend build passed. Final frontend/backend results
are recorded below when complete. An earlier Angular build failed on conditional
alias syntax and was corrected; intermediate builds were cancelled while visual
fixes were consolidated. Do not count those as successful final builds.

### Visual review

Rendered the actual Angular component with isolated fixture data and existing
PrimeNG/theme/shared controls. Reviewed conversation and summary at desktop
1280x720 and mobile 390x844. Fixed RTL header direction, counter bidi order,
send-button size and mobile action overflow. Final mobile conversation and
summary fit within the modal with vertical scrolling. Temporary preview files
and its server were removed/stopped; no preview or mock adapter is committed.
The preview retained a DOM copy after Angular test teardown for screenshot review;
this is visual evidence, not an end-to-end server/model verification.

### Scope, skips and diagnostics

- No migration, accounting-table changes, production execution or entitlement changes.
- No main integration, push or deployment. Keep this feature worktree for review.
- Live MySQL/model flow and signed-in full-application end-to-end checks were not run.
- Dependencies were installed independently: frontend about six minutes, backend
  about four minutes. Frontend npm emitted its existing Node engine warning
  (package requests Node 20; this host runs Node 24.13.0).
- Fixture diagnostics initially found missing test authentication setup and an
  unmocked lifecycle request. Both were corrected without weakening assertions.
- `git diff --cached --check` passed after removing trailing whitespace.
- Documentation adds no Markdown links requiring target verification.

### Final production UI build

PASS, exit 0: `npm run build -- --configuration production` on the final UI
source. Build hash `307ccd41be0d5b29`, 2026-11-29 15:24:57 Asia/Jerusalem,
398258 ms. Initial bundle 3.17 MB (warning threshold 2 MB, error threshold 5 MB).
Other warnings concern unchanged style budgets, CommonJS dependencies and an
unused settings import. No budget/configuration thresholds were weakened.

### Final backend build and delivery

PASS, exit 0: backend `npm run build` on the final controller/service source.
Final checks reuse the 16 passing backend service tests because their inputs
were unchanged. This is a combined set of focused checks, not a repository-wide
suite or live database/model run. No passing evidence is claimed for the
cancelled/intermediate builds or temporary preview runner disconnects caused by
manual navigation during visual inspection.

Implementation, focused checks, required builds, documentation and review are
complete. Local main integration and any remote publication remain unapproved.
Feature worktree and branch are retained for review. Reopen the UI via the
existing /agent/onboarding route (optional businessNumber deep link) when running
this feature checkout with its own frontend/backend ports and ordinary login.

## 2026-11-30: chat controls and streaming indicator

The popup now reuses the existing voice controller: microphone, connecting /
recording / processing states, elapsed time, discard and finish/send controls.
Closing or changing the popup cancels capture; dictated text does not overwrite
an unrelated typed draft. Chat controls wait for a connected onboarding chat,
failed sends retain typed text, and summary send failures leave a retryable UI.
The regular Figma chat reference informed the white assistant cards, grey user
bubbles and rounded single-row composer. Its copy controls were subsequently
removed at Elazar's explicit request.

Requested refinements on November 30:

- The waiting line disappears on the first non-whitespace text in the current
  assistant reply, while streaming/busy state remains active.
- A previous assistant reply cannot hide waiting for a new user turn.
- The visible 8/8 pill and all copy controls/bindings are removed. Internal
  progress and the existing progress bar continue to drive the onboarding flow.

### Focused component verification

PASS: 20 tests, zero failures, ChromeHeadless 158. Command from frontend:

```powershell
npm test -- --watch=false --browsers=ChromeHeadless --include=src/app/pages/agent-onboarding/onboarding-popup.spec.ts --include=src/app/pages/agent-onboarding/onboarding.page.spec.ts --ts-config=tsconfig.onboarding-popup-spec.json
```

This run includes DOM button dispatch and the onboarding voice integration
regressions carried over from the preceding request, plus first streamed text,
whitespace-only chunks, subsequent turns and summary waiting-line behavior.
The reused standalone voice-controller suite is not included in this run.
No live microphone, signed-in server conversation, MySQL or model eval was run.
The production build result for this revision is recorded below when complete.
The unrelated untracked backend/journey-timings.local file is retained.

### Production verification for November 30

PASS, exit 0: frontend `npm run build -- --configuration production`.
Build hash `89f5d979a291f4fc`, 2026-11-30 09:33:46 Asia/Jerusalem,
108100 ms. Existing warnings remain in unchanged component budgets, the initial
bundle size, CommonJS dependencies and an unused settings import. No thresholds
were weakened. Backend checks were not repeated because no backend source or
schema changed. No executable changes followed the passing tests/build.

## Compact chat layout — November 30, 2026

Implemented the selected option 1: one compact header with the business selector,
scrolling conversation using the remaining dialog height, quick replies inside
that scroll area, and a single text-action row beneath the composer. Removed
the repeated headings, progress strip, role labels and footer helper copy.
The existing composer, focus and textarea styles and textarea markup are
unchanged; only the idle microphone button uses the shared yellow variant.
The custom dialog header retains its accessible labelled-by relationship.
Summary editing, approval, saved-summary reopening and voice behavior are retained.

### Focused responsive verification

PASS, exit 0: 40 tests (20 per ChromeHeadless launcher), on the final UI source
based on 97f9e217. Command from frontend:

```powershell
npm test -- --watch=false --karma-config=karma.onboarding.conf.cjs --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --include=src/app/pages/agent-onboarding/onboarding-popup.spec.ts --include=src/app/pages/agent-onboarding/onboarding.page.spec.ts --ts-config=tsconfig.onboarding-popup-spec.json
```

Actual browser content viewports were 1249x749 and 485x693 (Chrome constrained
the requested 390px window). Chat log heights were 551/701px (78.6%) and
487/645px (75.5%) of the dialog. Both pass the greater-than-two-thirds criterion,
header under 80px, no horizontal conversation overflow and visible footer bounds.
Native skip-button dispatch, yellow microphone and accessible header checks pass.
Karma reported browser shutdown timeout warnings after all 40 successes; exit 0.

Interactive screenshot review was unavailable: the browser automation timed out
on opening the preview and on surface inventory. Temporary preview fixtures were
removed. These results are DOM/layout checks, not a claim of screenshot review
or a live signed-in model/microphone end-to-end session. Backend checks were not
repeated because backend source/schema did not change. The unrelated untracked
backend/journey-timings.local is preserved. No main integration or push authorized.

### Production build for compact layout

PASS, exit 0: `npm run build -- --configuration production` from frontend.
Build hash `587880833a9fd837`, November 30, 2026 10:25:16 Asia/Jerusalem,
134305 ms. Existing warnings remain: unchanged component and initial bundle
budgets, CommonJS dependencies and the unused settings import. No thresholds
were changed. No executable changes followed the 40 passing tests and build.
`git diff --check` also passed.

## Approved popup-only local main integration — November 30, 2026

Elazar explicitly approved merging this worktree into local main and explicitly
excluded TaxMyself-onboarding-knowledge. Main base: 30ef1913. Source:
2a745b9b6aee8f4914d8b2e7a07cab30b6e6ba4f, branch codex/onboarding-popup.
Only incoming commits: 76002aad, 97f9e217, 2a745b9b. Merge completed without
textual conflicts; 12 feature files, no knowledge-branch commits. No schema
migration, production/accounting mutation, dependency or environment change.

### Effective main port verification

Before merge: `node frontend/scripts/start-local.js --print-config` reported
frontendPort=4200, backendPort=3000, apiUrl=http://localhost:3000/, main defaults.
`node backend/scripts/start-watch.js --print-config` reported backendPort=3000,
synchronize=false. Main has no ignored worktree ports override; backend .env
has PORT=3000. Read serve/start options and environment API setting. Feature
4201/3001 overrides remain local to the feature worktree and are not committed.

### Frontend component verification on integrated main

`npm test -- --watch=false --karma-config=karma.onboarding.conf.cjs --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --include=src/app/pages/agent-onboarding/onboarding-popup.spec.ts --include=src/app/pages/agent-onboarding/onboarding.page.spec.ts --ts-config=tsconfig.onboarding-popup-spec.json`: exit 0, 40 passed. Actual viewports 1249x749 and 485x693; chat ratios 78.6% and 75.5%. Karma shutdown warnings followed successes. No new live browser/model/microphone session is claimed.

### Backend focused verification on integrated main

`node node_modules/jest/bin/jest.js src/agent-onboarding/onboarding.summary.spec.ts src/agent-onboarding/onboarding.service.spec.ts --runInBand`: exit 0, 2 suites / 16 tests passed, 108.943 s. Selection covers changed summary/service contracts; no unrelated suites, model evals or live database tests repeated.

### Cleanup audit

Retain C:/Users/user/Keepintax/TaxMyself-onboarding-popup: verified source HEAD
2a745b9b and branch codex/onboarding-popup; tracked state clean but important
untracked backend/journey-timings.local remains, and backend processes 23904
(watch) and 16884 (runtime) still use this worktree. Removing it would disrupt
active service/local data. No removal, backup or storage recovery performed.
The knowledge worktree is unchanged by this integration. No main push is
permitted until Elazar personally tests the final main revision and explicitly
approves pushing that revision.

### Final builds on popup-only main integration

PASS, exit 0: backend `node node_modules/@nestjs/cli/bin/nest.js build`.
PASS, exit 0: frontend `npm run build -- --configuration production`, hash
f184bb66d7e41c2f, November 30 2026 12:34:57 Asia/Jerusalem, 133502 ms.
Existing component/initial bundle budgets, CommonJS and unused settings import
warnings remain; no thresholds changed. No executable changes after checks.
`git diff --cached --check` passed. Local merge only; manual main verification
and separate push approval are still required before any main push.
