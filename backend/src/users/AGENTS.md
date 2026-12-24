## Purpose

The two pinned onboarding Firebase UIDs skip real Drive provisioning in all
environments, including while disabled or awaiting fixture repair. Their synthetic
documents have no Drive folders. Preserve ordinary signin timestamp bookkeeping
and normal provisioning/locks for all other identities; a demo-looking email alone
does not grant this exception. See users.onboarding-demo-drive.spec.ts.

Direct-card notice: directCardNoticeDismissed defaults false and is written only
by the owner-only transactions/direct-card-notice endpoint. Generic profile updates
strip this field and the cashflow preference. The existing lastLoginAt supplies
the real-login token for browser-local temporary notice suppression.
Owns the user account entity/lifecycle (signup, signin, profile update, children), Firebase-auth integration, and per-user Google Drive folder provisioning.

## Key entities/files
- `user.entity.ts` (`User`) — full personal/business/spouse profile: `role[]`, `businessStatus`, `firebaseId`, `hasOpenBanking`, `driveFolderId`, `isCompany` (skips personal/spouse fields for company registrations), `lastLoginAt`/`previousLoginAt`.
- `child.entity.ts` (`Child`) — dependents linked by `parentUserID` (used for tax credit points).
- `user-module-subscription.entity.ts` (`UserModuleSubscription`) — per-`ModuleName` trial window and `payStatus`/price; billing-gate data that lives in this module.
- `auth.service.ts` (`AuthService`) — thin Firebase Admin `Auth` wrapper.
- `users.service.ts` (`UsersService`) — `signup`/`signin`, `updateUser`, children CRUD, `getAllUsers` (admin), Drive folder provisioning/audit/revocation, `getActiveAccountantEmailsForUser`/`isAccountant`/`isAdmin`.
- `users.controller.ts` — REST endpoints at the app root (`/signup`, `/signin`, `/get-user`, `/update-user`, `/children`, `/get-cities`, `/all-users`, plus Drive dev/admin endpoints).

## Main flows

- Registration requires `SignupAuthGuard`: Firebase identity (including disabled/
  revoked-session checks) is verified before creating the application profile.
  This bootstrap route does not require completed email verification or MFA
  enrollment. It forbids impersonation, binds UID/email to the verified identity,
  rejects an existing application profile, and returns `{ success: true }` rather
  than echoing registration input/passwords.
- `user-input.ts` explicitly selects writable profile/signup fields before
  persistence. Nested spouse/business/child payloads cannot override identity,
  primary keys, roles, referral codes, storage pointers, or provider-owned state.
  Personal contact email editing remains an existing separate behavior; it does
  not change Firebase credentials.
- Both manual Drive creation and whole-user Drive backfill require
  `FirebaseAuthGuard` followed by `AdminGuard` (real actor role).
- Verified signup referrals explicitly assign the subscription REFERRAL catalog
  in the same transaction as referral benefits. Catalog visibility is persisted
  independently of the current plan or banking connection.
- KT-053: signup forces hasOpenBanking=false, and profile updates strip this
  field. Only provider-verified discovery (or explicit demo seeding) sets it;
  it is not a user-editable billing permission.
- `POST /signup` — creates a `User` (+ associated `Business`/`Child` rows), ensures a trial `UserModuleSubscription`. Each private-account business must declare `proprietorRole=PRIMARY|SPOUSE`; spouse ownership requires saved spouse identity. Company accounts force `PRIMARY`, while private accounts continue to reject company/partnership business types. Legacy signed-in primary/spouse business fields are selected by proprietor role, never row order.
- `GET /signin` — loads user by `firebaseId`, rolls `lastLoginAt` → `previousLoginAt`.
- `PATCH /update-user`, `/children` — profile edits.
- Drive provisioning: `provisionDriveStructure`/`auditDriveShares`/`revokeAccountantDriveAccess`/`getDriveProvisioningStatus` — creates and audits the per-user Google Drive folder structure and accountant sharing.
- Additional accountant shares are revalidated against current ACTIVE grants
  under the user Drive lock. `revokeAccountantDriveAccess` uses that same lock
  and returns explicit pending and independently retained folder IDs; callers
  must not interpret a resolved promise as unconditional removal.
  `inspectAccountantDriveAccess` performs read-only fresh verification for revoked
  rows; ownership/other active grants retain access explicitly. Owner retry state
  uses existing REVOKED records, with no schema or persisted result history.
- User-root Drive provisioning persists the folder ID with a constrained
  `UPDATE`, never `save(entity)`: if concurrent account cleanup removed the
  user, the newly created folder is deleted and the stale entity cannot be
  inserted again.
- The legacy manual Drive provisioning endpoint under `auth/dev/drive` is
  retained for diagnostics but requires both Firebase authentication and the
  persisted administrator role.
