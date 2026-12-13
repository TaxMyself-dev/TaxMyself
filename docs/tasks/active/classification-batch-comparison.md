# Batch-size comparison: task 6

Completed 2026-12-13 after explicit approval to send 200 real DEV transactions
and the described profile/account context to OpenAI Responses API. The earlier
pre-approval rejection is retained in the private verification record; no bypass.

Isolated branch codex/classification-start; base b60cb856 plus the 200-row
diagnostic-script changes committed with this document. No production code,
prompts, model, validators, quota limits, schema or classifications changed.
Real owner identifiers, inputs and raw outputs remain private and outside Git.

Sample: 200 distinct expenses out of 219 eligible in 2026-10-01..2026-12-13;
113 merchants, four sources, 142 business-account and 58 home-account rows.
Six separate diagnostic rows passed 6/6 in 10.900s. Shared map: 11.587s;
initial snapshot read: 0.354s. Identical frozen inputs/map/catalog/order/model.

| Rows/request | Requests | Variant wall seconds | Valid rows | Row errors | Selected | Clarify category | Unavailable |
|---|---:|---:|---:|---:|---:|---:|---:|
| 18 | 12 | 105.976 | 195 | 5 | 101 | 56 | 38 |
| 54 | 4 | 93.991 | 190 | 10 | 127 | 44 | 19 |
| 200 | 1 | 125.054 | 178 | 22 | 135 | 43 | 0 |

All 17 requests completed with complete row sets; no failed groups, retries,
truncation or repair fallback. Three concurrent requests in fixed waves; variants
sequential 18 then 54 then 200. Single pass, not P95 or full-flow SLA evidence.
Zero USER references: valid output is not ground-truth accuracy. No provider
cached input tokens reported. Production limits remain 18/18000 chars/8192
output tokens/60s. Diagnostic limits: 200/500000 chars/600s, output capacity
8192 per 18-row unit (54/38:24576,200:98304); existing criteria unchanged.

Provider HTTP spans dominate: full 18-row calls 19.47..25.37s; 54-row calls
45.47..56.33s; all 200 123.32s. Other work 1.63..2.42s/request, including
freshness/cost/quota/body handling; local validation 0.25..8.87ms. These spans
do not separately isolate every DB/query/quota component. Pull and persistence
were excluded; no claim that 200 rows finish end-to-end within two minutes.

Validation errors: purpose/category mismatch 3/6/21, missing business-context
citations 1/4/1, ungrounded quote 1/0/0, for 18/54/200 respectively. Matrix review
found 85 differing rows across variants (pairwise differences 61/74/51).
Targeted semantic review included the differing matrix, high-risk/business
rationales and 24 stable cases between 18/54. It is not a gold-label audit of
all 600 decisions. General-shopping category used 22/44/49 times; examples
include fuel, donations and savings despite unrelated category meaning.
Catalog private/nonprivate flags explain many rejected selections. Also observed:
office-expense guesses for general retail and incorrect semantic links between
utilities and file-delivery map resources despite valid IDs/citations.

Recommendation: do not switch to all-200. Keep 18 as production reference;
54 is an experiment candidate (12s faster here, twice as many validation errors).
Next decide on catalog/purpose contract and unavailable handling, supplier/context
grounding, then shorter output; measure 200-row persistence separately. No such
follow-on implementation was performed in task 6. Stop for the user's decision.

Verification: two helper tests and node --check CLI/context/helper passed on
the diagnostic changes before paid runs; unchanged evidence reused. No app build
rerun: only CJS diagnostic tools/docs changed. Existing app-build evidence from
prior tasks remains applicable to unchanged product code, not a new full build.

Commands from backend (private owner argument omitted):
    node scripts/compare-classification-batches.cjs --prepare <approved-owner>
    node scripts/compare-classification-batches.cjs --diagnostic ../.test-tmp/batch-sample-1797145965824.json
    node scripts/compare-classification-batches.cjs --run ../.test-tmp/batch-sample-1797145965824.json
Sessions 45443/47754/27090: exit 0. Reports 1797145952209/1797146041889/
1797146142775. Full comparison 2026-12-13T07:15:42Z..07:21:09Z. All freshness
and before/after application hashes passed. Only normal cost/quota metadata writes.
Private chat deliverables contain raw reports, frozen sample, per-row review CSV,
analysis JSON, full Hebrew results and durable verification record. No integration
into main or push. This is a benchmark result, not an acceptance pass for quality.

Follow-on scheduling change: classification-rolling-dispatch.md switches the diagnostic
CLI to the same rolling pool. The figures above are still the historical fixed-wave
measurements at d3cef1c9; they were not rerun or relabeled as rolling results.
