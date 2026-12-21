# משיכה וניתוח עם PDF קל: ארבע לעומת שש על 2GiB

נבדק ב־2026-12-09 בענף codex/email-import-fixes, ללא שינוי בפרוד. בזוג הריצות
הזה ארבע עבודות סיימו מהר יותר וללא תוצאה אבודה. שש עבודות לא שיפרו את הזמן,
ועבודה אחת איבדה את תוצאת הניתוח לאחר שלושה כשלי שמירה במסד. ההמלצה היא
להשאיר את התקרה בארבע עד לתיקון הנעילה ובדיקה חוזרת.

## Results

| Measurement | Four jobs | Six jobs |
|---|---:|---:|
| Measured pull + analysis + terminal handling | 12:50.027 | 15:10.028 |
| Pull first observed complete | 3:36.771 | 3:22.120 |
| Ordinary attachments first observed complete | 2:31.261 | 2:33.156 |
| Completed analysis jobs |118/118|117/118|
| UNKNOWN jobs |0|1|
| Peak admitted / provider operations |4/4|6/6|
| Peak sampled cgroup memory, MiB |1566.55|1530.20|
| Mean whole-cgroup CPU, percent of1 vCPU |23.55|19.44|
| Cloud Monitoring sampled mean CPU, percent |27.57|22.47|
| Maximum reported minute-distribution mean CPU, percent |79.06|80.97|
| PDF BLOCKED_LIMIT / observed OOM |0/0|0/0|
| Password-required files |3|3|

The six-job lifecycle finished140.001 seconds later. This is one observed pair,
not proof that six is always slower. It is also not an equal-success speedup
comparison: the six-job profile has an unresolved saved-result failure. Cloud Run
execution success only means the harness exited normally; it does not make that
UNKNOWN analysis successful.

## Input and code controls

- Same historical39-message sample,133 attachment sources and43 link sources:
 176 identical message/MIME-path keys,121 identical imported-content hashes and
 118 identical analysis-job content hashes. Source selection and all three sets
 were independently checked before clearing each run's database contents.
- Both runs: Linux/Alpine immutable application base,1 vCPU/2GiB, intake8,
 browser limit1, lightweight PDF opening/password/page-count inspection,
 unchanged size/page/process limits, and unset optional PDF concurrency cap.
- Runtime revision fbb3c5f007e8cf442496dffd2b0f383114837f0d. Same base image:
 me-west1-docker.pkg.dev/taxmyself-prod/keepintax-pdf/kt-email-performance@sha256:b4c8a0a89cc94ecf185af05ea17c4c6b6b6a1460a35427bd66aca927826ce2bc.
- Exactly two runtime modules differ from that immutable base: protected-pdf/
 pdf-parser-process.js and pdf-inspection.service.js. Their compiled hashes were
 frozen and asserted before deployment. Both profiles share harness/overlay hash
 6bb25118e811a53b239cbd01eb1ef13b5f9ca13d6fe4f9a1ef83b432b402b706.
- Actual full Nest application context, durable queue/provider/agent, real
 gpt-6-luna document analysis, gpt-4.1-mini link selector, real GoogleDriveService
 restricted to a tagged folder under the verified DEV root, and empty synthetic
 tenant/business/catalog in a dedicated scratch MySQL schema. No production
 customer rows or original Firebase identity were copied.
- Original MIME/attachment bytes and measured mail-read latency are replayed.
 HTTP fixture cache had43 hits and zero misses in each run; supplier sites were
 not contacted. Both produced identical source-level outcomes:121 imported,
11 duplicates,4 unsupported types,2 oversized attachments,13 access-required
 links,4 expired links,4 unavailable downloads and17 manual links.

## Returned AI response lost during SQL save

The six-job UNKNOWN has providerOutcomeReceived=true, a provider request ID,
failureStage=save_result and resultSaveAttempts=3. Each failed with
ER_LOCK_DEADLOCK /1213 / SQLSTATE40001. A final read confirmed result_json is NULL.
The paid request's usage was settled and known. The source file was retained as
WORK_BLOCKED for manual handling; no new AI call was made for that attempt.

A read-only SHOW ENGINE INNODB STATUS capture matched this run's exact scratch
schema and SQL user. Both transactions held shared(S) locks and requested
exclusive(X) locks on the same PRIMARY record (heap15) of document_ai_capacity.
Both current queries were SELECT state_json ... FOR UPDATE. The code immediately
preceding that query uses INSERT IGNORE on an existing capacity row, consistent
with a shared-to-exclusive lock upgrade cycle. This supplies concrete evidence
for the capacity-locking defect; it is not a PDF parse failure or proof of an OOM.
The private graph and request/job diagnostics are retained outside Git. No
locking or retry code was changed during this controlled comparison.

