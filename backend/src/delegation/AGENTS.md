## Purpose
Manages accountant-client relationships ("delegations"): granting/viewing permissions on another user's data, referral signup/consent, and accountant client management. Legacy email-link approval and accountant-created accounts are retired.

## Key entities/files
- `delegation.entity.ts` — `Delegation` entity: `userId` (owner, Firebase UID), `agentId` (delegate/accountant), `externalCustomerId`, `status` (`ACTIVE`/`REVOKED`), `scopes` (e.g. `DOCUMENTS_READ`, `DOCUMENTS_WRITE`). Unique index on `(agentId, externalCustomerId)`.
- `delegation.service.ts` — `DelegationService`: referral signup/consent, permission queries, accountant client management, dormant Firebase provisioning, Google Drive provisioning/revocation hooks (via `UsersService`).
- `delegation.controller.ts` — `DelegationController` at route `delegations`.
- `dtos/create-client-by-accountant.dto.ts` — `CreateClientByAccountantDto`: email, phone, name, dateOfBirth, businessType/name/number, address for accountant-created clients.

## Main flows
- `grant-view` and `referral-consent` require the real owner: delegated and admin
  impersonation sessions cannot create another person's authorization grants.
  This restriction does not complete the separate consent/revocation UX project.
- `POST /delegations/create-client` is temporarily retired (HTTP 410) for the
  initial marketing launch, explicitly approved on 2026-12-24. The controller
  never calls provisioning; direct clients must use the accountant referral signup
  link and complete their own Firebase registration. Existing clients are unchanged.
  The older service implementation is dormant, not an approved activation flow.
- `POST /delegations/invite` — retired, HTTP 410 with referral-link instructions;
  never sends email or looks up the invitee.
- `GET /delegations/approve-delegation?token=` — retired, HTTP 410 with a Hebrew
  plain-text message (no-store); does not consume the token, access dependencies,
  redirect, grant or reactivate access. Legacy invitation service helpers were
  removed. Old links must be replaced with the existing accountant referral link.
- `GET /delegations/my-referral-code` remains the accountant's onboarding link.
  Existing users consent while authenticated; new users follow the existing
  registration flow. Retirement does not change active grants or the separately
  planned consent wording.
- `GET /delegations/users-for-agent/:agentId` — list of users (with business rows) delegated to a given agent/accountant; backend requires the real actor to be an ACCOUNTANT querying themself or an ADMIN.
- `GET /delegations/my-permissions` (real owner only, no-store) — active and revoked
  permissions. Revoked entries receive fresh read-only Drive verification; failures
  stay PENDING. Page reads never remove external access.
- `POST /delegations/grant-view` (auth) — grant `DOCUMENTS_READ` scope to another user by email, with a notification email.
- Former `create-client` provisioning is retained internally but is not reachable
  through its retired HTTP endpoint (see above).
- Owner revoke persists REVOKED before provider work. `PATCH :id/retry-drive`
  accepts only already-revoked records and rechecks under the Drive provisioning
  lock. Results distinguish COMPLETE, PENDING and independently RETAINED access.
- `DELETE /delegations/client/:clientId` (real authenticated accountant) uses the
  same lifecycle, keeps the revoked row, and returns HTTP 200 with its outcome.
  It no longer returns 204 or launches fire-and-forget removal.
- Explicit owner email/referral consent can reactivate a revoked row under the
  same lock; a stale Drive retry cannot revoke that new grant. Existing flow
  scope sets are unchanged. These changes require no schema updates.
- Drive outcomes are not stored: current email/folder references are checked on
  each owner visit/retry. Legacy shares to changed addresses/folders or previously
  deleted links need separate operator review. See the active security-drive-revocation task.

- `FirebaseAuthGuard` enforces owner-side separation of duties: while an
  ACTIVE accountant delegation exists, direct owner requests to routes marked
  `EXPENSES_APPROVE` are rejected. Explicitly marked submission/read/report
  operations remain available and do not acquire approval authority.

## Related topics
- users (`UsersModule`, `UsersService` for Firebase ID lookup, trial subscription creation, Drive provisioning/revocation; `User`, `Child` entities)
- business (`Business` entity, created/read for client businesses)
- mail (`MailService` for invitation and grant-notification emails)
- google-drive (indirectly, via `UsersService.provisionDriveStructure` / `revokeAccountantDriveAccess`)
- documents (`SettingDocuments` entity registered in module)
- expenses (`Expense` entity registered in module, for `SharedService`)
- shared (`SharedService`)
