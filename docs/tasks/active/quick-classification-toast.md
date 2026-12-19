# Quick classification toast

- Status: INTEGRATED_LOCAL
- Task manager and worker: Codex
- Worktree: TaxMyself-quick-classification-toast
- Branch: codex/quick-classification-toast
- Base commit: 810e9485

## Business outcome

Home and cash flow use the standard bottom-right success toast with a ten-second undo action.

## Acceptance criteria

- [x] Match default toast placement and width at 320, 390 and 1366 px.
- [x] Preserve undo expiry and independent dismissal.

## Scope and constraints

Shared quick-classification component and spec only. Follow AGENTS.md. No server or accounting changes. Integration and push require separate approval.

## Handoff

- Component and spec in this commit. ChromeHeadless with mock HTTP and page handlers, one and two businesses.
- First comparison run detached the test fixture when creating the reference toast (12 failed, 4 passed). Reattached it for comparison. Final result 16/16 passed.
- cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.quick-classification.spec.json --include=src/app/components/quick-classification/quick-classification.component.spec.ts
- No full app or live server run. No known baseline failures in this suite.

## Integration

Local main fast-forward from 810e9485 to 3fc0291a on 2026-12-20. Verified serve settings, running processes and node frontend/scripts/start-local.js --print-config before integration (4200, backend 3000, API http://localhost:3000/). Repeated the above ChromeHeadless command on main, 16/16 passed. Frontend production build passed with warnings using cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 npm run build -- --configuration production --progress=false. No remote push. For manual verification check a quick classification on Home and cash flow, then select undo within ten seconds.