Both historical9/11-page PDF cases passed intake and reached analysis/manual
approval in the four-job run. No imported file in either new profile ended in
BLOCKED_LIMIT. The older deep-inspection failure counts must not be relabeled as
genuine page-limit violations in this sample.

## Interpretation and limits

Keep four as the current candidate. More memory was not the missing requirement
in this pair, and simply raising analysis concurrency did not improve completion.
Fix the capacity-row lock acquisition and safe returned-result persistence before
recommending six. Do not automatically replay the paid UNKNOWN job.

One sequential pair, four followed by six, cannot isolate provider latency,
prompt caching, host variation or stochastic output differences. Accounting
outputs differed: four retained72 for approval and deleted46 confirmed negatives;
six retained78, deleted39 and retained the one failed work item. These counts are
not an extraction-accuracy evaluation. Three password-required files need handling
in both profiles. All source, import and job keys were retained and checked.

The test keeps the prior harness's fixed minute-spaced in-process AI wakes and5s
email handoff. It does not measure actual CloudTasks/OIDC delivery. In the six-job
trace, READY jobs were observed while no job was active between wakes; increasing
the ceiling alone cannot eliminate those waits. No timing claim about real task
transport or a production full-year import follows from this39-message sample.

The free input-token financial gate ran118 times in each profile, as before.
Aggregate counting latency was195.021s/198.707s; calls overlap, so these sums cannot
be subtracted directly from elapsed time. Memory includes the whole frozen
871-message archive/cache staging, full Nest context and descendants; it is not
PDF-only memory or a multi-tenant stress test. Memory was sampled at100ms and may
miss shorter spikes. Whole-cgroup CPU is usage-counter delta divided by the exact
measurement window. Monitoring uses minute distributions with boundary/collection
differences; maximum minute mean is not an instantaneous CPU peak.

## Budget

The original AI-only cumulative USD1 authorization was retained. The new ledger
started with387020 microUSD already committed; no fresh dollar was added.

| AI ledger item | Conservative USD |
|---|---:|
| Previous approved comparison |0.387020|
| New smoke + paired runs |0.483735|
| Cumulative |0.870755|
| Remaining |0.129245|

New paid HTTP attempts:271 (237 document calls including one smoke,34 selector
calls). All have known settled usage, zero budget blocks and zero unsettled
financial reservations. The job's UNKNOWN is a persistence failure, not an unknown
financial charge. These are conservative transport estimates, not an invoice;
Cloud Run/SQL/storage charges are outside this AI-only ledger.

## Verification, cleanup and evidence

Successful one-document smoke preceded the pair. Runtime source/overlay hashes,
input keys, imported hashes, job hashes, terminal states, scoped Drive parents,
operation tags, byte counts and MD5s were checked. The AI financial transport's
offline guards passed (six concurrent admissions, atomic cap, unknown-spend
reservation, model/output/privacy guards). Existing application tests/build from
the unchanged fbb3c5f0 revision were reused rather than rerun as another paid eval.

DEV's direct local SQL connection reset before provisioning. An authenticated
loopback Cloud SQL proxy was used instead; no firewall or instance config changed.
One later local monitoring connection dropped and its read-only retry succeeded;
that was not counted as a job failure. A broad optional warning-count log scan was
stopped after slow pagination; no claim of exhaustive recovered-warning counts is
made. Final job/SQL diagnostics and the matching deadlock graph establish the
reported unresolved failure.

All owned temporary resources were deleted and independently checked: Drive test
files/folders (the final82 files plus6 folders), fixture bucket and active/soft-
deleted copies, Cloud Run job, dedicated SQL schema/user, temporary service account
and all three secrets. The DEV Secret Manager API returned to DISABLED, its prior
state. The task's hidden local proxy was identity-checked, stopped and its port
verified closed. Original mailbox/files, production services, main and remote
branches were unchanged. Private evidence remains under the workspace's
output/mail-ai-light-20261209 (comparison.json, protocol, overlay manifest,
trials/evidence/details, deadlock graph and final-cleanup-audit.json); no document
contents or credential payloads are added to Git.

## Follow-up: capacity lock fix

The identified upgrade-cycle fix and real-MySQL regression are implemented on the
same feature branch; see [document-ai-capacity-locking.md](document-ai-capacity-locking.md).
The timings and UNKNOWN above are the pre-fix experiment, not a new paid benchmark.
