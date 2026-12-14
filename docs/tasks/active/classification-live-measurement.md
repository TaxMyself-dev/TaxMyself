# Real progressive classification timing: blocked by owner readiness

2026-12-13; application1420ed56,isolated codex/classification-start. User requested
real first saved/first displayed/whole-completion measurement; no integration/push.

Read-only inventory: both registered DEV demos0 pending/20 cached. User then
approved saving200 personal DEV rows. Exact current personal recent-window inventory
had166 failed,37 classified,12 waiting,4 blocked,0 pending. User specifically
approved retrying only166 failed rows. Never reset existing classifications/questions
or expand dates to manufacture200. No owner address/IDs/raw rows committed to Git.

Added measure-progressive-classification.cjs and opt-in live Angular fixture/config.
Exact owner/business/date/failed-sample gates; canonical dedicated advisory lock;
private verified before-snapshot; guarded owner-scoped166 failed→pending retry;
canonical activation/prewarm/provider/persistence methods,18 rows/max3,original
model/prompts/validators/quotas; input admission scoped to selected IDs only;
original freshness and per-write protected-state guards remain authoritative.
Private loopback-key bridge serves real saved-result reads from canonical service.
Actual SetupComponent1s polling and DOM/frame observations; no result/model mocks.
Not normal Firebase/login HTTP stack,OAuth,bank pull or UI bootstrap timing. Record
commit acknowledgments separately from counter/new recognized row DOM/viewport and
normal final-poll display. Respect existing recognized-business display scope.
No forced faster final fetch,automatic retries,fake data or quality-threshold changes.

Attempt9366 was blocked at canonical authorizeOnboarding: no active saved approved
business-understanding fact (required fields themselves complete). It executed no
model/commits/browser work. Restored166 items from private backup. Independent
audit89339 exit0 verified exact entire cache/slim/item/preference/protected snapshots;
all37 existing classifications preserved. This is NOT a completed benchmark.

Metrics:first committed result=not measured;first saved result displayed=not measured;
whole classification completion=not measured. No synthetic unit timings substituted.
Normal application requires owner approval of business understanding through DEV UI.
Do not invent facts/approval or bypass this check to obtain timing. After real UI
approval,prior166-row retry authorization remains valid; repeat no consent question.
Early readonly approval preflight now runs before retry writes; canonical gate kept.

Verification: node --check CLI/config passed; live fixture TypeScript noEmit passed
before data attempt and after observation semantics refinement. Full live browser
path unexecuted due readiness block,not claimed passing. Independent recovery audit
passed. Only diagnostic CJS/spec/config/docs changed; no app/core/build inputs changed,
so previous Nest/Angular/service evidence reused,not rerun for diagnostics only.

Private chat records: live-measurement-verification.md, live-measurement-run.log,
live-measurement-attempt.json, live-measurement-recovery-audit.json. Backup/report
ignored under .test-tmp. No private session key retained or public endpoint added.

Explicit command after owner readiness (from backend):
node scripts/measure-progressive-classification.cjs --approved-retry-failed <approved-owner-email> 166
This affects actual DEV classification data and metered model usage; invocation
requires the owner's explicit prior scope approval,not just presence of the flag.


## Real pending-sample attempt, 2026-12-13

Application revision 1420ed56; diagnostic base a924793b plus pending-mode admission.
Owner completed the normal understanding approval. Exact available authorized
sample was 182 pending rows, not 200; no existing classifications reset to fill it.
18 rows/request, max 3 concurrent, original model/prompts/validation/input limits.

Real wall-clock observations (not synthetic test timings):

| Observation | Seconds |
| --- | ---: |
| Map prewarm, before timed worker | 9.09 |
| First saved classification commit | 69.11 |
| Last saved classification commit | 95.20 |
| Worker completion | 95.62 |
| First displayed / final displayed | unavailable |

