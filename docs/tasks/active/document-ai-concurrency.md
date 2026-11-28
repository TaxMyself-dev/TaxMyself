# Environment-configured document AI concurrency

- Status: LOCAL_MAIN_INTEGRATED_VERIFIED
- Branch: codex/document-ai-concurrency
- Worktree: C:/Users/user/Keepintax/TaxMyself-document-ai-concurrency
- Base: b08bc67aaa208f2400861488d2d125cefc4c447d (clean current local main)
- Remote observed: 941379df2b7b3112ae32bb47acdd35bee15998d4 (unchanged)
- Owner: Codex, no delegated agents
- Authorization: increase shared analysis concurrency to four using environment
  configuration, preserve request/token budgets and safety, mock tests/build/local
  commit; no production change. No main integration or push is authorized.

## Acceptance criteria and plan

Established in chat before changes:

1. Inspect current Git/worktrees/instructions and every concurrency enforcement
   path. Work from verified current local main in an isolated feature worktree.
2. Replace hardcoded two-slot clamps/validation with the existing required positive
   safe-integer DOCUMENT_AI_MAX_CONCURRENCY. Set requested profile to four without
   changing RPM/ITPM/OTPM, estimates, backoff, leases, fencing, ownership or UNKNOWN.
3. Prove four global slots and a waiting fifth across stores, mixed preparation/
   saved completion and quota groups; preserve duplicate/generation fences and
   each shared budget. Exercise real worker/store code with mock provider and
   serialized mock transactions. Run a bounded diagnostic before regression/build.
4. Document runtime env vs queue-resource settings, future config changes and
   safe coordinated reductions. Review full diff, check docs and commit locally.

## Implementation

- capacityProfile keeps required positive safe-integer validation and removes the
  code-only >2 restriction. Both globally locked claim paths and the Scheduler
  round now honor profile.concurrency directly; no new hardcoded four-slot ceiling.
  Existing cron and ID task paths already consume the same profile.
- The global DB admission lock/count, content/UNKNOWN dedup, per-provider shared
  reservation/refill and fairness algorithms are unchanged. Global count continues
  to include leased PREPARING/IN_FLIGHT/RESULT_SAVED/COMPLETING across quota groups.
- Tracked environment example and ignored isolated worktree backend/.env use
  DOCUMENT_AI_MAX_CONCURRENCY=4. A normalized whole-file comparison against the
  primary checkout verified that this single setting is the only env difference;
  no secret/content/hash was printed. The source env was copied once and remains
  ignored. Main's env remains unchanged.
- Budgets remain RPM=60, ITPM=200000 and OTPM=100000 in the existing example/local
  profile. All page/image/output estimates are unchanged. No schema, provider,
  SDK timeout/retry, authentication, source business rules or frontend changes.
- Queue setup/update instructions consume shell variables instead of literal
  concurrency/rate/retry parameters. Those optional operator variables do not
  cause the application to mutate Google resources. A quantity-only queue update
  can change only max-concurrent-dispatches, leaving rate/retry settings untouched.
- Environment changes require a local restart; Cloud Run creates a configuration
  revision using the same image, without a source change/rebuild. This is not
  hot reload. All workers must share the configured ceiling; pause/drain old
  larger-capacity workers before reducing it. There is no assertion that arbitrary
  accepted integers are production-load tested.
- Independent npm ci --ignore-scripts --no-audit --no-fund: exit 0, 1179 packages,
  about one minute. Existing dependency deprecation notices only. No shared/junction
  node_modules, server startup, paid provider, live database, cloud resources or
  production configuration changes.

## Tests

Node v24.13.0. External temporary Jest configuration:
C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-concurrency-jest.json. It retains
repo discovery/aliases, roots at this feature backend/src and uses ts-jest
isolatedModules=true with a 768MB heap; assertions are enabled. Build checks source
types separately. New transaction mocks are not evidence of actual MySQL locking.

Diagnostic command, backend cwd:

```powershell
node --max-old-space-size=768 node_modules/jest/bin/jest.js --config 'C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-concurrency-jest.json' --runInBand --testPathPattern='src/document-ai/(document-ai-concurrency|document-ai.capacity|document-ai-scheduler)\.spec\.ts$' --silent --json --outputFile='C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-concurrency-diagnostic.json'
```

Result: 3 suites / 68 tests passed, exit 0, 7.670s.

Consolidated final executable-tree regression:

```powershell
node --max-old-space-size=768 node_modules/jest/bin/jest.js --config 'C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-concurrency-jest.json' --runInBand --testPathPattern='src/(document-ai/|email-intake/document-retry.*\.spec\.ts)' --silent --json --outputFile='C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-concurrency-final-results.json'
```

