## Purpose
Integrates with the Israel Tax Authority's SHAAM OpenAPI — OAuth2 authorization per business and invoice-approval ("חשבונית מס" allocation number) submission.

## Invoice allocation safety

- Supplier allocation uses `Invoices/v2/Approval` only. Customer-side Invoice
  Information endpoints are not recovery endpoints for this flow.
- Persist `PROCESSING` before the call. An expired lease becomes
  `UNKNOWN_OUTCOME` and is never replayed automatically.
- Save the allocation, `APPROVED` state and actual provider HTTP success status
  atomically before local finalization.
- Only guarded admin endpoints resolve unknown outcomes with evidence. See
  `docs/features/shaam-allocation-state-machine.md`.

## Key entities/files
- `shaam-secure.controller.ts` — authenticated, business-scoped connection/status and allocation routes plus the state-bound OAuth callback. It never returns tokens.
- `entities/shaam-connection.entity.ts` / `shaam-oauth-state.entity.ts` — product/environment-separated encrypted connections and hashed, durable, single-use OAuth state.
- `entities/uniform-file-submission.entity.ts` — pair-level uniform-file artifact/status metadata; never stores file bytes or capability URLs.
- `services/shaam-oauth.service.ts` — `ShaamOauthService`: builds the authorize URL, exchanges an auth code for tokens, refreshes tokens. Requires `SHAAM_CLIENT_ID`/`SHAAM_CLIENT_SECRET`/`SHAAM_REDIRECT_URI` env vars (throws at construction if missing).
- `services/shaam-invoices.service.ts` — low-level SHAAM HTTP client for Approval and the official `Invoice-Information/confirmationNumber` recovery endpoint.
- `services/shaam-allocation-orchestrator.service.ts` — persisted-invoice orchestration and restart-safe allocation-attempt state machine.
- `shaam.constants.ts` — sandbox allocation URLs and fail-closed, explicitly enabled production configuration.
- `uniform-file/` — isolated, disabled-by-default Daily Token OAuth plus the
  upload-links, Google resumable-upload and file-status client. It has exact
  product scopes, allowlists capability URLs to `storage.googleapis.com`,
  validates the remote pair strictly, and keeps a separate production kill
  switch.
- `services/uniform-file-submission.service.ts` — restart-safe pair
  orchestration. It generates validated INI/BKM buffers, atomically claims a
  submission, persists before every external boundary, uploads both files and
  reconciles their saved remote IDs. Ambiguous writes are never replayed.
- `utils/shaam-encryption.util.ts` — `encryptToken`/`decryptToken` used by `ShaamConnectionService`; plaintext never leaves the backend.
- `dto/shaam-*.dto.ts` — OAuth token response, approval request/response shapes.

## Main flows
- `POST /shaam/oauth/authorize` → `GET /shaam/oauth/callback` — authenticated owner-only initiation creates a hashed database state bound to actor/business/product; callback consumes it once, revalidates that the initiating actor still owns the business, and saves encrypted tokens.
- Daily Token callbacks with an OAuth error or missing code return to the
  existing frontend error screen only after state consumption and owner
  revalidation. No token exchange/save occurs. Only allowlisted error codes
  and static messages are forwarded; never forward provider descriptions,
  arbitrary query values, state or codes. A new attempt must start from the
  application because the previous state has already been consumed. This
  diagnostic handling is scoped to UNIFORM_FILE; allocation behavior is unchanged.
- Every route that can contact SHAAM is owner-only. Delegated-accountant and
  administrator-impersonation contexts may read safe local submission metadata,
  but cannot authorize, refresh/check a connection, submit an allocation or
  Uniform File, or poll SHAAM. This is enforced in the backend, not only by UI.
- `GET /shaam/connection-status` — resolves/refreshes the server-held invoice
  allocation access token when necessary, then returns only safe connection
  metadata. An expired access token alone must not trigger browser reauthorization.
  Only an explicit OAuth `invalid_grant`/`invalid_token`/`invalid_scope`
  response marks the connection `REAUTH_REQUIRED`; `invalid_scope` means the
  saved grant cannot be upgraded through refresh and a new authorization is
  required. Timeouts, network failures, server failures and configuration
  errors are surfaced without discarding the existing grant.
  When a successful refresh omits a replacement refresh token, the previously
  encrypted refresh token is preserved.
  Refresh lifecycle events are emitted at enabled Nest log levels: `debug` for
  start/success, `warn` when reauthorization is required, and `error` for a
  transient/configuration failure that preserves the active grant. These logs
  contain only operation/outcome, environment, product, duration, bounded
  reason/category, expiry duration, token-rotation boolean and connection
  status. Never add tokens, actor/business identifiers or raw provider text.
