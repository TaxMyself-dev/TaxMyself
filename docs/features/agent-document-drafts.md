# Customers and document drafts through chat

## User behavior

Customers belong to one numbered business of the effective data owner. Customer listing, creation, edit, deletion, and draft contact selection use that business. Apply `backend/scripts/migrations/2026-12-11_business_customers.sql` with writes paused before deploying. Valid assignments are preserved. Customers without a valid assignment are assigned to the owner's first numbered business and copied to the others. Contacts for owners without a numbered business are retained for review. Issued documents use their stored recipient snapshots. The accountant client panel remains a separate delegation feature.

The agent can create a customer without selecting a business. It searches the full owner list first and presents the exact proposed contact through the existing approval lifecycle before writing. Creating a customer does not authorize issuing a document or modifying an existing contact. Ordinary UI creation and chat call ClientsService.

The document workflow resolves the issuing business separately, finds an existing contact by stable clientRowId (or offers customer creation), extracts user-supplied values, calls prepareDocumentDraft, asks grouped questions for missing/invalid fields, and defaults new drafts to email delivery after manual issuance. It reuses the saved customer email or a supplied address, asking for an address only when delivery is enabled and none is known. Explicit opt-outs are honored; edits preserve the existing delivery preference. For an unknown customer it offers to save the supplied contact details with approval, without blocking draft preparation if the offer is declined. SaveDocumentDraft returns needs_details unless complete or the user requests an incomplete draft. Invalid content remains blocked. The editor also validates restored row content before enabling preview/issuance, so an unfinished saved row cannot pass merely by being present. No tax/payment identity values are inferred. All seven draft-capable types are supported; exempt businesses keep their existing type restrictions.

## Boundaries and concurrency

AgentDocumentsService is a request-bound Nest adapter. Each operation checks AI, current owner/delegation and the INVOICES module; writes require DOCUMENTS_WRITE for a delegate and recheck before mutation. The customer's owner is checked independently of the issuing business. Source AGENT and actor/owner are supplied only by trusted code. No issuance, allocation, PDF, journal or send method is exposed.

The editor canonical payload is docData/linesData/paymentData. The adapter allowlists fields and deterministically calculates lines using editor VAT/discount rounding, including aggregate unit rounding. Supplied calculated or official identity fields are ignored. Receipt lines have no VAT. Optional business transfer defaults are copied into supported new draft types unless explicitly overridden. Document-only recipient contact overrides do not edit the customer.

Corrections read the active draft, submit merged content and the exact version, and use DocumentDraftsService's optimistic locking. The shared service accepts an optional transaction manager so the draft mutation and replay receipt commit/roll back together. Consumed drafts and stale versions reject changes. A conflict requires rereading and clarification; no silent overwrite or separate copy.

createClient/saveDocumentDraft operation keys are derived server-side from conversation and tool-call ids. A durable ledger key also binds actor, owner and action; a fingerprint prevents changing a replay's input. A unique insert serializes concurrent calls, and the mutation and final result share the transaction. Replays recheck access and return the committed result. The ledger is not exposed through the generic agent MySQL gateway.

## Editor handoff

Only an output-available saveDocumentDraft result with status=saved and issued=false renders a handoff button. It opens /doc-create?draftId=...&businessNumber=... . The editor requires explicit confirmation before loading the linked draft, even on a blank page or after refresh; the link never contains document content or grants access. Current actor/owner guards still apply. An unavailable business cannot be loaded. Payload-only drafts restore currency, address, withholding fields and sendEmailToRecipient without depending on UI editorState. Draft saving from the editor also preserves that preference canonically. Final issuance and optional emailing remain manual editor actions.

## Deployment and verification

Apply backend/scripts/migrations/2026-11-26_agent_document_operations.sql manually to the intended database before enabling the new writes. The same additive DDL is in docs/redesign/cutover.sql. No migration or production call is performed by this feature task. A missing table fails writes without creating a contact/draft; preparation remains read-only.

Focused coverage: business-scoped customer queries and mutation ownership; all seven draft types; VAT/discount/rounding; missing and invalid fields; email choice; foreign customer rejection; module/delegation denial; durable replay and changed-payload rejection; stale/consumed drafts; payload-only editor restoration and replacement confirmation; persisted chat handoff cards and approval traits.

Live database concurrency, model conversation evals, and a full end-to-end issuance/email flow are separate checks; unit mocks do not prove them. See the task record for actual executed commands/results. No automatic main integration or push is authorized.

## Customer intake conversation principles

The model is told why it collects identity before duplicate lookup: an unspecified creation request cannot be matched, so listing unrelated customers is unhelpful. A customer name is technically sufficient, while ID/tax number and contact details make future documents/delivery more useful. With only a name, it offers optional details once; supplied details, explicit name-only intent and a declined offer are respected across turns. Optional fields remain optional. Both customer tools describe the same purpose and tradeoffs. No state machine, required question flag, keyword route, new validation requirement or deterministic orchestration is added; existing ownership, validation, duplicate constraints and approval remain unchanged.

## New-draft defaults

When unspecified by the user or conversation, the model supplies today's document date from the current turn's server time in Asia/Jerusalem and quantity 1 for each item. It does not ask to fill/confirm these defaults. Explicit dates and quantities take precedence, and edits preserve existing draft values. This is an instruction/tool-description change, without a fixed conversation sequence or backend validation change. The document-date default does not establish payment receipt or payment date.

## Payment app wire contract

A payment category is CASH, BANK_TRANSFER, CREDIT_CARD, CHECK or APP. Bit uses paymentMethod=APP and appName=Bit, matching the editor. The model-facing property descriptions explain this mapping. Their string schemas remain compatible with historical stored calls because chat history is validated against the current tool schemas.

The backend normalizes recognized Bit/ביט, PayBox and PepperPay app aliases to the APP category and canonical editor app label. Contradictory app fields remain blocked; unknown payment categories still fail and receive structured guidance with accepted categories and an APP/Bit example. No payment amount, receipt or date is inferred. This is data serialization normalization, not a deterministic conversation flow.

## Permanent customer updates
The approval-only updateClient tool updates a customer in the selected business. It accepts a partial contact patch and expected prior values from listClients; omitted fields are preserved, explicitly empty optional fields are cleared. Row locking and expected-value checks reject stale changes. Existing write authorization and transactional operation receipts apply. No draft or issued-document snapshots are rewritten. Model descriptions distinguish permanent contact corrections from document-specific delivery addresses; no deterministic conversation sequence is added.
