# Feezback connection diagnostics

- Status: INTEGRATED_LOCAL
- Worktree: C:/Users/user/Keepintax/TaxMyself-feezback-flow-diagnostics
- Branch: codex/feezback-flow-diagnostics
- Base: 91f16a42c7a405786da4fad21e9dffcb36676532 (verified local main; remote main is older)

## Acceptance
- Log consent initiation, webhook receipt/deduplication/handling, discovery result and readiness decision with UTC timestamps and safe correlation.
- Log browser return, dialog state changes, readiness attempts/responses/errors/exhaustion and sync responses including run fencing and dialog eligibility.
- No provider payloads, tokens, account numbers, merchant names, full user identifiers or exception objects in added logs.
- No schema, API response or flow behavior changes; focused tests and both builds.
- Main contains an existing untracked backend/journey-timings.local; preserved untouched.
- No main integration or push without the user's separate approval.

## Reproduction
Open browser Console, enable Preserve log, filter BankingFlow. Save backend terminal output with the same filter. Start one new Feezback connection, return, and wait through the terminal dialog. Capture logs before starting another connection.
Server ownerTrace is a hash; consentStartedAt identifies the connection attempt; runId identifies the transaction pull. Browser pageTrace groups a page instance; UTC at aligns server and browser events. No persistent browser logging or new telemetry endpoint.

## Verification
- Backend: `npm run build` — exit 0. Executable backend sources unchanged after this build; the new spec was subsequently compiled/executed by Jest.
- Backend: `npm test -- --runInBand --runTestsByPath src/feezback/core/banking-flow-trace.spec.ts src/feezback/feezback-review-regression.spec.ts` — exit 0, 18/18 tests in 2 suites, 106.082 seconds. Expected error logs are emitted by failure-path fixtures.
- Frontend: `npm run build -- --configuration production` — exit 0, build hash 17ab4488495bc824, 342088 ms. Warnings: unchanged style/initial bundle budgets, unused InboundEmailComponent and CommonJS dependencies; none of these files/configurations were changed.
- Frontend: `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.banking-flow-diagnostics.spec.json --include=src/app/pages/my-account/banking-flow-diagnostics.spec.ts` — final run exit 0, 3/3 tests. Reproduces a completed pull leaving awaiting-webhook unchanged and confirms the diagnostic record exposes the mismatch. Earlier fixture syntax error was corrected; intermediate 2-test pass is superseded by the final 3-test pass.
- `git diff --check` — exit 0; backend/.env confirmed ignored.
- Independent npm ci completed in both packages. Frontend warns Node 24 differs from package engine ^20.11.1 and reports cleanup EPERM; actual tests/build passed.
- No full repository suite, DB access, application startup, provider calls or browser/manual connection performed for this implementation. Tests use synthetic fixtures. Manual reproduction is pending activation and a new user connection.
- No schema, API response, accounting, deployment or provider-contract changes. Main and existing local files untouched.
- User explicitly approved local integration. Main fast-forwarded to c5ecdd43; exact tested executable sources are unchanged. No push performed.

## Local integration
- Main source tree matched c5ecdd43 exactly after fast-forward; git show --check passed.
- Effective frontend 4200, backend 3000, frontend API http://localhost:3000/, synchronize disabled verified with both startup scripts --print-config and running listeners.
- Existing main watch servers recompile automatically. Confirm live trace code before the next connection.
- Cleanup: feature environment is byte-identical to the ignored original main backend/.env, which remains outside the removed worktree; no unique local environment/data to back up. No active feature node process may remain at removal. Preserve branch and commits.
