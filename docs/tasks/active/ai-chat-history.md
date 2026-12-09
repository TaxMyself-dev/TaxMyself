# AI chat lifecycle, titles and history

- Status: READY_FOR_REVIEW_WITH_ENVIRONMENT_LIMITATION
- Date: 2026-12-09
- Owner: Codex
- Worktree: C:/Users/user/Keepintax/TaxMyself-ai-chat-figma
- Branch: codex/ai-chat-figma
- Base: 41d25a02; continuation of the existing isolated chat feature.
- Pre-existing untracked backend/journey-timings.local is excluded and untouched.

## Acceptance

- X stops the answer on the server, then destroys the session; next open is new.
- A separate minus button minimizes, retaining chat, messages, draft and stream.
- Automatic title once after substantive successful completion; manual names win.
- Editable title in the ordinary/panel chat header and settings history.
- Owner-only history under the existing lazy Settings agent section; open,
  rename, and explicitly confirm deletion. Memories survive deletion.
- Preserve identity isolation, rollout, onboarding routing, voice, approval
  handling, drag/keyboard width changes, and the application-wide push layout.

## Implementation and scope

Reuses existing server functions, name column and ownership enforcement. No SQL
migration, model/provider change, accounting change, production data operation,
main integration, push or deployment. See [behavior and limitations](../../features/ai-module.md).

## Verification plan and evidence

Small UI diagnostic first, consolidate source corrections, then focused behavior,
geometry and screenshots in the same browser session; final production build.
Only affected failed test fixtures are rerun. No unrelated repository suite or
paid AI eval. Shared shell adaptation is unchanged from the verified base; new
geometry tests cover header/commands at 320/421/880px and expanded mode, in
addition to retained push/drag/keyboard/minimum-width tests.

Commands from frontend, with NG_BUILD_MAX_WORKERS=2:

    npx tsc --noEmit -p tsconfig.app.json
    npx ng test --watch=false --browsers=ChromeHeadlessChat --karma-config=karma.ai-chat-panel.cjs --ts-config=tsconfig.ai-chat-panel.spec.json --include=src/app/components/ai-chat/conversation-history.spec.ts
    npx ng test --watch=false --browsers=ChromeHeadlessChat --karma-config=karma.ai-chat-panel.cjs --ts-config=tsconfig.ai-chat-panel.spec.json --include=src/app/components/ai-chat/ai-chat.spec.ts --include=src/app/components/ai-chat/conversation-history.spec.ts --include=src/app/pages/dev-agent/dev-agent-startup.spec.ts --include=src/app/pages/dev-agent/dev-agent-stop.spec.ts --include=src/app/pages/dev-agent/agent-voice.spec.ts --include=src/app/pages/dev-agent/classification-card.spec.ts
    npm run build -- --configuration production

TypeScript app diagnostic passed. First UI diagnostic: 5/7 passed; two fixture
provider errors corrected. Consolidated run: 55/56 passed, one settings-history
fixture router error. Its first isolated rerun: 6/7 passed, revealing an async
fixture race; replaced a timer guess with an explicit list-request-start signal.
These are recorded failures, not full passing runs on the final revision.
Screenshots captured from the consolidated session at 320/421/880px and reviewed:
C:/Users/user/AppData/Local/Temp/keepintax-conversation-panel-{width}.png.
They show the actual Angular panel and styles inside the Karma fixture, not a
logged-in live backend session. No separate screenshot compilation.

Commands from backend/agent:

    npx vitest run --project unit tests/src/agent/chat/conversations/agent-chat-title.test.ts
    npm run build
    npm run typecheck
    node node_modules/@typescript/old/lib/tsc.js --noEmit
    npx ultracite check src/agent/chat/conversations/agent-chat-title.server.ts tests/src/agent/chat/conversations/agent-chat-title.test.ts

Final title tests: 6/6 passed; agent build passed. The configured native
typecheck executable failed to launch (spawnSync tsc.exe UNKNOWN), so the installed
TypeScript 6 JavaScript compiler was selected as the fallback; result below.
All title tests mock model/database behavior and make no paid AI calls.

Commands from backend:

    npm run build
    node scripts/check-agent-image.cjs

Final pending results are recorded below before delivery. Main integration and
push remain subject to the user's separate gates.

## Final verification results

- Final affected history spec: 7/7 PASS, runner exit 0. Combined with the
  unchanged 49 other passing tests in the consolidated run, 56 unique frontend
  cases have passing evidence. This is reused evidence plus a targeted rerun,
  not a claim that the original 56-case invocation passed on the final fixture.
- Production frontend build: PASS, hash bb8cb68914304d9c, 417134ms, initial
  bundle 3.62MB. Existing warning budgets remain unchanged; the dev-agent style
  warning is 8.22kB against the 6kB warning budget (below the 16kB error budget).
  Other warnings: existing unused InboundEmailComponent import, existing style
  budgets and CommonJS dependencies. No warning/error threshold was relaxed.
- Agent title tests: 6/6 PASS with model/database mocks. Agent bundle build PASS.
- TypeScript 6 JavaScript fallback: PASS, exit 0, no diagnostics. Native
  configured typecheck could not start. No compiler setting was weakened.
- Scoped agent formatter: PASS after formatting its two reported files with
  npx oxfmt. The follow-up changes are whitespace only; passing semantic tests
  and build evidence were retained.
- Scoped oxlint is ENVIRONMENT BLOCKED: Windows Application Control blocks
  @oxlint/binding-win32-x64-msvc/oxlint.win32-x64-msvc.node; the WASM fallback is
  absent. No policy bypass, dependency reinstall or lockfile change attempted.
- Chrome launcher reported a shutdown timeout after the passing isolated run;
  the runner subsequently exited 0. Recorded assertions are not inferred.
- Live authenticated backend/history/real AI testing was not performed; no
  production data or account was changed. Model behavior is covered offline;
  no paid eval/call was made during verification.

- Runtime agent image check: PASS, AGENT_IMAGE_LOAD_OK through the shared AgentHarnessService loader.
- Additional Nest build was started although no Nest source changed. Its completion output was lost during the interrupted tool call; no final Nest-build pass is claimed. The changed ESM package build, its strict fallback typecheck and shared-loader smoke check all passed.
- Markdown link validation for the three changed documents: 10 links PASS. git diff --check PASS.
- Final delivery retains the isolated feature worktree and existing watch server; no integration into main or push. Only documentation and agent whitespace formatting changed after semantic verification; no frontend executable source changed after the final production build.
