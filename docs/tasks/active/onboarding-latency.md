# Onboarding latency optimization

## Scope and acceptance

Elazar requested one end-to-end message measurement followed by profile/server
optimizations without losing conversational flexibility or safe persistence.
Dedicated worktree C:/Users/user/Keepintax/TaxMyself-onboarding-latency, branch
codex/onboarding-latency, base main 0da45462. Main and onboarding-knowledge are
untouched. Ignored backend/.env copied from primary checkout without overwrite;
independent npm ci installs completed in backend and backend/agent. No frontend
source or dependency change. Ignored future feature ports: 4291/3091, verified
unused at configuration time. No server launched by this task.

Acceptance: reduce duplicate profile reads/model steps; preserve owner/business
checks, original current-message evidence, fresh explicit rereads, version checks
under profile locks, rollback and idempotency; retain free-form conversation and
normal agent question selection, including button-originated text. No fixed
next-question bypass or model change was introduced.

## Baseline measurement

Command from backend (with unchanged baseline agent built first):

`node scripts/measure-onboarding-latency.cjs --database=keepintax-dev baseline`

One synthetic Hebrew message: independent carpenter, active business, works
from home. Real gpt-6-luna and dev MySQL, real agent HTTP entry/SSE/persistence;
unique synthetic owner cleaned and verified. The runner starts after Firebase
verification with synthetic business authorization. It does not measure browser
rendering, Firebase verification or real account billing/access latency. It does
not bootstrap Nest or scheduled jobs. SQL counts instrument the Nest profile
DataSource, not all gateway SQL. Model counts are OpenAI answer calls, not the
separate optional Jev checks. First use/cold pool overhead is present in both runs.

| Metric | Baseline | Accepted optimized sample |
| --- | ---: | ---: |
| First text | 12716 ms | 10965 ms |
| Stream end | 14002 ms | 12184 ms |
| Persistence observed complete | 14770 ms | 12596 ms |
| OpenAI answer calls | 3 | 2 |
| Profile SQL statements | 57 | 28 |
| Profile SQL accumulated duration | 1201 ms | 550 ms |
| Saved fact fields | activity, business_stage, workplace | same three |
| Exact synthetic cleanup | verified | verified |

Accepted optimized command uses label `accepted`. These are one message per
checkpoint, not a statistical latency benchmark or a promise that all questions
will complete in this time. Main's user's reported 20 seconds was not reproduced
exactly in this synthetic boundary. Raw timing reports are ignored under
.local-ai-dev; only synthetic inputs, timing/SQL-kind metadata and tool fields
are recorded. No credentials or actual user chat content are captured.

## Implementation

- Return and reuse the profile snapshot already read by onboarding surface
  authorization. Inject its versions/fact IDs into server-produced context;
  avoid a separate context read and a model-driven prerequisite profile read.
- Request-local profile port reuses its snapshot in proposal preparation; no
  cross-request/owner cache. Explicit tool rereads always fetch current state.
  Failed writes invalidate request state. Commit still rechecks both versions
  under the existing ordered locks; no lock, expiry or authorization removed.
- Batch the two initialization inserts, eliminate repeated initialization/profile
  reads, skip an unnecessary registration seed transaction for initialized
  profiles, and run independent facts/history/summary reads concurrently after
  initialization/seed commit.
- An onboarding-only tool variant uses a server-bound current-message evidence
  reference. This corrects a measured model tendency to add punctuation to quotes;
  the host resolves it to the exact original current text. Arbitrary/old source
  references are rejected. Historical tool calls and ordinary-chat schemas remain
  accepted. Fact inference still belongs to the model, including flexible details,
  corrections, unknowns, deletion and multi-fact messages.

## Diagnostic failures and corrections

Initial runner setup needed the repository's ts-node path alias registration;
fixed before the first model sample. One initial script write used the wrong cwd
and failed; corrected with no application change. An updater initially encountered
CRLF anchors and aborted before changes; normalized its reads and removed it.

The first optimized sample and three bounded diagnostics were rejected by the
unchanged exact-evidence validator. The model wrote `העסק שלי כבר פעיל.` while
the original continued without that period. No facts were saved; failed runs are
not counted as performance successes. Exact synthetic tool inputs exposed the
contract issue; the server-bound evidence variant fixed it. An additional final
attempt failed with ECONNRESET before the HTTP/model request and made no writes.
The subsequent accepted run saved all three facts, used two model calls, had no
tool failure and verified cleanup. No acceptance criteria/timeouts were weakened.

