# Shared document AI Cloud Tasks

- Status: LOCAL_MAIN_INTEGRATED_VERIFIED (push requires personal test and approval)
- Owner: Codex; no delegated agents
- Worktree: C:/Users/user/Keepintax/TaxMyself-document-ai-tasks
- Branch: codex/document-ai-tasks
- Verified clean local main base: 54aa084bc5dec2282e1663e12657b13a9bf770f1
- Observed remote main: 941379df2b7b3112ae32bb47acdd35bee15998d4; merge-base --is-ancestor exit 0

## Acceptance criteria / plan, established before implementation

1. Inspect current Git/instructions, existing feature/worktrees, shared source and
   provider stages, paid attempts/leases/fences, mail/billing task transport.
2. Extend the existing queue with targeted ID/generation tasks after commit,
   exact separate OIDC identity, bounded enqueue and Scheduler repair. Keep
   distributed two-slot capacity, fairness, source eligibility and saved completion.
3. Prove with mocks that rollback never enqueues, enqueue failures survive commit,
   duplicates/stale tasks cannot repeat paid work, unknown outcomes are held and
   saved results/due retries safely continue. Audit every readiness producer.
4. Run focused regressions and backend build; review full diff; document prepared
   env/IAM/queue/Scheduler/cutover/rollback. Commit locally only.

## Implementation and risk review

- No existing active AI Tasks worktree/implementation was found. Prior Scheduler
  feature was already integrated; its old branch exists without a linked worktree.
  Main was clean; unrelated worktrees and chat scratch files were preserved.
- New linked worktree created from verified current main. Independent npm ci
  --ignore-scripts --no-audit --no-fund: 1179 packages, exit 0, about one minute.
  Existing dependency deprecation warnings were not treated as implementation failures.
- Copied backend/.env once from primary checkout; check-ignore confirms ignored,
  file hash equality verified without showing either hash/content. Other discovered
  environment examples and landing/.env.development are tracked source files.
  No local server or environment setting was changed; no shared node_modules.
- All producer/paid paths mapped in the runbook. Enqueue remains after commit,
  including the shared Gmail/Outlook handoff, upload bind/recovery, saved re-link,
  and explicit safe manual retry. The final producer audit found reset counters in
  document-retry.service; UUID taskEpoch in existing context_json now fences those
  resets and saved re-link cycles without schema changes.
- Generic manual retry previously rearmed UNKNOWN/expired paid jobs. Under this
  task's safety requirement, existing UNKNOWN_OUTCOME response now holds them for
  investigation; existing frontend already presents its manual-investigation text.
  Saved-result and never-sent retries still work. Tests expecting unsafe rearming
  were deliberately updated to assert the new acceptance behavior, not weakened.
- Unresolved paid content blocks compatible new purposes; IN_FLIGHT blocks even
  with an expired lease. Lease expiry and local HTTP cancellation never authorize
  another paid request. Current synchronous Anthropic contract/SDK offers no
  established replay-safe status/idempotency contract on this path. No exactly-once
  claim is made. IDs are correlation evidence; a hard crash can lose a response.
- Shared Google wire transport is reused, without changing billing or mail policy.
  Tasks queue and caller identity are isolated. Exact audience/email/sub/issuer/
  verified-email/finite-exp checks and expected DB binding fail closed.
- Scheduler repair and existing maintenance perform no AI. In tasks mode old
  round becomes repair and cron wrappers return without dispatch. Other mailbox,
  PDF/classification/discovery lifecycles are outside migration and still required.
- No schema/ORM entity changes, live DB, data migration, content/secret logs,
  real provider calls, deployment, IAM/resource updates, main integration or push.
  Production DB name reverified only against production-smoke.md.

## Verification evidence

Node v24.13.0, npm 11.6.2. Tests use a temporary external Jest configuration at
C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-tasks-offline-jest.json,
with repository discovery/aliases and ts-jest isolatedModules=true to bound memory.
This does not disable assertions; Nest build separately performs full source type
checking. No application bootstrap or live test dependencies.

Diagnostic command (backend cwd):

```powershell
node --max-old-space-size=768 node_modules/jest/bin/jest.js --config 'C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-tasks-offline-jest.json' --runInBand document-ai-tasks.spec.ts document-ai.store.spec.ts document-ai.worker.spec.ts
```

3 suites / 44 tests passed, exit 0, 4.457s on initial implementation.
An early build on an incomplete edit failed with duplicate import TS2300; the
partial edit was corrected and subsequent complete builds passed. No failed
snapshot was updated.

A positional `document-ai` test filter accidentally matched the worktree directory
name and selected unrelated suites. That run was stopped, exit 1; no complete pass
is claimed. Corrected source-anchored regression command:

```powershell
node --max-old-space-size=768 node_modules/jest/bin/jest.js --config 'C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-tasks-offline-jest.json' --runInBand --testPathPattern='src/(document-ai/|email-intake/|documents/(email-ai-outcome|document-outcome|documents-inbox-restore|gmail-extraction-prompt)\.spec\.ts|protected-pdf/.*(protected-recovery|protected-intake|protected-ai-boundary|protected-pdf.service)\.spec\.ts|google-drive/.*(file-access|delete-file)\.spec\.ts)' --silent --json --outputFile='C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-tasks-results.json'
```

