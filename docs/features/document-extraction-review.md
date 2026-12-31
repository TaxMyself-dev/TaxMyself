# Document extraction and review

## User flow

The OpenAI extraction tool uses document-analysis-v3. The model remains configured by the deployment. The worker preserves original bytes and calculates document hashes before normalizing EXIF orientation. Replacing a JPEG occurs only for explicit EXIF transforms and uses PNG output. Absent orientation metadata, the instructions ask the model to inspect the image in all orientations.

Accounting invoices, combined tax receipts, receipts and credit invoices need a date and amount. An unresolved currency with a monetary amount, uncertain date, date more than 730 days before or more than 7 days after queue creation, or unsupported arithmetic stops automatic processing. Historical documents remain available for review. There is no automatic year substitution. A printed single rate is checked against the explicit taxable base or net. The two-cent tolerance remains. A printed rounding line can explain up to one currency unit. A negative literal on a Hebrew totals rounding line can represent a discount applied in reverse only when it reconciles exactly. The raw printed figures stay intact.

The archive shows a short failure message with eligible retry and manual completion actions. Partial values remain in the retained result. Sanitized diagnostics stay in the worker logs. No unverified value is automatically posted. Wallet card identifiers can differ from connected card numbers. The archive skips card lookups and warnings based on receipt suffixes.

For a known rejected OpenAI DOCUMENT result the owner can explicitly confirm a new paid analysis from a single archive row. The API accepts freshAnalysis=true only for one file. A locked transaction checks ownership, scope, file, retained content, claim and eligibility, saves the previous result in job context, fences stale tasks, and resets the same job for fresh preparation. Preparation independently rechecks SHA-256. Automated persistence retries never request fresh analysis. Batch actions, delegated views, Gmail, active leases, unknown outcomes, refusals and repeat fresh requests are excluded. Eligible PDFs use Poppler on this attempt. Rendering is bounded to five pages, 10 MiB source, 16 MiB total PNG output, a 2000 pixel longest edge, resource limits and a timeout. Failed rendering stops before AI dispatch. No new database migration is required.

## Operational checks

Correlate document_analysis, document_ai_invalid_response, document_match, document_match_failed and document_match_candidates by jobId and documentId. Join existing cost events using parentId equal to the job ID. Candidate counters describe the tiers evaluated after the existing eligibility query. Exact brand aliases supplement the existing merchant scorer. No changes to the matching window or automatic integration of the separate evidence-delta branch.

## Verification

Code revision fc6a7bbcc on local base b4e3b830e. Focused checks covered 24 agent tests, 308 backend tests, 7 provider diagnostic tests, 59 ChromeHeadless tests, agent typecheck and build, touched agent files lint and agent build context. Chrome reported a disconnect after the successful total and exit code zero. No live MySQL, deployment or Docker image tests.

The authorized local sample used six documents and two calls per file, identical empty catalogs, low reasoning and the same model. The baseline passed four with one wrong date or monetary result. The new live responses initially passed two. Offline replay after refining the signed rounding check passed three with zero errors among those three on date, amount, currency and VAT. Raw date accuracy fell from four to three. Supplier and invoice identity remain uncertain on sideways photos. A single sample cannot establish a general accuracy gain. The 48 saved synthetic Luna outputs passed offline validation with new optional evidence absent, no upload timestamp and the catalog mapping excluded. They do not measure the new prompt. All source documents and detailed outputs remain outside Git.

## Completing partial extractions

The durable job result is the draft source. A rejected extraction remains blocked. Its fields do not enter the matcher's date, amount or supplier columns. Only an explicit owner request to prepare manual review can project those fields after the existing business, file, checksum, job and claim checks. A single rejected DOCUMENT job and a single accounting invoice are required. The archive list does not expose draft data. Multiple invoices, malformed responses and other purposes keep the existing manual fallback.

The manual flow marks the row pending and unidentified. Reopening reconstructs the suggested fields from retained evidence. Closing the form discards unsaved user edits. Missing currency stays blank. Missing or disputed dates and disputed totals require completion. The owner can correct the invoice number, supplier and financial values, choose a classification, and explicitly approve the expense. The existing approval transaction stores confirmed values. The automatic matcher continues to require an expense invoice. No new provider call is made by opening or closing the form.

A rounding line may be accompanied by separately labelled discount evidence. Only one rounding line and one monetary literal on it can justify an adjustment. When the net is absent and there is no tax split, the printed gross and VAT must independently reconcile at the stated rate to the nearest cent. No net is invented.

## Terra evaluation

Six local calls used the existing v3 prompt and schema with a per-call model override and empty catalog. Two results passed immediately. Two contained separate discount and rounding evidence and passed when replayed through the revised checks. Two were held for missing currency, including one also missing its date. This exercise covers validation and draft projection. It does not verify a live accounting entry, matching, or supplier identity. No model default was changed.

### Automatic PDF recovery and currency evidence

For OpenAI DOCUMENT jobs with a saved unreadable result or a missing or invalid date, amount or currency, queue one extra paid attempt under normal admission limits. Send only rendered pages within the bounds above. Retain the prior result. If rendering fails, use it for review without sending the same PDF again. Exclude refusals, unknown outcomes, tax contradictions, reused responses, persistence retries and already retried jobs. Manual retries remain explicit.

The agent marks printed currencies separately. For one eligible accounting document with no currency, require a checksum-valid issuer ID, Israeli address, consistent printed 17% or 18% VAT and explicit absence of foreign currency signals. Run normal validation with a provisional ILS candidate. Require one corroborating same-owner, same-business shekel debit with matching supplier, amount and purchase date (charge date if absent), excluding foreign originals. Record inferred provenance on acceptance. Existing matching rules still apply. Otherwise offer a suggestion in manual review with the currency field left empty.
