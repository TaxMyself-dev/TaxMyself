## Purpose

The banking notice links תנאי השימוש to /assets/legal/open-banking-terms-v1.html in a separate tab. Confirmation still routes through billing enrollment, which receives current-owner acceptance through transient Router info. Elazar approved the revised publication wording; backend activation requires the separately approved/applied acceptance SQL described in docs/features/open-banking-terms.md.
Main integration keeps server verification authoritative: returning from Feezback does not optimistically set hasOpenBanking in UI or local storage.
The dashboard subscribes to validated owner-profile cache updates so cancellation
updates `hasOpenBanking` and the existing yellow disconnected banner without a
browser reload, including when Ionic retains the page. Owner events are ignored
in represented-client mode and when the Firebase UID differs. `ionViewWillEnter`
also rereads the effective tab profile for cached navigation.
The temporary legacy diagnostic bypass was removed. Consent confirmation routes to /billing/open-banking for the plan/card enrollment flow in development and production.
Main dashboard/home page shown after login: account sync status, transactions-to-classify, quick-access cards (create document, transactions, add expense), Open Banking connection, Feezback onboarding, and billing/payment-result handling.

Layout-only invariant: `app-direct-card-notice` and `app-open-banking-error`
are behavior/overlay hosts and must remain outside `.page-wrapper`. Empty custom
element hosts inside that column flex container consume its 70px `row-gap` even
when they render no visible content.

## Key entities/files

- DirectCardNoticeComponent offers the exclusion checkbox only for server-detected
  Direct-card owners with exclusion off and notice not permanently dismissed. It
  waits for banking sync/dialogs, follows Ionic entry/leave, and never appears in
  represented-client mode. Close/X/Later suppress for the current lastLoginAt in
  this browser; Never Show Again persists independently on the owner account.
  It starts active on normal Angular initialization; do not rely exclusively on
  ionViewWillEnter, since the app root uses Angular router-outlet.
- `my-account.page.ts` — standalone component; the largest/most central page component in the app. Aggregates: bank/card sync status polling (`SyncStatusService`), overview refresh events and account association, Feezback consent/pull dialog flow (`FeezbackService`), payment-result banner + polling after checkout redirect (`BillingStateService`), feature-gated navigation to doc-create/transactions (`AccessService`/`AccessHandlerService`/`AppFeature`), modals for add-bill/add-category/classify-transaction/account-association/manual-expense.
- No separate service file — page composes many app-wide services directly; no dedicated `.module.ts` (standalone component, `loadComponent` route).

## Main flows

- HomeBetaComponent owns the displayed rows. Loading and retaining the legacy
  unclassified list here would duplicate that work. Load Bills when opening
  account association and clear the previous selection list first.
- KT-053: accepted banking consent routes through /billing/open-banking before
  requesting a Feezback link. Browser consent success no longer writes a local
  connected flag; completed discovery reloads the provider-confirmed user flag.
  CardCom hosted token-only fallback can resume enrollment after verified save.
- On init: load user data, start sync-status polling for connected bank/card sources, request the eligible overview, resume Feezback dialog state or payment-result banner from return-URL query params.
- Open Banking: connect a new source (with consent confirmation), retry a failed source, associate an unmatched account.
- Quick classification uses the same confirmation as cash flow. Success refreshes the current overview and any attached cash-flow list.
- Classify or quick-classify pending transactions; Home "+" (הוספת הוצאה / מסמך) sits at the far left of the active search row, opposite the search field or collapsed mobile search icon. It remains available without a table. It is an `app-menu-button` with Manual Expense (`MannualExpenseComponent`) and Quick Upload to Drive (`QuickUploadDriveDialogComponent` → `DriveDocsService.uploadFilesToInbox`). Also add bill/category via modals.
- Feezback onboarding: show consent dialog, poll for webhook readiness, trigger transaction pull, handle renew-consent/try-again states; any returned profile refresh is written through `AuthService` to the UID-bound tab cache rather than shared browser storage.
- Mobile (the shared `isMobile()` breakpoint) additionally offers "צילום והעלאה ל-Drive". A hidden single-image input with `capture="environment"` opens synchronously in the menu action after the existing access/business checks. Cancel sends no request; confirmed capture passes the file to the quick-upload dialog. One business uploads automatically; multiple businesses require selection. Native camera behavior requires Android/iPhone verification.
- For LAN phone testing, `npm run mobile` selects Angular's `mobile` configuration and `environment.mobile.ts`, which reaches port 3000 on the hostname serving the frontend. Ordinary `npm start` keeps `environment.ts` and `localhost:3000`. Restart the mobile dev server after changing its configuration; connect phone and computer to the same Wi-Fi.
- Billing: ordinary dashboard billing dialogs, receipt-email resend and invoice
  retry remain here. Canonical hosted-checkout returns are intercepted by
  BillingGuard and resolved on `/billing/payment-status` before this component
  is created; the dashboard is entered only after server-confirmed completion.