44 suites / 517 tests passed, exit 0, 44.907s. This predates final controller/source/
provider-correlation tests, 55s paid-admission margin, taskEpoch and manual retry
safety closure. It is reused for unchanged consumer boundaries, not claimed as a
single complete run on the final executable revision.

After the first follow-up, source-anchored src/document-ai/ run passed 11 suites /
156 tests, exit 0, 13.668s. After the final manual retry closure, all affected queue
and manual retry suites were run together with this exact command:

```powershell
node --max-old-space-size=768 node_modules/jest/bin/jest.js --config 'C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-tasks-offline-jest.json' --runInBand --testPathPattern='src/(document-ai/|email-intake/document-retry.*\.spec\.ts)' --silent --json --outputFile='C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-tasks-final-results.json'
$env:NODE_OPTIONS='--max-old-space-size=2048'; npm run build
```

Final result counts/build and diff/document checks are recorded below after
completion. Diagnostic provider/Drive warnings in tests are expected synthetic
failure injection, not production/provider traffic. No known baseline failure in
completed focused runs. No frontend changes, so no Angular build. Real MySQL
contention/query plans, actual Google IAM and queue integration, production load,
hard process termination and paid billing remain unexecuted and are not inferred
from mocks.

## Delivery

See [operator runbook](../../features/document-ai-cloud-tasks.md) and
[environment template](../../../backend/.env.document-ai-tasks.example).
Local commit is the one containing this record; its exact hash is reported in chat.
Main integration and push require the user's separate approvals. Worktree remains
for review; cleanup is authorized only after approved integration/checks.

## Final verification

- Final affected-suite run: 15 suites / 254 tests passed, exit 0, 42.600s. This includes all document-ai tests and document-retry policy/service/controllers/status tests after taskEpoch and UNKNOWN closure. The only later source change removes an unused variable from an unrelated method; it changes no executable behavior. All other later changes are documentation only.
- Final backend Nest build with NODE_OPTIONS=--max-old-space-size=2048: passed, exit 0, after manual retry integration and removal of that unused variable. Full source TypeScript checking is included.
- git diff --check passed after removal of a trailing empty documentation line. Complete executable diff/new task service/controller and tests reviewed, including all direct document_processing_jobs readiness writers and schedulerDispatch callers. No shared transport implementation or frontend behavior was changed.
- Focused local Markdown-target check: passed, 3 local links in 2 documents. No repository Markdown checker was found. External API/IAM/deadline/retry references reviewed against official provider/Google documentation; Cloud Tasks combined retry thresholds are explicitly documented.
- Required backend service/controller/domain tier is complete with reused unchanged-consumer evidence. These mixed-revision results are not represented as a repository-wide final-revision run. No real MySQL, paid providers, Google IAM/deployment, frontend or container/load checks were executed.

## Approved local main integration — 2026-11-29

- Explicit user instruction: merge into local main. No push/deployment authorization.
- Clean main before integration: 54aa084bc5dec2282e1663e12657b13a9bf770f1. Feature candidate: b2e06ff24e14c0d7432f77bfd35f60f072750ca9. Remote main observed unchanged at 941379df2b7b3112ae32bb47acdd35bee15998d4.
- git merge --ff-only codex/document-ai-tasks succeeded without conflicts; no executable changes were needed. Prior complete diff review/show --check evidence remains applicable.
- Port gate: node frontend/scripts/start-local.js --print-config reported frontendPort=4200, backendPort=3000, apiUrl=http://localhost:3000/, main defaults. node backend/scripts/start-watch.js --print-config reported backendPort=3000, synchronize=false. backend/.env PORT=3000; inherited PORT/NODE_OPTIONS unset. No launch/environment settings changed.
- Integration tests on main: node --max-old-space-size=768 backend/node_modules/jest/bin/jest.js --config 'C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-tasks-main-jest.json' --runInBand --testPathPattern='src/(document-ai/|email-intake/document-retry.*\.spec\.ts)' --silent --json --outputFile='C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-tasks-main-results.json'. Result: 15 suites / 254 tests passed, exit 0, 40.595s. Temporary configuration matches the documented isolated transpilation profile and is rooted at main; no full-repository run was needed.
- Final main backend build: NODE_OPTIONS=--max-old-space-size=2048; npm run build passed, exit 0. Existing independent main dependencies were reused; package manifests unchanged. No frontend change/Angular build, live DB, provider, infrastructure or schema execution.
- Cleanup verified feature path/HEAD/branch, clean tracked/staged/untracked state, no commits outside main, and no Node process using the feature. Only ignored files were backend/.env, dist and node_modules. Private env backup hash-verified at C:/Users/user/Keepintax/.private-worktree-backups/document-ai-tasks-2026-11-29/backend.env.
- Removed C:/Users/user/Keepintax/TaxMyself-document-ai-tasks via git worktree remove without force; preserved codex/document-ai-tasks and its commit. Measured removed logical file size: 959421863 bytes (about 915 MiB); physical free-space change was not measured. Removed the obsolete chat attachment.
- This record adds documentation only after verified executable main b2e06ff2. Final commit hash is reported in chat. Main remains unpushed; personal verification of current main and explicit push approval are still required.
