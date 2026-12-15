# Onboarding classification timing and output comparison

- Status: `MANAGER_REVIEW`
- Branch: `codex/onboarding-classification-measurement`
- Base revision: `b8720779`
- Date: 2026-12-15 (Asia/Jerusalem)

## Browser timings

In DevTools, filter Console for `ONBOARDING_CLASSIFICATION_TIMING`.
Use `runId` to group the eligible click, first increase in the rendered
saved-counter, and first newly rendered recognized-expense row. `elapsedMs`
uses a monotonic browser clock. An unopened results step cannot emit the row
milestone. With `baselineKnown:false`, there were no previously loaded results
for comparison, so treat the logs as first observed renders. A run without new
recognized expenses may emit only the click or click and counter events.
Logs contain no transaction, owner or business details. The result endpoint and
polling cadence are unchanged.

## Controlled live-model comparison

The first comparison below is from revision `56efb38f`, where the concise
variant changed wording only. The script now runs the compact contract
comparison documented at the end.

Run from `backend` with DEV configuration, the authorized Cloud SQL connector
and active Google Cloud application credentials:

```sh
node -r ts-node/register/transpile-only -r tsconfig-paths/register scripts/compare-classification-output.cjs
```

Set `KEEPINTAX_DIAGNOSTIC_SQL_CONNECTOR` to the installed Cloud SQL Connector
package, `KEEPINTAX_RESET_CONNECTION` to the DEV instance connection name, and
`KEEPINTAX_RESET_IPTYPE` to its configured `PUBLIC` or `PRIVATE` connection type.
The CLI requires DEV cost metering, checks the connected database name, and uses
the real quota store and cost recorder. The fixture is synthetic and sends no
account data. The CLI has no path to banking, profile, classification or expense
writes. Normal quota and cost records are produced by the comparison itself.

| Order | Variant | Request total | Provider headers | Output tokens | Valid rows |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | Baseline | 29.454 s | 28.837 s | 4,942 | 18/18 |
| 2 | Concise | 28.417 s | 27.790 s | 4,921 | 18/18 |
| 3 | Concise | 28.320 s | 28.048 s | 4,740 | 18/18 |
| 4 | Baseline | 26.261 s | 25.982 s | 4,739 | 18/18 |

Model `gpt-6-luna`, same 18 input rows, same schema, catalog, limits and validator.
All four calls matched the purpose, category and clarification expectations.
Reviewed all three ambiguous cases per run. Each question asked for the missing
item, supplier or business use. No quota queue wait (`quota.wait`) was recorded.
Provider-header time includes network and provider processing. Provider-side
queue and compute time are not individually observable here. The two later
requests reused provider prompt cache, one per variant.

Mean request total was 27.86 s baseline and 28.37 s concise. Mean output was
4,841 and 4,831 tokens respectively. This one synthetic profile and two requests
per variant provide no meaningful speed advantage or production-quality
guarantee. Normal requests keep the existing instructions. No end-to-end DEV
browser time was measured for this frontend revision.

## Verification

- Live model CLI above, session 91545, exit 0, four billable provider requests.
- From `frontend`, `npm test -- --watch=false --browsers=ReturnDesktop,ReturnNarrow --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.render.spec.ts --karma-config=<verification-dir>/karma.loader.cjs`.
  Session 62312 passed both widths on the final frontend source. In the earlier
  combined run, 57 component cases passed at each width. The render fixture
  needed to restore its initial state after the click assertions to preserve
  its existing reminder check. The rerun covered that fixture and the final
  row-count detector.
- From `backend`, `npm test -- --runInBand src/classification-preview/preview.model.spec.ts`.
  Session 55931, exit 0, 12 tests passed, including identical diagnostic and
  production request bodies with the baseline instructions.
- Local command records and logs: `%TEMP%/keepintax-onboarding-browser-timing`.
  Angular and Jest are the focused compilation gates. No release build was
  required for the scoped instrumentation and diagnostic-only switch.
- Schema, production paths, accounting rules and public contracts are unchanged.
  No local main integration, push or deployment.

## Follow-up: compact response contract

The opt-in diagnostic returns purpose, subcategory ID, one reason, exact
source quotes, and a single nullable question. A null subcategory with a
question means clarification, and a null subcategory without a question
means no category is available. The diagnostic adapts these fields to the
existing validator and retains allowed category, evidence and row-ID checks.
The ordinary automation call and the interactive preview use the full contract.

Same DEV command as above, session 76509, exit 0. Six actual `gpt-6-luna`
requests. The model, transaction payload, profile, map, catalog, reasoning
effort, token cap and quota coordination were the same within each cohort.
The compact schema removed the verbose connection and duplicate fields and
its instructions no longer requested them. All fixtures are synthetic, using
one business profile. No customer data was read or changed.

