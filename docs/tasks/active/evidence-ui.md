# Home transaction recommendations

Task evidence-ui. Base b1350d9995f7fcb1df504548c8ab73390b970562.
This is the Angular half of the Home recommendation contract. The backend
returns business rows marked missing, with optional ranked recommendations.
Their reason is display text including the day gap. Pending recommendations
are not documents, approvals or accounting entries. Pending rows are separated
from the missing action and totals. The business expense card shows full-period counts.
Its segments and labels open the transaction list, clear search, account and
onboarding-result restrictions and select the same evidence state. Linked
payments include manual and automatic matches. Standalone files do not count
as payments. The seven existing filters replace this selection directly.

Background polling preserves the current choice by transaction and token.
Changing the candidate closes review. A write cancels the pending overview.
Foreground loads, writes and the conflict refresh block recommendation actions.
The server revalidates the token under lock and a conflict never resubmits.

Click a recommendation badge for a comparison. The tooltip on desktop shows
the best match. Multiple choices preserve server order. File preview uses
the existing authenticated document viewer even for out-of-period documents.
The manual option uses the existing current-period document picker.
Closing or ignoring a suggestion writes nothing. An explicit decision posts
the business number, transaction ID, document ID, token and decision to
home-beta/recommendation. Dismissal also requires a reason and allows a note
up to 500 characters. Keep submit enabled and validate on click. Reset feedback
when changing candidates. Recommendation badges are purple. Blue means no
document is required. The overview is refreshed on success or conflict.
Changing business, owner, period or token invalidates the displayed choice.

## Original verification before the card redesign

Synthetic data only. After pool sync, from frontend:

    node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts

85 passed in Chrome Headless. Covers real mobile hit target at 320px, desktop
keyboard tooltip visibility, filters, document preview, acceptance, dismissal,
manual search, stale conflicts, context changes and the overview refresh.
The initial diagnostic uncovered an existing broad selector counting the new
three evidence controls alongside the seven transaction controls. The test
now scopes the same seven assertions to the original group. A touch-target
regression check led to explicitly protecting the badge from the mobile
details overlay. No live APIs or production data used.

## Home card and background refresh verification, 2026-12-30

Base 01969f519. Before the change the two four-second polling cases failed
on desktop and mobile with disabled badges and no selected document.
Final focused ChromeHeadless run passed all 111 cases using the command
above with --karma-config=karma.onboarding.conf.cjs. Both segments and
legend, ordinary filter recovery, manual links, stale selections, failed
polls, conflict handling and cancellation during writes are covered.
Backend jest --runInBand --runTestsByPath src/reports/evidence-recommendations.spec.ts
passed 21 cases including token, ownership and competing writes.
Synthetic data only. No production build or live account action.
