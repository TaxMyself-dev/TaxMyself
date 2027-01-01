# SHAAM invoice-allocation state machine

## Official API boundary

Keepintax requests a supplier allocation through `Invoices/v2/Approval` using
the supplier-authorized OAuth connection. The Tax Authority's
`Invoice-Information/confirmationNumber` and `details` operations belong to
the customer-side Invoice Information flow and require authorization for the
customer VAT number. They are not a supplier-side recovery mechanism and are
never called by this allocation workflow.

The public guidance requires a stable, unique `INVOICE_ID`, but does not
document a general safe replay guarantee after a timeout. An ambiguous
Approval outcome is therefore never sent again automatically.

Official reference: Israel Tax Authority, *Israel Invoices API v2 software
houses guidance*, chapters 2 and 3:
<https://www.gov.il/BlobFolder/generalpage/hor-software-other/he/vat_software-houses-180724.pdf>.

## Unissued tax invoices and combined invoices/receipts (KT-137)

For the two invoice types, create-doc treats PENDING_ALLOCATION as a staging
request. It returns draftId and version, without a final document number.
The protected invoices/drafts service accepts only an identity, version and
action. Use the existing document_draft table. Only the server writes the
workflow metadata in editorState on ALLOC_WAIT and ALLOC_HELD rows. Ordinary
draft writes and deletes cannot change these rows. The editor receives the
validated form but never the reservation metadata.

Deferral leaves ALLOC_WAIT. Before supplier submission, lock the draft and the
series, read the next number without incrementing, record a unique request UUID
as invoice_id and commit ALLOC_HELD. Every issuance in this series checks for a
hold, including direct issuance without allocation. A definitive validation or
client failure releases the hold. A subsequent attempt reads the current number
again. A timeout, malformed approval or substantive rejection keeps the hold.
An explicit portal request also holds its reference until completion or
documented admin review. Stale processing is presented as unknown after two
minutes. The existing admin queue distinguishes drafts using a negative key
bound to both row ID and version. Verify externally before resolution.

An approval is durable before local work. A new request checks the Israeli
date window again after acquiring the series lock. For an approved, held
draft, both local validation passes use the server's original submission
time for that window, including after a PDF rollback across midnight. The
invoice date stays unchanged. No client-supplied clock is accepted.
Only final issuance increments the
counters and writes the document, payments, journal and PDF, links the parent
and consumes the exact draft in one issuance transaction. Rollback preserves
the approval and permits only local completion. Explicit issuance without an
allocation requires an editable draft and normal input validation. Report
queries never include the staging table. Existing issued rows are not converted.

Release remains on hold pending confirmation of provisional reference reuse,
the provider identifier policy, and receipt timing. Test with synthetic data.
Do not infer authorization to bypass substantive authority decisions.

## Legacy numbered documents and credits

```mermaid
flowchart TD
  A[Pending document] --> B{Allocation already stored?}
  B -- Yes --> C[Local PDF and journal finalization only]
  B -- No --> D{Latest durable attempt}
  D -- None / SAFE_TO_RETRY / definitive client failure --> E[Transaction: persist PROCESSING attempt, request id, payload hash and lease]
  D -- PROCESSING with live lease --> F[409 in progress; do not resend]
  D -- PROCESSING with expired lease --> G[Persist UNKNOWN_OUTCOME; do not resend]
  D -- UNKNOWN_OUTCOME --> G
  E --> H[Call supplier Invoices/v2/Approval once]
  H -- Approved with allocation --> I[Transaction: persist allocation and APPROVED]
  I --> C
  C -- Local failure --> J[Allocation stays stored; retry local finalization only]
  H -- approved=false --> K[REJECTED]
  H -- 400 or 422 --> L[VALIDATION_FAILED]
  H -- definite 401 / 403 / 404 / 406 / 429 --> M[DEFINITIVE_FAILURE]
  H -- timeout / network / 5xx / malformed success --> G
  G --> N[Admin verifies externally with Tax Authority]
  N -- Confirmed not accepted --> O[Audited SAFE_TO_RETRY; exact payload hash required]
  N -- Confirmed allocation --> P[Audited allocation persist and APPROVED_MANUAL]
  O --> E
  P --> C
```

## State and operator rules

