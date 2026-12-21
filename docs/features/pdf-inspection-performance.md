# PDF inspection: lightweight intake, reuse and diagnostics

Implemented on the email-import-fixes feature branch, 2026-12-09. No production or schema changes.

## Current validation policy (user approved 2026-12-09)

Inspection now opens the PDF and checks password requirements and page count only. It does not load each page or decode operator lists/images/fonts. A PDF that opens successfully may contain damaged later-page content; the user explicitly accepts silent partial AI reads in exchange for faster intake. No deep fallback, completeness detector or extra AI call is introduced. Size/header limits, password detection,100-page limit, process isolation,15s wall deadline,256MiB child heap, reuse and optional QA concurrency control remain. Text extraction still reads its existing first three pages; it is a separate operation and is unchanged.

Explicit provider failures continue through the existing durable BLOCKED/UNKNOWN failure path to retained archive errors labeled ניתוח נכשל, with manual handling available. Unknown paid outcomes are not automatically replayed. Ordinary uncertain AI output remains pending review, not an invented claim that a page was unreadable. Page-count metadata is not proof that the AI read every page.

The current child completion marker is metadataCheckedMs. Historical timings called pagesCheckedMs refer to the earlier deep implementation and must not be quoted as timings of this light implementation. The Linux corpus measurements below are historical deep-validation evidence; no light-validation Linux timing is claimed here.


## Reuse

PdfInspectionService remembers successful readable/password-required inspection for the exact Buffer object, guarded by a SHA-256 of its current content. The downloader and intake pass the same Buffer through the same Nest singleton, so the second full inspection is avoided. Concurrent same-buffer calls share the pending result. Failed/limit/unavailable results are not retained; separate buffers are independently inspected. The cache is weak, private, in-process and contains no global hash-keyed corpus. Callers receive copies of results and cannot inject a trusted result. Mutation invalidates the entry. Existing owner/business/current-sender checks still run independently of inspection reuse.

## Measurements

Debug event pdf.inspection records queueWaitMs, elapsedMs (wall time after admission), mode, termination, and optional child timings. Child timings cover receipt of input, loading pdf.js, opening the document and checking all pages. Child parseCpuMs measures CPU from program entry; processCpuMs includes Node startup. These are CPU consumption rather than elapsed time; their difference from wall time is not a precise scheduler-wait measure. Killed/hung children may have no final CPU payload: report missing, never zero. Events contain no filename, owner, hash, document content or credentials. Enable debug logging in isolated measurement jobs to collect them. Reused checks emit pdf.inspection.reused with waitMs (waiting on an existing inspection, not a new parser).

## QA-only concurrency setting

Optional PDF_INSPECTION_MAX_CONCURRENCY accepts integers 1..8, fixed for process lifetime. Unset keeps existing admission behavior: no new default concurrency limit. It affects inspections, not text extraction or global multi-instance AI admission. Waiters do not consume their 15s parser deadline. Slots stay occupied until actual child close, even when a deadline resolves earlier. A parser killed at its deadline gets SIGKILL fallback after 1s if still open. Current upstream bounded intake concurrency is still necessary to bound queued bytes; this is not a durable job queue or an independent total-memory limit.

## Historical deep-validation behavior (superseded by approved lightweight policy)

Before the approved lightweight change, inspection traversed operator lists of every page. This catches later-page damage; opening/counting pages alone cannot replace it with equivalent validation. Existing 10MiB service limit, 100-page inspection limit, per-child 256MiB heap and 15s wall deadline are unchanged. Existing timeout result classification remains limit and must be fixed separately before recommending higher production concurrency. This change adds evidence and removes duplicate work, not a claim that every historical failure is resolved.

## Verification and next comparison

Focused offline reuse tests cover cached-result mutation, buffer mutation, overlapping calls, failed-result eviction and queue admission only after child close. Real parser tests cover CPU/stage payloads, password protection, image PDFs, later-page failure, page limits, child crash containment and text extraction. The backend type-check and affected suites are recorded in the task delivery.

Linux comparison must use the frozen real-mail dataset, same image/dependencies, one CPU/2GiB, and 1/2/4 inspection concurrency. First diagnostic sample includes the two historical heavy PDFs, a password-required file, an invalid file, and a later-page corruption case. Full-corpus measurements must report completeness, stage costs, resource pressure and missing CPU observations. A faster shallow diagnostic variant must not be described as equivalent if it misses later-page corruption. Full mail+AI throughput remains a separate measurement and any paid AI needs its own available budget.