- Long-time-token APIs use one cumulative scope set. Configure the complete set
  only in `SHAAM_SCOPES` as a comma-delimited list. This variable is mandatory
  in production and must be configured before deploying this code; there is no
  fallback to a historical single-service variable. Authorization, code
  exchange and refresh send the same normalized comma-delimited value.
  Before returning or refreshing an invoice access token, the connection checks
  its saved grant against the entire configured set. Any missing scope marks the
  connection `REAUTH_REQUIRED`; a newly returned partial grant is saved but is
  never activated. Adding a compatible API therefore requires adding its scope
  to the configured cumulative set, after which existing customers are prompted
  for a fresh authorization containing all scopes. Uniform File is excluded:
  its two scopes belong to the separate Daily Token flow and must never be
  chained into the long-time-token authorization.
- `POST /shaam/invoices/allocation?businessNumber=...` — accepts only `docNumber` + `docType`, resolves the server-held token, runs the persisted allocation-attempt state machine and finalizes only after a conclusive provider result. An ambiguous outcome is never replayed automatically.
- `POST /shaam/uniform-file/submissions?businessNumber=...` generates and
  submits one business/period pair; `GET /shaam/uniform-file/submissions/:id`
  returns its safe local state and `POST .../:id/poll` explicitly reconciles
  both remote file IDs. These routes are authenticated and business-scoped and
  never expose Daily Tokens, signed URLs, upload sessions or remote IDs.

Uniform-file submission treats `Uploaded` only as processing. The pair becomes
`APPROVED` only when both INI and BKM are `Approved`; either rejection rejects
the pair. Two conclusive not-found results permit an explicit new submission,
while partial/not-authorized/ambiguous results remain reconciliation states.
The official upload-link output order is authoritative: first INI, second BKM;
tsandbox uses opaque file names. The live tsandbox fixture may return an empty
reservation `uniqueId` and `Mocked Status`; only tsandbox accepts those values,
mapping the latter to non-terminal `Uploaded`. Production remains strict. A
nine-digit `SHAAM_UNIFORM_FILE_SANDBOX_CASE_NUMBER` may replace only the
external reservation case number for the official fixture; it is forbidden in
production and never changes local business ownership.

Uniform-file API 401/406 responses invalidate only the matching
business/product/environment connection, clear its encrypted token material
and require fresh authorization. Invoice-allocation 406 remains a business
request rejection and does not invalidate its connection. Invalid reservation
envelopes and unknown statuses emit bounded structural diagnostics without
tokens, URLs, remote IDs, taxpayer identifiers or provider bodies.

Production and tsandbox recovery use
`invoice-information/v2/confirmationNumber` and send the persisted lookup in
lower snake case. The legacy v1 wire adapter has been removed. Production
configuration fails closed if a v1 confirmation or details path is supplied.
Every recovered allocation is checked through `invoice-information/v2/details`
against the persisted invoice type, issuer/customer VAT numbers, reference,
dates and totals before it can be saved. A production mismatch blocks both
storage and Approval. The tsandbox details endpoint returns a fixed fixture
even for nonexistent confirmation numbers; an explicit fixture mismatch in the
normal tsandbox flow is therefore treated as no recovery and proceeds to the
Approval test, while manual recovery still fails without writing. Network,
authentication and ambiguous details errors always block Approval.

Allocation status resolves the authorized business and document before reading
attempts. Only an admin actor (same UsersService check as AdminGuard) receives
up to five summaries for that document, newest first. Approval failures retain
only the first recognized issue from errors or message.errors. The existing
provider_error_code holds an allowlisted code and optional colon-separated field.
Revalidate historical values on read. Local preflight failures have no attempt
ID or timestamp. Local amount mismatches retain the existing terminal validation
state. Never infer a retry from a diagnostic or from missing history.

The low-level invoice client emits one structured outcome log per external
Approval, confirmation-recovery or allocation-details call. These events are
safe for production operations: they include only the operation, environment,
Tax Authority gateway host, HTTP status, duration, configuration-presence and
result booleans, a bounded error category, an optional strictly validated
provider error code, and an allowlisted reason derived from provider text.
Never add access tokens, request/response bodies, raw provider messages,
VAT/business or customer numbers, invoice references, allocation numbers,
dates or monetary values to these logs.