## Verification

### Focused backend

`node node_modules/jest/bin/jest.js src/agent-onboarding/onboarding.service.spec.ts src/agent-onboarding/onboarding.summary.spec.ts --runInBand`: 2 suites / 20 passed, 90.609 s. Covers request isolation, failed-write invalidation,
foreign snapshot refusal and summary behavior. These passed before later test-only
formatting and the agent-only evidence contract refinement; service behavior is
unchanged from that checkpoint.

### Real persistence and concurrency

`node scripts/run-onboarding-dev-tests.cjs --database=keepintax-dev --persistence-only`: 14 passed with verified exact synthetic-owner cleanup. Existing competing edits, rollback, cross-owner IDs, deletion, dates, expiry and idempotency were exercised.

Added final cached-request cases with `ONBOARDING_APPROVED_DATABASE=keepintax-dev`:
`node -r dotenv/config node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/agent-onboarding/onboarding.mysql.spec.ts --testNamePattern="stale request snapshot|request-scoped replay"`: 2 passed / 14 deliberately skipped, 44.056 s. Concurrent winner survives, stale cached write fails under locks, fresh free-form save succeeds and replay does not duplicate. The first combined case exceeded 5000 ms; split concurrency and replay into independent bounded cases, preserving assertions and timeout. This is focused final-test evidence, not a full final 16-test DB run.

### Agent unit tests and types

Final profile suite: 13 passed. `npm run typecheck`: exit 0, existing Effect suggestions only. `node scripts/build-agent.ts`: both bundles built successfully.

`node node_modules/vitest/vitest.mjs run --project unit --maxWorkers=2`: 400 passed, 1 description snapshot failed, 22 skipped; 103.08 s. Reviewed the single readUserProfile description difference and manually changed only that line in tools.json. Final affected command:
`node node_modules/vitest/vitest.mjs run --project unit tests/src/agent/core/agent/agent-prompt-snapshots.test.ts tests/src/agent/tools/profile/agent-profile.test.ts`: 22 passed. No full unit rerun after the reviewed snapshot-only change.

### Lint and builds

Nest build passed before final test-only import/formatting changes; final checkpoint
below records the final build. Targeted ESLint fixed changed-file formatting.
The existing require in the MySQL helper import triggered no-var-requires; converted
to an equivalent import. Existing non-null assertion warnings are retained.

`npm run check` passed formatting but failed twice starting native tsgolint.exe
(spawnSync UNKNOWN). Direct execution confirmed Windows Application Control blocks
the file. No bypass, binary renaming, policy weakening or lint rule suppression
was attempted. Full agent typed lint is **not passing** and remains externally
blocked; successful typecheck and unit tests do not replace it. Initial incorrect
CLI executable paths were corrected to package scripts. No frontend checks are
required: no frontend code, shared frontend types, endpoints or request DTO changed.

## Delivery boundary

No schema, production data, accounting mutation, main integration, push or deployment.
Only synthetic dev owners were mutated and exact cleanup verified. The feature
requires its own review/integration approval; current running main does not include
these changes. No worker delegation was used.

## Final segmented-evidence checkpoint

After the earlier accepted sample, evidence binding was narrowed from the entire
current message to server-owned current-message segments. This avoids attaching
unrelated sentences to every fact. The model selects IDs, the server resolves
exact quotes, and unknown IDs fail closed. Final unit coverage verifies that a
fact's selected evidence excludes a separate sentence about employees.

Final command: `node scripts/measure-onboarding-latency.cjs --database=keepintax-dev segmented-final`.

| Metric | Baseline | Final source sample |
| --- | ---: | ---: |
| First text | 12716 ms | 10148 ms |
| Stream end | 14002 ms | 11426 ms |
| Persistence observed complete | 14770 ms | 12187 ms |
| OpenAI answer calls | 3 | 2 |
| Profile SQL statements | 57 | 28 |
| Profile SQL accumulated duration | 1201 ms | 765 ms |

