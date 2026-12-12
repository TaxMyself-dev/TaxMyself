# Chat engine warmup on application entry

- Status: `INTEGRATED`
- Task manager: Codex, current chat
- Branch: `codex/chat-startup-import` (continuation of this chat's isolated feature)
- Base commit: `412bc0f288fe735b7bed86b51b24bf6f2f575ee0`

## Acceptance criteria

- [x] Start an authenticated engine warmup when the app shell gains the current chat eligibility.
- [x] Do not await warmup during login/navigation, open a conversation, call a model or change rollout/authorization.
- [x] Deduplicate within an eligible login; abort on context loss and bound the request.
- [x] Cover eligibility, identity races, duplicate requests, failure and existing panel behavior.
- [x] Compile focused frontend tests and complete a frontend production build.
- [x] Review for local commit; main integration, push and deployment remain pending approval.

## Scope and verification plan

Frontend service/state change, using the existing readAgentSession contract. The
app shell already constructs AiChatService. No template/style/layout changes, so
responsive geometry is unchanged. Run the new warmup service tests and existing
AI chat panel tests together with Angular compilation; build frontend once after
source fixes to verify shell wiring. Reuse passing agent evidence from 412bc0f2;
backend/agent executable inputs remain unchanged.

## Results

- `npm test -- --watch=false --browsers=ChromeHeadlessChat --karma-config=karma.ai-chat-panel.cjs --ts-config=tsconfig.ai-chat-warmup.spec.json --include=src/app/components/ai-chat/ai-chat-warmup.service.spec.ts --include=src/app/components/ai-chat/ai-chat.spec.ts`: exit 0, 20 SUCCESS on Chrome Headless 158. Six new service cases and fourteen existing panel cases; TypeScript/templates compiled. Existing panel geometry assertions ran at minimum/default/expanded/narrow sizes. The optional screenshot-recorder case returned without assertions because no recorder was attached; no screenshot capture claimed.
- The first ordinary test invocation was blocked before tests by EPERM creating frontend/.angular. The identical command passed with the required worktree cache permission. No source changes between attempts.
- `npm run build -- --configuration production`: exit 0. Warnings on unchanged imports, style/initial bundle sizes and CommonJS dependencies; initial bundle 3.63 MB, below the 5 MB error budget. No budget changes.
- `git diff --check`: passed. No tracked package, lockfile, environment, backend code or cloud configuration changes.
- Agent evidence from 412bc0f2 reused; its only subsequent edit is explanatory GUIDE text. No unrelated test suites or backend rebuilds run.

## Handoff

- Result: ready for local integration review; local feature commit containing this record.
- No schema/security/accounting/model/API contract change. The existing authenticated session read can initialize the agent identity/settings using its normal behavior; it creates no conversation and makes no model call.
- A failed warmup is silent and does not retry in a loop. A later login can warm again; opening chat always retains normal authenticated session setup. Opening immediately may still wait for unfinished server initialization.
- Live production/development behavior has not been tested or deployed. No scaling or min-instance change.
- Logs and process IDs retained privately in the chat workspace. No main integration, push or deployment performed.

## Approved local integration checkpoint

Elazar explicitly requested local main integration. Main advanced concurrently
with the action-card feature, so 98376e4e was merged into this branch as 482893af.
The combined candidate passed agent typecheck/build and 15 unique focused tests
(8 retained plus a 7-case question-flow rerun with required test model config).
Frontend coverage is 56 cases: 42 retained from the combined run and a 14-case
panel rerun after supplying new action-card signals to its prototype fixture.
Assertions are unchanged; this is targeted-rerun evidence, not one full green run.
The combined frontend production build passed (3.65 MB initial, warning only).
No backend/runtime code correction was required during integration. Local main
delivery is authorized; remote push and deployment remain unauthorized.

Local main was fast-forwarded to the verified combined candidate 735e1a3a.
Effective main configuration remains frontend 4200, backend 3000, API
http://localhost:3000/. The verified combined agent build artifacts were installed
locally by hash-matched copy, avoiding a duplicate build. No remote push or
deployment; Elazar must personally test current main before authorizing a main push.