- Canonical checkout return consumes tm.checkoutLowProfileId and scopes
  BillingStateService refreshes to that hosted attempt via GET /billing/me.
  An older result cannot satisfy the return; the freshness window applies
  only to legacy callbacks. Pending text awaits verification without claiming
  success. Background billing refresh retains the existing payload and does
  not toggle global loading, keeping blocking dialogs mounted between polls.
  This older dashboard polling path is retained only for legacy callbacks.
  While that exact legacy checkout-return context is active, the app shell suppresses
  its generic expired-trial billing dialog so it cannot cover the authoritative
  payment-result banner or invite another payment. Ordinary expired-trial
  sessions without a return context keep the normal blocking dialog.
- Demo owners cannot reset data from My account, even with an older capability flag. The admin panel owns resets. During view-as, document creation stays blocked except when the real actor is an `ADMIN` and the backend marked the represented profile `isDemo=true`. Admin access to real clients and non-admin access to demos remain view-only.
- Webinar owners can open missing expenses from either dashboard prompt, compare existing evidence or confirm a prepared sample for a marked payment. The PDF opens after attachment and the overview refreshes. Other owners retain the regular filter and upload flow. Historical display aliases keep the statement name for classification.
- Feature-gated navigation cards to `/doc-create` and `/transactions`, gated through `AccessService`/`AccessHandlerService`.

## Related topics
Backend: transactions, expenses, feezback, billing, demo-data
Frontend pages: doc-create, transactions
Frontend shared: none confirmed (add-bill/add-category/manual-expense/classify-tran modals used here live under `src/app/components/`, not `src/app/shared/`)

## Profile avatar
- The dashboard greeting uses `AccountImageComponent` to load the application profile image through authenticated HttpClient. Missing images keep the user-initials fallback. The Firebase Auth photoURL is independent.

Optional spouse source keys end in _spouse; sync result labels render this as בן/בת הזוג, while retries retain the exact internal source key. New connections use the primary identity on /billing/open-banking.

Banking status/error handling (2026-11-01): cached rows are fetched during background synchronization and retained on failure. Only a real backend running state shows banking progress; the initial scheduling grace is bounded to ten seconds. A failed post-consent discovery returns its persisted support issue immediately rather than waiting for webhook timeout. Slow status requests are not canceled on every poll tick, and polling is bounded even for stale terminal responses.

Connected Home shares concurrent sync status checks by identity. A persisted
terminal result is already covered by the entry read. A changed run marker,
observed active sync finishing, or explicit post-consent/login wait triggers a
new overview. Check the empty-bank-cache recovery endpoint once per successful
owner session. Failed checks remain retryable on navigation.

The terminal banking dialog prioritizes the aggregate support error over per-source provider-read successes or an empty source list, so failed/partial persistence cannot display a success dialog.

## Pull-result isolation and permission changes

The post-consent pull reads its baseline run ID before triggering a new pull. It ignores that previous run even if it finished recently, while allowing a response that joins an already-running job. The comparison survives poll retries and never suppresses transport errors. Both API and polling service return source outcomes only for the current fullRunId; discovery-only skipped_direct and historical successes are excluded. Owner-profile updates and retained-page entry refetch existing displayed cache, so verified cleanup is reflected without a new transaction pull. Nullable run tags require docs/features/feezback-pull-run.sql before this backend is started.

## Full sync retry from banking errors (2026-11-04)

Owner-visible OB-03/OB-04 notifications include the action משוך מחדש את כל התנועות. It calls the existing full-sync endpoint after capturing the previous run ID, ignores that run during polling, joins an already-running job, and preserves displayed rows on request failure. The action is disabled while starting/running, hidden for disconnected or represented-client contexts, rechecks eligibility before POST, and cannot execute after its owning page is destroyed. A cleared issue removes its matching notification. No provider, backend, schema or production-data contract changes.

## Frontend transaction cache

Transaction list GETs use the tab-memory TransactionCacheInterceptor before token acquisition for a verified matching actor; misses still traverse authentication. Five-minute fresh hits and shared in-flight requests prevent duplicate entry/status loads. Stale hits refresh in the background. Successful mutations and new terminal sync results invalidate; identity changes clear pending reads. See docs/features/transaction-frontend-cache.md.

