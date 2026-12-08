# Billing updates: main delivery, 2026-12-09

Status: APPROVED. User explicitly requested committing and pushing all accumulated
local work to main, superseding the earlier no-commit instruction. No deployment.

Local base: b81230cf7ddd5cfe7fa384c8b04d0f04f255b66e.
Fetched origin/main: 88f1e8afc (67 commits ahead, mostly onboarding work).
No file overlap between incoming changes and this delivery's source changes.
Preserve both histories: snapshot the approved local work, merge origin/main in
the existing isolated integration checkout, verify, then fast-forward main and
perform a normal push. Do not force-push or discard remote work.

Included scope: admin catalog/editor cleanup; immediate admin plan/personal-price
changes with deferred proration; compact next-charge details; saved historical
payment details; correlated payment support logs; protected-PDF sanitized storage
diagnostics; the user's relevant-tests-only development instruction.

Topic documentation already follows each implementation. The docs-sync-on-commit
skill is applied to the staged diff. No new schema, production access, payment,
credential, authorization or accounting-policy change in this delivery.

Earlier focused test/build evidence is in the individual task records. Because
origin/main advanced and its backend lockfile changed, verify the combined tree
with only affected billing/protected-store tests, the two changed UI components,
and Nest/Angular builds. No unrelated onboarding/OCR/accounting test suites.
Effective main ports must remain frontend 4200, backend 3000 and API
http://localhost:3000/, synchronize=false. Local environments remain ignored.
