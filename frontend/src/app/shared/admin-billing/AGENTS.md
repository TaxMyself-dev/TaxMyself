## Purpose
The subscriptions table groups previous and next charges into date/net/gross
cells. Previous payment amounts come from saved successful billing events,
preserving historical VAT. Next amounts share the drawer pricing context,
including scheduled plan/personal-price changes and frozen recurring debt.
Missing values remain missing; zero-price renewals display zero.
The subscription drawer has one "פרטי תכניות וחיובים" editor ordered as billing
mode, trial end, accountant catalog, target plan, optional plan price, discount
kind and discount dates, followed by always-visible price-policy/per-plan rules.
All controls share one section; there is no advanced-settings expansion button.
The RTL footer has one "שמור שינויים" button using the existing confirmation
dialog before ordinary writes. Rejecting preserves the form; stale confirmation
callbacks cannot save a different subscription. Access-mode changes use their
existing dedicated confirmation rather than a second popup.
Its catalog form group changes accountant
eligibility together with a target plan and optional fixed price for that plan.
Catalog changes require a compatible target when a standard subscription already
has a plan outside the selected catalog. The selector contains only active ILS
plans in that catalog and uses a neutral selection placeholder. Plan-load failures
block saving and expose a retry action.
The table column "תכנית" shows only the public plan name, or "שיוך רואה חשבון"
for REFERRAL subscriptions. Scheduled changes and dates are shown only in the
drawer, along with saved catalog/current-plan details. Legacy catalog-only
mismatches without a scheduled target show a drawer indication and require
choosing a target to save.
Administrator plan and explicit fixed-price changes take effect on save, including
permissions. Current-period prorated differences are deferred to the next renewal;
no charge is submitted from this form. Owner self-service upgrades still collect
immediately. The next-charge cell shows only date/net/gross totals and a small
shared text button labeled "פירוט" when a breakdown exists. Details are hidden
until clicked and open in the existing shared dialog, without widening the table.
The dialog clears selection on `visibleChange(false)` (X/Escape); `onHide`
is only a post-close notification and must not drive the visible state.
The dialog reads the selected subscription's current data and shows its next period's base amount,
each transition's unused-old-plan credit and remaining-new-plan cost, the applied
difference and any credit carried forward. Breakdown values are before VAT; the
total also shows VAT inclusive price. They are not labeled as completed payments.
One save action persists trial/discount settings, then changed pricing rules,
then the catalog/plan command so its quote uses the newly saved settings.
Unchanged catalog/target values do not submit a new command or replace an existing
schedule. Separate endpoint writes are not atomic: failures refresh the drawer/list
and report that some settings may have saved. Billing-mode changes retain their
own confirmation and hide other inputs until that transition has been saved.
Subscription plans can include `AI` alongside the other module values. This
grants AI screens to entitled regular users without granting admin privileges.
Plan edits affect every subscriber; see docs/features/ai-module.md.
KT-105 replaces the ambiguous “manual charge” row action with two explicit
flows. “Debt settlement” appears only for PAST_DUE subscriptions with a saved
card, previews every unpaid period and a VAT-inclusive total, and performs one
server-authorized attempt. “One-off additional charge” is available only for
ACTIVE/PAST_DUE paying subscriptions with a saved card and requires a
VAT-inclusive amount, receipt description and non-secret consent evidence.
UNKNOWN results warn against retrying. Neither action accepts raw card details.

Refund history offers PDF view/download for linked credit documents through an
authenticated admin endpoint. Missing PDFs show an actionable completion message;
view/download never triggers credit creation or money operations.
Subscriptions expose a refund row action opening BillingRefundDialogComponent.
Refund history shows saved provider code/description (or an explicit legacy-missing
description). UNKNOWN/manual review also offers a separate read-only provider
check; it shows UID/amount-matched candidates without auto-resolving or re-refunding.
The dialog lists original successful payments (including legacy events), available
balance, reason and explicit refund confirmation. Uncertain refunds are blocked
from re-submission and show evidence-based manual resolution; confirmed refunds
offer document-only completion. UI never changes the subscription. Request UUID
is retained across in-dialog transport retries; server reservations remain the
authority across reloads and admins. Isolated tests: tsconfig.billing-refund.spec.json.