This is NOT a successful full-182 model throughput benchmark: 8 groups/144 rows
failed PREVIEW_INPUT_TOO_LARGE before provider invocation (18,000-character cap).
Only 38 rows reached the provider, in 3 requests; maximum concurrent methods was 3.
All provider groups completed by 28.31s. The first committed row's group was ready
at 9.27s but its commit was acknowledged at 69.11s: earlier failure-outcome writes
occupied the guarded serial persistence queue. Cumulative persistence spans total
85.17s; overlapping spans must not be added to wall time. Separate map timing is
excluded from the 95.62s worker time; browser compilation/bootstrap also excluded.

Final sample outcomes: 14 saved, 19 waiting, 2 blocked, 147 failed (144 admission
failures plus 3 validation failures). Semantic accuracy was not judged, as requested.
Independent read-only audit passed: source financial fields/protected data unchanged,
all 37 previous classifications unchanged, unselected rows unchanged, new saved scope
and cache mirrors valid, originally disabled standing consent restored disabled.

The live fixture failed: its private bridge matched raw URLs and rejected the real
result read with a businessNumber query; no UI display latency is usable. An optional
undefined-field hash also failed the postcheck after worker completion. Raw run exit
was 1, not a passing browser test. Independent audit completed exit 0. Fixed bridge
pathname matching with pinned-business validation, safe optional-field hashing, and
added a successful initial-results preflight before starting paid work. No paid rerun
or row reset after fixes. These fixes have syntax/type checks only; complete live UI
observation remains unverified. No production application behavior changed.

Verification after diagnostic fixes: node --check backend/scripts/measure-progressive-classification.cjs;
node --check frontend/karma.live-classification.conf.cjs; frontend npx tsc --project
tsconfig.live-classification-spec.json --noEmit. No production rebuild: app inputs
unchanged; previous application evidence is reused, not claimed as a new full run.
Private evidence: live182-run.log, live182-audit.json/log; raw before/report/browser
logs in ignored .test-tmp, run 51dfabc9-5719-4342-8b76-1d5c3fe0625c. No owner PII
or raw transaction data committed. No main integration or push.

Next proposed work: diagnose request payload size first without weakening quality
or blindly raising limits, then reduce failure-outcome queue delay while retaining
all per-write guards. Remeasure once technical fixes are ready; do not interpret
95.62s as completion of 182 model classifications or invent the missing UI time.

## Request size correction

The 182-row live run used fixed-size groups. Reconstructed transaction arrays
from the private before snapshot and combined their sizes with the recorded
admission outcomes. The common envelope (profile, activity map, compact catalog,
and JSON fields) was bounded to 10,908–11,884 characters. Across full groups,
the transaction arrays alone added 5,658–8,844 characters inside the array. The
number of rows could not predict whether the full input would exceed 18,000.
The original map text was unavailable for exact replay, so this is a bound,
not a direct measurement of individual shared fields.

The shared bulk path now packs by exact serialized input length before dispatch,
using the same payload builder as the provider transport. Groups still have at
most 18 rows and the rolling pool still has at most three active calls. A row
that does not fit by itself gets the existing size error without a model call
and does not block neighboring rows. No data truncation, wider size limit,
automatic retries, prompt, catalog, quality, or persistence-queue changes.
Existing freshness and publication paths still receive the exact group.

Offline size-only replay of the saved row data at the two inferred envelope
bounds packed all 182 rows into 12 and 13 requests respectively, with peak
input lengths of 17,976 and 17,977 characters. A synthetic envelope replaces
the unavailable original shared text for this check. No model round trip,
database write, or new elapsed-time measurement was involved.

## Live replay after request packing and write priority, 2026-12-13

Application revision 37156527. Retried 147 previously failed personal DEV
rows after exact, owner-scoped admission. Existing 51 classifications and
out-of-scope rows were preserved. First read-only browser run isolated fixture
bootstrap; explicit bootstrap through the real load and result read passed
without metered work. An earlier live attempt stopped before classification,
recovered all 147 item states, and restored disabled consent. The final browser
fixture uses actual saved-result reads over the private loopback bridge.

| Observation | Elapsed |
| --- | ---: |
| Activity-map prewarm before start | 7.11 s |
| First classification commit acknowledgment | 19.02 s |
| First visible increase in saved count | 19.36 s |
| First new recognized row visible | 31.41 s |
| Last classification commit acknowledgment | 131.88 s |
| Worker completion | 153.20 s |
| Final results observed by the screen | 153.69 s |

