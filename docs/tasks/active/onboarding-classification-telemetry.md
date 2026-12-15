# Onboarding classification telemetry

The local integration enables structured onboarding-classification logs on
DEV and on deployments that run the same code. Existing classification,
consent, quota, database transactions, and scheduling remain authoritative.
No database migration or environment flag is required.

## Correlation and coverage

Every explicit start logs a run UUID. The browser records click, first
increased saved counter, first new rendered expense row, and rendered
completion under that UUID through the owner-only onboarding API when the
start response acknowledges the same UUID. Those events are best-effort and
only emitted when the relevant UI is open and the measurement can be
observed. A missing browser event is not a failed write.
Server-side business and authorization checks remain in their existing
locations. The metrics endpoint accepts only a UUID, known marker, bounded
integer duration, and baseline indicator. It logs only those four fields.

The worker logs queue admission and a final summary for explicit onboarding,
plus measurements for approved-profile background work that processed
eligible rows or raised an error. The existing explicit dispatch is local to
the process. If it is consumed by a different replica as normal background
work, or the original process restarts before picking it up, the queued UUID
can lack a matching worker completion. This change does not move the dispatch
state into the database. Business names, user IDs, transaction identifiers,
provider bodies, prompts, SQL, and exception text are excluded from the new
structured events.

## Reading a run

Look for structured stdout records with component equal to
onboarding_classification and the runId from the browser console.
When a local backend uses the DEV database, it also appends these events to
`%LOCALAPPDATA%/Keepintax/logs/classification-dev/YYYY-MM-DD.jsonl` on Windows.
On other systems the default is `~/.local/state/Keepintax/logs/classification-dev/`.
Filenames use UTC dates. Files are local and persist across terminal sessions.
Local writes are asynchronous and a storage failure leaves classification and
stdout logging active. Cloud Run continues to use structured stdout.
For example, where structured stdout is collected as JSON in Cloud Logging:

    jsonPayload.component="onboarding_classification"
    jsonPayload.runId="<UUID>"

- The finished record contains throughput counts, validation and write
  error counts, model usage, first successful save, total time, process CPU
  and Node event-loop utilization/delay during the server run. The CPU
  numbers measure the backend process and can include work from other requests.
- A `provider_response` event is emitted when the provider JSON body becomes
  available, before accounting callbacks, freshness checks and validation.
  The summary records the latest such classification response, excluding
  activity maps. A parsed response may still be incomplete or rejected.
- Model group records separate slot wait, quota work, provider wait/body,
  and revalidation where those spans are recorded by the real transport.
  Provider response timing includes the network and the provider's work.
- Write records separate queue time from row execution, with transaction
  opening, locking reads, preflight (including module, profile, catalog and
  rules checks), status update and classification persistence timings.
  Opening includes obtaining a connection and BEGIN. A timed locking read
  includes the query and round trip as well as any lock wait.
- Phase totals can overlap across requests or nested checks, so use the
  run duration for wall time. Model and write ordinal values are scoped
  to that run and carry no transaction identity.

DEV emits up to 600 detailed events per run. Other environments keep
summaries for all observed runs and buffered detail for slow runs (at least
120 seconds), errors, or a stable approximately 10 percent sample. Summaries
report the detail count and truncation. Logs can be queried for medians and
p95 by eligible volume and concurrent work. Creating a dashboard or
changing Cloud Logging retention is a separate infrastructure operation.

## Verification

The focused Nest tests cover 129 cases across classification, the provider
adapter, guarded writes and telemetry. Four passing suites were reused from
`0e19bac9`; the 51-case preview suite passed on `7b056fe3` after its fixture
learned to simulate the existing activity-map cache. No application code
changed between those revisions. The 60 Angular dialog cases passed in each
of two Chrome viewports (1332 and 489 CSS pixels) on `7b056fe3`.
The backend `npm run build` and frontend
`npm run build -- --configuration production` passed on the same executable
revision. Angular reported size budgets, selector and CommonJS warnings.

The read-only local main check confirmed frontend port 4200, backend port
3000, and frontend API URL `http://localhost:3000/` against the main launch
configuration and backend local environment. No server was required for
these checks. No schema, production configuration, guard or accounting
changes are needed. The only new external contract is the authenticated
timing endpoint and the optional correlation ID on the existing start request.

Live production collection requires deployment and a real run. The tests use
synthetic fixtures and do not call the model or touch customer data.
