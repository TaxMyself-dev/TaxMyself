# Password visibility in registration

- Status: WORKER_COMPLETE
- Task manager and worker: Codex
- Worktree: TaxMyself-register-password
- Branch: codex/register-password
- Base commit: e0ae491d

## Business outcome

Personal and company registration mask both password fields. Each field has its own eye button using the login icons.

## Acceptance criteria

- [x] Both fields start concealed and toggle independently without submitting or changing form values.
- [x] Confirmation validation still rejects a mismatch. Visibility resets on leaving and changing modes.
- [x] Both controls fit inside the RTL content viewport before scrolling at 320, 390 and 1366 pixels.

## Scope and constraints

Shared reactive input and registration UI only. Existing button component and signup validation retained. No account, API, schema or login changes.

## Handoff

Node 20.20.2. Frontend npm ci --offline --no-audit --no-fund. Test command from feature root:

cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.register.spec.json --include=src/app/pages/register/register.page.spec.ts

The initial 6/6 run checked hit targets after scrolling. A stricter RTL check before scrolling exposed clipping in both 320px cases (4/6 passed). Reduced horizontal padding through 375px and checked field and button bounds. Final ChromeHeadless result 6/6. Angular logged the disabled attribute warning for reactive forms. Real rendered registration page with simulated services. No live signup or physical phone test.

## Integration

Awaiting explicit approval for local main. No push.
