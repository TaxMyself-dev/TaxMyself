# PDF inspection reuse and diagnostics

Implemented on the email-import-fixes feature branch, 2026-12-09. No production or schema changes.

## Reuse

PdfInspectionService remembers successful readable/password-required inspection for the exact Buffer object, guarded by a SHA-256 of its current content. The downloader and intake pass the same Buffer through the same Nest singleton, so the second full inspection is avoided. Concurrent same-buffer calls share the pending result. Failed/limit/unavailable results are not retained; separate buffers are independently inspected. The cache is weak, private, in-process and contains no global hash-keyed corpus. Callers receive copies of results and cannot inject a trusted result. Mutation invalidates the entry. Existing owner/business/current-sender checks still run independently of inspection reuse.

## Measurements

Debug event pdf.inspection records queueWaitMs, elapsedMs (wall time after admission), mode, termination, and optional child timings. Child timings cover receipt of input, loading pdf.js, opening the document and checking all pages. Child parseCpuMs measures CPU from program entry; processCpuMs includes Node startup. These are CPU consumption rather than elapsed time; their difference from wall time is not a precise scheduler-wait measure. Killed/hung children may have no final CPU payload: report missing, never zero. Events contain no filename, owner, hash, document content or credentials. Enable debug logging in isolated measurement jobs to collect them. Reused checks emit pdf.inspection.reused with waitMs (waiting on an existing inspection, not a new parser).

## QA-only concurrency setting

Optional PDF_INSPECTION_MAX_CONCURRENCY accepts integers 1..8, fixed for process lifetime. Unset keeps existing admission behavior: no new default concurrency limit. It affects inspections, not text extraction or global multi-instance AI admission. Waiters do not consume their 15s parser deadline. Slots stay occupied until actual child close, even when a deadline resolves earlier. A parser killed at its deadline gets SIGKILL fallback after 1s if still open. Current upstream bounded intake concurrency is still necessary to bound queued bytes; this is not a durable job queue or an independent total-memory limit.

## Behavior intentionally retained pending Linux evidence

Inspection still traverses operator lists of every page. This catches later-page damage; opening/counting pages alone cannot replace it with equivalent validation. Existing 10MiB service limit, 100-page inspection limit, per-child 256MiB heap and 15s wall deadline are unchanged. Existing timeout result classification remains limit and must be fixed separately before recommending higher production concurrency. This change adds evidence and removes duplicate work, not a claim that every historical failure is resolved.

## Verification and next comparison

Focused offline reuse tests cover cached-result mutation, buffer mutation, overlapping calls, failed-result eviction and queue admission only after child close. Real parser tests cover CPU/stage payloads, password protection, image PDFs, later-page failure, page limits, child crash containment and text extraction. The backend type-check and affected suites are recorded in the task delivery.

Linux comparison must use the frozen real-mail dataset, same image/dependencies, one CPU/2GiB, and 1/2/4 inspection concurrency. First diagnostic sample includes the two historical heavy PDFs, a password-required file, an invalid file, and a later-page corruption case. Full-corpus measurements must report completeness, stage costs, resource pressure and missing CPU observations. A faster shallow diagnostic variant must not be described as equivalent if it misses later-page corruption. Full mail+AI throughput remains a separate measurement and any paid AI needs its own available budget.
