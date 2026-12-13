# Document drafts

## Backend contract

Mutable drafts use the separate `document_draft` table. They do not reserve document
numbers, request allocations, render/sign PDFs, send mail, create journals or
appear in issued-document reports.

Authenticated routes under `/documents/drafts` require the INVOICES module and
the existing document delegation read/write authority. Each operation additionally
checks that the business belongs to the verified effective user.

- `POST /`: create a draft. Body: `{businessNumber, docType, payload, editorState?}`.
- `GET /?businessNumber=...`: latest 200 active draft summaries.
- `GET /:id?businessNumber=...`: load full active draft.
- `PATCH /:id`: same body as create plus the last loaded `version`.
- `DELETE /:id?businessNumber=...&version=...`: delete one exact active version.

`payload` is `{docData: {...}, linesData: [...], paymentData: [...]}`.
Partial document fields and empty rows are allowed. Official identities and
allocation/file/journal fields are stripped. Business and document type are
derived from the validated envelope. Maximum 500 item/payment rows each and
512 KiB serialized content including editor state. `editorState` is an optional
versioned frontend snapshot and is never used to issue a document.

Creation returns an entity with `id` and `version=1`. Successful update increments
version. A stale update/delete/issue returns HTTP 409 with
`code=DRAFT_VERSION_CONFLICT`; callers must reload or explicitly save as a new
draft rather than silently overwrite another user's changes.

## Issuance and failures

The existing `POST /documents/create-doc` accepts optional paired top-level
`draftId` and `draftVersion`. The ordinary full issuance validation still applies.
The issuance transaction locks the exact active owned draft before reserving
numbers, checks version and type, and marks it CONSUMED with the created document
ID before commit. Concurrent issuance or edits cannot issue the same draft twice.
An issuance rollback also rolls back consumption and leaves the draft editable.

A committed PENDING_ALLOCATION document also consumes its source draft: it already
owns an official number and must resume through the existing allocation flow.
It must never be recreated from the mutable draft.

The legacy save/load/delete-draft routes remain isolated for SHAAM OAuth recovery.
They target legacy Documents rows and cannot delete new document_draft rows.
Existing saved OAuth drafts are not migrated or discarded by the schema script.

## Explicit editor entry

Normal document entry and refresh do not restore prior browser work. Selecting a
saved draft loads it explicitly; a draft URL requires confirmation even on an empty
editor. Source-document actions use transient Router navigation info, so their
source/parent context cannot replay from browser history.

The SHAAM continue-document action restores the exact editor captured before
OAuth, using a separate actor/owner-scoped return snapshot. This includes partial
inputs, transfer details and the saved draft version. Successful continuation
consumes that snapshot. For older sessions without it, recovery queries only the
saved business/type and never searches for another draft. Ordinary entry and
refresh never initiate either recovery path.

## Agent adapter

`DocumentDraftsService` is exported from DocumentsModule as the shared domain API.
The authenticated AgentDocumentsService adapter calls create with verified effective owner,
verified actor, and trusted source AGENT; source and actor are not accepted from
the HTTP body. The chat integration is documented in agent-document-drafts.md. Creating
a draft never authorizes issuance. Issuance remains a separate user action.

## Deployment

Apply [document-drafts.sql](document-drafts.sql) manually to the intended database
before booting this release. The same additive DDL is appended to
`docs/redesign/cutover.sql`. No database connection, migration execution or
production operation was performed during implementation.

## Partial content adapter conventions

The current editor uses docData fields matching the general and recipient forms, raw document line rows (description, quantity/unit fields, VAT options and calculated amounts), and raw payment rows (paymentMethod, paymentSum, paymentDate and optional bank/card/check details). docData.totalAmount is an optional display-only summary. Future agent adapters must supply this same canonical field contract or map into it; editorState is optional and the UI can reconstruct the editor from payload alone. An agent must not fabricate official numbering, allocation numbers or file/journal links.


## Frontend behavior

The working page is preserved automatically in tab-local sessionStorage with an
in-memory fallback, scoped to actor plus effective owner. It includes selected
business/type, all form values (even invalid or partial values), uncommitted row
inputs, saved items/payments, expanded sections, editing positions and the loaded
server draft id/version. Closing the tab ends this local recovery; explicit server
drafts remain available across tabs/devices. Logout clears local recovery data.

Save as Draft requires only an available business and document type. It saves the
canonical payload plus the editor snapshot, blocks editing while saving, and resets
all selections/fields only after success. Failure preserves work. There is no
standalone Clear action. The list supports business
selection, refresh, opening and deletion. Opening a draft warns before replacing
current work; a stale update keeps work and offers a separate new draft.

Server canonical content wins over editorState when opening drafts, allowing a
future trusted agent adapter to create payload-only drafts. The chat integration is documented in agent-document-drafts.md. Current v1 line payloads use the existing editor line format
(description, unitQuantity, sum, discount, vatOpts, vatRate and calculated line
fields); payment payloads accept the existing editor payment format. Such future
adapters should use the shared document calculation boundary before marking rows
ready for issuance; an incomplete draft always remains editable by the user.

Manual acceptance checks after applying SQL in a development DB: navigate away
mid-item and return; refresh mid-payment; switch effective users; save an incomplete
draft and verify the blank page; reopen/edit/delete; simulate save failure and
version conflict; issue once; retry after PDF failure; resume pending allocation.

Desktop Saved Drafts is in the upper-left page header, visible only after confirming
at least one active draft in any of the effective user's available businesses.
The check is independent of the editor's selected business, refreshed after
save/delete/issuance, and scoped against late responses from previous identities.
Opening defaults to a business with drafts if the selected business has none.
Mobile retains its compact draft menu with Save as Draft and Saved Drafts; Clear
is removed. Successful save/issuance still resets the document as before.

On desktop, Save as Draft and conflict-only separate-save sit beside create/preview
at the bottom. A desktop-only full-height flex column anchors these actions at the
bottom when fields are absent; long content pushes them down in normal flow.
There is no fixed desktop banner, border or shadow. Only Saved Drafts stays in the
top-left header and depends on all-business draft presence. Save does not depend
on existing drafts. The mobile action row/menu remains unchanged.
