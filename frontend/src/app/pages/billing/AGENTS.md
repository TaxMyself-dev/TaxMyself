## Purpose

Every real banking enrollment opens the existing final connection dialog, including first connection, ACTIVE/complimentary/skip-trial entry, direct routing and hosted-card resume. It requires an unchecked terms checkbox bound to the current owner before creating a Feezback link; spouse selection is independently offered only when the server says so. Cancellation and re-entry clear acceptance, and owner changes invalidate it. Reading the shared local terms in another tab does not accept. Existing plan/card billing acceptance is unchanged and may precede this dialog. Earlier entry popups remain, so users can currently confirm twice. The client sends explicit termsAcceptance with OPEN_BANKING_TERMS_VERSION only after confirmation. The server persists it before issuing a provider link and fails closed if the prepared additive table is absent. See docs/features/open-banking-terms.md for the separate schema activation gate, immutable document version and publication review.
Local `npm run start:billing` serves port 4200 and the development API targets backend port 3000. CardCom local returns use 4200. Backend uses start:watch with PORT=3000; set it explicitly in the terminal if an inherited PORT would override the local env. Point ngrok at 3000.

When the server returns TRIAL with skipTrialEnrollment=true, both onboarding and ordinary connections proceed directly to the final terms/identity dialog. No plan, card or PREPARE is requested. Standard expiry still leads to plan selection and payment.

The retained enrollment flow presents concise card/charge/cancellation terms and the shared pricing card with a VAT-inclusive quote. Each eligible plan's CTA selects that plan and approves its displayed terms, then opens existing token-only card collection before Feezback. There is no checkbox. Server verification and the original trial-end billing boundary remain authoritative.
The enrollment host owns vertical scrolling inside the app's overflow-hidden flex shell; its main content must not shrink, so the plan CTA and cancellation terms remain reachable on short screens.
Standalone pricing/plans page where a user views available subscription plans and starts checkout for one.
The plans page presents its header, plan grid and VAT note inside one centered,
bordered surface. The responsive grid derives its columns from the number of
available cards and centers incomplete rows, so two plans never occupy two
positions of an otherwise three-column layout. At tablet/mobile widths it
collapses to one centered column without changing checkout behavior.

## Key entities/files
- `billing-plans.page.ts` — standalone `BillingPlansPage`; fetches plans, builds a display view-model (`PlanVM`) merging module-based access-control items and marketing "feature" flags, and starts checkout.
- `billing-plans.page.html` / `.scss` — pricing card grid UI.
- `plan-card.component.ts` / `.html` — shared plan features, price, badge and CTA; uses the existing pricing stylesheet on both pricing and enrollment pages. Pricing remains net of VAT; enrollment shows its approved VAT-inclusive quote.

## Main flows
- Enrollment/connection failures stay on `/billing/open-banking` with safe Hebrew
  stage guidance (enrollment details, preparation, identity options, or consent
  link) and an allowlisted HTTP status only. Provider bodies, URLs and tokens
  are never rendered. Initial-detail retry resumes automatic connection for
  ACTIVE/complimentary owners and eligible trials; identity-link errors keep the spouse choice open
  for retry. Explicit cancellation retains return-to-origin behavior. Billing
  terms, card confirmation and server eligibility remain unchanged.
- KT-053: /billing/open-banking when enrollment is required displays
  only server-eligible OPEN_BANKING plans, original trial end and the quoted
  first monthly price including VAT. Shared PlanCardComponent renders the same
  features, badge and styling as the pricing page. Its visible CTA accepts the
  displayed recurring terms without a checkbox. The app writes PREPARE only
  with an existing saved card or after a verified token-only card save.
  Hosted fallback retains the approved quote in the current tab and compares
  it with current options after verified card save. Closing the form creates
  no enrollment.
  The separate non-banking plan/cancellation section was removed from this
  enrollment page at owner request. The cancellation API remains available;
  canceling PREPARE/READY preserves trial and withdraws automatic billing.
  Parallel plan checkout
  is blocked and links back to enrollment management. Provider deletion remains
  deferred; this UI never claims that a Feezback account was deleted.

