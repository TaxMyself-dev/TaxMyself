# Linked documents from email

Ordinary Gmail and Outlook mailbox pulls process attachments only. The
opt-in staged pipeline can also discover public PDF links in message bodies,
including messages without attachments. It adds no OAuth scopes and cannot
log in to personal portals. This document describes that linked path.

## Link discovery and browser admission

- Exact document routes, nearby Hebrew receipt/download wording and explicit
  new-document notices can identify otherwise generic buttons. A stronger
  label can promote the same normalized URL. Distinct fallback URLs remain
  eligible at lower priority. An attachment by itself does not prove that a
  separate receipt or invoice link is redundant.
- Skip Google Maps, Adobe reader installation help and bracketed image URLs.
  Reject unsubscribe actions at discovery and destination validation,
  including redirects. Keep query tokens opaque.
- Recognize expired notices and access screens before launching Chrome.
  A login title or a verification challenge with input controls can avoid
  browser admission when no actionable document is present. A bare script
  shell or an explanatory footer alone still permits rendering.
- For an empty rendered action set, check for a late download or control once
  after 500 ms, without repeating a click. If no eligible action emerges,
  return manual handling without a paid selector request. The original
  reservation, authorization and network checks apply to eligible actions.
- During a progressive combined run, eight workers share four direct permits
  and four admissions to the limited Chrome lane. A worker can refill from
  the next database page while a previous page still has slow browser work.
  Every admitted item must settle before stage completion. Deferred work is
  admitted after message discovery has finished.

## Processing

- The staged diagnostic date-window query does not require `has:attachment`.
  Existing frozen runs and explicit caller queries retain their original meaning.
  This increases mailbox metadata reads; Composio/provider costs have not been measured.
- Parse MIME text/HTML without executing email HTML. Recognize document/download
  links (or generic view links with an accounting-document subject), normalize
  fragments/entities, and bound discovery to ten eligible candidate links and 256 KiB of body.
  Exact app-listing URLs and unambiguous social-profile URLs are recorded as FILTERED
  (LINK_APP_LISTING / LINK_SOCIAL_PROFILE), not download failures. At most ten additional
  filtered records are retained per message; these do not consume the ten-document limit.
  Unknown destinations, tracker/redirect URLs and uncertain social URLs stay eligible
  under the existing document-discovery rules. Existing historical rows are not reset.
  This is deliberately conservative discovery, not a claim to find every possible link.
- Source identity is owner + mailbox + message + `link:SHA256(normalized URL)`.
  Later runs reuse the original source record rather than replay blocked/paid work.
- Try bounded HTTPS first, including at most five redirects per request, static
  document links and embedded PDFs. If needed, launch a separate Chromium process
  and isolated context, render JavaScript, and inspect a bounded list of DOM actions.
- Prefer deterministic original/document selection. Only ambiguous choices reach
  the fixed `gpt-4.1-mini` selector: at most two calls and USD 0.01 reserved model
  budget per source attempt. Input is limited to 12,000 UTF-8 bytes with conservative
  per-call token/cost reservation and 80 output tokens. Rates assumed are USD 0.40/M
  input and USD 1.60/M output; revisit these constants when changing model/pricing.
  Browser, provider, hosting and later document analysis costs are additional.
- Model input contains page text and candidate labels/IDs, not candidate URL fields.
  Model output can select an existing ID or manual handling; it cannot supply code,
  URLs or credentials. Code rechecks the selected action and current sender/owner
  authorization before navigation or a paid call.
- Network/browser work has a 45-second cancellation budget. PDF inspection has its
  existing separate 15-second subprocess limit; cleanup may add a short tail.
  PDFs are capped at 10 MiB, parsed by the existing isolated inspector, and validated
  as readable, password-required, or over the analysis page limit before storage. Password-required downloads enter
  the existing protected-PDF lifecycle.

## Container memory backpressure

