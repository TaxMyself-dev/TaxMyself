# Webinar classification and source selection

## Local main merge, 2026-12-27

Resolved the short-screen ticket layout between 0c382be74 and 6b48328f9.
Both local launchers reported their effective defaults with --print-config.
Angular serves development on 4200 with API http://localhost:3000/.
Backend .env sets PORT=3000, with no shell port override. Both ports had
active listeners. Development already has nullable JSON user_sync_state.onboardingPull.
No schema changes were applied.

## Original implementation

Local work on main from 70655331c. Start webinar collection after source
assignment on the explicit classification action. Read the current bill
under a source lock during import. Prefer the importing server for the
first worker pass while keeping shared locking and background recovery.
Keep the saving announcement out of layout. Show zero before the first
result and count webinar expenses as their cards land.

Development repair for Tamar generation 9 preserved 32 existing classifications.
Reconciled seven stale cache assignments and retried 132 unanswered outcomes.
The shared worker returned the earlier two-question split. Restored only the
five additional eligible SYSTEM private decisions to their scripted questions,
after checking for user edits, document links, locks and generation changes.
Verified 52 business (ILS 27,098.29), 111 private, seven questions, one manual,
zero pending and no bill mismatch. No full reset or production changes.

ChromeHeadless setup.render.spec.ts passed 4/4 including initial zero totals,
card arrival, stable selection geometry and short viewport. Filtered Jest
auto-classification.service.spec.ts and connection.domain.spec.ts passed
7/7 selected tests for webinar dispatch, locking and classification.
No fresh end-to-end rehearsal or private MySQL suite. Other servers sharing
development data require the same revision for consistent fallback processing.
