# One-second active classification result polling

2026-12-13; continue codex/classification-start from cacc3597. User explicitly
authorized implementation/tests/docs; no main integration/push.

During classificationActive,1s timer reads only existing saved-result endpoint.
Regular4s setup poll is inactive, including metadata/profile refresh. Once inactive,
original4s result/metadata behavior resumes. Shared reading gate prevents overlap
across timers; existing resultRead coalesces HTTP across restart. No catch-up queue.
Recheck active state after idle results read before starting metadata; use generation
token to stop old callbacks after restart. Stop/destroy clears both intervals.
Owner/business/generation filtering, dirty draft protection and independent verified
connection notifications stay unchanged. No server/API/schema/model/quality/layout
changes. One-second cadence is not a guarantee of one-second network/render latency.

Focused component suite48 passed,session84704,log fast-poll-tests.log. Covers exact
fake-clock cadence and completion, held slow reads, actual mocked HTTP coalescing
across restart, stop cleanup, idle-to-active transition and existing tenant safety.
Command from frontend:
node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --karma-config=karma.classification-start.conf.cjs --ts-config=tsconfig.classification-start-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts

Required production build session20122,fast-poll-angular-build.log;final result
appended after completion. Reuse previous backend/visual passing evidence because
backend/template/style unchanged. No Nest rebuild, screenshots or paid real-data
benchmark needed; no mocked timing is presented as real classification performance.
Private durable record: chat deliverables/fast-poll-verification.md.

Final gate: Angular production20122 exit0,92248ms,hash2f1c829a55e1cdc4. Existing size/CommonJS warnings, no threshold changes.48 focused component tests passed; exact diff reviewed and git diff --check passed. No backend/template/style changes, no main integration/push.