New email source steps and processing items pause while container-available memory
is below a reserve of 25% of the constraint (at most 512 MiB). Existing operations
drain normally; a later cron wake can resume admission. Unknown/unconstrained
metrics preserve prior behavior. This does not reserve memory across app modules
or guarantee OOM prevention; ongoing AI/browser activity can still consume memory.

## Permanent attachment validation failures

Returned attachment content that is empty, larger than 10 MiB, or of an unsupported
MIME type is marked BLOCKED with ATTACHMENT_EMPTY / ATTACHMENT_TOO_LARGE /
ATTACHMENT_UNSUPPORTED_TYPE, without repeating the same intake validation five times.
Run issue details explain the reason. Transient source, storage and linkage failures
retain bounded retries. Logs include the internal source item ID and whether the
failure occurred during provider download, storage/validation or final linkage.
This does not reset historical blocked rows or identify their past failure cause.

## Manual handling and recovery

Before external work, a fenced source reservation moves the item to `BLOCKED` with
`LINK_ATTEMPT_INTERRUPTED`. A completed attempt replaces that reason with a specific
access/expired/invalid/network/budget/manual reason or attaches the imported document.
If the process dies, it never automatically repeats possibly paid work. This first
version routes failed network attempts to manual handling too; no blind retries.

The owner's archive includes final source outcomes in the ordinary document table,
scoped to the selected business using current sender/mailbox routing. Download
failures use one status (לא ניתן להוריד את המסמך), with reason details and per-row
opening of the original source and PDF upload. There is no separate links panel. Signed URLs are returned
only by a separate authenticated no-store endpoint. Delegated and admin-impersonated
mail access is denied. Revoked/blocked sources are not exposed.

Scanner attempts and manual uploads share a per-source advisory lock, including
when a slow operation outlives its run lease. Manual uploads use the same durable
storage/content hash boundary, update the original item, and refresh its run. Storage
or linkage failures retain the pending row and are recoverable without another paid
download. Content dedup is still owner/business scoped. An accepted upload can be
password-required or duplicate; acceptance is not a claim that accounting analysis
has already completed.

No new database columns/tables or live schema application are required. Existing
reviewed durable-email tables and JSON metadata columns must already be present.
No live imports, schema writes, main integration, push or deployment were performed.
Expected manual download cases finish the pull with processing ATTENTION.
Uploading refreshes the same source run and resumes analysis without rescanning.

## Network and runtime boundary

Only public HTTPS on port 443 is supported. Each redirect and each browser proxy
CONNECT resolves DNS, rejects mixed/private/reserved answers, and pins a validated
IP to the actual socket. A loopback proxy is explicitly configured both at launch
and on the browser context. HTTP, internal addresses, credentials in URLs, oversized
responses and excessive connections/transfers are blocked. Browser requests prohibit
destructive paths and non-GET methods except one same-origin POST after an approved
document action. No passwords, CAPTCHA solving, account login or arbitrary agent code.

The browser runs with a minimal environment and fresh profile, not API credentials
or a personal browser session. Chromium sandboxing remains enabled. The production
image preserves the API's existing root user but includes `keepintax-link-browser`,
which drops the browser to the image's node user via `su-exec`. Its profile/download
directories remain private. Other environments can set `EMAIL_LINK_BROWSER_EXECUTABLE`
to an installed sandboxed browser/wrapper; `PUPPETEER_EXECUTABLE_PATH` is also supported.

Deployment must verify that the hosting runtime supports Chromium's sandbox under
that user. If it does not, use a dedicated sandbox-capable browser runtime; do not
add `--no-sandbox` to this downloader. Until then, affected links remain available
for manual handling. The container image could not be executed locally because the
Docker engine was not running. Windows Chromium behavior is separately tested.

## Verification

Commands and final counts/revisions are recorded in
[the task record](../tasks/active/email-document-links.md).

