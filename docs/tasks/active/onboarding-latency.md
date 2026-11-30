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