## Banking flow diagnostics

`[BankingFlow]` logs contain UTC time, safe owner hash/server state or browser page trace, readiness decisions and dialog transitions. No new telemetry endpoint, payload logging, schema or lifecycle change. See docs/tasks/active/feezback-flow-diagnostics.md for capture steps.

Classification result change events refresh the current-owner dashboard only; other owners, represented-client views and destroyed pages ignore them. Result producer invalidates transaction cache before emitting.

## Side-panel layout

The page wrapper uses its parent's available width (100%), not viewport width
(100vw), so opening or resizing the AI side panel reflows the page inside the
routed content area. This is a presentation invariant; accounting, data and
authorization behavior are unchanged.

## Home memory cache

HomeCacheService retains at most ten in-memory responses in a tab. Cache hits
are for authorized direct owners only. The key covers owner, business, period,
mail runs and automation activity. Reuse a settled overview on entry for 30
seconds. Show prior data while revalidating up to five minutes. Explicit
actions and conflicts request the server. Login or client switches discard
pending cached reads. Denied reads clear document details and previews.
Automation changes also invalidate snapshots off-page. Do not reuse a cached
response for active automation, onboarding arrival, pending saves, webinar or
intro months. A completed intro response is authoritative. During real mail
collection use run and phase progress from SetupCollectionService, including
lastProgressAt, with a 12-second full-read fallback. Server-only or saving
sessions still poll every four seconds. Mail and continuation refreshes pause
while hidden and resume when visible.

## Default home

/my-account always renders HomeBetaComponent for the loaded profile. The old
dashboard markup is commented out and there is no switch. Overview reads
retain the server eligibility rules. Connected users without overview access
see a notice and a link to cash flow when permitted.
HomeBetaComponent resets detail and package state on identity, business, period
or banking changes. Offer 24 single months (e.g. 2026M02) for VAT-exempt
businesses and 12 calendar pairs (YYYY-MM) for others. Both menus also offer
each calendar year (YYYY) once. Default to the current period. For the two
webinar owners only, open the period containing the month before the active
rehearsal month. Never override a manual selection on reload. The
filters only affect the displayed list. Eligible users download a documents-only
ZIP named for the selected reporting period, with no delivery state. On desktop
and mobile the two webinar owners also see a disabled export with an explanation
when there are no files. Keep exports hidden in represented mode.
Document search filters by name, type, date or amount before pagination and
updates the filter counts. It resets on scope changes independently of the
transaction search.
Represented users filter archive approval/rejection and linkage independently. Rejection
reasons are optional, never an additional task. Home navigation preserves accounting permissions for enrolled businesses.

Loading the home dashboard is read-only. Do not post enter or management on
opening, switching businesses or changing the reporting period. Leave existing
approval permissions and report entry behavior unchanged. Keep the last sync
time separate from the automatic dashboard reload after an action.

Use tsconfig.home-beta.spec.json with ng test and include only home-beta.component.spec.ts
and my-account-profile-refresh.spec.ts. Use synthetic data only.

### Connected home calculations

Show seven compact, non-deselectable transaction filters with counts. The
missing filter selects business rows with evidence=missing and no pending recommendation.
The business expense card's bar segments and legend filter the full period
on desktop and mobile. Keep one row of standard filters. The linked segment
includes automatic and manual payments, excluding standalone documents.
While polling, keep the current recommendation usable. Preserve the exact
selection token, cancel pre-write reads and handle stale decisions without retry.
Use purple for recommendations and blue for no document required. Dismissal requires a reason, with an optional note. It suppresses the pair and repeated feedback may require review. See docs/tasks/active/evidence-ui.md.
For an existing primary link, show unlink only on an editable pending document
authorized by canUnlink. Require a reason on submit, never a note. Keep the
confirmation button active before selection. See docs/tasks/active/unlink-ui.md.
The segmented
control defaults are unchanged elsewhere. Search narrows counts and rows before
pagination. Income uses the existing kind. Annual covers annual report scope
or explicit annual routing, independently of income. Reset search on scope changes. HomeCalculationComponent shows
the full period totals even while a list filter is active. Omit the VAT
metric, column and editor for exempt businesses. The yellow card rounds only
for display. On mobile its completion action selects the standard missing filter and scrolls to it.
On desktop it narrows missing rows to estimateIds until another filter is selected.
The rule dialog totals its document categories, including a pending document
estimate once and excluding estimates for payments with no document. Keep the calculation table
inside the dialog. An absent number is unknown, never the same as zero.
The editor distinguishes a business-wide subcategory default from an
individual decision. Changing the default applies to open and future items
in all periods. Selecting a new subcategory alone inherits its defaults.
A percentage edit is a one-time exception, with a return-to-default action.
Standalone documents participate in the appropriate estimate and appear under their own subcategory.
Use the shared inline HomeClassificationComponent from both entry points. Scope defaults to
the current payment. A merchant rule covers history and future payments with the same
merchant and bill in this business. Custom percentages remain local to the current item.
Preview equal-amount, same-currency candidates before explicitly linking a document or
a complementary invoice/receipt pair. A paper declaration does not clear the home task.
On success reload the overview. Keep the dialog open and clear the editor.
Destroy dialog state on owner, period or business change. No approval action.