`node test/link-download-simulation.cjs` (from backend, after build) runs the actual
downloader, HTTPS redirects, DNS-pinned CONNECT proxy, Chromium, downloaded bytes and
real PDF inspection against local fixtures. It generates a short-lived fixture-only
certificate using OpenSSL, needs local TCP port 443, maps only the fixture hostname
to loopback in the test instance, and blocks all other destinations. Chromium trusts
only that fixture certificate by SPKI. The selector is stubbed in this offline test;
no paid model calls, real mailbox reads, Drive writes or production data are used.
The earlier synthetic live-model experiment is separate evidence, not a real-supplier
success rate. `LINK_SIM_CASES=post,blob` selects affected fixtures for diagnosis.

Frontend component checks use `tsconfig.email-document-links.spec.json` and
`karma.email-document-links.conf.js` (port 9893) because the default test tsconfig
compiles unrelated legacy specs even with `--include`. An existing mismatched export
in the supplier spec was reproduced using exact base-revision source files.

## Run results and messages (2026-11-25)

Run summaries expose additive `issues` (source scope, state, bounded error code,
count) and `sourceCounts` (attachments/links). Existing state counts are preserved
by summing grouped reason rows. No source URLs or mail bodies enter this summary.
Settings displays reasons outside developer diagnostics, separates source intake,
processing/password/approval and deletion outcomes, and no longer totals all of
these as failures. DONE/COMPLETE with processing ATTENTION includes expected manual download
cases. PARTIAL remains for genuinely unread messages; provider access/configuration failures remain explicit. Processing retry
controls apply only to retained imported documents, never blocked link downloads.
The completion notification uses a warning for a completed partial scan.

Generic view links need accounting context. Hostnames/query tokens alone do not
make a link a document. This prevents job alerts, lesson links and newsletter
browser-view links from being queued solely because their label says לצפייה.
Historical source results are not rewritten or replayed by this presentation fix.

## Pull versus analysis progress

Settings derives the active progress message separately from pull_state and
processing_state. Once pulling is complete and processing continues, it explicitly
says that pulling finished and document analysis is running. Overlapping work,
auto-retry waiting and partial scans are described separately; no active banner
is shown for approval-only or attention-only results. This is a presentation
change using existing states, not a scheduler or download-concurrency change.

## Ready-work draining

The scanner still wakes every 10 seconds when idle, but drains ready steps without
an intervening timer while holding its scanner lock. Each burst starts at most
100 leased steps and stops starting steps after 30 seconds. An in-flight step
finishes under its existing limits; 30 seconds is a scheduling budget, not a
cancellation timeout. The scanner reloads persisted runs each round and gives each
selected run one step per round. Every step reacquires its run lease and selects
only due source items. No-progress/lease contention/future retries stop the burst.
Per-step bounds remain one metadata message and two file downloads; browser and
AI limits are unchanged. No separate download queue was introduced.

## Browser startup failures and cleanup (2026-12-04)

Failures retain a bounded diagnostic under source_metadata_json.linkDownloadMetrics.failure:
stage, fixed runtime reason, recognized network/system code, recognized browser
error type, HTTP status when known, and cleanupFailed when applicable. Do not
persist signed URLs, query tokens, page text, raw exceptions, browser stderr or
credentials in diagnostics. Existing source URL storage/access controls are unchanged.

A missing executable or browser startup failure becomes LINK_BROWSER_UNAVAILABLE.
When startup explicitly reports an unsupported sandbox/namespace, this process
stops launching further browsers until restart. Waiting attempts recheck that state
after acquiring the slot. Direct HTTPS PDF downloads continue. Unexplained or
transient startup failures do not permanently disable the browser. No source is
automatically replayed and no paid selector is called after a startup failure.

Browser close is bounded by a 1.5-second kill fallback. A rejected close also
attempts termination. Kill failures cannot escape timers. Proxy and temporary
directory cleanup are attempted independently and the browser slot is always
released; cleanup failure does not replace the primary classified error.
Chromium sandbox and public-only DNS-pinned network protections remain enabled.

### Deployment limitation

This change diagnoses and contains browser runtime failures; it does not claim
to make unsupported Linux namespaces available or repair historical blocked links.
Historical Adobe/Bezeq/tracking-link sample failures coincide with child-process
signals. A local Alpine Chromium about:blank startup under an unprivileged user,
default container isolation and disabled networking failed with Operation not
permitted while creating namespaces. This reproduces a runtime restriction; it
does not prove the exact kernel cause of every historical Cloud Run failure.