The verified public tsandbox token exchange uses
`openapi.taxes.gov.il/shaam/tsandbox/longtimetoken/oauth2/token`. Although the
downloaded OpenAPI metadata also advertises `t-ita-api.taxes.gov.il`, that host
did not resolve in the public sandbox flow. Do not switch the sandbox token URL
without a successful end-to-end verification.

Invoice-allocation operations in tsandbox are fail-closed to the dedicated
Tax Authority test issuer `777777715`. `SHAAM_TSANDBOX_INVOICE_BUSINESS_NUMBERS`
may provide a comma-separated allowlist when additional officially approved
sandbox issuers are needed. The guard covers connection status, OAuth
initiation, Approval and recovery; it never applies in production.

Invoice allocation must never accept totals, dates, VAT numbers,
`invoice_reference_number` or `INVOICE_ID` directly from the browser.
New tax invoice and combined invoice/receipt requests use an owner-scoped
versioned draft. Reserve the next series value before submission. The request
UUID identifies the attempt. Persist approval on the held draft before posting,
never repeat an ambiguous request, and retry a failed local completion locally.
See docs/features/shaam-allocation-state-machine.md. For legacy rows `INVOICE_ID` is
stable (`KT-{issuerBusinessNumber}-{generalDocIndex}`), and a returned
allocation number is committed to `Documents.allocationNum` before PDF/journal
finalization. A retry with a stored number finalizes the same document without
another SHAAM Approval call.

## Known security and reuse boundary

The historical browser-token controller, access-token endpoint, process-local
state map and `business.shaam*` columns were removed in KT-063. Do not recreate
them. Every new SHAAM product must use `ShaamConnection` and durable state.

The uniform-file API must not reuse the current `/longtimetoken/` flow or
literal `scope`: the active sandbox portal specifies a 12-hour Daily Token and
separate `UniStructFileUploadLinks_scope` and `FilesStatus_scope` scopes. Send
the complete Daily Token scope value space-delimited in both environments for
authorization and code exchange. Elazar accepted the successful sandbox flow
on 2026-11-25 and approved local production preparation on 2026-11-26 after
supplying the production specifications and registered callback. This supersedes
the earlier temporary production-comma boundary and older comma instructions
in KT-061 and the integration lessons; see KT-090. Production authorization and
status parsing remain unverified live. Invoice Long Time Token serialization
and its `SHAAM_SCOPES` variable are unchanged; never add Daily Token scopes there.
Uniform File may reuse only hardened server-side HTTP, encryption and environment
primitives. Production stays disabled pending the remaining activation gates.

The Uniform File boundary is enabled only with
`SHAAM_UNIFORM_FILE_ENABLED=true`. It has product-specific environment,
credential, callback and endpoint overrides; when those overrides are absent,
the same registered application may reuse `SHAAM_CLIENT_ID`,
`SHAAM_CLIENT_SECRET` and `SHAAM_REDIRECT_URI`. Tokens remain separated by
product. OAuth state is random, hashed, durable and single-use in
`shaam_oauth_state`; there is no extra state secret. Production requires exact
verified authorize/token/upload/status URLs plus the separate
`SHAAM_UNIFORM_FILE_PRODUCTION_ENABLED=true` kill switch and never inherits
tsandbox defaults.
The supplied production specifications advertise `openapi.taxes.gov.il` for
both API endpoints and Daily Token authorize/token. Use those explicit URLs
from KT-090; its preparation block deliberately leaves both switches false.
The status OpenAPI has no response schema, so production response compatibility
must be checked during the approved canary. No extra scope or state-secret
environment variable is needed for Uniform File.

Invoice-allocation production configuration also requires
`SHAAM_INVOICE_CONFIRMATION_URL` and `SHAAM_INVOICE_DETAILS_URL`. Each
production endpoint is checked against its exact `/shaam/production/...` path
and the limited Tax Authority hosts in the downloaded portal specification;
both Invoice Information endpoints must be v2.

## Related topics
Depends on: business ownership, Firebase/delegation guard, documents invoice-allocation flow, and reports uniform-file generation.

## Recipient corrections
See docs/features/shaam-allocation-state-machine.md for the narrow owner-confirmed
exception to the payload freeze. The new attempt references its rejected
predecessor through corrected_attempt_id. Keep previous_recipient_id and
previous_recipient_name excluded from default reads, status and logs. Never replay ambiguous requests.

utils/approval-preflight.ts contains the local checks for new pending invoices
and the software number shared with the Approval payload builder. Check the
InvoiceRequest schema and the date-window FAQ in the allocation state machine.
