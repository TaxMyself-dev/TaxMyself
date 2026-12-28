# Owner setup

Webinar onboarding centers the mail step, shows Outlook disabled and allows
one Gmail connection. Hide both actions after verification. Regular owners
retain multiple Gmail and Outlook connections.

The results chart and its expandable list share display groups for ordinary and
webinar owners. Keep the category for vehicle, household and other groups. For
עסק, use the subcategory with the aliases in businessDisplayNames. Both catalog
paths for עמלות ודמי כרטיס share a label. Group only when presenting results,
preserving the original subcategory on each transaction and existing totals.
Show הנהלת חשבונות when every row in the combined accounting group belongs
to עסק / הנהלת חשבונות. Keep the same group key and use the combined heading
when רואה חשבון appears.

The banking checkbox includes a link labelled תנאי השימוש to the single local /assets/legal/open-banking-terms-v1.html document in a separate tab. Opening it does not accept or start the connection. The checkbox covers banking and its terms. The explanation mentions automated classification. Confirming the bank connection does not start classification or register a schedule. The publication candidate and immutable version are described in docs/features/open-banking-terms.md; backend activation requires separately approved/applied acceptance SQL.

Read [feature contract](../../../../../docs/features/owner-onboarding-setup.md) before changing this flow. Keep the single global host, owner isolation, canonical profile writes, explicit account purpose, source-ID ownership checks and server-confirmed connections. Do not equate callback text with successful connection or silently enable automation.

Focused tests use `frontend/tsconfig.setup-spec.json`, including the real dialog rendering test. The two schema additions were approved and verified on keepintax-dev; production activation is outside that local approval.


2026-12-08 full flow: development header navigation remains open. Continue on a complete introduction saves answers and opens a model understanding dialog; only signed ready server confirmation advances through that path. Corrections and questions re-run with signed owner/version-bound continuation. Direct development navigation never authorizes classification. Bank/source assignments/default business+home accounts are one step; mailbox OAuth is a separate step and returns to its own owner-bound stage. The first explicit classification action schedules eligible work. Subsequent runs use server readiness and the persisted start state. Auto collection follows a verified banking return or explicit action, not a routine settings reopen. Bank-only collection starts before mail; finish queues mail work if bank is still active. No repeated bank pull for already-completed bank collection. Results poll only current owner/context and display server-filtered recognized business proposals that were actually saved. Open questions belong to the business-scoped home continuation. User can close while collection/worker continue; no provider/model output is accepted as success without server state.

Live progress: poll starts on every popup entry and explicit classification action, outside Angular between ticks, with single in-flight read; no arbitrary completion timeout. Results update even with an unsaved form, without resetting answers. Recognized rows and counts trigger owner-scoped cache invalidation/table events; clarifications are terminal for spinner purposes. Unchanged approved answers skip model understanding. Cancel correction restores local ready choices. Collection overlay/manual result refresh/suggested account chips removed. Results omit the demo classification reset even when the server returns canReset.

Five additional required questions: paidPremises, businessTravelAbroad, subcontractors, imports and deductedExpenses. Each supports yes/no/other, with required detail for other. Existing workplace and paid premises are independent; do not infer lease costs from office work. Development navigation remains free, but understanding and actual automation require all new answers. Extra answers are server-projected from separately replaceable business facts; no schema columns.

## Owner setup access

The setup host, direct `/agent/setup` route and Home invitation use the signed-in
account owner independently of AI entitlement. Owners can read and save the
introduction and defer/resume. AI-enabled owners, including active trial users,
continue through the existing banking, classification and mailbox flow. Billing
checkout recovery takes priority over direct setup navigation. The legacy profile
editor and AI menu retain their existing frontend rollout behavior.

## Previous onboarding rollout — 2026-12-09

Onboarding now requires the real owner's existing AI entitlement AND an ADMIN
role or registered demo identity. The server reads persisted role/email and uses
isDemoEmail's exact registry; client flags and demo-looking email patterns grant
no API access. Represented-client/delegated/admin-impersonated contexts are refused.
The setup host, reminders, AI/settings/preview links and both new/legacy routes
use MyAgentService.onboardingContext. Missing/stale-owner profiles fail closed.
Setup/profile APIs, onboarding chat access and onboarding-only automation handlers
share OnboardingAiGuard. Ordinary chat/profile-memory tools and general automation
retain their existing AI policy. No schema or existing automation-state change.
This supersedes the earlier all-AI-owners onboarding rollout.