Before rollout, verify the same sandboxed browser launch in a suitable runtime.
Google documents full namespace/system-call support in the second-generation
environment, which is a candidate to validate rather than a proven deployment fix:
[execution environments](https://docs.cloud.google.com/run/docs/configuring/execution-environments).
Unspecified Cloud Run configuration can select either generation. No execution
environment, production service, user document or historical result was changed.
Never use --no-sandbox as a workaround. If the hosting environment still cannot
support the browser, use a sandbox-capable runtime as described above.

## Alpine Chromium software renderer (2026-12-05)

Development and production images install Chromium and chromium-swiftshader from
one matching package version, selected by the Docker build argument
CHROMIUM_VERSION (default 158.0.8127.107-r0). The final image build checks that
libvk_swiftshader.so and vk_swiftshader_icd.json exist. A changed package version
requires a fresh image build and isolated browser verification; unavailable pinned
packages fail the build rather than silently selecting a different version.

The isolated Alpine experiment passed all 12 synthetic cases with the existing
downloader and sandbox enabled. Hiding only the SwiftShader files on the same
new browser version reproduced the GPU-process SIGABRT. Thus switching the entire
backend to Debian is not required to address that reproduced failure. The separate
empty-response robustness candidate was not injected into these successful runs.

Runtime user separation, fresh profiles, public-only proxy and sandbox flags stay
unchanged. No GPU device or additional container capability is needed by this
configuration. Compatibility experiments do not establish production capacity or
real-supplier success; keep bounded resource measurements and exact-image smoke
results in the [task evidence](../tasks/active/email-link-download-failures.md).

The full branch image was rebuilt and validated in an isolated Google job using
1CPU/2Gi. Fifteen functional cases (including three generated Hebrew supplier
fixtures) and twelve sequential browser-only downloads passed with actual sandbox
reports and exact generated-PDF checks. Native Sharp and embedded-font PDFKit
smokes passed as well. Cgroup100ms samples showed peaks of680.3MiB/677.7MiB and
average0.611/0.546vCPU respectively. These are bounded fixture measurements, not
capacity estimates for real suppliers or concurrent Nest/AI traffic. Real supplier
URLs were unavailable; generated fixtures must not be reported as real integrations.
No existing service configuration, traffic, production data or historical jobs changed.

### Context for mail actions

The mail extractor checks the words introducing generic buttons. Specific
mailing-list removal, card cancellation and purchase prompts are blocked
before supplier access. The same normalized URL cannot re-enter through a
plain-text alternative after an unsafe action was identified. Recognized
mail mirrors, signup footers, surveys and reader setup links are navigation.
Concrete document paths and accounting labels take precedence over navigation.
Unknown sources are still eligible under the existing rules. Never treat a
sender or tracking host alone as proof of irrelevance.

This policy operates at discovery, before the staged downloader. It does not
enable links on attachment-only jobs or prove that a returned PDF is an invoice.
Preserve the source and reason for review. Do not count filtered actions,
authentication gates or unresolved redirects as successful downloads.

### Original and copy handling in staged intake

The reader records an edition hint from immediate action text. Direct JGive
originals sort before tracked originals. Copies with an original in the same
message enter the deferred queue. This is scheduling only. Downloads can overlap.
All destination, reservation and sender checks still apply.

For readable linked PDFs with a hint, isolated local text extraction can verify
one Hebrew edition marker on a single page. Require a receipt or invoice term,
two distinct long numbers and a matching hint. Save only the edition and digest
of normalized text with that marker replaced, never extracted text. STORE holds
verified copies until its primary pass after ordinary rows. Reuse a stored
original only for the same owner, run, message and digest with a Drive file.
This compares text, not graphics or signature validity. Any uncertainty follows
normal storage and exact-byte deduplication. No prior Drive files are changed.
Ordinary attachment-only imports remain unchanged.
