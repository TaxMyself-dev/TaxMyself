# Document analysis timeout and failure diagnostics (2026-12-09)

The isolated 39-message comparison had one UNKNOWN outcome in each revision, on different inputs. The old wrapper discarded the original error, so the exact historical causes cannot be recovered. This change addresses demonstrated diagnostic and timeout-boundary defects; it does not claim to prove or repair those historical outcomes.

## Runtime change

- OpenAiDocumentProvider preserves the original cause in memory and a validated request identifier. Durable diagnostics retain only allowlisted error type/code, HTTP status, SQL metadata and validated request ID. No raw message, body, document, credentials or SQL is persisted by this diagnostic path.
- Failed provider attempts now retain preparation duration, provider invocation start and elapsed invocation time. Invocation time includes quota admission and bundle preparation; it is not proof of the exact HTTP send time.
- The 45-second OpenAI document HTTP budget starts after quota acquisition and the final source-rule check. It remains active through HTTP body reads. The host's round signal covers quota waiting, preparation and generation. Other OpenAI consumers retain their existing behavior.
- SDK retries remain zero. Confirmed pre-send failures retain the existing bounded queue retry path. Ambiguous potentially paid outcomes remain UNKNOWN and are never automatically replayed or switched to another provider. Result-save retries still reuse the returned result.
- No timeout increase, global-concurrency increase, schema change, historical-job mutation or deployment.

## QA transport correction

The private benchmark budget transport counted input tokens inside the generation timeout. Its paid mode now requires cached token counts and refuses an uncached document before reserving money or generating. Run the count-only preparation separately before each paid comparison; a changed request fingerprint requires a new count. Count-only cannot generate. These QA files remain in the private benchmark workspace; no user data or credentials were added to Git.

## Verification

Offline Jest: 102 tests across openai-quota, openai-document.provider, document-ai.failure, document-ai.worker, document-ai-tasks and document-ai-task.controller passed. Covers delayed admission, parent cancellation before/after send, actual timeout expiry, original-error sanitization, UNKNOWN no-replay, saved-result reuse and duplicate task handling.

Private budget transport: 3 Node tests passed (uncached refusal, cached generation without counting, count-only cannot generate). Agent build-context check passed (8 shared files).

Agent package full typecheck/tests could not run because its node_modules is absent. Invoking typecheck consequently picked the older parent compiler and reported missing packages/unsupported options; that is not a passing agent check. No dependencies were installed because the disk has approximately 130 MiB free. Backend production-source typecheck passed with a 3 GiB Node heap after the default-memory attempt failed.

No real AI requests, live databases, application bootstrap or Google resource changes were used for this verification. A future bounded isolated end-to-end run is still needed to measure the failure rate and time improvement; these unit tests cannot prove the two historical errors will never recur.

Exact verification commands (backend directory unless stated otherwise):

```sh
npx jest --runInBand --runTestsByPath src/ai-quota/openai-quota.spec.ts src/document-ai/openai-document.provider.spec.ts src/document-ai/document-ai.failure.spec.ts src/document-ai/document-ai.worker.spec.ts src/document-ai/document-ai-tasks.spec.ts src/document-ai/document-ai-task.controller.spec.ts
node --max-old-space-size=3072 node_modules/typescript/bin/tsc --noEmit --incremental false -p tsconfig.build.json
node scripts/check-agent-build-context.cjs
# Private QA workspace, not repository:
node --test queue-mail-ai-budget.test.cjs
node --check queue-ab-watch.cjs
node --check queue-ab-cloud.cjs
```

All commands above passed. The attempted full agent-package check was `npm run typecheck` from backend/agent; it failed because dependencies are absent and the inherited compiler is too old. Its subsequent Vitest invocation was stopped when npx attempted to install a different package version. No agent Vitest results are claimed. Full agent lint/build/test and a fresh isolated cloud-image comparison are outstanding.
