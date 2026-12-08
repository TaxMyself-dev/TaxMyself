# Fresh hosted checkout on each explicit payment request

- Status: MANAGER_REVIEW
- Owner: Codex, single-agent task
- Branch/worktree: `codex/clean-hosted-checkout`, `.test-tmp/clean-hosted-checkout`
- Git base: `ac9e0eb952ec0047386777498958cd6bdbea58f4`
- Input baseline: the current uncommitted billing/catalog/QA source in main,
  copied without changing main. Preserved separately as a local snapshot;
  it is input work, not a claim of reviewed/integrated/deployed functionality.
  Unrelated OCR edits, removed Cursor rules, output artifacts and environment
  files are excluded. No database migration is executed by this task.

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
- No schema, accounting or tax behavior changed. Provider contract: fresh page
  creation per explicit request; callback amount/owner/attempt verification and
  capture completion retained. A real second payment is retained for review;
  old links are not remotely canceled and no refund is initiated automatically.
- Legacy hostedPaymentUrl remains as a nullable schema-compatibility column;
  no checkout writes or reuses a URL. LowProfile correlation remains for verified
  payment callbacks/audit, not page admission or reuse.
- No live CardCom/production test or deployment was performed. Final local
  test results do not establish that production has received the change.
- Admin customer preview remains a separate outstanding feature; the earlier
  incomplete prototype is not incorporated in this cleanup.
- Full staged diff reviewed and git diff --cached --check passed. Database
  locking/tenant/reservation cases use repository mocks; no live database
  concurrency or real provider payment was exercised. Deploy matching frontend
  and backend together and refresh existing browser clients for the new return
  statuses. Main integration still needs its explicit approval and port check.
