# Canonical profile memory

Base: dfe299f69d59d495b59210f5670f7fa376afa3c3; branch codex/profile-memory;
worktree C:\Users\user\Keepintax\TaxMyself-profile-memory.
User authorizes implementation and development data-structure changes. Main
integration and push are not authorized. Main remains at the base revision.

## Acceptance and implementation

Facts remain canonical, with one fresh allowlisted projection per model request.
Historical profile snapshots/tool results are compacted before history folding;
stored transcripts remain intact. Fresh profile context is not persisted inside
settings. The host readMemory path omits presentation/audit/approval queries.
Tool mutations return receipts and advance only affected scope versions.

Pure guidance/recall does not constitute new profile information. Mixed messages
still retain volunteered facts. Empty share/defer writes fail before proposal
creation. Exact current-message evidence, access checks, locked versions,
concurrent-write exclusion, idempotency, transition/correction and deletion
semantics remain. No fixed questionnaire or extra classifier model was added.

Approved summaries use a separate append-only document table. They do not change
fact versions. UI reopening retains approved text and marks stale source versions.
Forgetting removes affected new/legacy approvals; migration cannot resurrect them.
Legacy business_fact memories stay stored, but only preference entries from the
legacy store enter automatic model context. No unvalidated legacy migration.

Numeric chat-server-answer events expose preparation, actual provider attempts,
first text, model tokens/tools and durable answer completion using a server stream
UUID. No profile text, prompts or user identifiers enter this timing log.

## Schema and scope

New additive migration: backend/scripts/migrations/2026-12-01_profile_memory_summaries.sql.
Required deployment order: apply migration, then deploy runtime. The guarded
schema runner now reads both SQL files. The same additive SQL is in cutover.sql.
Creates sixth owner-scoped table and idempotently backfills existing approved
summaries; retains original data/tables. No accounting entities or production data
were changed. Development keepintax-dev migration --check and --apply passed,
verified six table column sets (20/9/7/17/6/7). Combined SQL SHA256 before script
formatting: 78725ec49f13afc604eabb3b4b0c3c079340a4ed8586f0ccbe5cb79ed37ca53b.

Environment copied ignored; independent npm ci in backend, agent and frontend.
No shared dependencies. Ignored local ports 4293/3093; no app servers started.

## Verification commands and evidence

Commands are run from their package directory. No test thresholds/timeouts changed.

- Agent: node node_modules/typescript/lib/tsc.js --noEmit passed (JS TypeScript6
  structural fallback). Native npm run typecheck blocked by Windows spawn UNKNOWN
  for tsc.exe. This is not native Effect diagnostic coverage.
- Agent: npm run check attempted; formatting passed after GUIDE formatting;
  typed lint blocked by spawnSync tsgolint.exe UNKNOWN. No control bypass used.
- Agent: npm run build passed, including generate-i18n and both bundles.
- Agent full: node node_modules/vitest/vitest.mjs run --project unit --maxWorkers=2:
  420 passed, 3 timeout failures, 22 skipped, 79 files. Failures were dictation
  capacity loop and two question-flow cases. Selected rerun --maxWorkers=1 passed
  question flow plus all selected changed-boundary tests (39 passed, dictation
  timeout remained). Dictation isolated then passed 2/2 in 2.71s; unchanged main
  dfe299f6 also passed 2/2 in 2.58s. These are separate runs, not a single all-green
  full suite. Initial broad run 419 passed/4 failed: tool budget exceeded by110
  chars and expected tool schema snapshot changed; shortened the description,
  reviewed exact snapshot diff (includeHistory + description), affected25 passed.
- Earlier focused profile/endpoint/saved-reply/timing tests: 33 passed in5files.
- Backend: node node_modules/jest/bin/jest.js
  src/agent-onboarding/onboarding.service.spec.ts
  src/agent-onboarding/onboarding.summary.spec.ts
  src/agent-onboarding/onboarding-choices.spec.ts --runInBand: 32 passed/3suites.
  npm run build passed.
