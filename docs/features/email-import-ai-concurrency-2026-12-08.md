# משיכה וניתוח יחד: ארבע לעומת שש עבודות על 2GiB

נבדקה גרסת התיקונים בענף codex/email-import-fixes, ללא שינוי בפרוד. שש עבודות
אכן פעלו במקביל למשיכה על CPU יחיד ו־2GiB. זמן הטיפול היה קצר יותר בריצה הזאת,
אך נמצאו פערי הצלחה שמונעים המלצה להעלות כרגע את התקרה בפרוד.

## Results

Same fixed39-message sample,133 attachment sources and43 link sources (176 keys).
One empty synthetic tenant/business and catalog; no production user/account/catalog
rows were copied. Real original MIME/bytes, recorded mail-provider latency, actual
DEV Drive, actual document queue/provider and agent bundle. Intake concurrency8,
browser limit1,1CPU/2GiB in both runs; document cap4 versus6.

| Measurement | Cap4 | Cap6 |
|---|---:|---:|
| Whole pipeline observation | Did not finish within20min |14:30.027, with attention/blocked outcomes |
| Completed document-analysis jobs |95 at controlled stop/drain |113 |
| UNKNOWN jobs |0 |1 |
| Peak active analysis work |4 |6 |
| Peak provider-adapter work |4 |6 |
| Ordinary attachment completion |4:27.157 |4:03.230 |
| All-source pull completion | First observed by5:50.642 |4:42.671 |
| Peak container memory |1681.92MiB (~1.64GiB) |1786.62MiB (~1.74GiB) |
| Mean container CPU |28.54% |34.65% |
| Maximum reported60s mean CPU |79.55% |82.49% |
| Container OOM | None | None |

Cap4 is right-censored at the20-minute guard, not a measured20-minute successful
completion. Its imported work at stop included21 MOVE_PENDING and4 RESULT_SAVED;
95 analysis jobs had completed and none was active after draining. Cap6 reached
terminal processing/attention states, not an all-documents-success result. Do not
compute a clean end-to-end speedup percentage from these observations.

The CPU numbers use CloudMonitoring distributions across the measured window
(cap4 includes the brief controlled drain). The maximum minute mean is not an
instantaneous CPU peak. Memory uses100ms cgroup sampling across all processes and
tmp files. Peak memory rose104.70MiB, leaving about261MiB below the2GiB limit in
the cap6 test. This is not a production traffic/headroom guarantee.

## Important failures and success equivalence

- Both profiles discovered the same176 source keys and stored121 unique intake
  files, with11 duplicate sources,4 filtered unsupported sources and40 blocked
  sources. Matching intake counts do not establish matching analysis success.
- Cap6 produced4 BLOCKED_LIMIT imported works versus2 in cap4. Two content hashes
  in the additional blocked set matched COMPLETED analysis jobs from cap4. Thus
  the same file bytes were processed under4 and blocked under6. PDF inspection
  maps parser limit/timeout outcomes to a limit classification; the exact runtime
  cause for these two cases has not been proven. No larger file limit was applied. Both original byte fixtures were recovered locally (2356946 and2872517 bytes), with SHA256 matching the completed cap4 jobs; private pdf-limit-repro-cases.json identifies the files for an offline follow-up.
- Cap6 retained one AI_UNKNOWN_OUTCOME job. Its saved diagnostics report
  ER_LOCK_DEADLOCK/SQLSTATE40001, stage provider_call, providerOutcomeReceived=false,
  resultSaveAttempts0. The stage alone does not prove whether generation was sent;
  no automatic replay/rearm was performed. Financial HTTP evidence separately
  shows no unresolved billed-usage reservation at the end of this test.
- Result-save deadlocks were also observed in cap4. The bounded same-response
  persistence retries recovered those observed attempts; completed model results
  were not deliberately regenerated to recover storage failures.
- All cap6 states after drain:58 ordinary AWAITING_APPROVAL,13 uncertain approval,
  1 invalid-amount approval,41 DELETED non-accounting works,1 WORK_BLOCKED unknown,
  4 BLOCKED_LIMIT and3 PASSWORD_REQUIRED. These are test-only records.

No causal claim that concurrency6 alone caused the failures is established by one
pair. Live supplier resources, model output and shared DEV SQL/network conditions
can vary. The changed blocked outcomes are nevertheless a failed safety criterion
for recommending6 based on timing alone.

## Budget

The user approved at mostUSD1 total, not the initially proposedUSD10. One persistent
atomic financial ledger covered the functional smoke, both comparisons and link
selectors; it was not reset between profiles. It conservatively accounted for
387020microUSD (USD0.387020), below the approved cap.244 paid HTTP attempts have
known usage, including209 document calls and35 selector calls. No budget blocks
or failed settlements occurred. This is a conservative pricing calculation, not
a statement of the invoice charge.