Admin-panel tab that hosts billing administration, split into two sub-tabs: plan management and subscription management.

## Key entities/files
- `admin-billing.component.ts`/`.html` — thin standalone shell: `app-tab-bar` switches a `selectedSubTab` signal between `'subscriptions'`, `'plans'`, and pending receipts. Subscriptions is the first RTL tab and the default view.
- `plans/billing-plans.component.ts` — CRUD for `AdminPlan` (pricing, included modules: INVOICES/OPEN_BANKING/ACCOUNTANT) via `AdminBillingService`; generic table + dialog-based create/edit forms.
- `subscriptions/billing-subscriptions.component.ts` — subscription list, plan/trial/discount drawer, complimentary-access grant/revoke control, discount management (`UpdateSubscriptionDiscountPayload`), renewal batch runs (`RenewalBatchResult`) via `AdminBillingService`.
- `subscriptions/billing-subscriptions.presentation.ts` — drawer/table presentation rules: canonical referral-plan labels, the design-system save-button color, and the Hebrew labels/messages for billing exceptions (status, charge mode, failure category, required action, table tooltip).

## Main flows

- Plans, subscriptions and pending-receipt tables use unified generic-table
  `actions`. Without mobile-card configuration they retain their table cells
  and automatically expose a mobile row menu. Existing activation,
  complimentary-access/manual-charge predicates and loading states apply.
- Switch between "plans" and "subscriptions" sub-tabs.
- Plans: list/create/edit pricing plans and their included modules.
- Complimentary access grant/revoke requires confirmation, is saved separately
  from ordinary plan edits, and hides manual-charge actions.
- Subscriptions: hide demo subscriptions by default and expose them through the
  explicit "הצג משתמשי דמו" checkbox, including each user's current open-banking connection flag and latest
  application login timestamp. The QA
  profile alone may expose debt settlement and one-off admin charges against the
  test terminal; those charge actions stay hidden for every other demo. Filter locally by all, active, trial, or
  expired-trial status; edit plan/trial end/discounts; and run renewal batches.
  The two accountant-referral plans are labeled from their canonical slugs
  (`referral-basic` and `referral-open-banking`), so they stay visibly distinct
  even if stored names match; other plan names are preserved. The drawer save
  action uses the shared `ButtonColor.BLACK` configuration. After save the list
  reloads, including a backend-restored `TRIAL` status when an admin extends an
  expired trial into the future.
- Billing exceptions (KT-038 Task 5B, read-only): a subscription with an unresolved `UNKNOWN`/`MANUAL_REVIEW` attempt gets a small warning icon (tooltip: count + most severe status) inside the existing status cell; other rows are unchanged. Opening the existing drawer lazily calls `AdminBillingService.getUnresolvedBillingAttempts(id)` and renders a "חריגות חיוב" section (loading/empty/error states, newest first) with Hebrew status, charge mode, amount, timestamps, reconciliation counts, failure category, CardCom ids, token-recovered flag and whether the customer or an internal reviewer must act. The section has no actions and the API never carries tokens or raw provider data. Karma compiles every spec in the project, so run this area in isolation with a temporary `tsconfig.spec` whose `include` lists only `subscriptions/*.spec.ts` (`ng test --ts-config=… --include=…`).

## Payment exception resolution (KT-045, supersedes the read-only section above)

The same subscription drawer now shows all sanitized attempt states and history,
including CREATED, awaiting customer, processing, captured, declined, canceled,
expired and completed. Only unresolved states contribute to the table warning.
Each unresolved attempt provides required evidence text (10–500 characters)
and three server-guarded actions: read-only CardCom check, completion of an
already verified capture, or release after documented proof of no charge.
Release has an explicit confirmation that the old checkout is no longer payable.
An optional recovered LowProfile ID is available when the local identity is
missing; an existing identity is immutable. Captured attempts show completion
only. Terminal history shows final status and payment identifiers without
unresolved failure reasons, reconciliation scheduling, token-recovery flags or
action guidance. Last manual action and evidence remain in collapsed
"היסטוריית טיפול" details; all decisions carry a server-side actor
audit. Requests include the attempt version, suppress concurrent clicks and
reload details/list after success; errors also refresh details to expose races.
Isolated verification uses frontend/tsconfig.billing-resolution.spec.json.

