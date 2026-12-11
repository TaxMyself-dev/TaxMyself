# Product chat thinking indicator and hidden tool details

- Status: READY_FOR_INTEGRATION_APPROVAL
- Date: 2026-12-10
- Branch: codex/ai-chat-figma
- Worktree: C:/Users/user/Keepintax/TaxMyself-ai-chat-figma
- Base revision: 6426c7eb
- Pre-existing backend/journey-timings.local is preserved and excluded.

## Acceptance and plan

Hide raw tool names/input/output/state, reasoning and runtime metadata from
product chats, including stored history. Do not leave empty assistant bubbles.
Show a live thinking indicator throughout active turns. Keep answers and
user-facing questions/approvals, saved memory controls, draft links, onboarding
save receipts and follow-ups. Preserve the dev diagnostic route for developers.

Affected consumers: shared DevAgentPage in the ordinary route, side panel,
expanded panel and onboarding. There is no shared shell/CSS/breakpoint change;
the same DOM suppression applies to every width and mode. Focused tests render
all four product modes and diagnostic mode, streaming/completion, empty bubbles,
questions and approval controls. Existing classification action tests verify
the preserved direct handler. Then run one final frontend production build.
No backend build, database migration, model call, schema, authorization or
accounting change is needed. No new styles or controls were introduced.

## Verification commands and logs

From frontend, with NG_BUILD_MAX_WORKERS=2:

    npx ng test --watch=false --browsers=ChromeHeadlessChat --karma-config=karma.ai-chat-panel.cjs --ts-config=tsconfig.ai-chat-panel.spec.json --include=src/app/pages/dev-agent/dev-agent-presentation.spec.ts --include=src/app/pages/dev-agent/classification-card.spec.ts
    npm run build -- --configuration production

Persistent output/status in Windows user TEMP:

- keepintax-chat-presentation-tests.log
- keepintax-chat-presentation-tests-status.log
- keepintax-chat-presentation-build.log
- keepintax-chat-presentation-build-status.log

Tests/build are serialized, not duplicated. Exact final results follow below.
No integration into main, push or deployment is authorized by this task.

## Focused results

- Focused browser run: 15/15 PASS, exit 0. Eight presentation cases cover product route, side panel, expanded panel, onboarding, full-turn thinking, diagnostic visibility, actionable questions and approvals; seven existing classification cases protect approval behavior.
- No repeated test invocation or separate screenshot compilation. This change removes DOM fragments and empty bubbles, with no stylesheet/layout change; DOM assertions cover the reported presentation defects.
- No executable changes after these passing checks. The final production build uses that same source.

## Final production result

- Frontend production build PASS, exit 0; hash d779397f60d94bf6; Angular reported 93044ms.
- Existing warning categories remain: unused InboundEmailComponent, style warning budgets, initial bundle 3.62MB against 2MB warning budget, and CommonJS optimization warnings. No budget/threshold was changed; all error gates passed.
- Source/template diff and git diff --check reviewed. No new Markdown links were introduced. No executable changes followed the passing tests and build.
- No paid model call or live backend test was performed; DOM fixtures use synthetic stored/streaming parts and the real Angular template. Backend execution/data and user servers remain unchanged.
