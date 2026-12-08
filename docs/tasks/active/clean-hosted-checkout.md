# Fresh hosted checkout on each explicit payment request

- Status: PUSHED
- Owner: Codex, single-agent task
- Branch/worktree: `codex/clean-hosted-checkout`, `.test-tmp/clean-hosted-checkout`
- Git base: `ac9e0eb952ec0047386777498958cd6bdbea58f4`
- Input baseline: the current uncommitted billing/catalog/QA source in main,
  copied without changing main. Preserved separately as a local snapshot;
  it is input work, not a claim of reviewed/integrated/deployed functionality.
  Unrelated OCR edits, removed Cursor rules, output artifacts and environment
  files are excluded. Initial implementation made no schema change; the
  explicitly authorized follow-up below removes obsolete URL persistence.

## Approved outcome (2026-12-08)

The user explicitly replaces same-page recovery with a fresh CardCom LowProfile
on every new payment request. Do not check/reuse an old page to admit checkout.
An abandoned hosted page must not block login/navigation or a new payment.
The user accepts that an old still-live page could theoretically also be paid.
Keep confirmed-payment verification/idempotency and normal receipt/activation
behavior; do not ignore a valid callback merely because its page is older.
Remove obsolete URL reuse, expiry/pending-page gating and automatic escalation
that existed solely to maintain a reusable hosted page. Token renewals and real
captured-payment completion failures retain their separate protections.

## Acceptance / checks

- Fresh provider page on repeat initial purchase, upgrade and debt recovery.
- No provider validity lookup before creating the next page; no saved URL reuse.
- Existing abandoned/5118/5119/manual-review-without-capture rows do not trap users.
- Capture/real transaction evidence is not cleared or treated as an abandoned link.
- Correct owner/amount/intent verification and replay idempotency for callbacks,
  including a previous page paid after a newer page was opened.
- Bounded return-status UI; no global pending-page navigation takeover.
- Focused backend and frontend tests, both builds, documentation, local commits.
- Preserve the outstanding admin customer-preview request; align it to this flow,
  rather than shipping the earlier incomplete preview prototype as-is.

## Boundaries

No main integration, push or production deployment authorized in this turn.
No live database/provider calls needed for implementation or test verification.
No schema/accounting/tax change or automatic refund. Main's existing work is
preserved and remains untouched. The previous same-page-resume commits are
superseded by the newly approved policy and must not be shipped independently.

## Verification / handoff

- Input snapshot preserved in local commit `315a50c33`; main is untouched.
- Independent npm ci completed in both packages; no shared node_modules.
- Backend TypeScript build check passed. Full billing Jest run: 46 suites
  passed; one suite hit a duplicate mock key introduced while removing the old
  API and one existing admin-pricing fixture used the attempt trigger RENEWAL
  as an obligation kind instead of RECURRING_PERIOD. Both fixtures corrected;
  final focused rerun passed (5 suites, 178 tests), including purchase/upgrade,
  collection replacement, tenant isolation, late capture/replay and token
  reconciliation. Nest production build passed.
- Frontend: all 40 selected status/plans/recovery/state/guard tests passed in
  ChromeHeadless. Windows sandbox blocked Chrome's GPU process; rerunning the
  same local tests with approved escalation succeeded. Angular production build
  passed (single worker); existing CommonJS/initial-bundle budget warnings remain.
- Parallel builds caused local memory pressure; canceled the initial dev build
  and limited the final production build to one worker. No other app processes
  were stopped.
- Initial implementation changed no schema, accounting or tax behavior. Provider contract: fresh page
  creation per explicit request; callback amount/owner/attempt verification and
  capture completion retained. A real second payment is retained for review;
  old links are not remotely canceled and no refund is initiated automatically.
- Follow-up authorized 2026-12-08: remove the obsolete hostedPaymentUrl entity
  mapping and SQL column; no checkout writes or reuses a URL. LowProfile correlation remains for verified
  payment callbacks/audit, not page admission or reuse.
- No live CardCom/production test or deployment was performed. Final local
  test results do not establish that production has received the change.
- Admin customer preview remains a separate outstanding feature; the earlier
  incomplete prototype is not incorporated in this cleanup.
- Full staged diff reviewed and git diff --cached --check passed. Database
  locking/tenant/reservation cases use repository mocks; no live database
  concurrency or real provider payment was exercised. Deploy matching frontend
  and backend together and refresh existing browser clients for the new return
  statuses.

## Authorized schema cleanup and delivery follow-up (2026-12-08)

- User explicitly authorized main integration/push and deletion of obsolete
  columns, then their own local testing and deployment. No deployment or
  production database action is performed here.
- Only billing_attempt.hosted_payment_url is obsolete for this change. Removed
  entity mapping, assignments and fixtures; retained LowProfile correlation.
  Updated the old dev reliability helper so it cannot recreate the column.
- Explicit idempotent SQL: backend/scripts/migrations/2026-12-08_drop-hosted-payment-url.sql,
  mirrored as the final section of docs/redesign/cutover.sql. Back up first and
  stop old backend versions before dropping. New code supports either schema.
