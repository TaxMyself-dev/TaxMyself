# Server STOP and immediate next message

- Worktree: TaxMyself-ai-chat-figma; branch: codex/ai-chat-figma.
- Base: b26d8f86abde4116318b751be0469488a95f24cd, with existing panel changes retained.
- Acceptance: STOP calls the authenticated server cancellation endpoint; a typed message sent immediately afterwards waits for its successful response before starting; failed cancellation preserves the draft; switching conversations does not redirect a pending send.
- Scope: frontend event/state behavior, using the existing server contract. No backend, database schema, accounting, authorization policy or deployment change.

## Implementation

The page disconnects the local stream, posts to api/agent/chats/:id/stop with Firebase and captured client identity headers, checks the response, and serializes the next typed send behind that request. Duplicate STOP presses share the pending operation. Failure is reported in the existing setup error area. The existing endpoint aborts the answer and clears active_stream_id and answering_until.

## Verification

- Server: npm test -- tests/src/agent/chat/turn/agent-chat-answer-stream.test.ts -t 'stop button aborts' (backend/agent): 1 passed, 4 unrelated cases skipped.
- Frontend: npx ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.agent-stop.spec.json --include=src/app/pages/dev-agent/dev-agent-stop.spec.ts (frontend): 3 passed, exit 0 (Chrome Headless 158).
- Production: npm run build -- --configuration production completed compilation but failed asset copying with EBUSY on an ionicons SVG in shared dist/app. The retry, npm run build -- --configuration production --output-path dist/agent-stop-verification, passed (exit 0), hash 6a5f60bcee8f4533, 100802ms. Warnings: initial bundle and component style budgets, unused InboundEmailComponent, and CommonJS dependencies. No thresholds changed. The build includes existing uncommitted panel work; it is not a clean-commit-only build. No executable changes to this fix followed its passing tests/build.
- Initial frontend diagnostic failed during fixture setup because contextChanged is a getter; the fixture was corrected to use matching client identity instead.
- Tests mock the HTTP boundary in the browser; the server cancellation test uses its in-memory database fixture. No live model call or production write was performed.
- Existing unrelated worktree diff-check issue: frontend/src/app/app.component.scss has a new blank line at EOF. This task does not alter that file.
- Main integration and push remain separately gated and were not performed.
