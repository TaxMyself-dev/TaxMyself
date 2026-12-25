# New personal settings

This is the sole settings screen at `/settings`. The former `/settings-new` URL
redirects here while preserving query parameters and fragments. The user ended
the design trial and authorized deletion of the legacy screen.

- `SettingsNewPage` reuses the viewless `SettingsFormBase` form builders and
  persistence methods, with a separate standalone template and scoped styles.
- Includes personal/family/business settings and subscription/payment/history,
  permissions, banking and category-rule settings.
- Side navigation has collapsible personal and subscription groups.
  At widths up to 700px, the top-nav gear opens the same links in a bottom
  dialog. Keep logout in the dialog footer, independent of the link scroller.
  Choosing a link closes the dialog and navigates within .settings-scroll.
  Content stays in this continuous scroller on both layouts; never scroll the document root.
- Preserve company-specific field visibility, represented-client restrictions,
  business proprietor/number synchronization and existing delete confirmations.
- Profile/logo uploads reuse `AccountImageComponent`; use authenticated images,
  not the sample businesses or people in Figma.
- Figma assets in `assets/settings-new/` are local. Never use expiring Figma URLs
  in runtime code. Existing Simpler font files are reused.
- The preview harness is temporary, uses synthetic data and must not be shipped
  as an application entry point or bypass authentication/route guards.

See `docs/tasks/active/settings-personal-redesign.md` for validation and limits.
- Account, spouse and each child start read-only with one Edit action. Editing
  shows Save/Clear. Clear resets only the draft and keeps edit mode open. Close
  edit mode only after a successful server response (and account-profile refresh
  for personal/spouse); failures retain the entered values and edit state.
- These new-page callbacks use the existing AuthService APIs without changing
  the shared form-base callbacks. Reload the saved form from server values and
  preserve local calendar dates. New family members open directly in edit mode.

## Subscription and connection presentation

- Payment-history amount cells show the paid plan underneath. Saved upgrade or
  deferred-price evidence exposes a small shared "פירוט" button and a matching
  mobile row-menu action. The responsive dialog shows the original period,
  credits/costs or saved upgrade rates, applied difference and payment net/VAT/
  gross totals. It never recalculates old prices or uses the pending next charge.
  X/Escape clears selection through visibleChange; the selected record is derived
  from the current history list. Existing receipt/document actions remain.

- `SettingsNewSubscriptionComponent` inherits the existing subscription handlers.
  Preserve cancellation confirmation, pending-change event IDs, owner/complimentary
  restrictions and provider-verified card replacement. No new billing calculations.
- Eight section markers drive navigation; the subscription group's six links are
  separate from the personal group's account/business links. Lazy connection
  activation must retain the existing module gate for bank-source reads.
- Reuse Gmail/inbound-email components and inherited permission/SHAAM handlers.
- Permission rows distinguish active from revoked grants, show fresh Drive
  outcomes, and offer explicit retry for PENDING plus read-only refresh. Use
  shared app-p-button controls with inherited buttonColor/buttonSize enum fields.
  Retained independent access is not labeled as
  fully removed. Server lookup failure has a visible retry state.
  Keep OpenBankingManagementComponent's saved reads and verified cancellation
  previews; do not call provider refresh or disconnect on page entry.
- See `docs/tasks/active/settings-subscription-redesign.md` for verification.
- Category UI inherits MyCategoriesTabComponent handlers and providers, with a separate template/styles and shared searchable selects. Shared category handlers remain required by this view. Load only when its section is reached.
- Personal Cancel restores the entry snapshot (including after Clear), resets touched/dirty state, and closes editing. It is disabled while saving; explicit image saves remain separate.

## Temporary section memory

- SettingsNavigationSessionService stores only the last section in root-service
  memory for the current app instance. No DB/localStorage/sessionStorage writes.
- Reset on Firebase owner changes (including sign-out) and delegated-client
  changes even while settings is unmounted. Generation-bound visit contexts
  reject trailing scroll events from previous identities.
- New page instances restore the section without form/edit state. Clicked and
  restored anchors remain selected while content/viewport resizes; intermediate
  programmatic scroll events must not activate lazy sections or overwrite memory.
- Recompute the destination only when geometry changes; clamp to the available
  scroll range and avoid restarting unchanged animations. A newer sidebar click
  replaces and cancels any pending animation. Restore/reduced-motion uses instant
  scrolling. Manual wheel/touch/pointer/navigation keys (including Tab) release
  the anchor and stop pending animation; typing keys do not move the page.
- Observe the content, scroll viewport and section sizes. Disconnect observers
  and cancel pending animation when the page is destroyed.
- Reloading/reopening starts at account. Do not persist unsaved forms or pixels.

## My Agent (2026-11-19)

The agent section loads the shared MyAgentComponent on first visit, preserves
the existing scrolling/session navigation, and supports section=agent plus an
owned notice ID. The shared bell and verified banking-return offer use the same
owner-only API. Never keep a prior owner's data after owner/view-as changes.
Rule source labels are additive; original creator and latest editor differ.

AI module: show the agent sidebar link and panel only with AI entitlement,
including section=agent deep links. MyAgentService gates status polling, the
bell and banking-return consent offer by module access and owner identity.
Chat, onboarding and automation are also available under the main AI menu;
their routes use ModuleAccessGuard. Ordinary settings remain available.

## Business bank transfer defaults (2026-11-25)
Each existing business card has a separate bank account section (bank, branch,
account number, beneficiary) with its own edit, save, cancel and confirmed
delete actions. The business profile uses a separate save. All four fields
must be blank or complete. Nullable business.transferDetails is business-owned;
PATCH omission preserves it and null clears it under existing authorization.
The document form asks explicitly before changing defaults and keeps document
snapshots independent. Apply the approved additive SQL manually before boot;
this task did not apply schema. See docs/features/business-bank-defaults.md
from repository root for behavior, commands, results and rollout limits.

Bank transfer fields use app-input-select with the existing document bank list.
Store bank names in transfer snapshots; retain legacy saved values as a visible
choice until explicitly replaced. Local preview requires the configured PDF
renderer (currently loopback 8082) as well as backend/frontend. See
docs/features/business-bank-defaults.md from repository root for repair evidence.

## Document starting numbers

Each owned business card shows a document numbering section after the bank
account section for owners with the Invoices module. It shows the starting
numbers for the business's supported document types in standard settings fields.
One edit/save action updates the changed unused types together. Used types show
a lock and remain read-only throughout editing.

On two-column layouts, adjacent business cards share row heights for the card
header, profile, bank details and document numbering. Keep these sections as
direct card children so their headings stay aligned as content height changes.
The single-column layout uses each card's natural height. Section edit/delete
icons use the shared info button variant.

## Combined chat and business settings
The standalone settings page must import both ConversationHistoryComponent and
BusinessDocumentNumberingComponent. Preserve the existing AI conversation-history
section alongside the separate business bank/numbering sections and their scoped
business-settings-section.scss styles when merging feature branches.

## Webinar settings

The two reserved onboarding demo identities use WebinarConnectionsComponent
in permissions and banking. Open the relevant section via section=permissions
or section=banking. Connect through the guarded provider, return to the host,
then explicitly collect. Never mount real mail or provider management widgets
for these owners. Review only server-returned candidates, using the current
generation and external transaction ID. Reload links after saving. The PDF
is fetched with authenticated HTTP and opened in a separate tab.
