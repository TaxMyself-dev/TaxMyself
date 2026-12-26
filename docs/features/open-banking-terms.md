# Open banking terms, version 1

## User experience
The shared static document is frontend/src/assets/legal/open-banking-terms-v1.html.
Five entry surfaces link to it as תנאי השימוש in a separate tab. Link activation
does not accept the checkbox. No login, scripts, remote fonts or external
requests are needed to read the document.

Legacy dashboard, transactions and admin notices no longer claim that financial
data is never stored or only used for display. Their copy discloses temporary
processing storage, separate accounting records and automated classification.

Setup, dashboard, transactions and admin pass explicit acceptance to
/billing/open-banking through transient Router extras.info for the current
owner and terms version. The page goes straight to the provider link after
enrollment unless a spouse choice is offered. Direct entry, reload and
hosted-card resume still require a fresh checkbox.
Spouse selection is offered only by the existing server condition and remains
separate from terms acceptance. Owner changes invalidate pending choices/links.

## Evidence and schema
Elazar requested the shorter table name terms_acceptance. The existing five
columns and application consent behavior are unchanged; this is a table rename,
not an implementation of additional agreement types. Version identifiers remain
namespaced (currently open-banking-*). The connection_role field is still required
for this banking flow; future consent types need their own approved data contract.
The original DEV table was renamed and a current-service write/read/cleanup
verified after 18 diagnostic-enabled service/HTTP tests passed. Elazar took over
production creation manually and received matching SQL. He subsequently reported
the table created; exact production metadata and application-user INSERT access
have not yet been independently verified. This chat made no production DB connection/change.

For an existing original table, use the guarded, row-preserving
[rename SQL](terms-acceptance-rename.sql), only when open_banking_terms_acceptance
exists and terms_acceptance does not. If both exist, stop for review. Fresh
installations use open-banking-terms.sql. Never create an empty replacement and
discard existing evidence; the historical cutover retains the original create
followed by the approved rename, and must not be replayed for this operation.

The POST /feezback/consent-link body now includes termsAcceptance:
accepted must be the boolean true and version must equal
open-banking-2026-12-25-v1. Old clients without the field must refresh.
The authenticated account owner is authoritative; delegate/admin view-as cannot
accept for that owner. Existing subscription/enrollment checks remain required.

OpenBankingTermsService inserts owner_uid, document_version, connection_role and
UTC server time into terms_acceptance before the sync stamp or
provider link. Missing/stale acceptance returns 400; unavailable persistence
returns 503 without starting the connection. No raw database error or financial
data is logged. Link failure after recording does not delete the acceptance:
the evidence records a choice, not a completed bank connection.

There is no TypeORM entity or runtime table-creation path. The prepared additive
SQL is [open-banking-terms.sql](open-banking-terms.sql); the original creation and
subsequent rename are recorded in historical cutover.sql. DO NOT execute the
whole historical cutover to install this table.

Elazar initially approved preparing the schema locally ONLY, then explicitly
approved installation and a critical persistence check on keepintax-dev on
25 December 2026. The exact additive SQL was applied there; structure, indexes,
and actual service persistence through an independent reader were verified.
The one synthetic record was removed and its absence verified. No customer data,
financial provider, full application boot or production access was involved.
Production creation was reported by Elazar after manual execution. Before backend deployment an authorized operator must
approve the specific target, apply the narrow additive file and verify exact
columns/index/permissions. IF NOT EXISTS does not repair a mismatched old table.
Deploying the backend first will deliberately block new banking links.
No connection/disconnection/history backfill is performed. Development no longer
requires installation of this table; production still requires separate approval
and the operator checks below.
The Hebrew [activation runbook](open-banking-terms-activation.md) explains the
operator sequence, exact schema check, rolled-back synthetic write probe and
compatible client/server rollout. It is instructions only, not authorization.

Document versions are immutable after publication. Future text changes need a
new asset and version in both frontend and backend; preserve older published
versions so their stored acceptances remain interpretable. The cross-package
test verifies the accepted version exists in both the client and the document.
No claim is made that historical accounts have this evidence. Owner-requested
copies and evidence retention are currently operator procedures, not a new UI.

## Wording changes approved by Elazar
Elazar explicitly approved the revised publication wording on 25 December 2026.
That approval covers wording only, not SQL execution or production deployment.

- Section 5 describes current user-wide access instead of promising an
  unimplemented extra acknowledgement on every new business/account.
- Section 8 includes known code-supported processing routes and names the
  relevant providers conditionally; it does not assert all routes are active or
  all processors, countries and agreements were verified.
- Section 10 separates the limited professional service from a full delegation
  granted elsewhere. Accepting bank terms does not create a delegation row.
- Section 11 distinguishes application revocation, pending external-share
  removal and pending/partial bank disconnection.
- Section 12 reflects the agreed 30-day export policy with notification,
  availability, incident extension and lawful-retention exceptions. This is a
  business commitment, not a statutory 30-day rule or automated deletion.
  The company must provide the manual export/support process before relying on it.
- Section 14 describes the new actual acceptance ledger without claiming
  successful connection or historical evidence.

The public-facing draft banner was removed at Elazar's request to prepare a
first publishable version. This is a publication candidate, not an attestation
that every privacy/legal/provider obligation is satisfied. The revised wording
has been reviewed and approved by Elazar; the separate activation gates remain.

## Operational items that wording cannot resolve
The representative must provide the actual contracted professional service,
and Feezback/provider arrangements must permit the concrete data flows.
Adding a supplier to the document does not amend those contracts or verify its
settings. Active suppliers, processing locations, retention/training and the
accountant relationship remain the previously recorded follow-ups.
This change does not automatically enroll a user in a separately paid
professional contract or enforce that contract's existence.

Official sources checked during wording review:
- [ISA instruction, sections 9 and 15](https://www.new.isa.gov.il/images/Fittings/isa/asset_library_pic/Financialinformation6422.pdf):
  representative identity/authorization and actual professional-service purpose.
- [Privacy Protection Authority notification guidance, updated 13 August 2025](https://www.gov.il/he/pages/duty_to_notify):
  controller/contact, purposes, recipients, choice/consequence and access/correction rights.
- [Overseas-transfer guidance](https://www.gov.il/he/pages/takana_3):
  actual transfer arrangements remain necessary beyond a terms statement.

## Verification
Focused Angular tests cover explicit acceptance, cancellation, owner changes,
spouse selection, hosted return and request payload; AOT diagnostics remain on.
Focused backend tests cover invalid versions, actor boundaries, persistence
failure, insertion-before-link and directly affected HTTP dependency fixtures.
Production compilation covers module/provider wiring and static-asset inclusion.
All provider/database test dependencies are mocked. No real provider link was
opened. Database/Docker/cloud/live verification is outside this task.