Timings start at local server start receipt, with prewarm reported separately.
Authentication, banking/import and browser startup/compilation are outside
the timed span. The screen only lists eligible recognized rows, while the saved
counter covers all saved classifications. Outcomes: {"classified":95,"blocked":16,"waiting":25,"failed":11}.
Provider groups: 10; provider responses: 10;
input-size failures: 0.
Pending selected: 0. No semantic accuracy evaluation.
Result is a single real run with a different sample than the initial 182-row
attempt. Duration is not a controlled before/after comparison.

Private raw run 4dc5d33c-8068-4066-ab14-450db871de31, browser output in ignored .test-tmp, session 24456
exit 0. Preflight 67539 exit 0; diagnostic Node v24.22.3. See chat records
replay147-verification.md and replay147-complete.log. No merge or push.
All 147 rows reached the provider, peak concurrency 3. The last model response ended at 74.60 s, the last save at 131.88 s, and the worker finished recording outcomes at 153.20 s. Independent read-only consistency audit exited 0; all seven checks passed. The worker postcheck also passed its protected-data checks.

## Detailed DEV write trace, 2026-12-13

Application base 99de948a. Opt-in LIVE_CLASSIFICATION_WRITE_TIMING=1 adds
an ignored write-timing JSON sidecar with numeric row ordinal, phase, start
offset, duration, parent span and success flag. It captures only allowlisted
operation/table labels, no raw SQL, parameters, transaction IDs or user data.
The write pipeline and production application inputs did not change. Nested
phase durations must not be added together. SQL buckets below are exclusive.

11 previously failed DEV rows were replayed once. Model completed at 20.82 s;
worker at 28.03 s. One row classified, seven waiting, one blocked and two failed.
All protected-state checks and disabled-consent restoration passed. Base 99de948a,
diagnostic diff applied, session 24632 exit 0, run ad495ac9-8102-4424-969c-95e1d704b348.

| Query category during persistence | Calls | Cumulative seconds |
| --- | ---: | ---: |
| Locking reads | 110 | 2.152 |
| Catalog reads | 65 | 1.433 |
| Other guard reads | 47 | 0.859 |
| Other reads | 13 | 0.244 |
| Data mutations | 13 | 0.243 |
| Transaction commit | 11 | 0.201 |
| Transaction start | 11 | 0.183 |

Total persistence span 5.742 s. The one selected row took 0.238 s to prepare
(11 queries) and 0.996 s to persist (50 queries). Each of the ten outcome-only
rows issued 22 queries including start/commit. One additional preparation
catalog read group cost 0.074 s. The locking-read times include database
execution, transport and possible waiting, and are not isolated lock contention.
The preflight callback measured 4.042 s inclusive, overlapping the buckets.
Catalog freshness read the merged catalog 11 times. The successful path
also re-resolved catalog context and category via ID and name.

Prioritize deduplicating reads within the guarded transaction and measuring the
same guards again. Consider a separate narrow status-write path only once it can
prove equivalent checks under locks. One successful row does not establish
the potential speedup on a representative 147-row run. No optimization, merge
or push in this measurement task.

Verification: CJS syntax and privacy/parenting/exception smoke passed; live
DEV fixture and protected-state audits passed. Diagnostic-only changes do not
require a production rebuild. Private logs and aggregation are in the chat
workspace dev-write-timing-run.log, dev-write-timing-summary.json and
dev-write-timing-verification.md.

## Scoped 95-row repeat to profile successful saves, 2026-12-13

Application base e2d6f6e4. Prior measured one-time classifications were the
explicitly approved reset sample. Exactly 95 were backed up and reset atomically
after the read-only browser preflight passed. The canonical worker then
processed the same scoped transactions. No application optimization was made.
Results {"classified":88,"blocked":4,"waiting":3}. 8 actual model groups
with peak concurrency 3. No selected rows pending.

| Observation | Seconds |
| --- | ---: |
| First save acknowledgement | 19.05 |
| Saved counter increased in browser | 19.28 |
| First recognized row visible | 44.34 |
| Last model response | 51.80 |
| Last saved classification | 124.90 |
| Worker finished | 128.25 |
| Browser observed final results | 128.70 |