All three facts persisted; zero tool failures, no answer-check violations,
exact synthetic owner cleanup verified. The first-text reduction is about 20%,
stream-end reduction about 18%, in this single bounded sample. No average or
p95 claim. Independent parallel pre-model reads still took roughly 3.6 seconds
in these cold first-turn samples; individual subread attribution was not added
and that residual is not claimed fixed. Provider latency also remains.

Final `npm run typecheck`, targeted 22 agent tests, `node scripts/build-agent.ts`
and changed-file oxfmt check all exited 0 after segmentation. Final Nest build
and targeted ESLint exited 0; 3 existing non-null assertion warnings. No frontend
code changed. Typed agent lint remains blocked by Windows Application Control,
not an automatic approval-review rejection. No attempt was made to bypass it.
No executable changes followed these final checks and the accepted final sample.

## Preparation attribution and quick-answer path — November 30, 2026

User explicitly requested per-preparation-read measurement, the button shortcut,
and post-change measurement on the existing codex/onboarding-latency feature.
Starting revision d3736bf2; main remains 0da45462. No main integration or push.

### Preparation measurement

Instrumented history, message-existence, settings, memories and business-directory
reads independently. A no-behavior-change sample (`prep-attribution`) recorded
3590/3595/3601/3597 ms for the four database reads and 0 ms for the directory.
Gateway instrumentation (`prep-gateway`, `prep-acquire`) separates pool acquisition
from SQL execution, recording statement kinds/table names only. Acquisition took
3219–3227 ms; the statements themselves took 34–44 ms. Process CPU during a
3332 ms read interval was 266 ms, supporting connection-wait attribution rather
than a CPU-bound query.

A diagnostic serial-read/initial-renewal-delay attempt did not remove the first
cold acquisition and was abandoned. The original lease renewal schedule is
restored; no lease safety change remains. Final solution: the existing scoped
claim transaction reads the short preparation snapshot on its already acquired
connection. It returns data only after a successful owner-scoped claim. Busy or
foreign claims expose no snapshot. Stored UI messages/settings still use their
original validators. A full 1000-row history page falls back to the existing
paginated reader; long histories are not truncated. Ordinary/older-host paths keep
the prior implementation. No schema migration or global pool limit change.

Final per-query timings remain visible in the local journey log. A final quick
sample recorded claim=273 ms; history=24, message existence=18, settings=25,
memories=21 ms; snapshot decoding/directory phase=7 ms. Total request preparation,
including profile authorization, button persistence and user-message save, was
992 ms. Timings are numeric only; no user text or identifiers in journey details.

### Quick answers and skips

Frontend sends only field/choice/displayed versions as optional onboardingAnswer
metadata alongside the same visible message. The dedicated transport forwards
it only for onboarding. Typed and dictated messages retain the original shared
chat call and free-form model path.

The backend owns the allowlist and canonical fact mapping. It requires the same
business, both matching profile versions, the currently unanswered guided field,
an allowed choice and exact matching message text. It saves through the existing
proposal/commit transaction and locked version checks. Delegates fail before
receipt reads. Stable conversation/message-derived operation IDs bind receipts
to exact field, choice and source; repeated requests return the saved profile and
changed replay metadata fails. Explicit skips are skipped, never inferred negative
answers. An unspecified workplace combination returns to the conversational
model for clarification rather than inventing its locations or dates.

Only after successful persistence does server context mark the button as applied.
The model then chooses its next question naturally; no fixed next-question chain.
Its first step does not offer another profile write, and its current source is
unset until a fresh steer; fresh typed messages/steers retain normal behavior.
An unavailable host shortcut falls back to the regular model path. Failed writes
return a conflict and never provide a saved receipt to the model.

### End-to-end post-change measurements

The boundary remains agent HTTP after Firebase verification, real gpt-6-luna and
real dev MySQL, with synthetic owner/business authorization. These are bounded
samples, not a latency percentile or a measurement of the user's browser/account
checks. Exact synthetic cleanup passed for all successful samples. No actual user
profile, production data or scheduled jobs were mutated.