## Related topics
- Backend: billing (`AdminBillingService` → admin billing endpoints)
- Frontend pages: admin-panel (embeds `<app-admin-billing>` as a tab)
- Frontend shared: clients-dashboard (sibling admin-panel tab; reads subscription status via the same `AdminBillingService.getSubscriptions()`)

## Pending invoice emails (2026-11-01)

The “חשבוניות ומיילים ממתינים” tab includes successful initial/renewal payments
with a missing invoice OR an unsent invoice email. A linked document gets the
separate confirmed “שלח חשבונית קיימת במייל” action, using its billing-event id.
It never calls generate; missing documents retain only the generation action.
Only sent=true produces the success toast; failed/busy delivery shows a warning.
Requests suppress overlapping clicks and refresh the pending list afterwards.
Isolated checks: tsconfig.receipt-email.spec.json.

## Admin subscription pricing (2026-11-05)

Plan editor supports base/licensed-dealer net monthly prices, a support display checkbox (preserving other saved feature keys),
badge, recommendation, notes and all capability modules including EXPENSES.
Trial duration is configured application-wide. The plan list and editor omit
the legacy per-plan trial-days field and plan saves do not send it.
A price change requires a successful impact read and explicit confirmation with
live/frozen/custom subscriber counts. The form is locked while that confirmation
is pending. Deactivation is presented as stopping new enrollment, preserving
existing members. Delete is separately confirmed and relies on the server's
subscription/pending-dependency guard; historical billing is preserved.

The subscription drawer lazily loads its authoritative pricing context separately
from payment exceptions and cancels old requests when switching/closing drawers.
It exposes LIVE/FROZEN price policy and a list of personal prices per plan,
including zero, explicit INCLUSIVE/EXCLUSIVE VAT basis and optional inclusive
Israel-time dates. Matching personal prices override discounts; other plans use
normal pricing. Existing
plan, trial, access-mode and discount controls remain. The summary distinguishes
saved current/next amounts and source from unsaved requested changes. Pricing
load failure blocks ordinary save and offers retry. Access-mode confirmation is
still independent. Plan/trial/discount writes finish before changed pricing is
saved. Those endpoints are separate transactions: failures explicitly report
possible partial saves, close stale drawer state and reload the list before retry.
Search covers user name, email and business name.

Isolated checks: npm test -- --watch=false --browsers=ChromeHeadless --progress=false
--karma-config=karma.admin-subscription-pricing.cjs
--ts-config=tsconfig.admin-subscription-pricing.spec.json
--include=src/app/shared/admin-billing/subscriptions/billing-subscriptions*.spec.ts
--include=src/app/shared/admin-billing/plans/billing-plans.component.spec.ts
--include=src/app/services/admin-billing.pricing.spec.ts
--include=src/app/pages/billing/billing-plans.page.spec.ts
(Karma uses port 9881). Production application validation: npm run build --
--configuration production --progress=false. No live charge is needed for UI tests.

Focused feature verification passed 33/33 tests in Chrome Headless 156 on
2026-11-05. Coverage includes zero-price initial activation without redirect,
pricing request sequencing, load failure, partial-save failure, stale drawer
requests, date/zero validation, impact confirmation/cancellation, safe deletion,
SUPPORT mapping and API request contracts. Production build is verified separately
by the task integration manager against the final combined feature revision.

## Unified personal pricing (2026-12-03)

The drawer edits `customPlanPrices` only. Each row uses shared select/text/date/
button controls and stores plan, integer agorot, VAT basis and date-only window.
Removed rows restore ordinary pricing. Duplicate plans, missing/invalid amounts
and reversed dates block saving; migrated net prices round-trip without converting
their basis. There is no legacy/global price mode. Existing payment guards, actor
audit, immutable debts and request sequencing remain in place.