- Role helpers: `getActiveAccountantEmailsForUser`/`isAccountant`/`isAdmin` used across the app for authorization checks.
- Signed-in payloads expose `canSelfResetDemoData` from the static demo-profile capability, rather than granting reset to every demo identity. Fresh login skips Feezback sync for profiles marked `syntheticOpenBanking`; their seeded completed state is authoritative.

## Related topics
Depends on: shared, google-drive (Drive folder provisioning), feezback, billing, business (`Business` entity), delegation (`Delegation` entity). Depended on by: nearly every other backend topic (reports, transactions, report-workflow, expenses, etc.) via `UsersService`/`User` entity.

## Profile image uploads
POST/GET/DELETE /auth/profile-image use Firebase authentication; mutations block role agent like update-user. Images use multipart file (5 MB), full raster decode, PNG/JPEG/WebP single-frame validation and <=16 MP, resized within 512 px. profileImagePath is nullable and stripped from generic update-user input. GET returns authenticated PNG bytes with private no-store/nosniff headers. Both identity image types use IdentityImagesModule; paths are server-generated, never public URLs. Migration is manual, not executed by the app.

## Optional spouse Feezback identity (2026-10-15)

The existing primary identity remains Firebase UID + _sub. Only explicit checkbox selection creates a consent link for UID + _sub_spouse. The final enrollment redirect reads server connection-options and offers the unchecked choice if hasOpenBanking OR hasSpouseFeezbackIdentity. It also covers direct page navigation and saved-card resumes.

Only a spouse data-ready webhook plus provider verification of a valid, unexpired consent linked to a source writes user.hasSpouseFeezbackIdentity=true. Profile writes and browser redirects cannot set it. The historical flag survives consent expiry. Known identities participate in discovery and sync; connection state is aggregated, with partial failures unable to clear prior state. Source.connectionRole stores primary/spouse identity once; sync and cached transactions reference the permanent Source.id through sourceRecordId. Account labels have no spouse suffix. Individual retries resolve the owned source ID and role to the appropriate SUB. Opaque normalized transaction IDs retain their deterministic _spouse suffix for import idempotency. No additional identity mapping table is used.

Apply the appended user-column SQL in docs/redesign/cutover.sql before deployment. No production or live provider operations are part of validation.

## Signup transaction isolation
UsersService uses BillingService.ensureTrialSubscriptionRecord for persistence only, within the caller transaction. BillingService.ensureTrialSubscription retains the full billing API response outside that transaction. Do not build billing/enrollment presentation state during user creation. Missing enrollment subscription is an internal error (500).

Banking login work is dispatched before awaiting Drive diagnostics. A slow/failed Drive check must not delay or prevent banking synchronization; synthetic-demo skip behavior is unchanged.


## Direct-card cashflow update (2026-11-04)

This section supersedes earlier bank-only / skipped_direct descriptions. Direct
cards now import through the ordinary card feed and retain readiness/consent/error
checks. New outcomes are success/failed, with legacy skipped outcomes retried.
The owner's persisted opt-in preference excludes only owned bank-source rows
classified to the immutable SYSTEM subcategory identified by
DIRECT_CARD_BANK_PAYMENT; no per-row visibility flag or name matching. One SQL
predicate serves cashflow lists/charts, pending archives/previews and approval
guards. Existing approved expenses/journals are preserved. Settings stores the
preference on the server; the cashflow list follows it without a show-excluded toggle.
Apply docs/features/direct-card-cashflow.sql manually before booting this version.
The script is also appended to cutover.sql and was applied only to keepintax-dev.
See docs/features/direct-card-cashflow.md for schema, demo, testing and limits.

Referral signup locks the selected active plan for reading inside the signup
transaction, so concurrent administrative soft deletion cannot leave a new user
assigned to a deleted plan. Existing missing/inactive referral fallback is unchanged.

## Banking login activity attribution

The signin handler uses FeezbackUserActivityInterceptor after authentication.
Only the verified owner's session can carry an IP into its immediate async
banking sync; admin/delegated sessions and independent background work cannot.
No IP is persisted on User. See
[Feezback activity](../../../docs/features/feezback-user-activity.md).

## Serialized Drive provisioning

Signup, fresh login and lazy backfill acquire the same database-scoped per-UID
MySQL advisory lock used by the private smoke cleanup job. Re-read the user after
acquisition to observe the saved folder ID or a deleted account. Use repositories
bound to that lock's QueryRunner, rather than reserving a second pool connection.
Release the lock and connection on all paths; timeout must not proceed unlocked.
The existing constrained UPDATE/deleted-user guard remains in force. This adds no
schema and does not hold a row transaction open while waiting for Google Drive.
