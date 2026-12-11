# Hide progress text after final assistant answers

- Status: READY_FOR_INTEGRATION_APPROVAL
- Date: 2026-12-10
- Branch: codex/ai-chat-figma
- Worktree: C:/Users/user/Keepintax/TaxMyself-ai-chat-figma
- Base revision: 949ac1ef
- Preserve/exclude pre-existing backend/journey-timings.local.

## Acceptance and implementation

Progress introductions remain during work, then disappear once the final text
step is complete. Preserve every paragraph in that final step, old completed
history, user messages and actionable cards. Do not discard partial/error text,
turns without final text or ordinary answers without intermediate steps.

Use UIMessage step-start/tool boundaries, not phrases or language heuristics.
Apply one presentation-only messageParts filter in both message visibility and
part rendering. Stored messages and SDK state are never mutated. Diagnostic
mode retains all parts. The shared component applies this across ordinary,
side-panel, expanded and onboarding views. No CSS/breakpoint/shell change.
No backend, database, model/prompt, authorization or accounting changes.

## Verification plan

Reuse the existing real-template fixture and add streaming-to-final, multiple
final paragraphs, no-tool, no-final-text, interrupted/error, historical-turn,
preserved approval and diagnostic cases. Run only the changed presentation spec
and direct classification approval regression spec, then one production build.
No paid calls, live backend mutations or separate screenshot compilation.

Commands from frontend with NG_BUILD_MAX_WORKERS=2:

    npx ng test --watch=false --browsers=ChromeHeadlessChat --karma-config=karma.ai-chat-panel.cjs --ts-config=tsconfig.ai-chat-panel.spec.json --include=src/app/pages/dev-agent/dev-agent-presentation.spec.ts --include=src/app/pages/dev-agent/classification-card.spec.ts
    npm run build -- --configuration production

Persistent logs/status in Windows user TEMP:

- keepintax-chat-final-answer-tests.log
- keepintax-chat-final-answer-tests-status.log
- keepintax-chat-final-answer-build.log
- keepintax-chat-final-answer-build-status.log

Serialize the tests and build. Final evidence is recorded below before delivery.
No integration into main, push or deployment is authorized.

## Focused results

- Single focused browser invocation: 22/22 PASS, exit 0 (15 presentation cases plus 7 existing classification approval regressions).
- Tested transition from visible progress text to only final text; all final paragraphs, unchanged stored parts, ordinary answers, no-final-text turns, interrupted/error text, old history during a new turn, approval controls and diagnostic transcript.
- No application changes after these passing checks; no repeated tests or separate screenshot build. DOM assertions validate the removed text and retained content with the real Angular template; no CSS or geometry change.

## Final production result

- Frontend production build PASS, exit 0; hash ac13ee04569c017a; Angular reported 131348ms.
- Existing warning categories: unused InboundEmailComponent, style warning budgets, initial bundle 3.63MB over the 2MB warning budget, and CommonJS dependencies. Error gates passed without changed budgets or assertions.
- Exact source/template diff and git diff --check reviewed. No new Markdown links. No executable edits after the passing focused tests and final build.
- Backend suites/builds and paid AI calls were not applicable and were not run. Existing user servers were preserved. No main integration or push.