- Real DB: ONBOARDING_APPROVED_DATABASE=keepintax-dev node -r dotenv/config
  node_modules/jest/bin/jest.js src/agent-onboarding/onboarding.mysql.spec.ts
  --runInBand: final22/22 passed, 187.573s, including atomic rollback, simultaneous
  confirmation, source/scope isolation, expiry, idempotency, stale buttons, separate
  summaries/staleness/deletion and minimal readMemory/no-op rejection. Earlier
  full attempt11passed/11failed:9 timeouts,2 empty-fact legacy fixtures. Fixtures
  now contain real facts while retaining original expiry/ownership assertions;
  no timeout increase. Targeted six cases passed before final full success.
- node --test scripts/onboarding-test-target.test.cjs:4/4 passed.
- Frontend: npm test -- --watch=false --karma-config=karma.onboarding.conf.cjs
  --browsers=ChromeHeadlessDesktop
  --include=src/app/pages/agent-onboarding/onboarding-popup.spec.ts
  --include=src/app/pages/agent-onboarding/onboarding.page.spec.ts
  --ts-config=tsconfig.onboarding-popup-spec.json:23 SUCCESS.
  npm run build -- --configuration production passed; existing CommonJS warnings
  and initial bundle3.18MB vs warning budget2MB retained. No authenticated browser
  manual test performed.
- Formatting: oxfmt --check changed agent sources/tests +GUIDE passed;
  Prettier changed Nest service/tests/scripts; node --check diagnostic script.
  git diff --check passed. No dependency/lockfile changes.

## Bounded real-model measurements

Command: node scripts/measure-onboarding-latency.cjs --database=keepintax-dev LABEL
--populated --scenario=guidance|mixed|recall. Synthetic24-fact profile +two prior
message pairs containing old full UI contexts. HTTP boundary AFTER Firebase auth;
not browser keystroke-to-text. Three successful samples, no p95/stability claim.

| Label | First text | Stream end | Model input | Fact counts | Mutation |
| --- | --- | --- | --- | --- | --- |
| memory-guidance-b |5921ms|10356ms|4684|24 to24|none|
| memory-mixed-final |7120ms|8560ms|4680|24 to25|one employment fact|
| memory-recall-b |3847ms|7873ms|4636|24 to24|none|

All three HTTP200, one model HTTP call, cleanupVerified=true. Guidance asks the
original reported classification-info question. Mixed response saves part-time
employment and continues with a useful business-stage question. Recall reflects
the synthetic stored facts. Existing saved-reply shortcut becomes visible only
after actual commit (mixed tool892ms); no save confirmation before durability.

Guidance prep1336ms/provider wait4274ms; mixed prep1236ms/provider wait3313ms;
recall prep616ms/provider wait1765ms. Provider readiness is not first text.
Answer persistence can continue seconds after text; streamEnd is separately shown.
Prior actual user call26743tokens/47seconds is a DIFFERENT dataset/revision, so
these synthetic numbers are not a direct controlled before/after claim.

Mixed bundle SHA256 bb0d2b67d3aff4259245c85a97ae3a636c19c9a479ba040a8fd47e8291356609;
recall bundle f930b69dcf03b0e9007341ea0b1105296b5bc99cf74e65680f3cb8cd5b09e22f.
Between them only formatting/server-generated timing correlation changed; later
build regenerated unchanged i18n. Raw private reports retain source hashes.

Two other samples failed DB initialization/seeding with ECONNRESET, without a
valid latency result. Initial guidance fixture duplicated registration, fixed
before paid model use. The recall failure also interrupted cleanup/reporting;
its exact synthetic owner was independently found and cleanup verified. Diagnostic
finally now records cleanup errors and the synthetic owner in ignored reports.
Optional background fiber-interruption warnings during disposal remain visible;
no production suppression was added. Database network stability and provider wait
remain independent risks. Three samples cannot establish stable4-second latency.

## Implementation handoff before integration

Local feature commit only. No main integration, push or worktree cleanup yet.
The feature requires manual review on the actual account and native checks in an
environment that can execute the installed compiler/linter before release.
Final review: save timing emits answer_save_failed rather than answer_saved when
the existing transcript save handler logs a failure; save/hook semantics remain
unchanged. Measurement success paths are unaffected. Final stream-focused tests
passed16/16 in3files (agent-chat-response, profile-turn-timing, onboarding-saved-reply),
and the bundle rebuilt successfully after this numeric-observability fix.
JS structural typecheck was also rerun successfully before this final boolean-only
timing change. Local Markdown link check verified8 links in the three changed docs.

