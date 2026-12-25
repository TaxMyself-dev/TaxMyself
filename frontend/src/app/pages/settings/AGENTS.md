## Purpose
Shared account/settings logic and domain components used by the canonical screen in `../settings-new/`. The legacy tabbed page/template/styles were deleted; `/settings` now loads the canonical screen and `/settings-new` redirects to it.

## Gmail connection boundary

- A single owned business connects directly to Google without a selection or
  confirmation dialog. Multiple businesses use the application business select
  before OAuth; reconnect preselects the saved business. The server freezes the
  choice in single-use state and applies it after mailbox identity verification.
- Routing dialogs use InputSelect/InputText/Button, responsive rule fields and
  separate cancel/save footer actions. Sender rules only; no recipient/subject
  rules in this release. Rules stay intact through reconnect.

- Each connected mailbox opens 'הגדרות קליטה ושיוך לעסק' for an owned-business
  default and multiple exact sender rules. Sender is the address, not display name.
  AI identity can override assignment defaults; blocking rules prevent new intake.
  The server owns validation/ownership and conflicting rule rejection. See
  [routing specification](../../../../../docs/features/gmail-business-routing.md).

- Gmail uses Composio Managed OAuth; retain the shared component in the canonical settings page.
- Pass the local integration ID for reconnect, never a provider connection ID from UI.
- Callback query parameters only indicate a return; connection success comes from saved
  server-verified account state. Represented-client mode cannot manage/read mailboxes.
- Pending remote disconnect remains visible and retryable after local access stops.
- Focused specs use `tsconfig.email-spec.json`; see `docs/features/composio-email.md`.

## Key entities/files
- `settings-form-base.ts` — `SettingsFormBase` (viewless Angular directive inherited by the canonical settings screen). Owns per-tab reactive forms (`personalFormGroup`, `spouseFormGroup`, `childrenFormArray`, `businessesFormArray`, `addBusinessFormGroup`, `addPermissionFormGroup`). Categories and permission management are available to every authenticated user; only the open-banking account-source subsection is entitlement-gated.
- `settings-access.policy.ts` — testable settings-tab policy and the narrow predicate that prevents users without `OPEN_BANKING` from loading bank account sources.
- `settings.routes.ts` — guarded canonical route and compatibility redirect.
- `my-categories-tab/my-categories-tab.component.ts(+html/scss)` — child component for the "הקטגוריות שלי" tab; manages user category/subcategory rules (`UserCategoryGroup`, `UserRuleRow`) — custom recognition %, VAT %, tax %, equipment flag, comment-pattern rules per category/subcategory.

## Main flows

- Permission revocation retains the row and shows the backend's Drive outcome.
  PENDING offers owner-only retry; COMPLETE and independently RETAINED access are
  distinguished. Refresh reads current Drive status without deleting shares.
  Failed list loads are errors, never an apparently empty permission list.
  Revocation refreshes owner profile capabilities; older list responses cannot
  overwrite its result. No durable Drive-result history or schema change.
  Settings explicitly requests revoked permission history; ordinary permission
  consumers still receive active grants only, so retained retry rows do not make
  an unrepresented owner appear to have an accountant.

- The Direct-card cashflow setting appears only when cashflow-preferences returns
  hasDirectCard=true from an owned CREDIT_CARD source with isDirect=true. Hiding
  the control does not reset a saved exclusion preference. The dashboard popup
  uses the same save endpoint; its permanent dismissal does not hide Settings.

- User payment history has view and download document actions for charge and
  refund rows. Preview reserves a tab during the click, fetches the existing
  owner-authorized receipt Blob, and passes it to FilesService.previewFile3.
  Popup blocking/missing PDFs show friendly messages; document reads share a
  busy guard. No public storage URL, document issuance or financial action.

- Account sources, subscription history, classification rules and category
  tables use unified generic-table `actions`. Mobile menus inherit their
  existing showWhen predicates and show loading state; no mobile override is
  required. Direct-card pull restrictions and category/subcategory distinctions
  remain in their page predicates.
- KT-053: My Subscription shows PREPARE/READY trial banking enrollment and
  links to continuation or withdrawal into a non-banking plan. Withdrawal
  preserves the trial and card, without scheduling an automatic lower-plan
  charge. Paid plan changes still use KT-051.