| State | Meaning | Automatic action |
|---|---|---|
| `PROCESSING` | Approval call has a live lease | Wait; never send again |
| `APPROVED` | Allocation and attempt were saved atomically | Complete local finalization |
| `REJECTED` | Provider explicitly did not approve | Show rejection; no automatic retry |
| `VALIDATION_FAILED` | Deterministic request validation failure | Correct through a controlled product flow |
| `DEFINITIVE_FAILURE` | Provider rejected before a successful allocation response | A later exact-document retry is allowed |
| `UNKNOWN_OUTCOME` | The provider may have accepted the invoice | Block replay and finalization without an allocation |
| `SAFE_TO_RETRY` | Admin recorded external evidence that it was not accepted | Permit one new exact-document attempt |
| `APPROVED_MANUAL` | Admin recorded an externally verified allocation | Complete local finalization only |

The admin must verify through an authoritative Tax Authority channel, not
infer acceptance from an HTTP status. Evidence is a bounded reference ID, not
free text. The official guidance lists software-house support at
`ApiSupport@taxes.gov.il`.

## Logging contract

Transition logs contain only stage, opaque request/attempt IDs, old/new state,
environment, bounded HTTP status and a safe failure category/code. They exclude
tokens, bodies, VAT/business/customer numbers, document references,
allocation numbers, dates and amounts.

## Owner-confirmed recipient correction (KT-137)

Only a direct owner may submit a corrected nine-digit recipient number and
optional display name for an unissued pending tax invoice or tax invoice receipt
with an existing journal entry. The owner confirms the portal shows a recipient
rejection with no allocation and the document was neither delivered nor reported.
This is a human check. The application does not query the portal.
The recipient number is the only changed field in the SHAAM payload.

A customer_vat_number refusal or provider validation failure is required.
For historical validation responses without field detail, require HTTP 400/422,
an invalid stored checksum and the same owner confirmation. Reject known
unrelated fields, local amount failures, unknown outcomes and stale request IDs.
The locked original payload must match the latest rejected attempt in the same
environment. Never retry based solely on an HTTP status.

Apply the KT-137 ALTER TABLE for shaam_invoice_allocation_attempt in cutover.sql
before deploying this revision. The new PROCESSING row links to the refusal via
corrected_attempt_id (unique, nullable self-reference). It records previous_recipient_id,
previous_recipient_name and portal_rejection_confirmed, reusing the existing actor
and submission time. These four fields remain NULL on ordinary and historical rows.
The corrected identity is stored on the document in the same transaction. A later
correction captures that identity as its previous value. Preserve the invoice
reference and invoice_id, assign a new internal request ID. A subsequent refusal
leaves the correction recorded. A timeout enters UNKNOWN_OUTCOME. Success uses
the existing allocation persistence and local PDF completion path.
No new payment, receipt, journal or customer card is created. Confirm provider
acceptance of same-identifier corrections before production rollout.

## Preflight before numbering (KT-137)

Automatic, manual and deferred allocation all submit PENDING_ALLOCATION.
The editor checks both identifiers and the basic date/amount shape. The server
checks input before date conversion and rounding, then validates the transformed
invoice before opening the issuance transaction. Inside the transaction it reads
the locked general and document series in reservation order and checks their next
values before either increment. It checks the actual reserved values again before
consuming the draft. An ALLOCATION_PREFLIGHT rejection leaves the editor open.

- Approval v2 uses the InvoiceRequest fields in backend/src/shaam/Invoices.yaml.
  The backend generates issue date, software number and invoice ID. Only the
  local supported subset of document types is accepted. Local storage limits
  (DECIMAL(10,2) amounts and seven-character general index) are narrower than
  the wire format. ID checksums and line reconciliation are local safeguards.
- [Israel Tax Authority FAQ](https://www.gov.il/he/pages/faq_israel_invoice)
  allows one calendar year back and 30 days forward, inclusive, using the date
  in Israel. Recheck the guidance before changing these boundaries.
- Taxable rows use the configured rate for the document year when available.
  Exempt lines must carry no VAT. Calculations allow rounding for VAT-inclusive
  unit prices. This check does not determine an individual customer's VAT status.
- No registry request or customer-name matching is made. The [official lookup](https://www.gov.il/he/service/vat-apply-online)
  is separate. Passing preflight cannot guarantee approval. A pending invoice
  submitted later can fall outside the date window after it was numbered.