| Run | Rows | Contract | Request | Provider headers | Output tokens | Valid / expected |
| ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 1 | 18 | Baseline | 26.956 s | 26.605 s | 4553 | 18/18 |
| 2 | 18 | Compact | 12.983 s | 12.684 s | 2187 | 18/18 |
| 3 | 18 | Compact | 11.142 s | 10.851 s | 2166 | 18/18 |
| 4 | 18 | Baseline | 27.314 s | 27.018 s | 5047 | 18/18 |
| 5 | 6 | Compact | 6.573 s | 6.282 s | 940 | 6/6 |
| 6 | 6 | Baseline | 14.123 s | 13.822 s | 2096 | 3/6 |

In the 18-row comparison the mean fell from 27.135 s to 12.063 s
(15.073 s, 55.5%). Average output use fell from 4800 to 2176.5 tokens (54.7%).
The compact contract covered all expected questions, including distinguishing
two business categories, asking for a split on a mixed purchase, and resolving
unclear bank text. The baseline's three edge-case failures were
`BUSINESS_CONTEXT_REQUIRED`: their evidence lacked the mandatory combination
of profile and transaction/answer citations. The same rule passed all six
compact rows. The single edge pair is insufficient to quantify accuracy
improvement. No `quota.wait` events were observed. These are request metrics,
with no end-to-end browser or import timing.

Focused verification in `backend`:

- `npm test -- --runInBand src/classification-preview/preview.model.spec.ts src/classification-preview/bulk-preview.domain.spec.ts`
  (91445). The model tests passed (12). The domain suite initially hit a
  TypeScript issue because the factored schema helper erased its input type.
- `npm test -- --runInBand src/classification-preview/bulk-preview.domain.spec.ts`
  (28515), exit 0, all 9 tests passed after using a type-preserving generic.
  The change is erased
  at runtime, so the provider measurements and earlier model-test results
  still apply.
- Durable command log: `%TEMP%/keepintax-compact-transport/verification.txt`.
  Backend focused compilation only. The experiment does not change storage,
  the public contract, deployment, or standard classification behavior.

## Paired 234-row DEV replay

The user authorized two temporary replays of the exact DEV cohort with backup
and restoration. The original cohort contained 119 classified, 91 waiting,
14 blocked, and 10 failed rows. The measurement uses the app's worker and
saved-result query, a loopback-only authenticated measurement bridge, and the
actual onboarding results component in Chrome with its normal polling. Timing
begins when the measurement bridge receives the browser's start request,
after account and mapping setup.

The opt-in runner uses `--approved-paired-234 <owner-email> 234` with
`LIVE_CLASSIFICATION_VARIANT=baseline` or `compact`. Run the read-only browser
preflight using `LIVE_CLASSIFICATION_PREFLIGHT_ONLY=1`. The compact run requires
the baseline's `cohortHash` in `LIVE_CLASSIFICATION_BASELINE_COHORT`. Both runs
take the existing worker lock and verify the already-enabled consent without
changing its value or version. The normal worker checks still run for every
model send and write. The runner verifies the baseline and takes a private,
ignored backup before any reset. It restores the selected items, cache overlay
and original slim rows after each run, under the lock, and checks that the
restored rows exactly match the backup. It only removes temporary classifications
that were written successfully by the run and still meet the one-time automatic
classification safeguards.

The paired driver requires the first run to finish, restore 234 rows, and pass
the protected-data and browser checks before starting the second run. Runtime
logs are under `%TEMP%/keepintax-paired-234`; private row-level artifacts stay
under the worktree's ignored `.test-tmp`.

### Paired results, 2026-12-15

Measured runner edits on base `e503d729`, using the same `gpt-6-luna` model,
identical cohort hash, up to 18 rows per request, and peak concurrency of
three. Both runs made 18 real model requests. No quota queue wait was recorded.
The browser saw zero selected pending rows at completion in both runs.

| Observation | Full response | Compact response |
| --- | ---: | ---: |
| First classification saved | 31.851 s | 17.181 s |
| First new recognized expense visible | 35.409 s | 20.419 s |
| Last model batch finished | 173.235 s | 92.881 s |
| Worker finished | 207.826 s | 154.229 s |
| Browser showed final results | 208.485 s | 154.564 s |
| Classified | 117 | 124 |
| Waiting for clarification | 91 | 57 |
| Blocked | 19 | 13 |
| Failed validation | 7 | 40 |

The first visible expense appeared 14.990 s earlier (42%), and the final
screen appeared 53.921 s earlier (26%). This is one paired replay. The
timings include normal component polling, saving and validation; they exclude
bank-data import, profile preparation, the backup and restoration.