Result: 16 suites / 278 tests passed, exit 0, 24.505s. No failed snapshots updated.
Coverage includes configured values 1/4/7 (prevent a replacement code ceiling),
four mock paid calls with waiting fifth, mixed completion/preparation and provider
groups, concurrent duplicate targeted claims, unchanged individual request/input/
output budgets and cooldown, plus existing UNKNOWN/lease-loss/response-save-failure/
stale-task/OIDC/source/retry tests. Synthetic provider/Drive warnings are injected
failure cases, not external calls. No known failure in executed checks.

## Build and review

```powershell
$env:NODE_OPTIONS='--max-old-space-size=2048'; npm run build
```

Final backend Nest build passed, exit 0, on the same executable tree as the 278-test regression. No executable source changed after that run. git diff --check passed; the full executable/test diff was reviewed. A focused Markdown-target check passed: 7 local links across 4 changed documents; no repository Markdown checker was found. No frontend
change, so no Angular build. No repository-wide suite, real MySQL/Google IAM or
Cloud Tasks tests, production load/memory test, container or paid evaluation.

## Delivery and operations

See [Cloud Tasks runbook](../../features/document-ai-cloud-tasks.md) and
[environment example](../../../backend/.env.document-ai-tasks.example).
No infrastructure or schema change was executed. The branch/worktree stays for
review. Local main integration requires separate approval; pushing main additionally
requires the user's personal test of current main and explicit push approval.
The exact local commit containing this record is reported in chat.

## Approved local main integration — 2026-11-29

- Explicit user instruction: merge into local main, no push or production changes.
- Main before integration: b08bc67aaa208f2400861488d2d125cefc4c447d, clean.
  Feature: da17dd0fa8951f3a24bdfa61833c3170bfddb9de, clean.
  Remote observed unchanged: 941379df2b7b3112ae32bb47acdd35bee15998d4.
- git merge --ff-only codex/document-ai-concurrency succeeded without conflicts.
  No executable follow-up change was needed. Main dependencies were reused;
  package manifests and lockfile did not change.
- Before integration, node frontend/scripts/start-local.js --print-config reported
  frontendPort=4200, backendPort=3000, apiUrl=http://localhost:3000/, main defaults.
  node backend/scripts/start-watch.js --print-config reported backendPort=3000,
  synchronize=false. backend/.env PORT=3000; inherited PORT/NODE_OPTIONS unset.
- Main's ignored local backend/.env changed only DOCUMENT_AI_MAX_CONCURRENCY=2
  to 4, preserving every other setting. RPM=60, ITPM=200000, OTPM=100000 unchanged.
  No server was started/restarted, provider called or production environment changed.
  An already-running process needs a restart to read changed .env values.

### Integration tests

Exact command, main root:

```powershell
node --max-old-space-size=768 backend/node_modules/jest/bin/jest.js --config 'C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-tasks-main-jest.json' --runInBand --testPathPattern='src/(document-ai/|email-intake/document-retry.*\.spec\.ts)' --silent --json --outputFile='C:/Users/user/Documents/ChatGPT/Keepintax - GMAIL/ai-concurrency-main-results.json'
```

16 suites / 278 tests passed, exit 0, 23.911s on da17dd0f in main.
The external temporary Jest configuration is rooted at main/backend/src and retains
the documented isolated-transpilation memory profile. Synthetic failure logs come
from mocks. No broader repository/real DB/provider/IAM/load checks were executed.

### Integration build

Main backend command: NODE_OPTIONS=--max-old-space-size=2048; npm run build.
Passed, exit 0, with full source TypeScript checking. No frontend change, so no
Angular build. No executable changes after verification; this record is docs only.

### Cleanup

Verified the exact feature path, HEAD and branch against main, no unmerged commits
or tracked/staged/untracked modifications, and no Node process using that checkout.
Only ignored backend/.env, dist and node_modules were present. Private environment
backup hash-verified at C:/Users/user/Keepintax/.private-worktree-backups/document-ai-concurrency-2026-11-29/backend.env.
Removed C:/Users/user/Keepintax/TaxMyself-document-ai-concurrency using git worktree
remove without force, preserving codex/document-ai-concurrency and its commit.
Measured removed logical file size: 959453587 bytes (about 915 MiB); physical
free-space change was not measured. Obsolete chat worktree attachment removed.

Final git diff/show checks passed. The final documentation commit hash is reported
in chat. Main is not pushed. Personal main verification and explicit push approval
remain separate requirements; no production action was taken.
