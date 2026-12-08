# Live DEV OCR acceptance — 2026-12-02

Explicitly authorized live DEV test. Tested executable revision: `dd61edca68eaff75d00847ed01d80ee357b13e2d`. Run: `ocr-qa-2ce7b9e9-47ee-4d37-a918-6286e0c2eb43`.

## End-to-end DEV result

Passed through real local Nest HTTP, existing synthetic demo Firebase authentication, multipart PDF upload, real Drive storage/download, durable shared queue, exact targeted claim, real provider, saved completion, authenticated HTTP polling and real DEV cost recording. No mocked transport/auth/DB/Drive in this run. The interface used was HTTP, not browser UI.

Each provider received a separately generated one-page English synthetic test invoice. Expected: net ILS 100, VAT 18, gross 118, unique invoice number, supplier QA Office Supplies. Both returned the expected values, currency and invoice number and selected the office-expense catalog entry. One attempt per job; no retries, provider fallback or accounting posting (FORM_FILL purpose).

| Provider | Model | Job ID | State | Processing path time | Configured-system USD cost |
| --- | --- | --- | --- | --- | --- |
| openai | gpt-6-luna | 36ed4e7d-cda1-4c96-8417-79a1b57c4948 | COMPLETED | 29.085 s | 0.000358300000 |
| anthropic | claude-sonnet-4-6 | 6eed61ad-5600-4bae-a19c-96a1a07769e1 | COMPLETED | 10.397 s | 0.029393250000 |

Costs are calculated from existing DEV price records, not independently verified provider invoices or current public prices. Times cover preparation/provider/completion/polling and exclude upload; two single samples are not a throughput, latency or cost benchmark. No Hebrew, low-quality scan, multi-page, mixed-VAT or load calibration was performed. Provider request_id in the cost event was null for both; token/provider/model/job correlation and numeric USD pricing were verified.

- openai billing units: `{"input":2338,"output":249,"cache_read":0}`.
- anthropic billing units: `{"input":1739,"output":217,"cache_read":0,"cache_write":5579}`.

## Isolation and preservation

Connected DB identity was verified as keepintax-dev; Firebase project was taxmyself-5d8a0. Existing synthetic demo owner/business only. Launch overrides were process-local: synchronize disabled, boot seed skipped, all Nest cron/interval/timeouts disabled, OCR mode cron with no automatic tick; the runner explicitly claimed only its exact job ID. No global queue recovery, scans, invoice issuance, mail send, schedule/Cloud Tasks changes or production writes were invoked.

The one pre-existing Claude UNKNOWN job was hashed before/after (identity/state/attempt/result/usage), verified unchanged and never retried. Final read-only queue inventory contained only that same UNKNOWN job; both new jobs completed. The two synthetic FORM_FILL jobs and temporary Drive uploads are retained for normal existing expiry/cleanup; no deletion was performed. backend/.env remained byte-identical to its original copy; no existing env file was changed.

The local server completed application shutdown. The helper Node process retained a live handle after app.close and was stopped explicitly only after the persisted success report and completed jobs were verified. Its eventual process exit code 1 reflects forced helper termination, not a failed extraction assertion. This is a teardown observation; no lifecycle source fix or baseline attribution is claimed.

Execution: `node dev-ocr-e2e.cjs` from the chat workspace (isolated local acceptance harness; no repo source changes). Detailed JSON evidence remains in the chat workspace as dev-ocr-e2e-result.json. Read-only preflight and postflight: `node dev-ocr-preflight.cjs` and `node dev-ocr-readonly.cjs`.

## Production queue inspection — read only

Inspected Cloud Run service taxmys16elf-prod, project taxmyself-prod, region me-west1. Revision taxmys16elf-prod-00365-2gz receives 100% of traffic. DOCUMENT_AI_DISPATCH_MODE=tasks, provider anthropic, model claude-sonnet-4-6, group prod-anthropic-sonnet-4-6, global concurrency 4. DISABLE_SCHEDULED_TASKS is absent from the service/revision environment inspected. DOCUMENT_EMAIL_QUEUE_ENABLED=true and DOCUMENT_EMAIL_QUEUE_RUNNER=tasks.

Cloud Tasks document-ai-prod in europe-west1 is RUNNING, maxConcurrentDispatches=4, maxDispatchesPerSecond=1.0, maxBurstSize=10. Read-only scheduler listing in me-west1 showed Daily-Running ENABLED; no claim about schedules in other regions. No queue was paused/purged, no service updated and no production DB accessed.

Commands: gcloud run services describe taxmys16elf-prod --project=taxmyself-prod --region=me-west1 --format=json; gcloud run revisions describe taxmys16elf-prod-00365-2gz --project=taxmyself-prod --region=me-west1 --format=json; gcloud tasks queues describe document-ai-prod --project=taxmyself-prod --location=europe-west1 --format=json; gcloud scheduler jobs list --project=taxmyself-prod --location=me-west1. Output was filtered to nonsecret controls; credentials/tokens were never printed or saved in the report.

DISABLE_SCHEDULED_TASKS disables Nest internal scheduled tasks, not authenticated HTTP task deliveries. Pausing Cloud Tasks delivery would retain accepted DB jobs/files, but does not drain the backlog or cancel already dispatched requests. Such a pause was not performed.
