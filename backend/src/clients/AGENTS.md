## Purpose
Manages a business owner's own customer/vendor contact list (name, phone, email, address per effective user across businesses) — e.g. for invoicing/document creation. Distinct from the accountant↔user "client" relationship, which is modeled by the `delegation` topic, not this one.

## Key entities/files
- `clients.entity.ts` — `Clients`: `clientRowId` PK, `userId` (owner firebaseId), `businessNumber`, `name`, `phone`, `email`, `address`, plus a legacy `id` (string, e.g. ID/VAT number). Unique constraint on `(userId, name)`.
- `create-client.dto.ts` / `update-client.dto.ts` — validation DTOs (name required on create; legacy businessNumber optional; all fields optional on update).
- `clients.service.ts` — `ClientsService`: `addClient` (rejects duplicate name per user), `getClients(userId)`, `updateClient`, `deleteClient` — all scoped by `userId` ownership.
- `clients.controller.ts` — `/clients` REST endpoints behind `FirebaseAuthGuard`.

## Main flows
- `ClientsModule` exports `ClientsService` for the AI agent's read-only
  `listClients` and transactional chat creation. `AgentBooksService` passes the
  verified data owner and rechecks access before returning contact data.
- `POST /clients/add-client` — create a contact for the effective user (409 if name already used by this user).
- `GET /clients/get-clients/:businessNumber` — list all of the effective user's contacts (empty array if none).
- `PATCH /clients/update-client/:id` — partial update by `clientRowId`.
- `DELETE /clients/delete-client/:id` — delete by `clientRowId`.

## Related topics
- demo-data (seeds/reads `Clients` rows for demo businesses)
- delegation, users (registered in `ClientsModule`'s `TypeOrmModule.forFeature` but not currently used by `ClientsService` — likely leftover/for future access-control wiring)

## Owner-wide customers (2026-11-26)
Customer scope is the effective user across all businesses. getClients ignores its legacy business argument; both list routes return all owned contacts. Business selection is not required for creation; new rows write empty legacy businessNumber without DDL. Existing user/name uniqueness and issued snapshots stay. Updates allowlist contact fields; actor/owner/business cannot be reassigned from a body. addClient accepts an optional manager for atomic chat operation receipts. See docs/features/agent-document-drafts.md.