The final state matched for 170 of 234 rows. Of 108 rows saved by both,
96 had the same subcategory ID. The remaining 12 had different category IDs.
31 baseline questions became failures in the compact run. Compact validation
rejected 34 with missing required business context citations, five for a
category/purpose mismatch and one for an ungrounded quote. Full validation
rejected three for missing business context and four for category/purpose
mismatches. The evidence validator was the same in both variants.

Reviewed 27 transaction pairs manually against the supplied bank description,
business context and the reasons or questions: eight changed categories,
five saved only by full, five saved only by compact, four changed unresolved
outcomes, and five with matching saved categories. Clear consumer cases
usually agreed in that review. Compact provided a sensible narrower category
for an explicit card fee, and more cautious clarification on home electricity.
It also treated two restaurant charges as deliveries without a delivery clue
and proposed a software category for a generic transfer whose purchase was
unclear. The full run supplied useful clarification questions for loan or
card debits that the compact run marked failed. The sample is not independently
labeled ground truth. The greater saved count alone is not evidence of
preserved quality, and the paired run shows a clear clarification regression.

Verification:

- `node --check` on the runner and replay helper; existing write-scope and
  consent guard tests via `node --test backend/scripts/lib/initial-classification-guard.test.cjs`,
  3 passed. No app build was required for the diagnostic-only changes.
- Read-only live Chrome preflight, session 46724, exit 0. Existing saved
  counter 119 and exact guarded cohort of 234 verified before mutation.
- Paired DEV runs, session 57597. Full run
  `033df82c-3911-4460-8d6b-8b7865706e4e`, compact run
  `a810acbc-ade2-4634-a9a3-06e01df6ca41`. Both exit 0 and both live Chrome
  checks passed. The loopback bridge logged three transient result-read errors
  during the full run and two during the compact run. Normal polling recovered
  and observed completion in both cases.
- Both runs confirmed restoration of all 234 rows against their original
  backups. Protected data, financial inputs and out-of-scope rows passed
  postchecks. No main integration, push or deployment.

## Follow-up: write queue and grounded compact response

The existing compact contract was replayed on the same 234-row cohort with
`LIVE_CLASSIFICATION_WRITE_TIMING=1`. The queue timestamp is recorded on
handoff to the writer. Time before the transaction includes queue wait and
any complete-group check. A row status is taken from the private post-run
audit. Timing spans are nested; do not add `guard.preflight` and its catalog
or profile subspans.

The browser finished at 153.782 s. The last automatic classification saved at
111.937 s. The remaining 105 status writes were 73 waiting, 28 failed, and
four blocked. Their write spans totaled 40.493 s, including 28.626 s in
preflight, 10.026 s of that in catalog freshness checks and 5.845 s in profile
checks. Median write duration was 368 ms for a status and 677 ms for a saved
classification. Median handoff-to-write was 67.5 s for waiting and 10.1 s
for classified. All 234 rows were restored.

The new opt-in compact response gives the profile and purchase evidence
distinct slots, and makes the category status explicit. A clarification
can carry one question and no purchase conclusion. The server still validates
original-source quotes, the row set, category IDs and category/purpose fit.
The default transport and automatic classification remain on the full contract.

Read-only DEV checks used the 31 transactions that previously changed from
waiting to failed, plus six matched classified controls. The first pass
returned 29 questions and matched five controls, with no validation rejections.
Two generic provident-fund deposits were assigned a subtype without grounds.
After clarifying the instruction about subtype evidence, the second pass
returned 30 questions, matched all six controls, and had zero rejections.
One loan-interest debit was still proposed as business based on the account
prior although the loan purpose was unknown. That residual discrepancy is
not a validation failure and is visible in the private audit.

An attempted full grounded run ended after DEV connection timeouts affected
five model groups, including failures in a post-response freshness read.
Its timing and quality are excluded. All 234 original records were restored
before retrying. The paired runner now keeps up to eight idle DEV connections
warm for up to a minute; the application connection settings were untouched.
Both variants were rerun from the same verified snapshot with this pool.

| Observation | Full baseline | Grounded compact, serial guards |
| --- | ---: | ---: |
| First recognized expense visible | 31.445 s | 19.383 s |
| Final screen | 176.789 s | 158.310 s |
| Last model batch | 165.134 s | 80.852 s |
| Classified | 120 | 138 |
| Waiting | 83 | 88 |
| Blocked | 17 | 7 |
| Failed | 14 | 1 |