Every document request used the same free input-token counting gate before the
generation, with bounded8192 output tokens and explicit Standard service tier.
Financial admission reserves the worst configured long-context token price plus
25% margin before send, releases only a known unused bound after reported usage,
and retains the full bound for an unknown outcome. This does not refund or modify
the application's quota accounting. The cap is shared by document and selector
requests. Unknown paid outcomes are not automatically retried.
[Counting endpoint](https://developers.openai.com/api/docs/guides/token-counting),
[counting is free](https://help.openai.com/en/articles/4936856-understanding-and-counting-tokens),
[model context/pricing](https://developers.openai.com/api/docs/models/gpt-6-luna).

## Protocol limits

This is one diagnostic pair on a selected sample, not the full871-message import.
It does not establish the time for a year or two months of production mail.
The first profile did not complete; the second has different failure outcomes.
Full Nest context ran on the same container as intake and analysis. Scheduled
jobs were disabled; only the owned pipeline workers ran. Cloud Tasks wakes were
emulated at a fixed one-minute cadence through the actual request-bound worker
method; OIDC/enqueue/network transport was not benchmarked. Email handoff retained
its5-second scheduling cadence. No other user requests or frontend load ran.

The catalog/business were synthetic and empty. Original Gmail tool timings were
replayed and account checks simulated; Drive and model calls were real. Shared
first-HTTP responses were frozen, browser resources remained live. The in-memory
archive/tmp dataset and HTTP fixture add memory that a live Gmail import may not
retain. Both profiles used the same fixture. The count gate also adds benchmark
overhead: cap6 issued113 free counts with177963ms summed overlapping waits; this
cannot be subtracted directly from wall time. Production times are not guaranteed.

## Revisions and verification

Executable revision:a04c716d977da574f298bbc9eefc7a8d86ff211a. Immutable image:
sha256:b4c8a0a89cc94ecf185af05ea17c4c6b6b6a1460a35427bd66aca927826ce2bc.
Both measured profiles used harness SHA256
3cbd46ddab46a80d81a8c9689018e3fdebefe5e29ccc36acb0eee0b5df67d523.
The input dataset hash was8f1c123a96713bd66df11ab228668d0cac357149a380152b168e8cd6ad8efb9f.

Private commands:node test-mail-ai-budget.cjs; node test-mail-ai-drive.cjs;
node test-mail-ai-lock-key.cjs — PASS, no external calls. They cover concurrent
admission/dollar cap, count-only paths/unknown reservations, model/output/privacy
guards, owned Drive checksum/move/delete lifecycle and bounded exact lock mapping.
Actual trials used node mail-ai-control.cjs deploy new pilot400 /600 with
PERF_AI_CONCURRENCY4 /6, PERF_CONCURRENCY8, PERF_MEMORY_GI2, PERF_BROWSERS1,
PERF_LIVE_DRIVE=true, PERF_INCLUDE_LINKS=true; then execute and watch-mail-ai.cjs.

Early setup-only smoke40–42 failed before source or paid work. Smoke43 was stopped
after a QA lock-name prefix exceeded MySQL's64-byte limit, with zero analysis
jobs/paid attempts. The QA mapping was corrected and unit-tested at57 bytes.
Smoke44 completed one real analysis and file lifecycle (conservativeUSD0.001209);
its drained host was stopped because the directly loaded agent pool needed an
explicit disposer. That disposer is present in both measured harnesses. These
setup runs are excluded from the timing comparison. No application fix was made.
Private trial, source, spend and diagnostic evidence remains under
output/mail-ai-comparison-20261208 in the diagnostic workspace.

## Recommendation and remaining work

Keep the production cap at4 for now.6 ran within the2GiB container in this sample
and was faster, but did not preserve successful file handling. First investigate
the two parser-limit cases and retain the distinction between genuine file bounds
and temporary parser pressure/timeouts. Investigate DB deadlocks/admission/result
transitions without re-sending ambiguous paid work. Also measure the serialized
handoff and result-finalization path: cap4 had no active analysis left while work
still awaited handoff. Do not assume a CPU or memory purchase fixes those waits.
Repeat a matched complete pair after addressing these failures before proposing
a production concurrency change. No code changes/deployment were performed here.

## Cleanup

Cleanup completed and independently verified: own job and dedicated service
account absent, scratch schema and SQL user absent, all three temporary secrets
deleted/404-verified before restoring DEV SecretManager to DISABLED. Final Drive
cleanup removed80 remaining files and6 folders (86 objects), all404-verified;
41 test files had already been deleted by the test workflow and verified. Prior
profile files were also deleted/404-verified between profiles. No Firebase users,
Cloud Tasks queues or new images were created. Existing delivery image retained.
The fresh fixture bucket used zero soft-delete retention; both active-bucket404
and absence from the soft-deleted bucket list were independently verified.
Private final-cleanup-audit.json records the checks. The original production service/config/data and
local/remote main remain unchanged. No feature-branch push was performed.

## Follow-up: lightweight PDF with real AI

See [email-import-light-pdf-ai-concurrency-2026-12-09.md](email-import-light-pdf-ai-concurrency-2026-12-09.md) for the2026-12-09 controlled4/6-job
Linux2GiB comparison and the retained SQL save failure. Historical timings above
remain attached to their original validation policy and revisions.