- New canonical purchases/recovery return lowProfileId; the page stores it in
  tab-local sessionStorage before redirect. The dashboard consumes it to scope
  payment-result polling. Legacy checkout responses retain their old handling.

- Every explicit initial purchase, upgrade or debt checkout opens a fresh
  provider page. Previous hosted pages are never reused or checked for validity
  before opening the next page. Verified payment completion remains protected.
- Checkout and plan-loading failures render an inline, aria-live message on the
  plans page as well as the legacy toast call, so a backend 4xx/5xx can never
  look like an inert plan button.

- Local billing worktree runs with `npm run start:billing` from frontend on
  localhost:4200; environment.ts points to backend localhost:3000. Production
  and cloud-dev environment replacements retain their existing endpoints.
- `/billing/recovery` renders `BillingRecoveryPage` for owner PAST_DUE/CANCELED state,
  previews every unpaid subscription period and the server debt total in a
  single clean payment card, then offers one primary action to continue to the
  secured CardCom checkout. It contains no card-management action, plan
  selection or long-form operational explanation. Canceled debt payment
  explicitly leaves the subscription canceled. The plans page links to recovery for both debt states. Overrides, missing/unsupported state and preview failures
  cannot submit; double-clicks are suppressed and checkout errors require
  review rather than offering an immediate second submission.
- Submission requires ILS, nonempty period lines and the server recoveryQuote;
  checkout sends that quote with recoveryOnly so stale totals cannot be charged.
- Recovery uses the regular checkout endpoint and never a saved URL or canResume
  response. Browser Back (BFCache pageshow) clears the submitting spinner and
  reloads the quote, making a new deliberate payment request possible.
- The app's PAST_DUE and ACTIVE_OVERDUE dialogs use the neutral title "נדרש
  להסדיר את התשלום", the single sentence "כדי להמשיך להשתמש במערכת יש להסדיר
  את התשלום.", and the action label "הסדרת התשלום". They do not mention a
  failed card charge, future card storage or other operational details.
- Focused verification from frontend: `npm run ng -- test --watch=false
  --browsers=ChromeHeadless --include=src/app/pages/billing/billing-recovery.page.spec.ts
  --ts-config=tsconfig.billing.spec.json`. This config isolates recovery specs
  from legacy unrelated specs; dependency declarations use skipLibCheck and
  Node types required by existing card-dialog transitive imports.