| Sample | Preparation/headers | First text | Stream end | Persistence observed | OpenAI answer calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| Prior committed free text | 4283 ms | 10148 ms | 11426 ms | 12187 ms | 2 |
| Same free text after batching | 667 ms | 6631 ms | 7516 ms | 8012 ms | 2 |
| Button, first accepted sample | 1087 ms | 6000 ms | 6366 ms | 6833 ms | 1 |
| Button, final timed sample | 1087 ms | 3262 ms | 6993 ms | 7788 ms | 1 |

Commands from backend:

- `node scripts/measure-onboarding-latency.cjs --database=keepintax-dev prep-attribution`
- `node scripts/measure-onboarding-latency.cjs --database=keepintax-dev prep-gateway`
- `node scripts/measure-onboarding-latency.cjs --database=keepintax-dev prep-acquire --prep-only`
- `node scripts/measure-onboarding-latency.cjs --database=keepintax-dev prep-claim-batch --prep-only`
- `node scripts/measure-onboarding-latency.cjs --database=keepintax-dev free-text-final`
- `node scripts/measure-onboarding-latency.cjs --database=keepintax-dev quick-accepted --quick-answer`
- `node scripts/measure-onboarding-latency.cjs --database=keepintax-dev quick-final-timed --quick-answer`

Preparation-only probes intentionally unset the OpenAI key, so generation fails
without a paid OpenAI answer; they are preparation diagnostics, not successful
conversation tests. Their HTTP preparation status is still required to be 200.
The first button probe returned a safe 409 before a model call: a strict raw-parts
text parser rejected server metadata parts and returned empty text. Corrected it
to extract text from the already validated prepared message, preserving canonical
stored retry text. This failure is not a performance success.

The two button samples show remaining provider/post-generation persistence
variability: final model transport ended at 3326 ms, while client stream ended at
6993 ms. The final 3262 ms first-text number is not advertised as a constant;
remaining finalization/network delays are not claimed eliminated. The last runner
edit only tightened no-model HTTP-status acceptance and removed an unused binding;
no product behavior changed after final measurement/checks.

### Frontend verification

Independent frontend npm ci completed (engine/deprecation warnings retained).
First focused run could not compile the transport spec because it was absent
from the isolated tsconfig; added that directly affected file. Subsequent default
ChromeHeadless runs exposed a changed free-text spy call shape and the short
default window failing an existing geometry threshold. Restored the original
free-text call shape. The final run used established desktop/mobile launchers;
no CSS, geometry threshold or test timeout was changed.

PASS, exit 0, 68 tests (34 per browser):
`npm test -- --watch=false --karma-config=karma.onboarding.conf.cjs --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --include=src/app/pages/agent-onboarding/onboarding-popup.spec.ts --include=src/app/pages/agent-onboarding/onboarding.page.spec.ts --include=src/app/pages/dev-agent/dev-agent-chat.spec.ts --ts-config=tsconfig.onboarding-popup-spec.json`.
Karma emitted existing browser-shutdown warnings after success. Native button
metadata, skip field/version, unsent draft preservation, typed/voice paths and
shared transport behavior are covered. No screenshot/manual authenticated UI test
was repeated; this is not claimed as manual user acceptance.

PASS, exit 0: `npm run build -- --configuration production`, frontend hash
05ba3442fbaa9ae0, November 30 2026 14:15:04 Asia/Jerusalem, 315117 ms. Existing
budgets/CommonJS/unused-import warnings remain. Build compilation was the final
long verification step; no budget thresholds were modified.

### Backend verification

PASS, 28 tests / 2 suites:
`node node_modules/jest/bin/jest.js src/agent-onboarding/onboarding-choices.spec.ts src/agent-onboarding/onboarding.service.spec.ts --runInBand`, 81.114 s. Canonical mapping, forged/stale/mismatched metadata, precise workplace, ambiguous combination fallback, skip semantics, authorization and replay binding.

PASS, 2 selected real MySQL cases, 16 intentionally skipped, 47.968 s:
with ONBOARDING_APPROVED_DATABASE=keepintax-dev,
`node -r dotenv/config node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/agent-onboarding/onboarding.mysql.spec.ts --testNamePattern="explicit button|stale button"`.
The first attempt failed with ECONNRESET in setup, before test writes; the retry
passed with exact synthetic cleanup. Tests verify one saved fact, idempotent
receipt replay, changed replay rejection and preservation of a concurrent winner
while rejecting a stale button. Five-second case limits unchanged. The existing
prior 14-case DB pass is historical, not claimed as a new full 18-case run.