## Authorized local main integration — 2026-12-01

Elazar explicitly requested local main integration to test onboarding again.
No GitHub push is authorized. Main initially c7415140, then b265c1f3 added only
another task's completion documentation. Candidate b785a952 merges both into
codex/profile-memory without conflicts. Dependency manifests/locks unchanged;
main's intervening document-AI/cost changes are outside onboarding source files.

Pre-integration effective configuration checked with:
node frontend/scripts/start-local.js --print-config
node backend/scripts/start-watch.js --print-config
Frontend4200, backend3000, API http://localhost:3000/, synchronize=false.
No main worktree port override and no process PORT override; backend/.env PORT3000.
No running development server was found using the feature worktree.

Combined-tree verification (same source, later merge was documentation only):
- Agent Vitest --project unit --maxWorkers=1: 8files/65tests passed; selected
  profile projection/tools/saved reply/timing/context/HTTP/prompt/harness checks.
- JavaScript TypeScript structural check --noEmit passed. Previously documented
  native compiler/typed-lint execution limitations remain, not claimed passing.
- Nest focused onboarding service/summary/choice suites: 3suites/32tests passed.
- Angular onboarding popup/page ChromeHeadless:23 SUCCESS; shutdown warned that
  headless Chrome did not exit within its kill grace period; tests completed.
- Angular production build passed, hash e2875c7acffccecd, 244026ms; existing
  bundle/style/CommonJS/unused-import warnings remain.
- Guarded schema --check: keepintax-dev, six tables present, expected SQL hash.
  No migration writes or real-model calls repeated for integration. Reused prior
  real-DB22/22 evidence because all store/migration inputs are unchanged.

Private cleanup backup: C:\Users\user\Keepintax-private-backups\profile-memory-20261201-233826.
Includes backend/.env, ignored local evidence/configuration and inlang local
state. Hash verification and worktree removal will finish after all builds exit.
Branch/commits are retained. Main server/agent bundles will rebuild after FF.
### Main verification and cleanup outcome

Local main fast-forwarded to a368b18f (feature source 0cb3a33d plus reviewed
integration merges/documentation). Main remained clean before this final
status-only documentation commit. No push was performed.

From primary checkout, npm --prefix backend/agent run build passed, including
i18n generation and agent/worker bundles. npm --prefix backend run build passed.
Fresh main dist includes readMemory and independent summary storage. Main-local
schema runner --check also passed against keepintax-dev/six tables; its working
copy SQL hash is 437ab91368eb023f99f958c960af0915467515d78e77a2517b4a742a2cf344fa.
No SQL write/reset, paid model request or application server launch was repeated.

Cleanup preconditions verified exact absolute feature path, branch
codex/profile-memory, HEAD a368b18f, clean tracked/staged state, no non-ignored
untracked files, ancestry in current main, and no feature development processes.
46 private environment/configuration/evidence/inlang files (1,215,131 bytes)
were hash-verified against source and backup before removal. Backup is outside
Git at C:\Users\user\Keepintax-private-backups\profile-memory-20261201-233826.

Non-force git worktree remove unregistered the worktree but reported Filename
too long while deleting Windows files. Native PowerShell/.NET cleanup using the
validated extended absolute path removed all remaining source/dependency/cache
contents. Final directory enumeration is empty and Git has no worktree entry.
The empty C:\Users\user\Keepintax\TaxMyself-profile-memory directory remains:
Windows reports another process holds it open. No unrelated/user process was
closed to release it. Branch and commits are preserved at a368b18f. Total storage
reclaimed was not measured; optional redundant size inventory was stopped.

Main is ready for Elazar's manual onboarding test on frontend4200/backend3000.
GitHub main push still requires his explicit confirmation of testing this main
revision and separate push approval. Native compiler/typed-lint limitations
remain documented; structural types, focused tests and builds are the executed
checks, not an all-green native/full-suite claim.