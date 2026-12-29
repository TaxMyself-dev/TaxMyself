# Home document unlink

Follow-up on codex/evidence-ranking (base d920f7498). See [UI](unlink-ui.md)
and [event schema and feedback](unlink-history.md). Apply the existing
evidence-decisions and installment migrations, then docs/features/link-history.sql
before enabling the updated backend. The new table is also in cutover.sql.

POST home-beta/unlink takes businessNumber, transactionId, documentId, a required
reason (supplier, amount, date, installment, duplicate, other) and optional note
up to 500 characters. Only an authenticated direct owner with both modules may
edit an open reciprocal primary link. No delegation, impersonation or onboarding
demo. Missing reason returns 400. A stale or protected link returns 409.
The document remains pending. No expense, file, classification, reporting
period or document business is changed. A previous business transfer is not reversed.
A paired invoice/receipt stays paired. Secondary installment references are
derived from the first payment and disappear when it is unlinked. Additional
files attached independently to a closed payment are not unlinkable this way.

POST home-beta/undo-unlink takes the same three identifiers and a single-use
undoToken. The database checks expiry and the latest event on both sides.
The token is also bound to the original file, partner and payment details.
Either change commits in one transaction with validation, event, pair decision
and both pointers. Existing recorded pre-history decisions are copied to the
event stream on first unlink only, preserving their reason and time. Missing
historical scores stay unknown. User notes are never used for training.

Automatic intake and report matching can reuse either released side with a
different eligible candidate on the next run. Unlinking does not start a run.
Normal eligibility, score, ambiguity and repeated-feedback checks still apply.
A replacement on either side invalidates the previous undo token.
A specific dismissed pair stays suppressed even if either side is reassigned.
Explicit manual links override that pair decision. Accepted suggestions and
manual links teach a business-specific name mapping while reciprocal. Repeated
feedback can require review but cannot force a new link. Recommendations are
available for eligible alternative documents. A single correction has no
global effect. No bulk relinking or retroactive journal changes.

Focused backend checks: home-unlink, home-unlink.mysql, home-beta, home-beta.actions,
merchant-score, link-history, evidence-recommendations, evidence-rank, evidence-window,
intake-matching, matching, document-ai.link, transaction-rejection, installment-evidence.mysql.
The socket suites require a disposable, network-disabled local MySQL instance.
Use the Angular tests in unlink-ui.md. Build both packages for the API change.
