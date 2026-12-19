# Home dashboard beta — eharel-branch-1

- Status: APPROVED by Elazar. Work exclusively on eharel-branch-1.
- Worktree: C:/Users/harel/Elazar Harel/taxmyself/eharel-branch-1
- Base: origin/main ef5048ea549501847af3295fa8238b7054ad85e4. Previous local head b83f46d61 and architecture notes retained in backup/eharel-branch-1-before-home-20261219 at 4acd87a6c.
- No integration into main, push, production, real customer data, or deployment.

## Acceptance and scope
- Original home by default. Opt-in preview for admin and demo owners and admin viewing demo only. Retain the existing shell, billing, banking consent, errors and navigation. Provide a return action.
- Design A: RTL period summary and accessible transaction filters, matched/missing evidence, transaction detail, classification and upload. Independent no-bank document state and empty onboarding. No artificial search state or invented financial values.
- Preparation without approval, scoped ZIP including pending business evidence and separate explicit external delivery confirmation by period. Never post from a dashboard read or mark delivered on download. Management choice has been removed from home and deferred for separate discussion.
- Select focused backend tests for isolation, reporting permissions, document linking and archive contents. Compile changed Angular templates and test dashboard state and legacy profile refresh. Visual check with synthetic fixtures only.
- No unrelated checks. No live provider operations. Elazar authorized additive schema updates on keepintax-dev only.

## Implementation and verification — 2026-12-19

Ready for Elazar's branch review. Do not merge or publish without authorization.
Two additive tables (home_beta_management, home_beta_delivery) applied and
column names verified on keepintax-dev only. No application records read or
changed during schema setup. No provider requests or application boot.

- Frontend Chrome Headless 13/13 (home-beta.component and my-account-profile-refresh),
  including synthetic RTL layout at 360/1140 CSS pixels, disconnected state,
  switching period, list-only filtering, opt-in visibility and explicit delivery.
- Backend final Jest 47/47 (home-beta, firebase-auth.guard, reports.controller.authorization,
  transaction-classification-permissions). Earlier focused checks covered expenses.controller,
  document-ai.link and report-review-identity-scope. Do not sum overlapping runs.
- Backend tsc --project tsconfig.build.json --noEmit --incremental false passed.
  Offline MySQL query generation via TypeORM metadata verified scoped business,
  period and mapped columns for cache, document and expense joins. No SQL execution
  on application data. Local checks only. No release, cloud or live verification.

## Review checklist

1. In my-account choose דף הבית החדש · בטא as an eligible owner. Check connected
   and disconnected demo profiles, period picker, detail, classify and evidence.
2. Check an active accountant, an undecided business, self and external modes.
   The choice survives returning to the legacy dashboard. Cross-business legacy
   batches are restricted if any enrolled business is in preparation mode.
3. Download the period ZIP and inspect the Excel summary, pending invoices and
   withheld mixed files. Confirm only after actual transfer. Editing the package
   requires fresh confirmation. Download again after reopening the beta to confirm.
4. Still to validate in a dedicated demo environment: real banking sync, Drive
   files, OCR and end-to-end delivery persistence. No live service exercise here.
   VAT potential is a partial estimate only. No automatic email or receipt proof.

## Disconnected home invitation

- An RTL invitation introduces expense automation. The example is labelled
  and isolated from actual amounts. Invoicing-only owners can view it without
  an expense data request. Onboarding-eligible owners start at the selected
  business introduction. Provider returns keep their saved step, saved answers
  remain intact, and the existing bank consent fallback covers owners without AI.
- Chrome Headless: 7/7 home beta tests and 44/44 setup component tests. The home
  fixture now enables visible Ionic layout and asserts nonzero exact widths.
  The earlier hidden-body measurements were inconclusive. The new checks cover
  connected 360/1140 and disconnected 320/390/820/1440, including card placement.
  Setup tests emit existing reactive-form disabled warnings. No live account,
  browser sign-in, consent or provider call. No backend/schema change in this pass.

## Invitation-only revision

- Approved variant 2 uses white with the existing banking artwork clipped
  behind the example, teal text and a centered lime action. The
  disconnected home shows only the invitation below the unchanged page header.
  Use banking connection state as the display boundary. Business selection is
  available within setup. The disconnected state issues no beta enrollment or
  dashboard queries. Existing permissions and previously saved choices persist.
- Chrome Headless home-beta.component.spec.ts passed 8/8 with synthetic data.
  Includes multiple businesses, no extra controls, disconnected to connected
  transition and cancellation on disconnect, as well as RTL layouts from
  320 to 1440 CSS pixels. Verified button centering, color, height and placement
  at 320, 390, 640, 720, 820 and 1440 CSS pixels for the white and lime revision.
  No live account or backend changes.

## Home toolbar simplification

- Removed refresh, management controls, approval prompt and statuses, and the
  review shortcut. Read-only home entry no longer enrolls a new business as
  undecided. Previously saved modes, including undecided, remain in force.
  No changes to reports, backend, authorization rules, or stored data.
- Chrome Headless home-beta.component.spec.ts passed 9/9 using mocked data.
  The four management modes retain sync time, matching, archive access and
  export. Delivery confirmation remains specific to external accountants.
