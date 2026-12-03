## Purpose
Owns the `Business` entity — a user's registered business(es): identity/contact info, business type, VAT/tax reporting configuration, and Google Drive folder linkage. CRUD is user-scoped. A delegated accountant may update the represented client's existing business through any ACTIVE delegation; create and delete remain owner-only. Active SHAAM OAuth credentials belong to the `shaam` module's connection entity, not to `Business`.

## Key entities/files
- `business.entity.ts` — `Business`: firebaseId (account owner), `proprietorRole` (`PRIMARY` or `SPOUSE`, the person who owns the sole proprietorship), businessName/Number/Address/Phone/Email, `businessType` (enum, gated by `isBusinessTypeAllowedForUser`), `vatReportingType`/`taxReportingType` (drive accountant-tasks period generation), `advanceTaxPercent`, `createdAt` (lower bound for task/workflow backfill), Drive folder ids (`driveFolderId`, `driveInboxFolderId`, `driveProcessedFolderId`). The nullable `shaamAccessToken`, `shaamRefreshToken`, and `shaamTokenExpiresAt` declarations remain temporarily for schema compatibility with the pre-cutover table; they are `select: false`, unused by application flows, and scheduled for a later owner-approved cleanup.
- `business.service.ts` — `BusinessService`: `getUserBusinesses`, owner-scoped `getBusinessByNumber`, internal `getBusinessById` for state-bound SHAAM callback ownership revalidation, `createBusiness` (also fire-and-forget provisions Drive folders, including for delegated accountants), `updateBusiness`, `deleteBusiness`. Enforces `assertBusinessTypeAllowed` against the account's `isCompany` flag and rejects a `SPOUSE` proprietor unless a spouse identity exists on a private account. An existing business number remains editable until an issued `Documents` row uses it; when allowed, all non-document business-number references and `CLIENT_<businessNumber>` catalog ownership keys are rekeyed atomically so workflows, tasks, counters, and accounting rows remain attached.
- `business.controller.ts` — `/business` REST endpoints behind `FirebaseAuthGuard`; blocks `role === 'agent'` (accountant-as-client) from create/delete. Update is allowed in represented-client context and explicitly uses `DOCUMENTS_READ`, whose guard semantics require an ACTIVE delegation but also support legacy/view-only scope rows; the guard swaps `firebaseId` to the client before the service's owner-scoped lookup.
- `dtos/create-business.dto.ts`, `dtos/update-business.dto.ts` — request validation DTOs.

## Main flows
- `GET /business/get-businesses` — list the authenticated user's businesses.
- `POST /business/create` — create a business, require and validate its proprietor and business type against registration type, kick off Drive folder provisioning.
- `PATCH /business/update` — partial update (proprietor/name/contact/type/VAT & tax reporting config/national-insurance flag); owner or accountant with any ACTIVE delegation.
- `DELETE /business/:id` — owner-only hard delete.

## Related topics
- users (`UsersService` for owner lookup, `isCompany` check, Drive-structure provisioning, active-accountant email lookup)
- delegation (accountant access to a client's businesses is delegation-gated at the controller/guard level)
- shaam (owns active OAuth connections and encrypted tokens)
- expenses, documents (registered in the module purely for `SharedService`'s injection needs, not used directly by `BusinessService`)
- accountant-tasks, annual-report (consume `Business.vatReportingType`/`taxReportingType`/`createdAt` to generate periods)

## Identity logo uploads
POST/GET/DELETE /business/:id/logo are Firebase-authenticated and use DOCUMENTS_READ like business updates. Lookups include the guard-resolved firebaseId. Multipart field is file (5 MB maximum), validated by full sharp raster decoding (PNG/JPEG/WebP, single frame, <=16 MP), resized within 1600 px and stored as immutable PNG. logoPath is nullable; removal clears the association and never deletes historical logo blobs. Generic business update DTO does not accept logoPath. Manual schema SQL: backend/scripts/migrations/2026-10-13_identity-images.sql.

## Business bank transfer defaults (2026-11-25)
Each existing business card has Payment Details (bank, branch, account number,
beneficiary), edited through its existing business Save/Cancel flow. All four
must be blank or complete. Nullable business.transferDetails is business-owned;
PATCH omission preserves it and null clears it under existing authorization.
The document form asks explicitly before changing defaults and keeps document
snapshots independent. Apply the approved additive SQL manually before boot;
this task did not apply schema. See docs/features/business-bank-defaults.md
from repository root for behavior, commands, results and rollout limits.

## Derived business status

Owner create/delete acquire a pessimistic write lock on the User row, mutate the
Business rows, count only that owner's remaining businesses and update
user.businessStatus in one transaction. Zero/one/many map to
NO_BUSINESS/SINGLE_BUSINESS/MULTI_BUSINESS. Keep all writes on the transaction
manager; provision Drive only after commit. No schema or bulk repair is involved.