## Linux corpus results — 2026-12-09

Immutable base image: me-west1-docker.pkg.dev/taxmyself-prod/keepintax-pdf/kt-email-performance@sha256:b4c8a0a89cc94ecf185af05ea17c4c6b6b6a1460a35427bd66aca927826ce2bc. Parser/runtime overlay SHA-256: 95ff4d968395da3f3ff5126a508109a3999779a4c0d24943666c3286357f38b1. Functional source commit: faee8b40. Linux Cloud Run job, me-west1, one vCPU/2GiB, retries disabled. The application module was not booted: no DB, Gmail, Drive, supplier requests, provider calls or AI credentials. This is a PDF-stage experiment, not a full backend or end-to-end analysis test.

Frozen 871-message archive, 873 attachment references, 532 saved PDF attachment inputs plus 68 saved linked PDF responses (600 total inputs). Three cached HTTP failures had no bytes and are not PDF files. Each phase uses all inputs, checks SHA-256, and completion/index/SHA consistency is verified against the cap-one baseline. Same content can occur in multiple original inputs; this benchmark deliberately does not drop duplicate inputs. Raw parser accepts up to 15MiB whereas intake separately enforces 10MiB; two archived attachments exceed 10MiB. These are parser-load measurements, not an exact recreation of intake eligibility decisions.

| PDF calls | Elapsed seconds | Readable | Password required | Limit result | Deadlines | Sampled cgroup peak MiB | Cloud CPU mean % |
|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | 461.603 | 593 | 5 | 2 | 0 | 574.1 | 78.7 |
| 2 | 460.090 | 590 | 5 | 5 | 3 | 676.2 | 74.9 |
| 4 | 440.999 | 585 | 5 | 10 | 8 | 825.3 | 76.8 |

CPU means use Google Cloud Run completed minute samples wholly within each phase, omit boundary minutes, and may omit reporting-lag samples; they are not instantaneous peaks. Cgroup memory includes the private corpus, saved-response staging and benchmark process, not the full Nest/browser/AI application. Peaks sampled at100ms can miss spikes. Child CPU metrics additionally record parsing CPU and per-stage wall times; missing child payloads on killed parsers are missing observations rather than zero work. Three heavy six-file samples ran at1/2/4 before the corpus; their exact outcomes are in the private report. Phase order was2,1,4 after the heavy samples, one full repetition each: host/cache/order variability remains.

Outcome differences against cap one: 11. Detailed per-input evidence is private in the workspace, output/pdf-linux-20261209/report.json and summary.json. The corpus-phase wall times do not include waiting in an application queue or overlapping AI work; do not add these times directly to AI duration or quote them as end-to-end speedup.

Verification: affected47 suites/487 tests passed before the behavior-equivalent no-op lint edit; final build plus focused reuse/containment12 tests passed, and the added later-page content-stream corruption case passed in a final7-test containment run. The latter deliberately makes every page open successfully but fails its content decoding, demonstrating why opening/counting alone is not equivalent validation. ESLint passed for the changed production files and new reuse test. The real-fixture file has a pre-existing no-var-requires diagnostic in its unchanged sharp fixture. No production, main integration or push performed.

The first isolated preflight stopped before any measurements because cached HTTP failures lack body bytes; the reviewed harness then handled this explicitly. An initially incorrect policy on the newly created empty QA bucket was recovered by deleting that empty bucket and recreating it while preserving its default owner policy. No document upload succeeded before recovery. Neither incident modified a production resource. Cleanup and independent404 verification are recorded separately in the private resources.json.

### Historical interpretation before the lightweight-policy decision

The container reports Alpine Linux3.24.1. Filtering outcomes to the actual intake10MiB boundary leaves598 inputs: cap one591 readable/5 password-required/2 genuine page-limit results and zero deadlines; cap two590 readable/5 password-required/3 limit results, of which1 is a deadline; cap four585 readable/5 password-required/8 limit results, of which6 are deadlines. Raw3/8 deadlines include two oversized stress inputs that intake would reject before parsing. Timings in the table remain the full600-input workload.

