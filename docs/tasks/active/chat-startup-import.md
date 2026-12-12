# Chat startup: load only the required Node filesystem module

- Status: `INTEGRATED`
- Task manager: Codex, current chat
- Worker: none; single implementation task
- Branch: `codex/chat-startup-import`
- Base commit: `68fd5469969ce0e68de15b01f55fc96bc6b74a30`

## Business outcome

Reduce avoidable first-chat module loading without warming the agent for every
application visitor. Preserve journey timing files and all authorization/chat
behavior.

## Acceptance criteria

- [x] Journey timing imports only the supported NodeFileSystem subpath.
- [x] A real filesystem check proves timing append/read behavior still works.
- [x] Agent type checking, focused timing tests, changed-file lint and agent build pass.
- [x] Fresh-process imports of the built candidate and a baseline variant are measured.
- [x] Changes reviewed for local commit; main integration, push and deployment remain pending approval.

## Scope and constraints

- One production import change; focused filesystem regression and local documentation.
- Base is verified current local main, matching the investigation; fetched origin/main
  remains at abf4b177. Local main includes additional verified integration commits.
- Read root/agent AGENTS.md, agent GUIDE.md, coordination workflow/quality gates.
- No schema, security, accounting, model prompt, external API or cloud configuration change.
- Main integration requires Elazar's explicit approval. Push/deployment not authorized.

## Verification

Final executable inputs: direct named filesystem-layer import and new filesystem
test. Detailed logs and process records are retained privately in the chat workspace.

- `npm test -- tests/backend/shared/observability/journey-timing.test.ts tests/src/agent/chat/turn/profile-turn-timing.test.ts`: 2 files / 2 tests passed, exit 0.
- `npm run typecheck`: passed, exit 0 after installing the parent backend runtime dependencies needed by existing shared quota code. Existing Effect suggestions remain; no type errors.
- `npm exec -- ultracite check backend/shared/observability/journey-timing.ts tests/backend/shared/observability/journey-timing.test.ts`: passed, exit 0 after resolving the namespace-import rule and test style issues.
- `npm run build`: passed, exit 0. Both HTTP/worker bundles and maps generated. The ordinary invocation was blocked from creating dist; the elevated retry passed without source changes.
- Offline fresh-process bundle import, two samples each: baseline 4609/4262 ms;
  candidate 2589/2586 ms. The baseline differs from the final built candidate only
  in restoring the previous broad filesystem import. All required HTTP/document
  exports loaded and runtime disposal succeeded. Exit 0, no model/database calls.
- `git diff --check`: passed. No tracked dependency/lockfile/environment changes.

The change is shared dependency-import wiring, so the agent package build was
required. Frontend layout is unaffected; browser/frontend builds and unrelated
repository suites were not run. No cloud or production latency claim: these are
local Node 24.13.0 measurements, not a live Linux deployment benchmark.

## Handoff

- Result: implementation and development verification complete; ready for local integration review.
- Commit: the local commit containing this task record (not integrated into main).
- Files: journey-timing.ts, its filesystem test, agent GUIDE.md, this task record.
- Known baseline issues: dependency install warned that some lint packages prefer
  Node >=24.15.0; all selected checks passed on 24.13.0. No unresolved test failure.
- Schema / production / security / accounting / external impact: none. No new
  warmup request, background startup or cloud configuration.
- Manual check after an authorized deployment: compare first-chat readiness on a
  new instance. Remaining dependency imports still have a cost; this does not
  guarantee removal of all reported startup delay.

## Local main integration

Elazar explicitly approved local main integration. Main advanced with the
action-card feature during intake; the combined candidate was verified and
fast-forwarded into local main at 735e1a3a. Agent typecheck/build passed. Focused
agent coverage is 15 unique tests using retained passing evidence plus the
question-flow rerun with required fixture configuration. Combined frontend
coverage is 56 cases via retained cases and a targeted panel rerun; its production
build passed. No assertion or threshold changed. Remote push/deployment remain
unapproved; personal testing of current main is still required before any main push.