### Payment sources and account selection (KT-130)

The transaction list groups payment methods by the selected business's Bill ID.
Show the provider or method type and masked last four digits above the Bill name,
including on phones. Never render raw payment identifiers. The single account
menu lists distinct Bills in the period, independent of the transaction search
and classification. A Bill's usage describes the account, not a row's kind.
Reset the selection on scope change and when the Bill disappears. Search,
account and kind narrow rows before pagination. Only list counters follow the
selection. Keep summary, missing/estimate actions, document tab and ZIP on the
original overview. Demo lists omit unassigned rows. All accounts includes each
standalone expense once and opens its document detail instead of payment actions.

### Document status on the dashboard

Private payments display לא נדרש מסמך without a document and יש מסמך
with a document ID or attachment IDs, including in All and on mobile.
This is a display rule only. Preserve the evidence value, business-only
missing filter, counters and accounting decisions.

### Disconnected home invitation

On return from setup with onboarding=documents, wait for a verified owner
profile before rendering HomeBeta. The route and cached flag alone cannot
confirm a connection or disconnection. Recheck on cached return, cancel
superseded requests and offer retry on failure. Keep represented views
out of owner checks and avoid a second webinar profile request.

For an owner with a business and no open banking connection, the invitation
and labelled expense illustration replace the entire lower dashboard. Do not
render business/period pickers, management, export or document actions below
it. Skip enrollment and overview requests while the profile is disconnected.
The onboarding dialog retains its business picker for multi-business owners.
The primary action uses the existing owner-only onboardingContext check and
ONBOARDING_PATH for the selected business. Keep the bank consent fallback
for owners without access to onboarding. Never start setup while impersonating.
The shared ButtonSize.HERO action spans the center below both columns.
At 640 CSS pixels and below it follows the pitch and precedes the illustration.
See the home-beta branch entry in the setup topic.


### Home beta classification

The payment editor separates business, private, annual and technical choices. Annual and technical selections use their own catalog scope and hide recognition controls. Monthly bank settlements use the existing technical subcategory חיוב אשראי חודשי. Individual card purchases retain their own classification.

The expense card and floating bubble share automatic work progress. Show successful results for six seconds per completed event, with a close control. Open questions, unmatched documents and failed work do not keep this notice alive. Continuation owns the question count and resume action for the entitled owner and selected business, including owners outside the setup rollout. Technical failures offer a bounded retry and the manual-review count links to transactions. Returning from banking does not open an AI consent dialog. Do not list individual manual-review transactions, drafts or outcome breakdowns on the home banner.

The payment popup uses a separate income catalog for positive transactions. Changing the selected business loads its income options and retains matching names when available. The income editor saves a single payment.

Home classification keeps the selected expense category on a private draft. Hide upload, matching and the business picker for private drafts. Both scopes use the same Save action. With multiple businesses, switching an expense to another one reloads only that business's options, cancels obsolete requests and displays the destination VAT treatment. Preserve the category by name if available. Never reuse another business's percentages or subcategory ID.


## Trial-history UI integration

The Home mail banner consumes persisted server activity from SetupCollectionService. Show owner-scoped progress while Overview loads or the banking card is absent. A completed job can report completion before Overview returns its matching IDs. Ignore stale Overview IDs and retain mail feedback if an activity notice was dismissed. Waiting/delayed/stopping/stopped states do not claim active analysis. Stopped work links to settings for retry/cancel. Retained run IDs remain bound to the owner and are restored through read-only status; a settings action updates tracking in this tab. Keep the upstream file-preview/list layout and final overview refresh.

## Webinar home

A webinar owner refreshes the verified owner profile on dashboard entry. Do
not start provider cache recovery. The mail banner reads persisted demo batch
counts and displays progress without a review button. Matching remains in
settings. Keep live-provider run IDs separate.
Home strips the legacy (הדגמה) suffix from the two webinar owners' business
labels at display time. The stored profile and regular business names stay intact.
