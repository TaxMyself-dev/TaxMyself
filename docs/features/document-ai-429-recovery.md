# Temporary Cloud Run 429 recovery (2026-12-09)

The isolated comparison recorded five upstream Cloud Run 429s: two Scheduler repair requests and three QA monitoring GETs. All actual task deliveries returned HTTP 200. Cloud Run reported no available instance; the precise internal availability cause remains unproven. The QA revision had one instance, 1 CPU and 2 GiB, maximum HTTP concurrency 80 and observed concurrency at most two. Retries recover a temporary refusal; they do not eliminate the availability cause.

## Prepared repair policy

backend/scripts/document-ai-repair-retry.json is the local Scheduler retryConfig: three retries, 45-second retry duration, 5-to-20-second exponential backoff, two doublings. The tasks-mode repair creation example uses matching flags. The private QA provisioner consumes the JSON instead of retryCount:0. Existing resources are not updated by changing these files. No cloud configuration was applied.

This applies to the data-free tasks-mode repair endpoint only. It is not permission to wrap a generation request or enable retries for the legacy processing round or maintenance endpoint. Cloud Scheduler retries other failed responses as well as 429; existing repair authorization, coalesced wake naming and durable admission remain required. A long failed request or retry series can delay/skip a subsequent scheduled tick. The next minute remains an independent recovery path.

## Monitoring

backend/scripts/lib/get-with-429-retry.cjs is used by the private QA watcher. GET only, at most four attempts, exponential backoff or Retry-After, bounded 20-second individual waits, parent cancellation propagated, discarded response bodies released. A longer Retry-After returns the 429 without retrying early. Other statuses and network errors are not replayed by this helper; the outer watcher retains its existing bounded polling behavior. Never use this helper for AI generation, POST or arbitrary mutations.

## Verification and limits

Node tests exercise a real loopback HTTP server returning 429 twice then 200; persistent refusals, response cleanup, Retry-After, cancellation, GET-only enforcement and no non-429/network replay. Existing offline task/controller tests verify coalesced wakes, fencing, UNKNOWN no-replay and duplicate deliveries.

The local JSON contract is tested. Actual Cloud Scheduler retry timing has not been tested in Google during this change. Applying the prepared policy to an isolated Scheduler job and then separately approving production rollout remain future steps. No CPU/memory/scaling or global AI concurrency settings were changed.

Exact local check: from backend run `node --test scripts/lib/get-with-429-retry.test.cjs` (6 tests passed). `git diff --check` also passed. No Scheduler job was created, changed or invoked.
