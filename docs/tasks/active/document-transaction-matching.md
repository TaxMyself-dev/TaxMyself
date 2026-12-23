# Automatic document-to-transaction matching

Documents with extracted expense data are matched when ready, across intake channels.
A transaction cache write checks all of the owner's pending documents. The onboarding
document search also scans the selected business's Drive inbox and checks its already
extracted pending documents, alongside the existing mail collection.

The matcher prefers recognized expenses of the document's business, then falls back
to the owner's other eligible transactions and stops at the first link. It creates
a durable link for unclassified transactions without storing the transaction amount
or date outside the cache. Cross-business links preserve the original business and
classification. The matcher reads the existing cache and does not pull bank data.

Apply the SQL migration in backend/scripts/migrations/2026-12-23_document_match_link_only.sql
before deployment. A link can then exist without a mapped account or classification; those transactions remain eligible for ordinary classification.

## Local verification

Base: cdd8c9c9a. Verification used independent dependencies in this worktree.
Logs are in the Codex workspace with the prefix document-transaction-matching-.

- Backend intake, email, matcher, and sync tests: 101 passed in session 34808.
- Backend sync-write and document lifecycle tests: 36 passed in session 39921.
- Expanded backend check: 209 passed and 15 failed in session 24643.
  The classifier fixture expected the original projection. The query now
  preserves that projection and filters link-only rows in the join.
- Final targeted classifier, continuation, and matcher rerun: 82 passed in
  session 51410. Other passing results are from the earlier relevant inputs.
- Angular setup and setup-render specs: 116 passed in Chrome Headless, session
  24643. Backend and Angular production builds exited zero in the same session.
  Angular reported style, CommonJS, and initial bundle budget warnings.
- No live DB migration, provider pull, or production deployment was executed.
