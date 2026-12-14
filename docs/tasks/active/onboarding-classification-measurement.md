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
