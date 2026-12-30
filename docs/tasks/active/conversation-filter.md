# Conversation title filter in agent settings

Base 68030e8d9fece9e8b844cd8d033563224b03debe. Branch codex/conversation-filter.
The outlined app input is 340px wide or the available space, whichever is smaller.
Match recent conversations by visible label, including the 60-character fallback
and default label, before limiting results. The independent message search RPC is
unchanged. Recheck results in the view and on rename. No schema or permission changes.

Focused checks on the final application code

    cd frontend && NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --progress=false --browsers=ChromeHeadless --ts-config=tsconfig.agent-profile.spec.json --include=src/app/components/ai-chat/conversation-history.spec.ts

Chrome Headless 10/10 with Angular template compilation. Initial test setup lacked
the auth mock and a visible Karma frame. Corrected both and waited for debounced
requests. Desktop and narrow widths, rapid input, rename, backspace and clearing covered.

From backend/agent with Node 24

    npm test -- tests/backend/shared/mysql/mysql-postgrest-fetch.test.ts
    npm run typecheck
    npm run build
    node_modules/.bin/oxfmt --check backend/shared/mysql/mysql-agent-functions.ts tests/backend/shared/mysql/mysql-postgrest-fetch.test.ts
    node_modules/.bin/oxlint --format unix backend/shared/mysql/mysql-agent-functions.ts tests/backend/shared/mysql/mysql-postgrest-fetch.test.ts

13/13 passed, typecheck, build and formatting passed. Only a test regex flag changed
after the build. The focused unit test passed again. Lint reported 16 findings, identical
to the base source checked separately. Read-only MySQL synthetic CTE checks passed for
כמה, דלק, literal %_ and case-insensitive USD after fixing the diagnostic query extraction.
No account rows accessed, release suite, deployment or live UI session. Local handoff only.