- My Subscription offers owner-only cancellation with explicit confirmation
  of paid access through period end and retained debts. The server provides
  pendingCancellation with effective date/eventId; the card shows no future
  charge and offers withdrawal before expiry. Pending cancellation disables
  plan changes. Confirmation sends the displayed status and currentPeriodEnd,
  withdrawal sends the exact eventId, and both refresh billing state. Expired
  or non-paid subscriptions cancel immediately. Delegation/impersonation and
  complimentary access cannot mutate. A canceled downgrade is not restored
  when cancellation is withdrawn. KT-052 uses the standard module gate for
  open banking; Feezback account deletion is a separate task.
- Personal / spouse details: forms patched from `AuthService.getUserDataFromLocalStorage()` + refreshed via `AuthService.restoreUserData()`; `updatePersonalDetails`/`updateSpouseDetails` PATCH via `AuthService.updateUser`.
- Children: `loadChildren`/`updateChildrenDetails`/`confirmDeleteChild` via `AuthService.getChildren/updateChildren/deleteChild`, backed by a dynamic `childrenFormArray`.
- Businesses: `loadBusinesses`/`saveBusiness`/`openAddBusinessModal`+`submitAddBusiness`/`deleteBusiness` all delegate to `GenericService` (`loadBusinessesFromServer`, `createBusiness`, `updateBusiness`, `deleteBusiness`, backed by a dynamic `businessesFormArray` synced to the `Business[]` signal. Existing business cards expose `businessName` as an editable field and persist it through `saveBusiness`. Private accounts must select the primary user or an existing spouse as `proprietorRole` when adding/editing a business; selecting the proprietor immediately replaces `businessNumber` with that person's identity number, and a new-business form defaults both fields to the primary user. Company accounts hide the selector and retain their existing business-number behavior. The selector presents only each person's full name (no primary/secondary role copy), and existing-business fields use an auto-fitting grid so controls never overlap.
- Categories tab: visible to every authenticated user and delegated entirely to `MyCategoriesTabComponent`.
- Permissions tab ("ניהול הרשאות וחשבונות", visible to every authenticated user): `fetchMyPermissions`/`grantViewPermission` via `MyPermissionsService` (view-permission grants to other users). Its account-source subsection remains conditional on `ModuleName.OPEN_BANKING`; eligible users get `fetchAccountSources`/`onPullSource` via `TransactionsService.getSourcesWithTypes` and `SyncStatusService.retrySource` (per-source manual transaction pull retry), rendered through `GenericTableComponent`.
- The permissions tab also shows the SHAAM invoice-allocation connection status
  for every numbered business. Initial connect and explicit reconnect both use
  the hardened server-side OAuth flow; reconnect deliberately bypasses the
  status pre-flight so the callback replaces the stored grant and scopes.
  A refresh `invalid_scope` marks the saved connection as requiring a new
  authorization; settings shows that state explicitly and its reconnect button
  starts `/oauth/authorize` directly without deleting the old grant first.
  Settings initiation records only the bounded callback origin `settings`, so
  successful authorization returns to the permissions tab and never offers a
  document-issuance action.
  The expected `SHAAM_TSANDBOX_BUSINESS_NOT_ALLOWED` response is presented as
  a disabled sandbox limitation, not as an unknown connection failure.
- Subscription tab: a `COMPLIMENTARY_FULL` subscription is shown as "גישה מלאה ללא חיוב", with no plan, monthly charge, next billing date, or payment-method replacement controls.
- Subscription status card offers "החלפת תוכנית" for ACTIVE owners without
  billing overrides. It navigates to /billing/plans using the existing plan
  checkout; it does not submit a charge. Other lifecycle states and delegated,
  admin or complimentary overrides do not show this action.
- My Subscription also displays a pending downgrade's target and effective
  date. Owner cancellation sends its exact eventId through BillingStateService
  and refreshes billing state; stale requests are rejected by the backend.
  The plans page now previews prorated upgrades or next-renewal downgrades
  before confirmation (KT-051).
- Date handling helpers (`stringToDate`/`toDisplayDate`/`toApiDate`/`dateToApiString`) convert between dd-mm-yyyy display strings, `Date` objects (form controls), and yyyy-mm-dd API strings.

## Related topics
- Backend: auth (user/spouse/children CRUD), business (business CRUD), transactions (account sources, retry-source), delegation (view-permission grants via MyPermissionsService).
- Frontend shared: category-management is a related but separate topic — `my-categories-tab` here is settings-local category *rule* editing, not the same component as shared `category-management`.
- Frontend pages: transactions (via `TransactionsService` for account sources).

## Account images
- Personal settings and existing business cards use the standalone `AccountImageComponent` for select, preview, save, replace, cancel and remove. Uploads are explicit and separate from detail-form saves. View-as client mode disables personal-profile mutations. Business logo editing follows existing business-save behavior, including delegated editing; server permissions remain authoritative.
- `AccountImagesService` uses authenticated HttpClient GET/POST/DELETE for `/auth/profile-image` and `/business/:id/logo`, with multipart `file`, Blob reads and `{ imagePath }` mutations. No public storage URL or Firebase Auth photoURL is used.
- PNG/JPEG/WebP up to 5MB are checked before upload. Decoded images above 16 million pixels are rejected; profile uploads are center-cropped to a square (up to 1024px), logos preserve original proportions/transparency. Backend validation remains required.
- Blob URLs are revoked on replacement/destroy; context changes cancel stale loads. Profile and business logo paths update the existing tab-scoped caches after success.

## Open-banking payment source deletion
Authoritative complete consent discovery and every completed disconnect response
refresh the owner profile before emitting `connectionChanged`. Parent account-source
reloads therefore observe the new profile rather than racing a stale cached flag.
Explicit admin targets do not refresh or overwrite the admin's own profile.
The permissions tab embeds `OpenBankingManagementComponent` directly below its
existing account-source table. Owner row actions preview cancellation of the
whole consent (all associated accounts/cards) or start reconnect for a disconnected
source; full disconnection and discovery refresh are below the table. Discovery
and mutations share guards with existing source pull/delete actions. Active-consent
rows expose cancellation instead of source deletion. The embedded footer stays outside the
OPEN_BANKING entitlement gate, so an owner can revoke consent after losing module
access. It previews server-reported consents and every associated source, supports
single-consent revocation separately from full primary/spouse disconnection,
and never deletes sources, classifications, associations or approved expenses.
Incomplete provider discovery and partial termination remain explicit retry states.
Represented-client mode cannot use owner controls. Reconnect uses the existing
`/billing/open-banking` enrollment and identity-selection flow. Changes refresh
auth state and (when entitled) the account-source list.
Expired/blocked subscriptions also have an auth-only `/billing/open-banking/manage`
page, linked directly from the global billing-block dialog. Existing Settings
billing guards remain unchanged. The billing-route dialog exemption keeps consent
management usable without unlocking other protected pages.

Disconnected sources retain an explicit delete action identified by sourceRecordId (including spouse sources with matching numbers). Active-consent rows instead offer consent cancellation with a complete affected-source preview. Deletion requires confirmation and DELETE /transactions/sources/:sourceRecordId; success removes the row, while a server consent conflict refreshes the list and shows the existing explanation. Historical transactions are retained.

Payment-source dialogs use the payment-source confirmation key and a dedicated centered host capped at 28rem (viewport minus 2rem on narrow screens). The consent explanation includes the source number and uses neutral wording without naming the provider.

## Saved permission refresh contract (2026-11-01)

Initial permission-table/management loads read saved server data only, with no provider reconciliation or profile mutation. The refresh button explicitly POSTs refresh-permissions, which saves verified metadata. Partial refresh reloads independently saved source states after owner profile refresh; unverified states remain unchanged. Failed source-list reads retain the previous table. Direct labels depend on hasConsent first: missing/invalid pointer shows no consent, otherwise direct shows bank-feed coverage. No verification dates or uncertainty status are shown in the table. Hebrew support errors have code/unique error ID and a copy button. Refresh never starts a transaction pull, disconnects or changes subscriptions. Fully verified revocation may now clear the affected operational cache/results under the subsequently approved shared-cleanup contract; partial/unknown proof preserves data.

Opening a source, keyed-consent or full-disconnection confirmation also uses the same saving permission refresh to obtain the current affected instruments. Confirmation opens only after a complete result; partial, failed and in-flight checks cannot authorize cancellation. Opening settings itself remains a stored read. Successful source-list diagnostics log counts only, without raw account/source rows.

Without a persisted permission list, an empty local list cannot prove the provider has no pending/unmapped permissions. Full disconnect stays available and fetches/saves current metadata before preview. Only a complete live preview sets the in-memory previewVerified gate; stored rows alone cannot authorize confirmation. Pending source-less permissions are shown from that response without being duplicated in the database.

Cancellation support failures use OB-05 and preserve the server error ID through a failed post-action profile reload. Source-row cancellation targets its consent only; full disconnection includes all discovered consents, regardless of primary/spouse role.

- Banking source pull actions require saved hasConsent=true and exclude direct cards. Support errors use the global banking toast (code + error ID + copy action); do not add a parallel generic error notification.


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

## Billing payer profile (2026-11-09)

The subscription tab reads and edits the authenticated owner's billing payer
profile: full name, identity number, email, phone and business number. Defaults
come from existing user/business data. The backend rejects delegated/admin
impersonation, validates lengths/formats and versions every save. Changes apply
only to future attempts; the immutable snapshot on an existing attempt is not
rewritten. No card number or CVV is collected here. Once the profile is loaded,
the secondary action is labeled "עריכת פרטי תשלום" and sits on the visual left
of the RTL card; it updates the saved profile rather than creating another
payment method.

## Manual Gmail pull date range

The manual pull dialog accepts dates shared by selected connected accounts without requiring an initial import. Server dates use the owner entitlement (trial recent calendar window; paid fixed first-bank-connection minus one year, with the documented no-bank fallback). Partial dates and combining dates with q remain rejected. Verified Gmail/Outlook connection starts the current Jerusalem month and two previous months automatically for trial and paid owners. Onboarding uses the same recent endpoint; older mail is requested manually in settings after upgrade. Internal initial markers and incremental cursors remain bookkeeping, never a customer prerequisite. Nightly jobs recover uninitialized mailboxes and bound their overlap to the recent window.


## Outlook through Composio

Settings now supports Microsoft Outlook alongside Gmail. OAuth state is provider-bound;
the backend validates managed auth config, toolkit, owner, active account and identity.
Read tools are allowlisted separately per toolkit. The persisted provider selects the
reader; date windows, durable runs, owner restrictions and content-hash dedup are shared.
Historical GMAIL source/metadata names identify this shared email pipeline internally.
See `docs/features/outlook-email.md` for configuration and the verified DEV-only schema and pending live OAuth verification.

## Blocked document retry
The mailbox processing warning offers an owner-only retry for all blocked files in that account, paging through server-selected historical imports. Show partial outcomes and refresh sync status; password replacement remains separate. See ../../../../../docs/features/document-processing-retry.md.

## Business bank transfer defaults (2026-11-25)
Each existing business card has a separate bank account editor (bank, branch,
account number, beneficiary). The shared profile save omits transferDetails;
the bank section sends its own partial update. All four fields
must be blank or complete. Nullable business.transferDetails is business-owned;
PATCH omission preserves it and null clears it under existing authorization.
The document form asks explicitly before changing defaults and keeps document
snapshots independent. Apply the approved additive SQL manually before boot;
this task did not apply schema. See docs/features/business-bank-defaults.md
from repository root for behavior, commands, results and rollout limits.

## Business mutation profile refresh

After successful owner business create/delete, refresh the real-owner profile
through AuthService.refreshOwnerProfile before completing the settings success
flow. This updates the identity-scoped cached businessStatus without another
login. Preserve the existing represented-client guard, null/offline fallback and
authentication generation checks; a failed mutation does not refresh the profile.

## Mailbox cards and diagnostics
Use the owner profile for settings. Diagnostics are lazy, real ADMIN only, and
the pipeline controller also requires AdminGuard plus its existing owner checks.
Unchanged counts for five minutes are a client observation, never authority to
restart, cancel, or replay a run. Mailbox processing retry requires the server
eligibility flag and still goes through the existing locked retry policy.


## Mail inactivity

Mailbox wait/delay/stop states and retry/cancel actions come from server activity. Do not show an analysis spinner for queued/stopped work or reset its clock on polling. Keep inline action results and confirmation for cancellation. See docs/features/email-run-inactivity.md.
