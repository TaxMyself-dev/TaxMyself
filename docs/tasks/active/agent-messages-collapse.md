# Agent messages collapse

Base: local main 0b2fc315. Branch: codex/agent-messages-collapse.
Scope: MyAgentComponent inbox disclosure, both settings and agent automation consumers; no public input/output changes.
Acceptance: whole inbox collapses to a keyboard-operable heading; reopening preserves drafts and pagination; polling keeps user choice; notice deep links reopen the inbox; phone and desktop fit.
Verification plan: isolated component Karma tests with Angular template/TypeScript compilation, visible DOM and geometry checks at 360/1000px. No production build required for this isolated component behavior under QUALITY_GATES.md. No backend, schema, accounting, auth, or external contract impact.
Environment: own dependencies; ignored backend/.env copied from primary. No root env found. Tracked .env example was left untouched. Node 24.13.0 versus repository requested Node 20 is an environment warning.
Logs: frontend/dependency-install.local.log; frontend/agent-collapse-tests.local.log. Dependency installation session: 79030, started 2026-12-13. Test result pending.
No main integration or push authorized.

First test invocation (session 65321) compiled until existing Node-type dependencies (Buffer/console) failed; exit 1, zero tests executed. Local isolated tsconfig corrected to include installed node types alongside jasmine; no diagnostics disabled. Repeating same component suite for this fixture correction.

Second invocation (session 5195, 11:30–11:31 Asia/Jerusalem): 13 passed, 1 failed (exit 1). Geometry diagnostic identified Ionic structure.css html:not(.hydrated) body display:none; component tests do not bootstrap Ionic. Added scoped/restored hydrated class in fixture and positive geometry assertions. Same 14 component tests rerun; application code unchanged.

Third invocation (session 89292): 13 passed, 1 failed (exit 1). Visible geometry showed closed native details retain descendant layout boxes in Chrome. Added explicit display:none for direct messages-content when closed, preserving DOM/drafts and asserting zero content geometry. Source style changed; rerunning complete isolated component suite with compilation, no relaxed assertions.

Final verification: all 14 MyAgentComponent tests passed on the final executable inputs; Angular TypeScript/template compilation passed; Chrome Headless 158.0.0.0. Geometry verified visible 48px minimum disclosure, zero content geometry while closed, and no disclosure overflow at component widths 360/1000px. Browser viewport media-query sweep and manual authenticated visual review were not performed; scoped disclosure CSS has no media-query branches. Existing reactive-form disabled warnings were emitted.
Command (frontend/): node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --include=src/app/components/my-agent/my-agent.component.spec.ts --ts-config=tsconfig.agent-collapse.local.json --progress=false
Local tsconfig extends tsconfig.spec.json, limits include to this spec + declarations, and includes jasmine/node types. Final log frontend/agent-collapse-tests-4.local.log; session 20196; exit 0. Earlier attempts/logs retained above; no claim of full release verification. No production build required by component-only tier of QUALITY_GATES.md; no unrelated suite run.
Behavior: the inbox starts expanded, clicking its heading hides all messages and pagination, polling keeps it closed, a notice route opens it, drafts remain in DOM and answers state. No persistence across page reloads is introduced.

Final run: 2026-12-13 11:32:51–11:33:32 Asia/Jerusalem. Tested tree is the four component files in this commit (base 0b2fc315); only task documentation changed afterward. Diff reviewed; git diff --check passed. Temporary local tsconfig removed after verification; recreate using the exact settings recorded above. Main and remote were unchanged.