The desktop and mobile AI assistant and its session warmup use
MyAgentService.chatContext. They require the account owner, TRIAL or ACTIVE
status and AI module access. The onboarding rollout still controls setup links.

Progressive classification continues to use the existing owner/business-scoped result poll (1s active,4s idle) and transaction-cache invalidation, not SSE/model streaming. Prioritize
saved-result reads before metadata refresh, coalesce same-context in-flight reads,
discard stale owner/business replies and preserve readable saved results on read
failure. Show saved classified count separately from pending/waiting/failed;
only server-filtered actually saved recognized-business rows appear in the list.
Component/render tests verify incremental saved rows while spinner remains active,
desktop/mobile geometry and no duplicate refresh events. Do not report mocked
provider/HTTP delay as real first-commit/display/end-to-end performance.

Active result polling (2026-12-13): during classificationActive, only the1s timer
reads saved results. Skip periodic full setup reconciliation until inactive, then
resume the original4s cadence and dirty/visibility rules. Shared in-flight guard
across both timers, coalesced result HTTP across restart, poll-generation check
after awaits, and clear both timers on stop/destroy are mandatory. Never queue
missed ticks or let a stale async callback refresh metadata after restart. Keep
independent owner-bound connection notifications, user/business checks and
saved-only UI results.1s is scheduled cadence, not a network-latency guarantee.

## Persistent navigation entry

The top navigation uses the setup host's unfinished-owner signal independently of
AI access and the dismissible reminder. `/agent/setup?from=resume-nav` reopens
an existing saved position directly, including the introduction section, saved
business and results step when its banking prerequisites are met. Provider
returns retain their original precedence. Setup stages still require their
existing entitlements.

## Home beta entry

The owner route /agent/setup with from=home-beta and a businessNumber requests
that business through the existing owner-scoped loader and uses the same
return screen and saved position as the AI invitation. A pending provider return overrides the home invitation.
This presentation choice grants no access, connection, consent or automation.
Other entry points retain their existing step selection.

## Webinar collection

The webinar business summary uses supported answers about activity, workplace,
vehicle use, suppliers, materials and employees. Possible expenses are examples
derived from those answers. Keep future transactions and fixture answers private.

The connected step uses a single success heading and lead. Each returned
source, including a card bundled by the demo bank, retains its own purpose row.
Selection is optimistic and its saving announcement stays out of layout.
Start the webinar import on the explicit classification action once all
assignments are saved. Returning from a provider or editing a row does not
start it. Both totals start at zero for an empty run. During webinar playback
the two amounts include each recognized expense when its card lands.
At viewport heights up to 500px, the expanded ticket window and the stage
share a 108px minimum height. Keep the compact totals and ticket spacing
together so the card stays visible as the queue drains.

For Tamar and Amit the server confirms syntheticConnections. A reserved UID
alone never authorizes a request. The setup host must not substitute an OAuth
URL, banking enrollment, live recovery, or an identity lookup if this check
fails. SetupCollectionService POSTs empty bodies to the verified demo collect
endpoints. Each response contains persisted progress. A running response
schedules the next batch after 700 ms. Refresh validates the saved owner and
attempt IDs against current server state before continuing. An owner change
or a reset invalidates delayed responses. Confirmed mail waits behind bank
collection. The progress bar labels imported rows separately from classified
expenses. Ordinary owner collection and provider polling remain independent.

After explicit checkbox confirmation, setup passes current-owner banking acceptance through transient Router info alongside the existing onboarding attempt. Billing requests no duplicate terms confirmation for that navigation.

## Classification icons

The animated ticket, group heading and subcategory use SetupCategoryIconComponent with inline Angular SVG. Keep icons decorative and use the local tag fallback for unknown categories. Do not import Ionic or Ionicons here. Setup loads during application startup, so a component registration change can also affect admin navigation.
