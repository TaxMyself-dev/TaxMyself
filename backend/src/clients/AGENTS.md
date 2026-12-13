## Purpose
Manages a business owner's own customer/vendor contact list (name, phone, email, address per selected business) — e.g. for invoicing/document creation. Distinct from the accountant↔user "client" relationship, which is modeled by the `delegation` topic, not this one.

## Key entities/files
- `clients.entity.ts` — `Clients`: `clientRowId` PK, `userId` (owner firebaseId), `businessNumber`, `name`, `phone`, `email`, `address`, plus a legacy `id` (string, e.g. ID/VAT number). Unique constraint on `(userId, businessNumber, name)`.
- `create-client.dto.ts` / `update-client.dto.ts` — validation DTOs (name required on create; businessNumber supplied by the create caller; all fields optional on update).
- `clients.service.ts` — `ClientsService`: `addClient` (rejects duplicate name within a business), `getClients(userId, businessNumber)`, `updateClient`, `deleteClient` — all scoped by verified owner and business.
- `clients.controller.ts` — `/clients` REST endpoints behind `FirebaseAuthGuard`.

## Main flows
- `ClientsModule` exports `ClientsService` for the AI agent's read-only
  `listClients` and transactional chat creation. `AgentBooksService` passes the
  verified data owner and rechecks access before returning contact data.
- `POST /clients/add-client` — create a contact for the selected business (409 on a duplicate name).
- `GET /clients/get-clients/:businessNumber` — list contacts for the selected business (empty array if none).
- `PATCH /clients/update-client/:id` — partial update by `clientRowId` and business query parameter.
- `DELETE /clients/delete-client/:id` — delete by `clientRowId` and business query parameter.

## Related topics
- demo-data (seeds/reads `Clients` rows for demo businesses)
- delegation, users (registered in `ClientsModule`'s `TypeOrmModule.forFeature` but not currently used by `ClientsService` — likely leftover/for future access-control wiring)

## Business customers
Verify the business belongs to the effective owner before REST reads and writes. Apply `backend/scripts/migrations/2026-12-11_business_customers.sql` before deploying. It preserves existing valid assignments and unassigned contacts are copied to each numbered business of their owner. Updates allowlist contact fields. addClient accepts an optional manager for atomic chat operation receipts. See docs/features/agent-document-drafts.md.