| Persistence query bucket | Count | Cumulative seconds |
| --- | ---: | ---: |
| sql.locking_reads | 950 | 16.70 |
| sql.catalog_reads | 2228 | 41.27 |
| sql.guard_reads | 644 | 11.98 |
| sql.other_reads | 271 | 4.91 |
| sql.data_writes | 271 | 4.70 |
| tx.begin | 95 | 1.56 |
| tx.commit | 95 | 1.78 |

Prepare total 19.32 s. Persistence total
87.87 s. Classified write row median
0.92 s (P90 1.01 s,
88 rows); outcome-only median 0.41
s (P90 0.48 s, 7 rows), each
before separately counted preparation. Timings under locking reads cover the
whole SQL call. This is a selected sample enriched for previous successes, not
a representative classification accuracy test.

Session 65247 exit 0; private run 9f0fcff9-b754-4016-8195-36889fc24700. Read-only preflight 47408 exit 0.
Protected-state/financial-input and nonselected-classification audits passed.
Disabled standing consent restored. No merge/push. Numeric details and
verification record are in the private chat workspace.

## Same 95 rows after guarded write optimizations, 2026-12-13

Application revision 54e4c969; old baseline 9f0fcff9-b754-4016-8195-36889fc24700.
Explicitly approved repeat reset exactly the 88 classified, 3 waiting and 4
blocked rows in that sample. Read-only preflight session 61827 passed, then
timed session 84900 completed. The worker restored disabled standing consent
and verified nonselected records, financial source fields and protected data.

| Observation | Before (s) | After (s) |
| --- | ---: | ---: |
| First save acknowledged | 19.05 | 21.04 |
| First saved counter increase | 19.28 | 21.42 |
| First visible recognized row | 44.34 | 35.39 |
| Last model response | 51.80 | 49.81 |
| Server completion | 128.25 | 84.02 |
| Final display | 128.70 | 84.40 |
| Cumulative preparation | 19.32 | 0.00 |
| Cumulative persistence | 87.87 | 60.46 |
| Median successful persistence | 0.92 | 0.66 |

Median SQL calls in a successful persistence: 50
before and 36 after. All selected bursts
executed 5522 vs
3233 timed SQL calls across both phases.
Before outcomes {"classified":88,"blocked":4,"waiting":3}; after {"classified":84,"failed":3,"blocked":4,"waiting":4}.
One actual run per revision. Prewarm and setup excluded; model latency varies.
No change to the application in this measurement task, no merge or push.
Logs and verification record remain in the private workspace.

## Same 147 DEV rows after direct automatic writes, 2026-12-13

Application revision 54e4c969 (checkout fce17ea8). Replayed the exact original
147-row cohort from 4dc5d33c-8068-4066-ab14-450db871de31's verified before data.
The first two followups established current outcomes. Preflight 92937 passed;
the recorded 85 saves and 62 other outcomes were reset atomically after
backup. Canonical authorization, protected state, nonselected rows, financial
inputs and standing-consent restoration checks passed.

| Observation | Original 147 (s) | Repeat 147 (s) |
| --- | ---: | ---: |
| First save acknowledged | 19.02 | 23.70 |
| First visible saved count increase | 19.36 | 24.32 |
| First recognized row visible | 31.41 | 35.47 |
| Last model response | 74.60 | 80.72 |
| Server finished processing | 153.20 | 112.72 |
| Screen showed final results | 153.69 | 113.54 |

Observed {"classified":95,"waiting":31,"blocked":15,"failed":6}, with no selected rows pending. Median valid
classification persistence 0.69 s and
36 SQL calls. 11
responses across 11 model groups; model span and resulting
outcomes can vary run to run. This compares the same scope in two actual runs,
not a throughput or quality guarantee. Setup, prewarm and reset precede t0.
Raw data, numeric trace and logs remain private. Session 66607 exit 0, run
103ec517-94dc-47db-b846-5bae995a59dc. No app behavior changed for this measurement, merge or push.
