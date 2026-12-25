# Security: retire legacy invitation approval

- Status: `PUSHED` — source delivered; no production deployment.
- Task manager / worker: security review chat (single worker)
- Worktree: `C:/Users/harel/.codex/worktrees/security-launch-boundaries/taxmyself-dev`
- Branch: `codex/security-launch-integration` (original implementation branch retained).
- Base commit: `1679233b6f1756b3758981527e8014a7836d7e6d`

## Business outcome

Elazar approved retiring legacy email invitations and approval links and using
the existing accountant referral link. This is the next incremental correction
in the existing security task. Further critical fixes require separate approval.

## Acceptance criteria

- Legacy POST invite sends no email and returns an explicit retirement message.
- Legacy GET approval, with or without any query string, never grants access and
  returns a readable Hebrew retirement message with HTTP 410.
- Remove the obsolete invitation issuance/approval service implementation.
- Accountant onboarding UI offers the existing referral link instead of the
  retired accountant-created-account form; keep copy and retry available.
- Existing delegations and existing referral signup/consent behavior are unchanged.

## Scope and constraints

- No live providers, customer data, secrets/environment files, application boot,
  production, main integration, push, deployment or accounting logic changes.
- User explicitly deferred test/build execution until the critical fixes are
  complete. Prepare regression coverage and review source/diff now; do not claim
  tests or compilation have passed for this change.
- Focused deferred verification: legacy invitation retirement/controller tests,
  delegation owner-grant and referral service tests; client-panel referral tests
  and directly affected ID/phone fixtures. Backend/frontend compilation follows
  in the combined pass. No unrelated accounting/report tests.

## Handoff

- Result: implementation complete locally; verification deferred by user. Not
  ready for integration/deployment until combined checks pass.
- Source review: retired handlers do not access dependencies; no remaining
  frontend calls to legacy invite/create-client APIs or references to removed
  client form handlers. `git diff --check` passed. No runtime tests/build run.
- Deferred backend coverage: `delegation.legacy-retirement.spec.ts`,
  `delegation.owner-grants.spec.ts`, `delegation.controller.spec.ts`,
  `delegation.service.spec.ts`. New retirement tests cover no side effects,
  repeat visits, HTTP 410 and readable no-store responses.
- Deferred frontend coverage: `clients-panel-referral.spec.ts` (load/deduplicate,
  failure and retry), `shared/israeli-id.spec.ts`, `shared/israeli-phone.spec.ts`.
  Only obsolete form cases were removed from shared validation fixtures.
- Deferred compilation: backend and frontend; browser checks of copying the
  referral link, retry, existing-user consent and old email-link navigation.
- Changed files: delegation controller/service/topic docs and retirement spec;
  client-panel template/styles/controller/topic docs and referral spec; client
  service; ID/phone test fixtures; this task and the security findings record.
- Schema / production / external changes: none.
- Remaining rollout: old email links cease working after deployment. Existing
  clients must receive the existing accountant referral link through normal use.
  No messages were sent by this task.

## Combined verification — 2026-12-25

Elazar subsequently authorized the combined pass for the existing fixes. The
legacy-retirement, owner-grant, controller and service suites passed within the
13 selected backend suites: 126 tests, exit 0, 611.112 seconds. Frontend referral
and changed ID/phone fixtures also passed within the focused 21-case ChromeHeadless
run, exit 0. Release builds remain pending; these results supersede the original
deferred test status above. No live invitation or provider call occurred.

## Source delivery — 2026-12-25

- PUSHED: source and verification record delivered at
  52e834f277ee2b39d24c069ea23e730865dae49e. Local main, origin/main,
  codex/integration and origin/codex/integration match after the atomic push.
- Main was fast-forwarded from 7941c3ede with all webinar changes preserved.
  Elazar explicitly authorized this chat to integrate/push after passing checks.
- Production was not accessed or deployed. Provider setup, historical sharing /
  credentials and the open privacy/security follow-ups are not declared resolved.
- This task remains available for its follow-ups; the isolated security worktree
  and original branch are retained. No unrelated worktree or files were removed.