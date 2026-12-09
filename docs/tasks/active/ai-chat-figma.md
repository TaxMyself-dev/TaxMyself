# AI chat Figma panel

- Status: `READY_FOR_INTEGRATION_APPROVAL`
- Task manager: Codex
- Worktree: C:/Users/user/Keepintax/TaxMyself-ai-chat-figma
- Branch: codex/ai-chat-figma
- Base commit: ad0efa33 (fetched origin/main; local main at setup was 88f1e8af)

## Acceptance criteria

- Top navigation opens the existing chat in a 421px right panel.
- X closes it; the arrow toggles full content width below navigation.
- Switching sizes and closing/reopening preserves conversation and draft.
- Match Figma 3174:82887 and 3183:69459; use original local SVG assets and Simpler.
- Preserve rollout, identity boundaries, onboarding, streaming, voice and approvals.
- Narrow layouts use full content width without horizontal overflow.

## Scope and verification

Frontend component behavior and shell state only; no backend, schema, security policy,
accounting or external API changes. Existing admin/demo AI visibility remains binding.
Run isolated panel, navigation and chat startup tests, production build and visual checks.
No main integration or push without the user's separate approval.

## Final verification (2026-12-09)

All application changes were verified together after the final CSS refinements.
No executable files changed after the successful production build and final tests.
The delivering local commit identifies that revision; main was not integrated or pushed.

### Production build

Command from frontend (NG_BUILD_MAX_WORKERS=2):

    npm run build -- --configuration production

Result: exit 0; build hash fda2fa026438a196; 510083ms; initial bundle 3.60MB.
Warnings: initial bundle exceeds the 2MB warning budget (below the unchanged 5MB
error budget); ten component styles exceed 6kB warning budgets, including the
changed dev-agent stylesheet at 7.72kB (below the unchanged 16kB error budget).
Other reported warnings: unused InboundEmailComponent import in SettingsNewPage;
CommonJS optimization warnings for @vercel/oidc, lodash and exceljs. No budget or
assertion threshold was relaxed. This was a frontend-only task; no backend build
or broad unrelated feature suite was required or run.

### Focused tests

Persistent suite command from frontend (NG_BUILD_MAX_WORKERS=2):

    npx ng test --watch=false --browsers=ChromeHeadlessChat --karma-config=karma.ai-chat-panel.cjs --ts-config=tsconfig.ai-chat-panel.spec.json --include=src/app/components/ai-chat/ai-chat.spec.ts --include=src/app/components/topNav/topNav.component.spec.ts --include=src/app/components/button/button.component.spec.ts --include=src/app/pages/dev-agent/dev-agent-startup.spec.ts --include=src/app/pages/ai/ai-menu.spec.ts

The suite contains 27 tests: panel state/identity and navigation, shared button
accessibility and submit behavior, existing chat startup/onboarding behavior,
and existing admin/demo AI menu rollout. A prior isolated run passed 27/27.

Final run on the same executable sources as the production build: the command
above used temporary tsconfig.ai-chat-visual.local.json and additionally
--include=src/ai-chat-visual.local.spec.ts. That temporary fixture used the real
top navigation, panel, chat and application shell styles with a mocked session.
It exposed a bounded CDP capture callback; the local capture command was
node capture-ai-chat.cjs from the task's scratch workspace. Result: 28/28 passed,
exit 0, Chrome Headless 158; this is the 27 persistent tests plus one visual
fixture test, not 28 separate visual cases. The temporary fixture/config were
removed after verification and are not part of the product or normal test suite.
Chrome reported delayed shutdown/SIGKILL warnings after successful execution.

### Visual and asset checks

Five final captures and geometry assertions passed: desktop side and expanded
(1440x822), mobile side and expanded (390x844), and short mobile (390x500).
The desktop panel is 421px; expanded width is 1440px; both mobile modes are
390px. Composer height is 61px and its bottom remains inside every viewport.
No horizontal document overflow occurred. Original local SVG assets are nonempty
and load successfully. Effective dimensions: hero 115x115, trigger 18x18,
send 13.5x12, microphone 24x24, navigation button 110x28. Computed icon/button
font family is Simpler and weight is 400. Screenshots were manually inspected.
Capture images and geometry.json are retained outside Git in the scratch
workspace's ai-chat-figma-evidence directory.

The existing navigation is 62px high versus 61px in the reference; its existing
structure and the underlying dashboard were outside this chat-only redesign.
No live model request or authenticated backend write was performed; UI sessions
were mocked, while existing transport and approval methods were reused.

### Diagnostic history and limits

- Initial runner selection tried to load unrelated specs outside the narrow
  tsconfig; explicit --include selectors corrected the runner contract.
- A typed ElementRef query error was corrected. The early build was stopped
  and is not reported as passing.
- An intermediate 27-test run had 22 passes and 5 fixture failures (duplicate
  TestBed setup and missing scoped Firebase provider); fixture setup was fixed.
- Earlier visual inspection found inherited disabled styling, line-box spacing
  and navigation-label wrapping; all were corrected before the final build.
- A combined run during the build lost Chrome's connection before tests began;
  it is an environment failure, not passing evidence. The final sequential run
  after the build passed all 28 tests and all five capture assertions.
- No known baseline test failure is claimed; the unrelated repository suite was
  not executed. npm ci installed 1492 packages independently in this worktree;
  it warned that Node 24.13.0/npm 11.6.2 differs from the package's Node ^20.11.1
  engine and emitted dependency deprecation warnings. Installation exited 0.

## Delivery boundaries

- Component/state/shared-button accessibility tier; representative consumers tested.
- Schema / production / security policy / accounting / external contract impact: none.
- backend/.env copied identically from the primary checkout and verified ignored;
  no secrets, dependency folders, build output, caches or capture fixtures committed.
- Feature worktree retained for review. Local main integration requires Elazar's
  separate explicit approval; main push additionally requires his personal test
  of the integrated main revision and explicit push approval. No integration,
  push or deployment was performed by this task.

Final primary-checkout observation: main independently advanced to c88953f5 during this task and was clean when inspected. This task did not integrate its feature changes into that checkout. Future approved integration must preserve the then-current main revision.