Nest build passed. Initial targeted ESLint found formatting in one new service
spec; fixed with ESLint --fix, no behavior/assertion change. Final lint result is
recorded below when complete; non-null assertion warnings are retained.

### Agent and gateway verification

Final `npm run typecheck` passed (existing Effect suggestions). A test-only unused
parameter error was fixed. The first gateway snapshot test supplied JSON strings
where AgentSqlExecutor returns decoded JSON; reviewed against the real driver
and existing gateway contract, corrected the fixture, retained its assertions.
Five focused files then passed 32 tests, including owner filters on all four
reads, same claim connection, busy/foreign/service rejection and long-history
fallback, plus request, lease and profile regressions.

PASS, exit 0:
`node node_modules/vitest/vitest.mjs run --project unit --maxWorkers=2`: 73 files /
406 tests passed, 3 files / 22 tests skipped, 114.41 s. No snapshot changes.
`node scripts/build-agent.ts` emitted both bundles. Changed-file oxfmt check
passed. Full typed agent lint remains blocked by the previously verified Windows
Application Control restriction; no bypass or rule suppression was attempted.
No need to rerun that blocked executable to relabel it as passing.

### Delivery

All changes stay in the existing feature worktree. Main and the knowledge branch
were not integrated or pushed. .env, ignored port configuration, raw reports,
.test-tmp outputs and both local journey timing files are excluded from Git.
No new application server was started or existing server stopped. No cleanup
of a live worktree was attempted.

Final backend lint, exit 0:
`node node_modules/eslint/bin/eslint.js src/agent-onboarding/onboarding.service.ts src/agent-onboarding/onboarding.service.spec.ts src/agent-onboarding/onboarding-choices.ts src/agent-onboarding/onboarding-choices.spec.ts src/agent-onboarding/onboarding.mysql.spec.ts`: zero errors, six non-null assertion warnings. The earlier command included an unused misspelled spec pattern; the final command above used the exact changed files. Type-only imports were organized after review; this does not change runtime behavior. Product checks were not rerun for documentation/test-format/type-import organization alone.

## Authorized local main integration — 2026-11-30

Elazar explicitly requested integration into local main. Fast-forwarded main
from 0da45462 to 1159c2c0 (codex/onboarding-latency), without conflicts or
executable changes during integration. The onboarding-knowledge branch was
not integrated. No push was performed.

### Main integration verification

Main port configuration: frontend 4200, backend 3000, API http://localhost:3000/;
backend synchronize=false. Agent npm run typecheck and node scripts/build-agent.ts
passed; both runtime bundles were rebuilt on main. Five focused agent Vitest
files passed 32 tests. Backend onboarding choice/service Jest suites passed
28 tests, followed by a successful Nest build. Frontend popup/page/chat focused
ChromeHeadlessDesktop checks passed 34 tests. All commands exited 0.

Reused exact source-tree evidence at 1159c2c0: broad agent unit checks passed
406 tests (22 skipped); desktop/mobile UI checks passed 68 tests; frontend
production build passed (hash 05ba3442fbaa9ae0), with existing warnings. These
were feature-revision results, not repeated broad runs on main. Full typed
agent lint remains blocked by Windows Application Control; it is not reported
as passing. No further paid model/DB measurements were run for integration.

### Cleanup and retained local files

Verified a private SHA256 backup of 553 local files (1,775,507 bytes) at
C:\Users\user\.codex\private-backups\TaxMyself-onboarding-latency-20261130-142750.
The backup has protected permissions. Both untracked timing logs were preserved
there, and no feature development server was active. Source HEAD, branch,
clean tracked status and ancestry in main were checked before removal.

Invoked git worktree remove without force. Git no longer lists the feature
worktree, but C:\Users\user\Keepintax\TaxMyself-onboarding-latency still contains
residual files/directories. No force removal or manual recursive deletion was
performed. Cleanup is partial; recovered storage was not measured reliably.
The codex/onboarding-latency branch and commits are retained. Primary main's
pre-existing untracked backend/journey-timings.local is preserved.

Main still requires Elazar's personal test and explicit approval before push.
This delivery-record commit changes documentation only.