- On init, `GET {apiUrl}billing/plans` and render plan cards with computed shekel pricing (`effectivePriceMonthlyAgorot`, resolved server-side per the user's billing business type).
- `checkout(planId)` calls `POST {apiUrl}billing/checkout`, then redirects the browser to the returned Cardcom `paymentUrl`.
- Checkout does not open CardCom until the owner has completed the required
  billing payer profile. `BILLING_PAYER_PROFILE_INCOMPLETE` shows payment-detail
  guidance and routes to the subscription settings tab; it is not presented as
  a plan eligibility or upgrade failure.

## Plan changes (KT-051)

KT-052 disables selecting/confirming a new plan while pendingCancellation is
present and directs the owner to withdraw cancellation in My Subscription.

ACTIVE owners select a different plan to obtain a preview, then explicitly
confirm its server quote and timestamp. The preview shows the current prorated
VAT-inclusive charge, preserved billing date and future full renewal estimate.
Downgrades are scheduled for the next renewal with no charge now; zero-cost
upgrades apply locally. Positive upgrades reuse CardCom redirect and scoped
LowProfile return polling. Current plan and billing overrides cannot submit.
Expired quotes and submission failures clear the preview; double submission
is suppressed. Pending downgrades can be canceled by exact eventId here or in
My Subscription. The backend is authoritative for ownership and stale state.
Focused tests use tsconfig.billing-plan-change.spec.json with the plans,
recovery, billing-state and admin-subscriptions spec includes.

## Pending payment status

- Reserved debt previews use BILLING_PAYMENT_PENDING only for a protected
  capture/token charge; unpaid hosted pages do not block preview or checkout.
- /billing/payment-status verifies a specific return. UNPAID (including 5118/5119)
  offers a fresh payment route; UNAVAILABLE stops polling and offers a manual
  check or return to payment without claiming no charge occurred. PENDING means
  an actual capture is being completed and polls for at most 90 seconds.
- All status actions reuse app-p-button. Fresh-payment navigation clears the
  old tab-local correlation id. Completed payments refresh billing state before
  navigating home. Manual review of actual captured money remains protected.
- Global pendingCheckout navigation only represents an active captured payment.
  Abandoned hosted pages do not redirect plans/recovery/login to a pending page.
- Focused tests: tsconfig.billing-checkout-status.spec.json covers status,
  recovery, plans, billing state and the billing guard.

## Related topics
- Backend `billing` module (`GET billing/plans`, `POST billing/checkout` — Cardcom integration).
- Routed under `/billing/plans` (guarded by `AuthGuard`) in `app-routing.module.ts`; `/billing` redirects to `plans`.
- Uses `GenericService` for toast notifications on error.

## Optional spouse Feezback identity (2026-10-15)

The existing primary identity remains Firebase UID + _sub. Only explicit checkbox selection creates a consent link for UID + _sub_spouse. The final enrollment redirect reads server connection-options and offers the unchecked choice if hasOpenBanking OR hasSpouseFeezbackIdentity. It also covers direct page navigation and saved-card resumes.

Only a spouse data-ready webhook plus provider verification of a valid, unexpired consent linked to a source writes user.hasSpouseFeezbackIdentity=true. Profile writes and browser redirects cannot set it. The historical flag survives consent expiry. Known identities participate in discovery and sync; connection state is aggregated, with partial failures unable to clear prior state. Secondary source/normalized transaction identifiers have a deterministic _spouse suffix; retries resolve the corresponding SUB from that suffix. Primary identifiers are unchanged. No additional mapping table is used.

Apply the appended user-column SQL in docs/redesign/cutover.sql before deployment. No production or live provider operations are part of validation.

Active and complimentary owners automatically enter the existing Feezback connection flow on enrollment-page initialization, without an intermediate continue CTA. The spouse choice still applies when offered by the server; connection cancellation (including Escape), enrollment/link failures, and provider failure/TTL-expiry callbacks return to the originating internal URL. OpenBankingNavigationService remembers that URL per tab across provider/card redirects; successful provider return clears it. The external redirect replaces the enrollment entry in browser history.

Referral owners see every active referral plan on the plans page, including the
basic downgrade and banking upgrade, independent of whether a bank is connected.
The server keeps public and referral catalogs separate and honors the selected plan.

Admin custom-price support: initial zero-net checkout may return status APPLIED
without a payment URL. The plans page refreshes billing state, clears checkout
polling context and shows successful no-charge activation without redirecting.
Unknown responses without a URL fail locally without navigation.


The plans page embeds OwnerPaymentAttemptsComponent for active reservations and links to /billing/payment-attempts for recent history and all active attempts. The payment-status page also links there. Reads are side-effect-free. Actions and their availability come from the direct-owner API. Checks never open a new charge. Verified-capture completion is labeled separately from payment. Cancellation requires an explicit confirmation that the provider page was closed and explains that it is not a refund. Uncertain token charges show support guidance and no cancellation. A successful action refreshes billing state and clears the stale plans feedback.


Post-payment copy uses the server's payment progress projection and the shared payment-progress-message helper. An active purchased plan with receipt work pending displays a successful active state, app entry and receipt-status actions. PDF preparation and email delivery are separate messages. Never infer missing activation merely from CAPTURED or a generic receipt failure. Unknown payment, missing checkout and an unavailable status read have separate guidance. The owner attempt panel uses the same mapping. Billing admission excludes receipt-only pending work after verified activation.


Post-upgrade owner guidance appears in subscription, plans and payment-status views, keyed to the server activation/upgrade event. It explains automatic eligible bank history and manual older email from settings; connecting a mailbox already scans the current month and two previous months for both trial and paid owners. Dismissal is per owner/event. Expired trials also review the VAT-inclusive checkout preview and next billing date; a retained READY enrollment must match the approved event and plan. No automatic older-mail import is promised.


## Trial-history UI integration

Owner payment actions/acknowledgement use shared app-p-button/PrimeNG checkbox controls. Preserve disabled states, server action flags and explicit confirmation. Upgrade/trial guidance hosts hide when empty so the new Home does not inherit empty layout gaps.