Both runs admitted 18 calls and finished with zero pending rows. The one
grounded validation rejection was an ungrounded quote. In the two quality
audits, 114 rows were saved by both versions; 100 had the same subcategory ID.
Reviewed 27 pairs manually across changed categories, saves unique to either
version, changed unresolved outcomes, and consistent controls. The short
response asked for details instead of assuming internet service from an
opaque payment label, and handled an explicit card fee. An unresolved
mortgage payment was still saved as generic shopping in one case. Some
business-purpose decisions for loan interest or transport stayed ambiguous
without a receipt or user confirmation. Fewer validation errors do not
establish higher accounting classification accuracy.

### Isolated outcome-write overlap

The last run used the same grounded response and started the existing catalog
freshness read alongside the remaining transaction-local rules and item-state
checks for waiting, blocked and failed outcomes. It kept one writer and waited
for both checks before issuing any update. Classified rows used the original
write sequence. No freshness check, authorization requirement or lock was
removed. The overlap is enabled only by the diagnostic runner.

| Observation | Grounded serial | Grounded overlap |
| --- | ---: | ---: |
| First expense visible | 19.383 s | 18.339 s |
| Final screen | 158.310 s | 144.371 s |
| Last model batch | 80.852 s | 78.860 s |
| Median status write | 365.806 ms | 307.448 ms |
| Median status preflight | 253.761 ms | 205.283 ms |
| Classified / waiting / blocked / failed | 138 / 88 / 7 / 1 | 135 / 91 / 7 / 1 |

The direct median status-write difference was 58 ms. End-to-end time was
13.939 s shorter in this pair of live runs. The model outputs and the number
of saved classifications varied between runs, so the full duration difference
cannot be attributed to the guard overlap alone. All three warm-pool runs made
18 model calls, passed the live Chrome check, had no provider-call transport
failure, and restored all 234 rows. No deployment, main integration or push.

### Verification record

- DEV command from `backend`: `node scripts/measure-progressive-classification.cjs --approved-paired-234 <owner-email> 234`.
  Instrumented old compact run: session 86180, report
  `42bcd522-a4d5-442a-b982-90b751a3c3c8`. Targeted read-only runs:
  sessions 43351 and 86075. Interrupted grounded attempt: session 95524,
  exit 1 due to DEV connection timeouts, restoration confirmed.
- Warm-pool sequence: session 43724, exit 0. Reports
  `a90e2e59-c849-4407-bd22-6be67d2b51d9` (baseline),
  `4d075ae7-376a-497a-baf6-d6b0a9e334fd` (grounded), and
  `f9c04cb4-9fb8-438f-a97c-6d1d8159013e` (grounded overlap).
- `npm test -- --runInBand src/classification-preview/bulk-preview.domain.spec.ts src/classification-preview/preview.model.spec.ts`,
  22 passed, session 20400. Later change to the loan/deposit guidance was
  exercised in the read-only repeat and live runs with the same parser.
- `node --test scripts/lib/initial-classification-guard.test.cjs`,
  3 passed in session 20400.
- `npm test -- --runInBand src/auto-classification/auto-classification.service.spec.ts --testNamePattern="overlapping outcome checks|ready classification ahead|does not persist after external"`,
  14 passed and 36 outside the selector, session 44547.
- Durable record `%TEMP%/keepintax-compact-clarification/verification.txt`.
  Row-level audits remain in ignored `.test-tmp`. No broad release build
  was required for the opt-in backend and diagnostic changes.

## Local main for manual DEV verification

Elazar approved local main integration for personal testing on 2026-12-15.
The explicit onboarding classification dispatch on `keepintax-dev` now
selects the grounded compact response and overlaps catalog and row-state
checks for outcome-only writes. The browser action must start an eligible
run. Previously finalized results are displayed as before. Background
dispatch, the public preview and non-DEV databases retain the original
transport and write order. The existing quota coordinator is used at runtime.
No database schema or local launch configuration changes.

Local main pre-integration configuration was checked with
`node frontend/scripts/start-local.js --print-config`, the backend's
`node -r dotenv/config` effective environment, and an active port check.
Frontend 4200, backend 3000, API `http://localhost:3000/`, database
`keepintax-dev`. Both ports were free at the check. Manual local verification
has not yet been performed, and no remote update is authorized.

Focused backend integration checks at the activation candidate, session 87656:
`npm test -- --runInBand` on the auto-classification service, preview service,
preview model and bulk domain specs with the selector
`keeps onboarding admission open|continues approved batches|overlapping outcome checks|ready classification ahead|does not persist after external|grounded response|grounded business proposal|compact shape`.
All 20 selected tests passed (104 outside the selector), including both the
DEV dispatch and the non-DEV fallback. Earlier Chrome render checks apply
to the unchanged frontend source. The task was verified locally; the previous
234-row benchmark used the diagnostic harness. The activation test still uses
the ordinary application's own connections and quota setup in manual DEV.