Cap one took461.603s versus460.090s at cap two:1.513s difference in a single repetition does not establish a speed gain. Cap four took440.999s but stopped8 raw checks at their deadlines, so its20.604s apparent advantage is not equivalent successful throughput. Same-input SHA comparison proves every new cap-two/cap-four limit outcome was readable at cap one. Among intake-eligible inputs, a67-page4.73MB PDF passed at cap one in6.989s with6.707s spent decoding page content, but hit15s at higher concurrency. This is direct Linux evidence for transient false blocking, rather than an inference from Windows.

At cap one, aggregate page-validation wall time was303.143s out of461.603s total (~65.7%); library loading43.134s and document opening51.296s are additional costs. Opening/counting alone would remove much of that work but lose later-page content validation. Do not weaken this guarantee merely to make timings pass. Existing original9/11-page historical PDFs passed the heavy sample at every cap; four-way inspection of those samples reached14.664s per file, very close to the wall deadline. This still does not reconstruct exact historical full-application scheduling.

Recommendation: use one PDF inspection at a time as the next integrated-test candidate, independently of4/6 AI concurrency. On this dataset it retained throughput and lowered memory/deadline failures. Do not increase15s globally merely to accommodate more parallel PDF decoding. A longer bounded deadline may still be needed under measured whole-application load, which this PDF-only run does not prove. Queue wait is already outside the parser deadline when the optional limiter is enabled. The optional cap remains unset by default pending the integrated test; only buffer reuse and diagnostics are active automatically in the candidate. Separately fix timeout-as-permanent-limit classification and bounded retry; this performance commit does not implement that state transition change.

All own Cloud Run job, private dataset/cache/report bucket and temporary service account were deleted and independently verified404; soft-deleted bucket listing was empty for this name. Local private evidence remains in the workspace. No production resources, original source mailbox, schema, application services or supplier sites were changed.

## Lightweight change verification — 2026-12-09

Final affected regression run: 50 suites/524 tests passed, zero failures. Command from backend: npx jest --runInBand --silent --json --outputFile=<private-evidence>/light-pdf-final-tests.json src/protected-pdf src/email-intake src/integrations/utils/pdf-text-extraction src/documents/archive-final-outcomes.spec.ts src/document-ai/document-ai.worker.spec.ts src/document-ai/openai-document.provider.spec.ts. npm run build passed; ESLint on src/protected-pdf/pdf-parser-process.ts and git diff --check passed.

The changed real-parser regressions explicitly accept an opened document without loading any page and accept later-page content damage under the user-approved light policy. The earlier fake program for the page-loading test was syntactically malformed; it was corrected and syntax-checked, then made to throw on any page access so the new guarantee is actually tested. Password, malformed-opening, page-limit, process crash, timeout containment, reuse, and unchanged text extraction regressions remain. Additional archive regressions cover BLOCKED/UNKNOWN/FAILED provider jobs as retained ERROR rows with ANALYSIS_FAILED and manual handling/retry actions. Existing provider/worker error handling and existing UI behavior provide this functionality; no provider or UI production code was changed.

Offline browser verification:20 tests passed in ChromeHeadless for src/app/services/document-analysis.spec.ts and src/app/pages/book-keeping/archived-documents/document-retry.spec.ts. The standard frontend test invocation was blocked before execution by existing unrelated specs and SDK declaration errors (missing Node types/generic Uint8Array). A private external tsconfig selected only these two suites, included jasmine/node types, and skipped third-party declaration checking. The production tsconfig/package dependencies were not modified; this is not a claim that the standard whole-frontend test configuration passes.

Two SHA-verified original heavy PDFs (9 and11 pages) passed the new compiled parser locally on Windows in about0.57s/0.62s. This is a small correctness sample, not a like-for-like Linux speed benchmark or an end-to-end time prediction. No cloud resources, live databases, mailbox calls, supplier requests or paid AI were used for this implementation verification. All changes remain isolated on codex/email-import-fixes; production/main/remote unchanged.

## Follow-up: lightweight PDF with real AI

See [email-import-light-pdf-ai-concurrency-2026-12-09.md](email-import-light-pdf-ai-concurrency-2026-12-09.md) for the2026-12-09 controlled4/6-job
Linux2GiB comparison and the retained SQL save failure. Historical timings above
remain attached to their original validation policy and revisions.