- Read-only keepintax-dev inspection confirmed hosted_payment_url varchar(2048)
  and subscription.billing_catalog enum(PUBLIC, REFERRAL) exist. No DDL applied.
- Cleanup verification: four Jest suites, 86 tests passed; Nest build exit 0.
  Metadata regression checks that TypeORM no longer requires the removed column.
  Frontend code is unchanged since the earlier 40 passing tests/production build.
- Main port check: backend start-watch --print-config => 3000, synchronize false;
  frontend start-local --print-config => 4200 and http://localhost:3000/.
  No local port override file or shell PORT override; angular serve has no
  alternative port. Running listeners confirmed 4200 and 3000; inspected
  matching Node process arguments did not contain an overriding port flag.
- Main contains unresolved input work: all 42 billing/catalog/QA files match
  snapshot 315a50c33 exactly; OCR edits, removed Cursor rules and output artifacts
  are separate. Awaiting the user's requested scope choice before modifying
  main. Workflow phase A.3 prohibits integration over unresolved dirty changes.
  Main remained at ac9e0eb952ec0047386777498958cd6bdbea58f4 at this checkpoint.

## All local changes approved for delivery

- User confirmed all local source changes should ship and requested an explanation
  of each group: catalog/renewal pricing, admin charge display, sandbox QA, orphan
  inbox warnings, Cursor rule removal, and fresh checkout/schema cleanup.
- Original local work is preserved at 0f1b072e4 on
  codex/local-work-preserved-20261208. The generated payment-flow PDF is retained
  locally with a file-specific Git exclude; no environment/artifact is staged.
- Old codex/integration contained unrelated, unmerged CI commit bf682e709.
  Preserved it as codex/preserved-integration-before-billing-20261208, then
  recreated integration from current main and fast-forwarded the reviewed
  checkout commits. The remote integration tip is an ancestor of main, so
  delivery needs no force push or shared-history rewrite.
- Combined backend verification: 52 suites / 727 tests passed (exit 0), covering
  all billing, demo billing QA, inbox OCR and directly affected signup/users.
  Provider-failure log messages are deliberate mock scenarios, not live calls.
- Frontend tree hash 1aed1570d8802ca1dc675adc8d3f3b6fec643985 exactly matches the
  previously successful production build (54fe518943c56bb7). No frontend source,
  dependency or build configuration changed since that build; its existing
  CommonJS and 3.20 MB initial-bundle warnings remain. Additional combined
  admin/settings/checkout browser tests are run for the expanded delivery.
- Combined ChromeHeadless run passed all 63 selected admin subscription,
  settings, checkout/status/recovery, state and guard tests (exit 0). The first
  attempt could not resolve Jasmine/Node types from the ignored test config
  outside frontend; setting its explicit frontend typeRoots fixed the harness.
  No application code changed for that correction.
- Catalog SQL is now idempotent and included in cumulative cutover.sql.
  Existing referral accounts are not silently backfilled; the operator must
  explicitly assign REFERRAL where appropriate before customer verification.
  See docs/operations/cardcom-qa.md for release order and local manual checks.
- Final integrated Nest build passed (exit 0). Main was fast-forwarded to
  d16b0084c after confirming ports again; source/schema cleanup is present in
  the user's checkout. User reiterated: apply schema only in dev, provide
  production SQL for their own execution, and push all reviewed local code.
- Development schema applied to keepintax-dev only: backed up all non-null URL
  values (0 rows) under ignored .test-tmp/billing-hosted-url-backups, then dropped
  billing_attempt.hosted_payment_url. Post-DDL information_schema count is 0.
  Correlation column was checked and retained; billing_catalog already existed
  with PUBLIC/REFERRAL values. No production connection or mutation occurred.
- The existing main dev watcher had emitted new files but kept its old server
  process. Verified its exact main backend process tree, stopped only that tree
  and restarted the ordinary start-watch script with hidden local logs before
  schema cleanup. New startup has synchronize disabled and uses port 3000.
- Production operator SQL is in backend/scripts/subscription-billing-catalog.sql
  (before starting the new backend) and
  backend/scripts/migrations/2026-12-08_drop-hosted-payment-url.sql (after old
  backend versions stop, following backup). Both are guarded/idempotent and
  mirrored in cutover.sql; do not replay the full historical cutover.
- Delivery verified: normal atomic push advanced both main and codex/integration
  to 8795b5625; direct git ls-remote confirmed both remote refs. This closing
  documentation commit follows on both branches without changing application code.
- Main dev restart completed with 0 compilation errors and server PID 47016
  listening on port 3000. Bootstrap explicitly reports keepintax-dev and
  synchronize=false. Frontend remains on 4200; API points to localhost:3000.
- Replayed both exact production SQL files against the already-updated dev
  schema as guarded no-ops: passed. Final metadata confirms hosted_payment_url
  absent, cardcom_low_profile_id varchar(255) retained, and billing_catalog
  enum(PUBLIC, REFERRAL) present. No production access, deployment or live
  CardCom payment test was performed.
