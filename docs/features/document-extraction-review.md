# Document extraction and review

## User flow

The OpenAI extraction tool uses document-analysis-v3. The model remains configured by the deployment. The worker preserves original bytes and calculates document hashes before normalizing EXIF orientation. Replacing a JPEG occurs only for explicit EXIF transforms and uses PNG output. Absent orientation metadata, the instructions ask the model to inspect the image in all orientations.

Accounting invoices, combined tax receipts, receipts and credit invoices need a date and amount. An unresolved currency with a monetary amount, uncertain date, date more than 730 days before or more than 7 days after queue creation, or unsupported arithmetic stops automatic processing. Historical documents remain available for review. There is no automatic year substitution. A printed single rate is checked against the explicit taxable base or net. The two-cent tolerance remains. A printed rounding line can explain up to one currency unit. A negative literal on a Hebrew totals rounding line can represent a discount applied in reverse only when it reconciles exactly. The raw printed figures stay intact.

The archive shows a short failure message with eligible retry and manual completion actions. Partial values remain in the retained result. Sanitized diagnostics stay in the worker logs. No unverified value is automatically posted. Wallet card identifiers can differ from connected card numbers. The archive skips card lookups and warnings based on receipt suffixes.

For a known rejected OpenAI DOCUMENT result the owner can explicitly confirm a new paid analysis from a single archive row. The API accepts freshAnalysis=true only for one file. A locked transaction checks ownership, scope, file, retained content, claim and eligibility, saves the previous result in job context, fences stale tasks, and resets the same job for fresh preparation. Preparation independently rechecks SHA-256. Automated persistence retries never request fresh analysis. Batch actions, delegated views, Gmail, active leases, unknown outcomes, refusals and repeat fresh requests are excluded. An unreadable PDF uses Poppler on this attempt. Rendering is bounded to five pages, 10 MiB source, 16 MiB total PNG output, a 2000 pixel longest edge, resource limits and a timeout. Failed rendering stops before AI dispatch. No new database migration is required.

## Operational checks

Correlate document_analysis, document_ai_invalid_response, document_match, document_match_failed and document_match_candidates by jobId and documentId. Join existing cost events using parentId equal to the job ID. Candidate counters describe the tiers evaluated after the existing eligibility query. Exact brand aliases supplement the existing merchant scorer. No changes to the matching window or automatic integration of the separate evidence-delta branch.

## Verification

Code revision fc6a7bbcc on local base b4e3b830e. Focused checks covered 24 agent tests, 308 backend tests, 7 provider diagnostic tests, 59 ChromeHeadless tests, agent typecheck and build, touched agent files lint and agent build context. Chrome reported a disconnect after the successful total and exit code zero. No live MySQL, deployment or Docker image tests.

The authorized local sample used six documents and two calls per file, identical empty catalogs, low reasoning and the same model. The baseline passed four with one wrong date or monetary result. The new live responses initially passed two. Offline replay after refining the signed rounding check passed three with zero errors among those three on date, amount, currency and VAT. Raw date accuracy fell from four to three. Supplier and invoice identity remain uncertain on sideways photos. A single sample cannot establish a general accuracy gain. The 48 saved synthetic Luna outputs passed offline validation with new optional evidence absent, no upload timestamp and the catalog mapping excluded. They do not measure the new prompt. All source documents and detailed outputs remain outside Git.
